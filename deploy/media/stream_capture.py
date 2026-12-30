"""Record complete, post-consent MediaMTX HLS segments in a private archive."""
import re
import time
from datetime import datetime

from hls_local import media_paths
from stream_archive import InvalidMedia, check_permission, positive


def segments(data):
    """Only the fixed MediaMTX MPEG-TS profile, with a clock for every segment."""
    paths = media_paths(data, "ts")
    lines = data.decode().splitlines()
    if any(line.startswith(("#EXT-X-DISCONTINUITY", "#EXT-X-KEY", "#EXT-X-BYTERANGE",
                            "#EXT-X-MAP", "#EXT-X-ENDLIST")) for line in lines):
        raise InvalidMedia()
    try:
        index, = [int(line.split(":", 1)[1]) for line in lines if line.startswith("#EXT-X-MEDIA-SEQUENCE:")]
        stamps = [datetime.fromisoformat(line.split(":", 1)[1].replace("Z", "+00:00"))
                  for line in lines if line.startswith("#EXT-X-PROGRAM-DATE-TIME:")]
    except (ValueError, OverflowError) as error:
        raise InvalidMedia() from error
    if index < 0 or len(stamps) != len(paths) or any(t.tzinfo is None for t in stamps):
        raise InvalidMedia()
    result = []
    for i, (path, stamp) in enumerate(zip(paths, stamps)):
        match = re.fullmatch(r"/live/([a-zA-Z0-9_-]+)_seg([0-9]+)\.ts", path)
        if not match or int(match[2]) != i + index:
            raise InvalidMedia()
        result.append((i + index, match[1], stamp.timestamp(), path))
    return result


def capture(archive, owner, source, session, *, consent, keep_seconds, quota_bytes,
            notify, segment_count, allow_sharing=False, timeout=15):
    """The host binds a reader session to this source and must deliver the REC indicator."""
    remaining = positive(segment_count, 3600)
    positive(timeout, 60)
    with archive.record(owner, source, consent=consent, keep_seconds=keep_seconds,
                        quota_bytes=quota_bytes, allow_sharing=allow_sharing) as (key, append):
        try:
            notify(True)
            # Ignore all complete segments already buffered and the in-flight segment.
            not_before = archive.now() + 0.12
            session.open()
            first = segments(session.get(session.playlist))
            cursor, generation, last, _ = first[-1]
            cursor += 2
            deadline = time.monotonic() + timeout
            while remaining:
                check_permission(archive.resolve, owner, source)
                if time.monotonic() >= deadline:
                    raise InvalidMedia()
                current = segments(session.get(session.playlist))
                for number, epoch, stamp, path in current:
                    if epoch != generation or number > cursor:
                        raise InvalidMedia()
                    if number < cursor:
                        continue
                    if stamp <= last or stamp > archive.now():
                        raise InvalidMedia()
                    last = stamp
                    cursor += 1
                    if stamp < not_before:
                        continue
                    append(session.get(path))
                    deadline = time.monotonic() + timeout
                    remaining -= 1
                    if not remaining:
                        break
                if remaining:
                    time.sleep(0.15)
        finally:
            notify(False)
    return key

"""Private, single-user CLI for the Linux OBS lab. No sharing or network listener."""
import argparse
import getpass
import json
import os
import subprocess
import sys
import warnings
from pathlib import Path

from hls_local import HlsSession
from loopback_server import CheckFailed, Grant
from stream_archive import Archive, Capacity, Denied, InvalidMedia, Rights
from stream_capture import capture

OWNER = "local-author"
SOURCE = "live"
MB = 1024 * 1024
LIMIT = 4096 * MB


def options(args):
    p = argparse.ArgumentParser(description="Personal OBS archive (local, private)")
    p.add_argument("--folder", type=Path, default=Path(__file__).resolve().parent / "state" / "archive")
    commands = p.add_subparsers(dest="action", required=True)
    rec = commands.add_parser("record", help="Record your own local H.264 + AAC source")
    rec.add_argument("--consent", required=True, action="store_true", help="I own this source and agree to record it")
    rec.add_argument("--keep-hours", type=int, required=True)
    rec.add_argument("--quota-mib", type=int, required=True)
    mode = rec.add_mutually_exclusive_group(required=True)
    mode.add_argument("--obs-segments", type=int, help="Record complete segments from MediaMTX 127.0.0.1:8888")
    mode.add_argument("--stdin-ts", action="store_true", help="Read MPEG-TS from a private trusted pipe until EOF")
    commands.add_parser("list")
    commands.add_parser("sweep", help="Remove expired media")
    clip = commands.add_parser("clip", help="Cut a private MP4 within the original quota and lifetime")
    clip.add_argument("id")
    clip.add_argument("--start-ms", type=int, required=True)
    clip.add_argument("--duration-ms", type=int, required=True)
    play = commands.add_parser("play")
    play.add_argument("id")
    remove = commands.add_parser("delete")
    remove.add_argument("id")
    remove.add_argument("--confirm", required=True, action="store_true", help="Also delete derived clips")
    return p.parse_args(args)


def display(active):
    print("● REC" if active else "■ STOP", file=sys.stderr, flush=True)


def record(archive, args):
    settings = dict(consent=args.consent, keep_seconds=args.keep_hours * 3600, quota_bytes=args.quota_mib * MB)
    if args.obs_segments is not None:
        with warnings.catch_warnings():
            warnings.simplefilter("error", getpass.GetPassWarning)
            password = getpass.getpass("MediaMTX recorder password: ")
        if not password:
            raise Denied()
        reader = Grant("recorder", "read", "hls", password=password)
        return capture(archive, OWNER, SOURCE, HlsSession(8888, reader), notify=display,
                       segment_count=args.obs_segments, **settings)
    if sys.stdin.isatty():
        raise InvalidMedia()
    with archive.record(OWNER, SOURCE, **settings) as (key, write):
        try:
            display(True)
            while chunk := sys.stdin.buffer.read(188 * 128):
                write(chunk)
        finally:
            display(False)
    return key


def play(archive, key):
    item = next((row for row in archive.library(OWNER) if row["id"] == key), None)
    if not item:
        raise Denied()
    command = ["/usr/bin/ffplay", "-v", "quiet", "-autoexit", "-protocol_whitelist", "pipe",
               "-f", "mov" if item["parent"] else "mpegts", "-i", "pipe:0"]
    with subprocess.Popen(command, stdin=subprocess.PIPE) as player:
        try:
            for chunk in archive.read(key, owner=OWNER):
                player.stdin.write(chunk)
            player.stdin.close()
            if player.wait():
                raise InvalidMedia()
        except BrokenPipeError:
            pass
        finally:
            if player.poll() is None:
                player.terminate()


def main(argv):
    args = options(argv)
    os.umask(0o077)
    rights = Rights(OWNER, SOURCE, can_record=True)
    with Archive(args.folder, lambda *_: rights, account_bytes=LIMIT) as archive:
        if args.action == "list":
            print(json.dumps(archive.library(OWNER), indent=2))
        elif args.action == "record":
            print(record(archive, args))
        elif args.action == "clip":
            print(archive.clip(OWNER, args.id, start_ms=args.start_ms, duration_ms=args.duration_ms))
        elif args.action == "play":
            play(archive, args.id)
        elif args.action == "delete":
            archive.delete(OWNER, args.id)
        elif args.action == "sweep":
            archive.sweep()


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except KeyboardInterrupt:
        sys.exit(130)
    except Capacity:
        sys.exit("Storage full or quota exceeded")
    except Denied:
        sys.exit("Recording unavailable or access denied")
    except InvalidMedia:
        sys.exit("Incomplete or unsupported H.264/AAC stream")
    except CheckFailed as error:
        sys.exit(str(error))
    except (ValueError, OverflowError):
        sys.exit("Invalid quota, time or clip boundaries")
    except Exception as error:
        sys.exit("Private archive failed (" + type(error).__name__ + ")")

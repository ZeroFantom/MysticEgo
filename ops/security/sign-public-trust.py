#!/usr/bin/env python3
"""Offline publication signer. Never run on a resource node or upload the private key."""
import argparse
import base64
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", required=True, type=Path)
    parser.add_argument("--provisioner-private-key", required=True, type=Path)
    parser.add_argument("--issuer", required=True)
    parser.add_argument("--audience", required=True)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--valid-hours", type=int, default=12, choices=range(1, 25))
    args = parser.parse_args()
    if args.output.resolve() in {args.manifest.resolve(), args.provisioner_private_key.resolve()}:
        parser.error("output must not overwrite a key or manifest")
    for realm in (args.issuer, args.audience):
        if not realm.strip() or len(realm) > 256 or any(ord(c) < 32 or 127 <= ord(c) <= 159 for c in realm):
            parser.error("invalid issuer/audience")
    with args.manifest.open("rb") as stream:
        manifest = stream.read(32769)
    if not 0 < len(manifest) <= 32768:
        parser.error("manifest exceeds size limit")
    parsed = json.loads(manifest)
    if not isinstance(parsed, dict) or type(parsed.get("generation")) is not int or parsed["generation"] <= 0:
        parser.error("invalid manifest generation")
    keys = parsed.get("publicKeys")
    if not isinstance(keys, list) or not 1 <= len(keys) <= 8 or any(
        not isinstance(k, str) or "-----BEGIN PUBLIC KEY-----" not in k or "PRIVATE KEY" in k for k in keys
    ):
        parser.error("only public SPKI PEM keys may be published")
    payload = json.dumps({
        "issuer": args.issuer,
        "audience": args.audience,
        "expiresUnix": int(time.time()) + args.valid_hours * 3600,
        "manifest": base64.b64encode(manifest).decode("ascii"),
    }, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    # Use a temporary input file so OpenSSL can prompt for an encrypted key on the terminal.
    with tempfile.TemporaryDirectory() as work:
        source = Path(work) / "input"
        source.write_bytes(b"mysticego.public-trust.v1\n" + payload)
        signature = subprocess.run([
            "openssl", "dgst", "-sha256", "-sign", str(args.provisioner_private_key.resolve()),
            "-sigopt", "rsa_padding_mode:pss", "-sigopt", "rsa_pss_saltlen:digest", str(source)
        ], stdout=subprocess.PIPE, check=True, timeout=120).stdout
    package = json.dumps({"payload": base64.b64encode(payload).decode("ascii"),
                          "signature": base64.b64encode(signature).decode("ascii")},
                         separators=(",", ":")).encode("ascii")
    if len(package) > 65536:
        parser.error("publication exceeds size limit")
    temp = None
    try:
        with tempfile.NamedTemporaryFile(dir=args.output.parent, delete=False) as stream:
            temp = Path(stream.name)
            stream.write(package)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temp, args.output)
    finally:
        if temp is not None and temp.exists():
            temp.unlink()
    print("Signed public publication written; verify against the pinned public root before deployment.")


if __name__ == "__main__":
    main()

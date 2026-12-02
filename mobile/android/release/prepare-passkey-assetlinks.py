#!/usr/bin/env python3
"""Generate a review-only Digital Asset Links statement from a verified release APK.
Never uploads files, creates credentials, or enables the Auth pilot."""
import argparse
import json
import re
import subprocess
from pathlib import Path

PACKAGE = "ru.isdarkline.mysticego"


def command(*args):
    return subprocess.run(args, check=True, capture_output=True, text=True, timeout=60).stdout


def statement(package, fingerprint, expected):
    if package != PACKAGE:
        raise ValueError("Only the exact release application ID is allowed")
    if not re.fullmatch(r"[A-F0-9]{64}", expected):
        raise ValueError("Expected certificate must be an uppercase SHA-256 fingerprint")
    if not re.fullmatch(r"[A-F0-9]{64}", fingerprint) or fingerprint != expected:
        raise ValueError("APK signer does not match approved certificate")
    return [{
        "relation": ["delegate_permission/common.get_login_creds"],
        "target": {
            "namespace": "android_app",
            "package_name": PACKAGE,
            "sha256_cert_fingerprints": [":".join(fingerprint[i:i+2] for i in range(0, 64, 2))]
        }
    }]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("apk", type=Path)
    parser.add_argument("--expected-sha256", required=True)
    parser.add_argument("--apksigner", default="apksigner")
    parser.add_argument("--apkanalyzer", default="apkanalyzer")
    args = parser.parse_args()
    apk = args.apk.resolve(strict=True)
    if not apk.is_file() or apk.suffix.lower() != ".apk":
        parser.error("Expected a signed APK file")
    try:
        # Verify APK signatures before reading certificate or manifest metadata.
        report = command(args.apksigner, "verify", "--print-certs", str(apk))
        matches = re.findall(r"^Signer #(\d+) certificate SHA-256 digest: ([0-9a-fA-F]{64})\s*$", report, re.M)
        if len(matches) != 1 or matches[0][0] != "1":
            raise ValueError("Exactly one verified current APK signer is required")
        package = command(args.apkanalyzer, "manifest", "application-id", str(apk)).strip()
        result = statement(package, matches[0][1].upper(), args.expected_sha256)
    except (ValueError, OSError, subprocess.SubprocessError) as error:
        parser.exit(1, "Asset Links generation denied: " + type(error).__name__ + "\n")
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()

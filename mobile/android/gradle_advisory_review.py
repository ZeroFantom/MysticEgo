#!/usr/bin/env python3
"""Read-only advisory inventory for an unapproved public Maven checksum proposal."""
import datetime
import hashlib
import json
import sys
from pathlib import Path
from urllib.request import Request, build_opener, HTTPRedirectHandler
from gradle_dependency_cache import expected_checksums

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

def query(items):
    body = json.dumps({"queries": items}).encode()
    request = Request("https://api.osv.dev/v1/querybatch", data=body,
                      headers={"Content-Type": "application/json"}, method="POST")
    with build_opener(NoRedirect()).open(request, timeout=60) as response:
        result = json.loads(response.read(8 * 1024 * 1024 + 1))
    rows = result["results"]
    if not isinstance(rows, list) or len(rows) != len(items):
        raise ValueError("Incomplete OSV response")
    return rows

def audit(baseline, output):
    coordinates = sorted({key[:3] for key in expected_checksums(baseline)})
    if not coordinates:
        raise ValueError("Empty inventory")
    # Only public Maven coordinates; no repository source, credentials or binaries.
    queries = [{"package": {"ecosystem": "Maven", "name": g + ":" + a},
                "version": v} for g, a, v in coordinates]
    found = {c: set() for c in coordinates}
    for start in range(0, len(queries), 100):
        pending = [(i, queries[i]) for i in range(start, min(start + 100, len(queries)))]
        for _ in range(20):
            if not pending:
                break
            rows = query([q for _, q in pending])
            next_pending = []
            for (i, q), row in zip(pending, rows):
                if not isinstance(row, dict) or set(row) - {"vulns", "next_page_token"}:
                    raise ValueError("Unexpected OSV result")
                for vuln in row.get("vulns", []):
                    found[coordinates[i]].add(vuln["id"])
                token = row.get("next_page_token")
                if token:
                    if token == q.get("page_token"):
                        raise ValueError("Repeated OSV page")
                    next_pending.append((i, dict(q, page_token=token)))
            pending = next_pending
        if pending:
            raise ValueError("OSV pagination incomplete")
    report = {
        "source": "https://api.osv.dev/v1/querybatch",
        "generated_utc": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "baseline_sha256": hashlib.sha256(baseline.read_bytes()).hexdigest(),
        "scope": "Unreviewed checksum proposal; build/runtime/test roles not yet classified",
        "coordinates_scanned": len(coordinates),
        "coordinates_with_advisories": sum(bool(ids) for ids in found.values()),
        "packages": [{"group": g, "artifact": a, "version": v, "advisory_ids": sorted(found[(g,a,v)])}
                     for g,a,v in coordinates],
        "baseline_approved": False,
    }
    output.write_text(json.dumps(report, indent=2) + "\n")
    print("OSV coordinates scanned:", report["coordinates_scanned"])
    print("Coordinates with advisories:", report["coordinates_with_advisories"])
    for row in report["packages"]:
        if row["advisory_ids"]:
            print(row["group"] + ":" + row["artifact"] + ":" + row["version"], ", ".join(row["advisory_ids"]))
    print("Advisory lookup is not provenance review, runtime reachability analysis, or approval.")

if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("Usage: gradle_advisory_review.py BASELINE OUTPUT")
    audit(Path(sys.argv[1]), Path(sys.argv[2]))

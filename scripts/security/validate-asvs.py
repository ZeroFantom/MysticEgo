#!/usr/bin/env python3
"""Structural ledger validation; a green check is not ASVS certification."""
import argparse
import csv
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2] / "docs" / "security" / "asvs"
FIELDS = ["scope","requirement","level","status","implementation","evidence","verified_commit","reviewer","na_reason"]
STATUSES = {"unassessed","partial","failed","verified","not_applicable"}
def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--release", action="store_true")
    args = parser.parse_args()
    catalog = json.loads((ROOT / "requirements.json").read_text(encoding="utf-8"))
    inventory = json.loads((ROOT / "scope.json").read_text(encoding="utf-8"))
    assert catalog["version"] == inventory["version"] == "5.0.0"
    reqs = {r["id"]:r["level"] for r in catalog["requirements"]}
    assert len(reqs) == len(catalog["requirements"]) == 345
    assert [sum(v==n for v in reqs.values()) for n in (1,2,3)] == [70,183,92]
    assert all(re.fullmatch(r"v5\.0\.0-\d+\.\d+\.\d+",k) for k in reqs)
    scopes = {s["id"]:s for s in inventory["scopes"]}
    assert len(scopes)==len(inventory["scopes"])
    critical = ["auth","darkidentity","recovery-authority","execution-authority","orchestra","mcp-gateway","vault","finance-api"]
    assert all(k in scopes and scopes[k]["level"]==3 for k in critical), "critical scope removed/downgraded"
    assert all(s["level"] in (2,3) and s["block"] in range(1,7) for s in scopes.values())
    expected = {(s["id"],k):v for s in scopes.values() for k,v in reqs.items() if v<=s["level"]}
    seen = set()
    totals = {s:{k:0 for k in sorted(STATUSES)} for s in scopes}
    with (ROOT / "assessment.csv").open(newline="",encoding="utf-8") as file:
        reader = csv.DictReader(file)
        assert reader.fieldnames==FIELDS
        for row in reader:
            assert None not in row and all(v is not None for v in row.values())
            key = row["scope"],row["requirement"]
            assert key not in seen and key in expected, f"invalid row {key}"
            assert int(row["level"])==expected[key]
            seen.add(key)
            status = row["status"]
            assert status in STATUSES
            totals[key[0]][status] += 1
            if status in {"verified","not_applicable"}:
                assert row["reviewer"].strip() and row["evidence"].strip() and re.fullmatch(r"[0-9a-f]{40}",row["verified_commit"]),f"missing evidence {key}"
            if status=="verified":
                assert row["implementation"].strip() and not row["na_reason"].strip()
            if status=="not_applicable":
                assert row["na_reason"].strip()
    assert seen==set(expected),f"missing rows: {len(set(expected)-seen)}"
    for name, summary in totals.items():
        print(name,json.dumps(summary,sort_keys=True))
    remaining=sum(s["unassessed"]+s["partial"]+s["failed"] for s in totals.values())
    print(f"{len(seen)} rows; {remaining} unresolved. Structural validation only.")
    if args.release:
        assert inventory["scope_reviewed"] is True and "other-web-api-inventory" not in scopes,"scope inventory not approved"
        assert all(s["inventory_reviewed"] is True for s in scopes.values()),"unreviewed scope"
        assert any(s["level"]==2 for s in scopes.values()),"web/API L2 scope missing"
        assert remaining==0,"unresolved ASVS requirements"
        print("Ledger gate passed; independent verification and release authorization still required.")
if __name__=="__main__":
    main()

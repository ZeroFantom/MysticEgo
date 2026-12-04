#!/usr/bin/env python3
"""Conservative source-candidate inventory. Never turns routes into callable tools."""
import argparse
import hashlib
import json
import re
import subprocess
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DOMAINS = ("auth-identity", "infrastructure", "node-commands", "audit-profile",
           "development-github", "updates-recovery", "ai-models-mcp", "game",
           "finance", "external-integrations")
SURFACES = ("runtime-http-per-host", "signalr-commands", "long-poll-reconnect", "mcp-per-role",
            "desktop-ipc", "browser-playwright", "windows-flaui",
            "linux-desktop", "android", "clouddesk", "ai-generated-proposals",
            "security-negative-and-revocation")
CLASSIFICATIONS = {"mcp-read", "mcp-write", "confirmed", "local-consent",
                   "user-flow", "internal", "prohibited"}
PATTERNS = {
    ".cs": [
        ("http-attribute", r'\[\s*Http(?:Get|Post|Put|Patch|Delete|Head|Options)(?:\s*\([^]\r\n]*\))?'),
        ("http-grouped-attribute", r',\s*Http(?:Get|Post|Put|Patch|Delete|Head|Options)(?=\s*[(,\]])'),
        ("http-route", r'\[\s*Route\s*\([^]\r\n]*\)'),
        ("http-map", r'\.Map(?:Get|Post|Put|Patch|Delete|Methods|Group|Hub|Fallback(?:ToFile)?)(?:\s*<[^<>\r\n]+>)?\s*\('),
        ("mcp-declaration", r'\b(?:(?:Tool|BuiltIn|McpToolDescriptor|MapMcpEndpoints)\s*\(|new\s+McpToolDescriptor\s*\{)'),
        ("mcp-attribute", r'\[\s*(?:McpServerTool|McpTool|Command|CommandHandler)\b'),
        ("mcp-dispatch", r'\bcase\s+"[^"\r\n]+"\s*:'),
        ("signalr-contract", r'\b(?:Hub|HubConnection|HubMethodName|IExecutionDispatcher|ICommandInvoker)\b'),
    ],
    "js": [
        ("desktop-ipc", r'\bipcMain\.(?:handle|handleOnce|on)\s*\('),
        ("desktop-bridge", r'\b(?:contextBridge\.exposeInMainWorld|ipcRenderer\.invoke|ipcRenderer\.send)\s*\('),
        ("http-js", r'\b(?:app|router)\.(?:get|post|put|patch|delete|use)\s*\('),
        ("mcp-js", r'\b(?:server|mcp)\.(?:tool|registerTool|setRequestHandler)\s*\('),
    ],
    ".java": [("android-bridge", r'@JavascriptInterface\b|\baddJavascriptInterface\s*\(')],
    ".kt": [("android-bridge", r'@JavascriptInterface\b|\baddJavascriptInterface\s*\(')],
    ".qml": [("qml-bridge", r'\b(?:onClicked|onTriggered)\s*:')],
}
ROOTS = {"core", "services", "shared", "desktop", "tools", "frontend", "mobile"}
SKIP = {"bin", "obj", "dist", "node_modules", "TestAssets", "artifacts", "coverage", ".git"}

def digest(value):
    return hashlib.sha256(value).hexdigest()

def tracked(root):
    raw = subprocess.check_output(["git", "ls-files", "-z"], cwd=root)
    return sorted(set(p.decode("utf-8") for p in raw.split(b"\0") if p))

def scan_file(path, source):
    suffix = Path(path).suffix.lower()
    patterns = PATTERNS.get("js" if suffix in (".js", ".mjs", ".cjs", ".ts", ".tsx") else suffix, ())
    source_hash = digest(source.encode("utf-8"))
    candidates = []
    # Deliberately conservative: comments or indirect registrations can require review.
    # No raw source, body, secret or literal argument is included in the exported report.
    for category, pattern in patterns:
        for index, match in enumerate(re.finditer(pattern, source), 1):
            line = source.count("\n", 0, match.start()) + 1
            key = f"{path}:{category}:{index}"
            candidates.append({"id": key, "file": path, "line": line, "kind": category,
                               "sourceSha256": source_hash})
    return candidates

def scan(root):
    entries = []
    for path in tracked(root):
        parts = Path(path).parts
        if not parts or parts[0] not in ROOTS or any(p in SKIP for p in parts):
            continue
        if Path(path).suffix.lower() not in {".cs", ".js", ".mjs", ".cjs", ".ts", ".tsx", ".java", ".kt", ".qml"}:
            continue
        file = root / path
        if not file.is_file() or file.is_symlink():
            continue
        entries.extend(scan_file(path, file.read_text(encoding="utf-8-sig")))
    return sorted(entries, key=lambda x: x["id"])

def nonblank(value):
    return isinstance(value, str) and bool(value.strip())

def valid_review(candidate, review):
    if not isinstance(review, dict) or review.get("sourceSha256") != candidate["sourceSha256"]:
        return False
    if review.get("classification") not in CLASSIFICATIONS:
        return False
    # Evidence pointers are checked for presence here, not claimed verified by this scanner.
    return all(nonblank(review.get(k)) for k in ("operationId", "owner", "scope",
                "rationale", "contractTest", "negativeTest", "acceptanceEvidence"))

def evaluate(entries, policy):
    reviews = policy.get("reviews", {})
    if not isinstance(reviews, dict):
        raise ValueError("reviews must be an object")
    result = []
    for item in entries:
        review = reviews.get(item["id"])
        status = "review-recorded" if valid_review(item, review) else "unclassified"
        result.append({**item, "status": status})
    known = {item["id"] for item in entries}
    orphaned = sorted(set(reviews) - known)
    surfaces = policy.get("surfaceEvidence", {})
    domains = policy.get("domainEvidence", {})
    missing_surfaces = [s for s in SURFACES if not nonblank(surfaces.get(s))]
    missing_domains = [d for d in DOMAINS if not nonblank(domains.get(d))]
    blockers = []
    if not entries:
        blockers.append("empty-source-inventory")
    if any(item["status"] != "review-recorded" for item in result):
        blockers.append("unclassified-or-changed-source")
    if orphaned:
        blockers.append("orphaned-review")
    if missing_surfaces:
        blockers.append("missing-runtime-surface-evidence")
    if missing_domains:
        blockers.append("missing-domain-evidence")
    # Phase-one scanner cannot certify runtime completeness or evidence authenticity.
    # Remove this blocker only after reviewed runtime inventory and CI evidence verification exist.
    blockers.append("runtime-evidence-verifier-not-implemented")
    return {"schemaVersion": 1, "inventoryType": "source-candidates-not-runtime-endpoints",
            "candidateCount": len(result), "byKind": dict(sorted(Counter(x["kind"] for x in result).items())),
            "reviewedCount": sum(x["status"] == "review-recorded" for x in result),
            "missingSurfaces": missing_surfaces, "missingDomains": missing_domains,
            "orphanedReviews": orphaned, "blockers": blockers,
            "stableReady": not blockers, "candidates": result}

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--require-ready", action="store_true")
    args = parser.parse_args()
    policy = json.loads((ROOT / "docs/mcp-coverage-policy.json").read_text(encoding="utf-8"))
    report = evaluate(scan(ROOT), policy)
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps({k: v for k, v in report.items() if k != "candidates"}, ensure_ascii=False))
    return 1 if args.require_ready and not report["stableReady"] else 0

if __name__ == "__main__":
    raise SystemExit(main())

"""Deterministic transitions for a Git-backed development queue. No I/O."""

import copy
import re
from urllib.parse import urlsplit


CLOUD = "MYSTICEGO-CLOUD"
LOCAL = "MYSTICEGO-LOCAL"
AGENTS = (CLOUD, LOCAL)
HEARTBEAT_TTL = 900
MAX_LEASE = 3600
WAITING = ("READY", "FIX_REQUIRED", "LOCAL_TEST_REQUIRED")
ACTIVE = ("ASSIGNED", "IN_PROGRESS", "LOCAL_TESTING")
IDENTIFIER = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,119}")
RESOURCE = re.compile(r"[a-z0-9][a-z0-9._-]*(?:/[a-z0-9][a-z0-9._-]*)*")
FULL_SHA = re.compile(r"[0-9a-f]{40}")
FIELDS = {
    "register": {"capabilities"}, "heartbeat": set(),
    "enqueue": {"task", "sha", "priority", "target", "resources", "depends", "context",
                "max_attempts", "budget", "require_local", "kind", "status", "profile", "branch"},
    "claim": {"task", "ttl"}, "renew": {"task", "ttl", "lease"},
    "transition": {"task", "status", "lease", "summary", "evidence_sha", "result", "new_sha", "merge_sha"},
    "report": {"task", "summary", "evidence_sha", "result"},
}


def initial_state():
    return {"schema": 1, "agents": {}, "tasks": {}, "log": []}


def _check(condition, message):
    if not condition:
        raise ValueError(message)


def _choice(value, choices, field):
    _check(isinstance(value, str) and value in choices, f"invalid {field}")
    return value


def _integer(value, low, high, field):
    _check(type(value) is int and low <= value <= high, f"invalid {field}")
    return value


def _string(value, size, field, pattern=None):
    _check(isinstance(value, str) and bool(value.strip()) and len(value) <= size, f"invalid {field}")
    if pattern:
        _check(pattern.fullmatch(value), f"invalid {field}")
    return value


def _list(value, size, field, pattern=None):
    _check(isinstance(value, list) and len(value) <= 64, f"invalid {field}")
    for item in value:
        _string(item, size, field, pattern)
    _check(len(set(value)) == len(value), f"duplicate {field}")
    return list(value)


def _sha(value):
    return _string(value, 40, "commit SHA", FULL_SHA)


def _audit(state, now, event):
    state["log"].append({**event, "time": now})


def _phase(waiting):
    return "local" if waiting == "LOCAL_TEST_REQUIRED" else "work"


def _expire(state, now):
    for name, task in state["tasks"].items():
        lease = task["lease"]
        if lease is None:
            continue
        last_seen = state["agents"][lease["owner"]]["last_seen"]
        if now < min(lease["expires"], last_seen + HEARTBEAT_TTL):
            continue
        waiting = lease["retry_state"]
        exhausted = (task["attempts"][_phase(waiting)] >= task["max_attempts"] or
                     task["reserved_seconds"] >= task["budget"])
        task["status"] = "BLOCKED" if exhausted else waiting
        task["resume_state"] = waiting
        task["lease"] = None
        _audit(state, now, {"op": "lease_expired", "actor": lease["owner"], "task": name,
                            "lease": lease["token"], "status": task["status"]})


def _enqueue(state, e, name):
    _check(e["actor"] == CLOUD, "only the coordinator may enqueue")
    _check(name not in state["tasks"], "task already exists")
    dependencies = _list(e.get("depends", []), 120, "depends", IDENTIFIER)
    _check(all(dep in state["tasks"] for dep in dependencies), "unknown dependency")
    require_local = e.get("require_local", True)
    _check(type(require_local) is bool, "invalid require_local")
    state["tasks"][name] = {
        "profile": _string(e.get("profile", "manual"), 120, "profile", IDENTIFIER),
        "branch": _string(e.get("branch", "main"), 240, "branch", RESOURCE),
        "sha": _sha(e.get("sha")), "context": _string(e.get("context"), 4096, "context"),
        "status": _choice(e.get("status", "READY"), ("BACKLOG", "READY"), "initial status"),
        "priority": _choice(e.get("priority", "P2"), tuple(f"P{i}" for i in range(6)), "priority"),
        "target": _choice(e.get("target", CLOUD), AGENTS, "target"),
        "resources": _list(e.get("resources", []), 240, "resources", RESOURCE), "depends": dependencies,
        "kind": _choice(e.get("kind", "change"), ("change", "verification"), "kind"),
        "budget": _integer(e.get("budget", 3600), 1, 604800, "budget"), "reserved_seconds": 0,
        "max_attempts": _integer(e.get("max_attempts", 3), 1, 50, "max_attempts"),
        "attempts": {"work": 0, "local": 0}, "require_local": require_local,
        "lease": None, "resume_state": None, "validation": None, "merge_sha": None,
    }


def _overlap(first, second):
    # An unscoped change conservatively reserves the entire repository.
    if not first["resources"] and first["kind"] == "change":
        return True
    if not second["resources"] and second["kind"] == "change":
        return True
    return any(a == b or a.startswith(b + "/") or b.startswith(a + "/")
               for a in first["resources"] for b in second["resources"])


def _reserve(task, event):
    ttl = _integer(event.get("ttl", 300), 1, MAX_LEASE, "ttl")
    _check(task["reserved_seconds"] + ttl <= task["budget"], "lease budget exceeded")
    task["reserved_seconds"] += ttl
    return ttl


def _claim(state, task, e, now):
    waiting = task["status"]
    _check(waiting in WAITING, "task is not waiting for a claim")
    phase = _phase(waiting)
    assigned = LOCAL if phase == "local" else task["target"]
    _check(e["actor"] == assigned, "task assigned to another agent")
    if assigned == LOCAL:
        _check(not any(t["lease"] and t["lease"]["owner"] == LOCAL for t in state["tasks"].values()),
               "local agent already has an active lease")
    _check(all(state["tasks"][dep]["status"] == "DONE" for dep in task["depends"]), "dependency pending")
    _check(task["attempts"][phase] < task["max_attempts"], "attempt limit reached")
    _check(not any(other["lease"] and _overlap(task, other) for other in state["tasks"].values()),
           "conflicting resource lease")
    ttl = _reserve(task, e)
    task["attempts"][phase] += 1
    task["lease"] = {"owner": assigned, "token": len(state["log"]) + 1,
                     "expires": now + ttl, "retry_state": waiting}
    task["resume_state"] = None
    task["status"] = "LOCAL_TESTING" if phase == "local" else "ASSIGNED"


def _owned(task, event):
    lease = task["lease"]
    token = event.get("lease")
    _check(lease and lease["owner"] == event["actor"] and type(token) is int and lease["token"] == token,
           "matching active lease token and owner required")
    return lease


def _details(task, event, required=False):
    if required or "evidence_sha" in event:
        _check(_sha(event.get("evidence_sha")) == task["sha"], "evidence SHA differs from candidate")
    if "summary" in event:
        _string(event["summary"], 4096, "summary")
    if "result" in event:
        _string(event["result"], 2048, "result")
        url = urlsplit(event["result"])
        _check(url.scheme == "https" and url.hostname and not url.username and not url.password,
               "result must be an HTTPS URL without credentials")
    if required:
        _check("summary" in event or "result" in event, "evidence summary or result URL required")


EDGES = {
    "BACKLOG": ("READY", "BLOCKED"), "READY": ("BLOCKED",), "FIX_REQUIRED": ("BLOCKED",),
    "ASSIGNED": ("IN_PROGRESS", "LOCAL_TESTING", "BLOCKED"),
    "IN_PROGRESS": ("REVIEW_REQUIRED", "LOCAL_TESTING", "BLOCKED"),
    "REVIEW_REQUIRED": ("LOCAL_TEST_REQUIRED", "FIX_REQUIRED", "VALIDATED", "BLOCKED"),
    "LOCAL_TEST_REQUIRED": ("BLOCKED",), "LOCAL_TESTING": ("VALIDATED", "FIX_REQUIRED", "BLOCKED"),
    "BLOCKED": ("READY", "FIX_REQUIRED", "LOCAL_TEST_REQUIRED", "REVIEW_REQUIRED", "BACKLOG"),
    "VALIDATED": ("MERGED", "DONE"), "MERGED": ("DONE",), "DONE": (),
}


def _transition(task, e, now):
    current = task["status"]
    dest = _choice(e.get("status"), EDGES[current], "transition")
    if current in ACTIVE:
        _owned(task, e)
    else:
        _check(e["actor"] == CLOUD, "coordinator transition required")
        _check("lease" not in e, "unexpected lease token")
    if "new_sha" in e:
        _check(current == "IN_PROGRESS" and dest == "REVIEW_REQUIRED", "candidate changes at review handoff only")
        task["sha"] = _sha(e["new_sha"])
        task["validation"] = None
    _check("merge_sha" not in e or dest == "MERGED", "unexpected merge SHA")
    _details(task, e, required=dest in ("FIX_REQUIRED", "VALIDATED", "MERGED") and current != "BLOCKED")
    if dest == "LOCAL_TESTING":
        _check(e["actor"] == LOCAL, "local testing requires the local agent")
        task["lease"]["retry_state"] = "LOCAL_TEST_REQUIRED"
    if dest == "VALIDATED":
        _check(not task["require_local"] or current == "LOCAL_TESTING", "local acceptance required")
        task["validation"] = {"actor": e["actor"], "sha": task["sha"], "time": now,
                              "summary": e.get("summary"), "result": e.get("result")}
    if dest == "MERGED":
        _check(task["kind"] == "change" and "result" in e, "merge requires a change and result URL")
        task["merge_sha"] = _sha(e.get("merge_sha"))
    if current == "VALIDATED" and dest == "DONE":
        _check(task["kind"] == "verification", "change requires merge evidence")
    if dest == "BLOCKED":
        _string(e.get("summary"), 4096, "blocker summary")
        task["resume_state"] = task["lease"]["retry_state"] if task["lease"] else current
    if current == "BLOCKED":
        _check(dest == task["resume_state"], "resume the interrupted stage")
        task["resume_state"] = None
    if dest not in ACTIVE:
        task["lease"] = None
    task["status"] = dest


def apply(state, event, now):
    """Return the next snapshot. Rejected events never mutate the supplied snapshot."""
    _check(isinstance(state, dict) and state.get("schema") == 1, "unsupported state version")
    _check(isinstance(event, dict), "event must be an object")
    _integer(now, 0, 2**53 - 1, "time")
    _check(not state["log"] or now >= state["log"][-1]["time"], "clock precedes last recorded event")
    op = _choice(event.get("op"), FIELDS, "operation")
    actor = _choice(event.get("actor"), AGENTS, "actor")
    _check(event.keys() <= FIELDS[op] | {"op", "actor"}, "unexpected event field")
    e = copy.deepcopy(event)
    updated = copy.deepcopy(state)
    _expire(updated, now)
    if op == "register":
        capabilities = _list(e.get("capabilities"), 160, "capabilities")
        updated["agents"][actor] = {"capabilities": capabilities, "last_seen": now}
    else:
        agent = updated["agents"].get(actor)
        _check(agent is not None, "register agent first")
        _check(op == "heartbeat" or now < agent["last_seen"] + HEARTBEAT_TTL, "send heartbeat to reconnect")
        agent["last_seen"] = now
    if op not in ("register", "heartbeat"):
        name = _string(e.get("task"), 120, "task ID", IDENTIFIER)
        if op == "enqueue":
            _enqueue(updated, e, name)
        else:
            task = updated["tasks"].get(name)
            _check(task is not None, "unknown task")
            if op == "claim":
                _claim(updated, task, e, now)
            elif op == "renew":
                lease = _owned(task, e)
                lease["expires"] += _reserve(task, e)
                _check(lease["expires"] <= now + MAX_LEASE, "remaining lease exceeds maximum")
            elif op == "transition":
                _transition(task, e, now)
            elif op == "report":
                _details(task, e)
                _check("summary" in e or "result" in e, "report needs a summary or result URL")
    _audit(updated, now, e)
    return updated

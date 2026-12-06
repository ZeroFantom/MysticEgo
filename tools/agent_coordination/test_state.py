"""Regression tests for the development-agent queue's pure state machine."""

import copy
import unittest

from state import apply, initial_state


CLOUD = "MYSTICEGO-CLOUD"
LOCAL = "MYSTICEGO-LOCAL"
SHA = "a" * 40
NEXT_SHA = "b" * 40


class CoordinationStateTests(unittest.TestCase):
    def setUp(self):
        self.state = initial_state()
        self.now = 1_800_000_000
        for actor in (CLOUD, LOCAL):
            self.send("register", actor, capabilities=["test"])

    def event(self, op, actor, **fields):
        task = self.state["tasks"].get(fields.get("task"), {})
        lease = task.get("lease")
        if lease and op in {"renew", "transition"}:
            fields.setdefault("lease", lease["token"])
        return {"op": op, "actor": actor, **fields}

    def send(self, op, actor=CLOUD, **fields):
        self.state = apply(self.state, self.event(op, actor, **fields), self.now)

    def rejected(self, op, actor=CLOUD, **fields):
        before = copy.deepcopy(self.state)
        with self.assertRaises(ValueError):
            apply(self.state, self.event(op, actor, **fields), self.now)
        self.assertEqual(self.state, before, "a rejected event changed the input state")

    def enqueue(self, task="build", **overrides):
        fields = dict(task=task, sha=SHA, priority="P0", target=CLOUD,
                      resources=["android"], depends=[], context="Run component checks",
                      max_attempts=3, budget=3)
        self.send("enqueue", **(fields | overrides))

    def test_only_known_agents_can_register(self):
        self.rejected("register", "UNREGISTERED-RUNNER", capabilities=["test"])
        self.rejected("heartbeat", "UNREGISTERED-RUNNER")

    def test_unregistered_actor_cannot_enqueue_or_claim(self):
        self.state = initial_state()
        with self.assertRaises(ValueError):
            self.enqueue()
        self.rejected("claim", LOCAL, task="build", ttl=60)

    def status(self, task="build"):
        return self.state["tasks"][task]["status"]

    def transition(self, status, actor=CLOUD, task="build", **kwargs):
        self.send("transition", actor, task=task, status=status, **kwargs)

    def start(self, task="build", actor=CLOUD, ttl=30):
        self.send("claim", actor, task=task, ttl=ttl)
        self.transition("IN_PROGRESS", actor, task=task)

    def review(self, task="build", **kwargs):
        self.transition("REVIEW_REQUIRED", task=task, **kwargs)

    def local_testing(self, task="build", ttl=30):
        self.transition("LOCAL_TEST_REQUIRED", task=task)
        self.send("claim", LOCAL, task=task, ttl=ttl)

    def evidence(self, sha=SHA):
        return {"evidence_sha": sha, "summary": "Перечисленные проверки пройдены"}

    def test_timing_and_registration_are_persistent_and_auditable(self):
        old_state = self.state
        old_value = copy.deepcopy(old_state)
        self.now += 3
        self.send("heartbeat", LOCAL)
        self.assertEqual(old_state, old_value)
        self.assertEqual(self.state["agents"][LOCAL]["last_seen"], self.now)
        self.assertGreater(len(self.state["log"]), len(old_value["log"]))
        self.now -= 1
        self.rejected("heartbeat", LOCAL)

    def test_invalid_claims_leave_capacity_and_attempt_counts_intact(self):
        self.enqueue(max_attempts=1, budget=3)
        for ttl in (0, -1, 4, True, 4000):
            with self.subTest(ttl=ttl):
                self.rejected("claim", task="build", ttl=ttl)
        self.send("claim", task="build", ttl=3)
        self.assertEqual(self.status(), "ASSIGNED")

    def test_candidate_advances_through_local_review_and_merge(self):
        self.enqueue(status="BACKLOG", budget=300)
        self.assertEqual(self.status(), "BACKLOG")
        self.rejected("claim", task="build", ttl=30)
        self.transition("READY")
        self.send("claim", task="build", ttl=30)
        self.assertEqual(self.status(), "ASSIGNED")
        self.transition("IN_PROGRESS")
        self.review()
        self.assertEqual(self.status(), "REVIEW_REQUIRED")
        self.transition("LOCAL_TEST_REQUIRED")
        self.rejected("claim", CLOUD, task="build", ttl=30)
        self.send("claim", LOCAL, task="build", ttl=30)
        self.assertEqual(self.status(), "LOCAL_TESTING")
        self.rejected("transition", CLOUD, task="build", status="VALIDATED", **self.evidence())
        self.transition("VALIDATED", LOCAL, **self.evidence())
        self.rejected("transition", task="build", status="DONE")
        self.transition("MERGED", evidence_sha=SHA, merge_sha=NEXT_SHA,
                        result="https://github.com/ZeroFantom/MysticEgo/pull/42")
        self.transition("DONE")
        self.assertEqual(self.status(), "DONE")
        self.rejected("claim", task="build", ttl=30)

    def test_local_device_verification_can_finish_without_product_merge(self):
        self.enqueue(target=LOCAL, kind="verification", require_local=True, budget=60)
        self.send("claim", LOCAL, task="build", ttl=30)
        self.transition("LOCAL_TESTING", LOCAL)
        self.transition("VALIDATED", LOCAL, **self.evidence())
        self.transition("DONE")
        self.assertEqual(self.status(), "DONE")

    def test_unrelated_agent_cannot_modify_claim(self):
        self.enqueue(budget=300)
        self.rejected("claim", LOCAL, task="build", ttl=30)
        self.send("claim", task="build", ttl=30)
        self.rejected("renew", LOCAL, task="build", ttl=30)
        self.rejected("transition", LOCAL, task="build", status="IN_PROGRESS")
        self.rejected("claim", task="build", ttl=30)

    def test_renewal_extends_exclusive_ownership_until_new_expiry(self):
        self.enqueue(budget=300)
        self.enqueue("other", budget=300)
        self.start(ttl=30)
        self.now += 20
        self.send("renew", task="build", ttl=30)
        self.now += 11
        self.rejected("claim", task="other", ttl=30)
        self.now += 29
        self.send("claim", task="other", ttl=30)
        self.assertEqual(self.status(), "READY")
        self.rejected("transition", task="build", status="REVIEW_REQUIRED")

    def test_stale_agent_loses_reservation_even_when_lease_has_time_left(self):
        self.enqueue(budget=3600)
        self.enqueue("other", target=LOCAL, budget=300)
        self.start(ttl=1800)
        self.now += 901
        self.send("heartbeat", LOCAL)
        self.send("claim", LOCAL, task="other", ttl=30)
        self.assertEqual(self.status(), "READY")
        self.send("heartbeat", CLOUD)
        self.rejected("renew", CLOUD, task="build", ttl=30)

    def test_reclaimed_task_rejects_delayed_messages_from_same_agent(self):
        self.enqueue(budget=300)
        self.start(ttl=10)
        old_token = self.state["tasks"]["build"]["lease"]["token"]
        self.now += 11
        self.send("claim", task="build", ttl=30)
        current_token = self.state["tasks"]["build"]["lease"]["token"]
        self.assertNotEqual(old_token, current_token)
        self.rejected("transition", task="build", status="IN_PROGRESS", lease=old_token)
        self.rejected("renew", task="build", ttl=20, lease=old_token)
        self.transition("IN_PROGRESS")

    def test_expired_local_testing_returns_to_local_queue(self):
        self.enqueue(budget=300)
        self.start()
        self.review()
        self.local_testing(ttl=5)
        self.now += 6
        self.send("heartbeat", LOCAL)
        self.assertEqual(self.status(), "LOCAL_TEST_REQUIRED")
        self.rejected("transition", LOCAL, task="build", status="VALIDATED", **self.evidence())
        self.send("claim", LOCAL, task="build", ttl=30)
        self.transition("VALIDATED", LOCAL, **self.evidence())

    def test_overlapping_resources_conflict_but_sibling_paths_can_run(self):
        self.enqueue(resources=["services/api"], budget=300)
        self.enqueue("ancestor", resources=["services"], budget=300)
        self.enqueue("child", resources=["services/api/schema"], budget=300)
        self.enqueue("sibling", resources=["services/api2"], budget=300)
        self.start()
        for task in ("ancestor", "child"):
            with self.subTest(task=task):
                self.rejected("claim", task=task, ttl=30)
        self.send("claim", task="sibling", ttl=30)

    def test_dependency_can_only_be_claimed_after_predecessor_is_done(self):
        self.enqueue(kind="verification", require_local=False, budget=300)
        self.enqueue("dependent", depends=["build"], resources=[], budget=300)
        self.rejected("claim", task="dependent", ttl=30)
        self.start()
        self.review()
        self.transition("VALIDATED", **self.evidence())
        self.rejected("claim", task="dependent", ttl=30)
        self.transition("DONE")
        self.send("claim", task="dependent", ttl=30)

    def test_retry_limit_blocks_task_and_frees_its_locks(self):
        self.enqueue(budget=300, max_attempts=1)
        self.enqueue("other", budget=300)
        self.start(ttl=10)
        self.now += 11
        self.send("heartbeat", CLOUD)
        self.assertEqual(self.status(), "BLOCKED")
        self.rejected("claim", task="build", ttl=10)
        self.send("claim", task="other", ttl=10)

    def test_execution_budget_covers_claim_and_renewal(self):
        self.enqueue(budget=20)
        self.rejected("claim", task="build", ttl=21)
        self.start(ttl=10)
        self.now += 5
        self.rejected("renew", task="build", ttl=11)
        self.send("renew", task="build", ttl=10)
        self.now += 15
        self.send("heartbeat", CLOUD)
        self.assertEqual(self.status(), "BLOCKED")
        self.rejected("claim", task="build", ttl=1)

    def test_fix_must_be_revalidated_against_its_own_sha(self):
        self.enqueue(budget=600)
        self.start()
        self.review()
        self.local_testing()
        self.transition("FIX_REQUIRED", LOCAL, evidence_sha=SHA, summary="Не прошёл тест сборки")
        self.start()
        self.review(new_sha=NEXT_SHA)
        self.assertEqual(self.state["tasks"]["build"]["sha"], NEXT_SHA)
        self.local_testing()
        self.rejected("transition", LOCAL, task="build", status="VALIDATED", **self.evidence(SHA))
        self.transition("VALIDATED", LOCAL, **self.evidence(NEXT_SHA))
        self.rejected("transition", task="build", status="MERGED", evidence_sha=SHA,
                      merge_sha=NEXT_SHA, result="https://github.com/ZeroFantom/MysticEgo/pull/42")

    def test_required_local_acceptance_cannot_be_bypassed(self):
        self.enqueue(require_local=True, budget=300)
        self.start()
        self.review()
        self.rejected("transition", task="build", status="VALIDATED", **self.evidence())
        self.rejected("transition", LOCAL, task="build", status="LOCAL_TEST_REQUIRED")
        self.local_testing()
        self.rejected("transition", LOCAL, task="build", status="VALIDATED", evidence_sha=SHA)

    def test_candidate_must_have_exact_commit_and_unique_id(self):
        for bad_sha in ("", "abc", "g" * 40, "a" * 41, "main", None):
            with self.subTest(sha=bad_sha), self.assertRaises(ValueError):
                self.enqueue(sha=bad_sha)
        self.enqueue()
        with self.assertRaises(ValueError):
            self.enqueue()
        with self.assertRaises(ValueError):
            self.enqueue("dependent", depends=["unknown-task"])

    def test_rejected_transition_is_atomic_even_during_expiry(self):
        self.enqueue(budget=60)
        self.start(ttl=10)
        self.now += 11
        self.rejected("transition", task="build", status="MERGED", **self.evidence())
        self.send("heartbeat", CLOUD)
        self.assertEqual(self.status(), "READY")


if __name__ == "__main__":
    unittest.main()

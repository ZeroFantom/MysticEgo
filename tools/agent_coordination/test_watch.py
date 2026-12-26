import unittest

from state import CLOUD, LOCAL, apply, initial_state
from watch import available


class WatchTests(unittest.TestCase):
    def test_local_waits_for_resources_and_receives_only_metadata(self):
        state = initial_state()
        for actor in [CLOUD, LOCAL]:
            state = apply(state, dict(op="register", actor=actor, capabilities=[]), 10)
        for key in ["a", "b"]:
            state = apply(state, dict(op="enqueue", actor=CLOUD, task=key, sha="a"*40, target=LOCAL,
                                      resources=[key], context="Private execution instructions"), 10)
        offers = available(state, LOCAL, 11)
        self.assertEqual(["a", "b"], [row["task"] for row in offers])
        self.assertNotIn("context", offers[0])
        state = apply(state, dict(op="claim", task="a", actor=LOCAL, ttl=20), 11)
        self.assertEqual([], available(state, LOCAL, 12))
        self.assertEqual(offers, available(state, LOCAL, 31))
        self.assertEqual("ASSIGNED", state["tasks"]["a"]["status"])

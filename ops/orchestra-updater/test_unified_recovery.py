import importlib.util
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec=importlib.util.spec_from_file_location("unified_updater",Path(__file__).with_name("update-orchestra.py"))
updater=importlib.util.module_from_spec(spec)
spec.loader.exec_module(updater)

class UnifiedRecoveryTests(unittest.TestCase):
    def test_only_local_installer_failure_permits_escalation(self):
        self.assertTrue(updater.permits_reinstall({"state":"degraded","reason":"CalledProcessError"}))
        for state in ({},{"state":"unavailable","reason":"trusted-package-incomplete"},{"state":"degraded","reason":"connection-failed"},{"state":"waiting","reason":"TimeoutExpired"}):
            self.assertFalse(updater.permits_reinstall(state))
    def test_history_bounded_and_duplicate_observations_coalesced(self):
        with tempfile.TemporaryDirectory() as tmp,patch.object(updater,"STATE",Path(tmp)):
            for i in range(130):
                updater.maintenance_event("recovery","repair", "v1.0.0",str(i))
            updater.maintenance_event("recovery","repair","v1.0.0","129")
            import json
            events=json.loads((Path(tmp)/"maintenance-events.json").read_text())
            self.assertEqual(len(events),120)
            self.assertEqual(events[0]["operation"],"10")
            self.assertEqual(events[-1]["operation"],"129")

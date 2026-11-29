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
        self.assertTrue(updater.permits_reinstall({"state":"degraded","reason":"local-service-validation-failed"}))
        for state in ({},{"state":"unavailable","reason":"trusted-package-incomplete"},{"state":"degraded","reason":"connection-failed"},{"state":"waiting","reason":"TimeoutExpired"},{"state":"degraded","reason":"TimeoutExpired"},{"state":"degraded","reason":"CalledProcessError"}):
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

    def test_verification_timeout_does_not_reinstall(self):
        with tempfile.TemporaryDirectory() as tmp,patch.object(updater,"STATE",Path(tmp)),patch.object(updater,"report_fresh",return_value=False),patch.object(updater,"versions",return_value=("v1.0.0",None)),patch.object(updater.time,"time",return_value=1000):
            updater.verify_pending_recovery({"phase":"verification-pending","verifyAfter":1,"operationId":"a"*32})
            import json
            self.assertEqual(json.loads((Path(tmp)/"recovery-run.json").read_text())["phase"],"failed")

    def test_fresh_components_complete_without_reinstall(self):
        import json
        from datetime import datetime,timezone
        with tempfile.TemporaryDirectory() as tmp:
            path=Path(tmp)/"status.json"
            path.write_text(json.dumps({"components":[{"name":n,"state":"available","checkedAt":datetime.now(timezone.utc).isoformat()} for n in ("orchestra","docker","lmstudio","voice","postgres-service")]}))
            with patch.object(updater,"STATE",Path(tmp)),patch.object(updater,"MAINTENANCE_STATUS",path),patch.object(updater,"versions",return_value=("v1.0.0",None)):
                updater.verify_pending_recovery({"phase":"verification-pending","verifyAfter":path.stat().st_mtime-1,"operationId":"a"*32})
                self.assertEqual(json.loads((Path(tmp)/"recovery-run.json").read_text())["phase"],"success")

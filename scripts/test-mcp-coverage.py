import importlib.util
import pathlib
import unittest

SPEC = importlib.util.spec_from_file_location("mcp_coverage", pathlib.Path(__file__).with_name("mcp-coverage.py"))
coverage = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(coverage)

class CoverageTest(unittest.TestCase):
    def test_inventory_preserves_dynamic_and_parameterless_declarations(self):
        rows = coverage.scan_file("services/Api.Test/Controller.cs", '''
[Route("api/test")]
[HttpGet]
[HttpPost("operation")]
app.MapPost("/api/" + action, handler);
app.MapHub<Demo>("/hub");
''')
        self.assertEqual(len([r for r in rows if r["kind"] == "http-attribute"]), 2)
        self.assertEqual(len([r for r in rows if r["kind"] == "http-map"]), 2)
        self.assertEqual(len(set(r["id"] for r in rows)), len(rows))
        self.assertTrue(all("sourceSha256" in r and "source" not in r for r in rows))

    def test_inventory_includes_mcp_descriptor_initializers(self):
        rows = coverage.scan_file("services/Api.Test/Controller.cs", '''
var descriptor = new McpToolDescriptor { Name = "capacity.reserve_plan" };
var constructed = new McpToolDescriptor() { Name = "capacity.status" };
''')
        self.assertEqual([row["kind"] for row in rows], ["mcp-declaration", "mcp-declaration"])

    def test_grouped_http_attributes_do_not_renumber_existing_reviews(self):
        rows = coverage.scan_file("services/Test.cs", '[Authorize,HttpPost("ticket")]\n[HttpGet]\n[Authorize, HttpDelete]')
        self.assertEqual([row["kind"] for row in rows].count("http-grouped-attribute"), 2)
        self.assertIn("services/Test.cs:http-attribute:1", [row["id"] for row in rows])
        self.assertIn("long-poll-reconnect", coverage.evaluate(rows, {})["missingSurfaces"])

    def test_js_and_native_candidates(self):
        rows = coverage.scan_file("desktop/main.cjs", '''
ipcMain.handle("test", handler);
mcp.registerTool("test", schema, handler);
app.post("/mcp", handler);
''')
        self.assertEqual({r["kind"] for r in rows}, {"desktop-ipc", "mcp-js", "http-js"})
        self.assertTrue(coverage.scan_file("mobile/App.java", "@JavascriptInterface"))

    def test_new_and_changed_source_blocks(self):
        rows = coverage.scan_file("services/C.cs", '[HttpGet("a")]')
        r = rows[0]
        review = {k: "fixture" for k in ("operationId", "owner", "scope", "rationale",
                                          "contractTest", "negativeTest", "acceptanceEvidence")}
        review.update(classification="mcp-read", sourceSha256=r["sourceSha256"])
        policy = {"reviews": {r["id"]: review}}
        self.assertEqual(coverage.evaluate(rows, policy)["reviewedCount"], 1)
        changed = coverage.scan_file("services/C.cs", '[HttpGet("b")]\n[HttpPost("c")]')
        report = coverage.evaluate(changed, policy)
        self.assertEqual(report["reviewedCount"], 0)
        self.assertIn("unclassified-or-changed-source", report["blockers"])
        self.assertFalse(report["stableReady"])

    def test_missing_and_unverified_evidence_never_pass(self):
        report = coverage.evaluate([], {"reviews": {}})
        self.assertIn("empty-source-inventory", report["blockers"])
        self.assertIn("runtime-evidence-verifier-not-implemented", report["blockers"])
        self.assertFalse(report["stableReady"])
        self.assertIn("windows-flaui", report["missingSurfaces"])
        self.assertIn("finance", report["missingDomains"])

if __name__ == "__main__":
    unittest.main()

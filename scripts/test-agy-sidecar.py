"""Offline integration tests for AGY-backed jobs. No credentials or network needed."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "sidecar"))
import translator as tr


class AgyTests(unittest.TestCase):
    def test_jobs(self):
        calls = []

        def reply(args, **opts):
            self.assertIn("--sandbox", args)
            self.assertNotIn("--dangerously-skip-permissions", args)
            self.assertNotIn("PAPERSTUDIO_SIDECAR_TOKEN", opts["env"])
            model = args[args.index("--model") + 1]
            calls.append(model)
            self.assertIn("example", json.loads(opts["input"])["message"]["content"])
            result = {"status": "SUCCESS", "response": "[[0]] 译文" if model == "pdf-high" else "# 模拟结果"}
            return subprocess.CompletedProcess(args, 0, json.dumps({"event": "result", "result": result}), "")

        with tempfile.TemporaryDirectory() as tmp, patch.dict(tr.os.environ, {"AGY_CLI_PATH": sys.executable}), \
                patch.object(tr.subprocess, "run", side_effect=reply):
            pdf = str(Path(tmp) / "example.pdf")
            with tr.pymupdf.open() as doc:
                doc.new_page().insert_text((72, 72), "An example of a technical paper written for researchers.")
                doc.save(pdf)
            config = {"summaryProvider": "agy", "summaryModel": "summary-medium",
                      "mdTranslationProvider": "agy", "mdTranslationModel": "md-low",
                      "agyOverlayModel": "pdf-high", "agyApprovalMode": "full-access"}
            manager = tr.TranslationManager()
            for engine, run in [("llm-summary", manager._run_summary_job), ("llm-markdown", manager._run_md_job)]:
                job = tr.TranslationJob(engine, pdf, "full", engine, "agy")
                run(job, tmp, config)
                self.assertEqual(job.status, "completed", job.message)
                self.assertIn("模拟结果", job.md_content)
            job = tr.TranslationJob("test", pdf, "full", "agy-overlay", "agy")
            manager._run_llm_overlay(job, Path(tmp), config)
            self.assertEqual(job.status, "completed")
            with tr.pymupdf.open(job.dual_path) as doc:
                self.assertEqual(len(doc), 2)
            self.assertEqual(calls, ["summary-medium", "md-low", "pdf-high"])

    def test_error(self):
        output = json.dumps({"event": "result", "result": {"status": "ERROR", "error": "quota", "response": "partial"}})
        with patch.dict(tr.os.environ, {"AGY_CLI_PATH": sys.executable}), \
                patch.object(tr.subprocess, "run", return_value=subprocess.CompletedProcess([], 1, output, "")):
            with self.assertRaisesRegex(RuntimeError, "quota"):
                tr.call_agy_text("test")


if __name__ == "__main__":
    unittest.main()

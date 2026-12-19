import json
import os
from pathlib import Path
import unittest
from unittest.mock import Mock, patch

from scripts.rehearse_verifier_health import API, RELEASE, rehearse

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / ".github/verifier-releases" / (RELEASE + ".json")


class Rehearsal(unittest.TestCase):
    def setUp(self):
        self.release = json.loads(MANIFEST.read_text())
        self.helper = Mock(spec=["validate_release", "diagnose_component"])
        self.helper.validate_release.return_value = self.release
        self.worker = Path("/fixture/worker")

    @patch.dict(os.environ, {}, clear=True)
    def test_slots_select_exact_signer_and_only_public_result_fields(self):
        for slot, component in zip(("runner", "signer-one", "signer-two"),
                ["runner", *["signer:" + a for a in self.release["signers"]]]):
            expected = {"release_id": self.release["release_id"], "healthy": True, "component": component}
            self.helper.diagnose_component.return_value = {**expected, "ignored": "private fixture"}
            self.assertEqual(rehearse(slot, MANIFEST, self.worker, self.helper), expected)
            self.helper.diagnose_component.assert_called_with(self.worker, self.release, component, API)

    def test_credential_or_release_mismatch_fails_before_diagnostic(self):
        for env in ({"REGRESSION_CHECKPOINT_TOKEN": "fixture"}, {"REGRESSION_VERIFIER_PRIVATE_KEY": "fixture"}):
            with patch.dict(os.environ, env, clear=True), self.assertRaises(ValueError):
                rehearse("runner", MANIFEST, self.worker, self.helper)
        self.release["source_revision"] = "0" * 40
        with self.assertRaises(ValueError):
            rehearse("signer-one", MANIFEST, self.worker, self.helper)
        self.helper.diagnose_component.assert_not_called()

    @patch.dict(os.environ, {}, clear=True)
    def test_rejects_unhealthy_or_mismatched_result(self):
        ok = {"release_id": self.release["release_id"], "healthy": True, "component": "runner"}
        for diff in ({"healthy": False}, {"component": "different"}, {"release_id": "wrong"}):
            self.helper.diagnose_component.return_value = {**ok, **diff}
            with self.assertRaises(ValueError):
                rehearse("runner", MANIFEST, self.worker, self.helper)

    def test_workflow_has_only_manual_entry_and_no_payment_or_checkpoint_step(self):
        import yaml
        wf = yaml.load((ROOT / ".github/workflows/verifier-health-rehearsal.yml").read_text(), Loader=yaml.BaseLoader)
        self.assertEqual(set(wf["on"]), {"workflow_dispatch"})
        self.assertEqual(wf["permissions"], {"contents": "read"})
        self.assertEqual(set(wf["jobs"]), {"runner", "signer"})
        self.assertNotIn("secrets", str(wf["jobs"]["runner"]))
        slots = wf["jobs"]["signer"]["strategy"]["matrix"]["include"]
        for item, name in zip(slots, ("one", "two"), strict=True):
            self.assertEqual(item, {"slot": "signer-"+name, "environment": "legacy-verifier-"+name,
                "key": "REGRESSION_VERIFIER_"+name.upper()+"_PRIVATE_KEY"})
        self.assertNotIn("CHECKPOINT", str(wf))
        for job in wf["jobs"].values():
            self.assertIn("github.ref_protected", job["if"])
            self.assertIn("refs/heads/main", job["if"])
            self.assertEqual(len(job["steps"]), 3)
            self.assertEqual(job["steps"][1]["uses"], "./.github/actions/prepare-verifier-health")
            self.assertIn("scripts/rehearse_verifier_health.py", job["steps"][2]["run"])

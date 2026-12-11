"""Run one previously verified component's synthetic diagnostic, without posting a checkpoint."""
import json
import os
from pathlib import Path
import sys

RELEASE = "d3d8ae14b77c31aa6fed0af0f83492664a3d6e82b3bbf13387f8ef0f8580cddb"
SOURCE = "021d2fdb105b4eda323f52fe5f66b89a85d87011"
API = "https://api.agentizable.ai"


def rehearse(slot, manifest, worker, reviewed):
    if slot not in ("runner", "signer-one", "signer-two"):
        raise ValueError("unknown component")
    release = reviewed.validate_release(json.loads(manifest.read_text()))
    if release["release_id"] != "sha256:" + RELEASE or release["source_revision"] != SOURCE:
        raise ValueError("unexpected release")
    if "REGRESSION_CHECKPOINT_TOKEN" in os.environ:
        raise ValueError("rehearsal does not accept a checkpoint credential")
    if slot == "runner" and "REGRESSION_VERIFIER_PRIVATE_KEY" in os.environ:
        raise ValueError("runner must be key-free")
    component = "runner" if slot == "runner" else "signer:" + release["signers"][("signer-one", "signer-two").index(slot)]
    # diagnose_component rechecks the worker binary digest before reading the slot key.
    result = reviewed.diagnose_component(worker, release, component, API)
    if (result.get("healthy") is not True or result.get("release_id") != release["release_id"]
            or result.get("component") != component):
        raise ValueError("component rehearsal did not pass")
    # Only these three allowlisted public values enter workflow logs.
    return {"release_id": release["release_id"], "component": component, "healthy": True}


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[1]
    sys.path.insert(0, str(root / "reviewed-source/scripts"))
    import verifier_release as reviewed
    manifest = root / ".github/verifier-releases" / (RELEASE + ".json")
    worker = Path(os.environ["RUNNER_TEMP"]) / "rehearsal/worker"
    if len(sys.argv) != 2:
        raise SystemExit("one component is required")
    print(json.dumps(rehearse(sys.argv[1], manifest, worker, reviewed), sort_keys=True))

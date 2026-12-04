#!/usr/bin/env python3
"""Collect redacted recent runtime diagnostics for Beta3 Render workers."""

from __future__ import annotations

import argparse
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import urllib.parse
from typing import Any

import render_deploy_recovery as render


def diagnostic_targets() -> tuple[str, list[dict[str, Any]]]:
    inventory = json.loads(render.PUBLIC_RUNTIME_INVENTORY_PATH.read_text(encoding="utf-8"))
    services = inventory["services"]
    api, = [s for s in services if s.get("health_url") == "https://api.agentizable.ai/health"]
    readers = [s for s in services if s["type"] == "background_worker" and (
        "open-competition" in s["name"] or s.get("dockerfile") in {
            "./Dockerfile.recovery-indexers", "./Dockerfile.competition-recovery-reader"
        }
    )]
    return render.validate_owner_id(inventory["workspace_id"]), [api, *readers]


def collect(
    client: render.RenderClient,
    *,
    now: datetime,
) -> dict[str, Any]:
    end = now.astimezone(timezone.utc)
    start = end - timedelta(hours=1)
    services = []
    owner_id, targets = diagnostic_targets()
    for target in targets:
        service_id = target["id"]
        try:
            service = client._read_with_retry(f"/services/{service_id}")
        except render.RenderHttpError as error:
            if error.status != 404:
                raise
            services.append({"name": target["name"], "service_id": service_id, "status": "not_found"})
            continue
        if (service.get("id"), service.get("ownerId"), service.get("name"), service.get("type")) != (
            service_id, owner_id, target["name"], target["type"]
        ):
            raise render.RecoveryError(f"Unexpected Render identity for {target['name']}")
        parameters: dict[str, object] = {
            "ownerId": owner_id,
            "resource": [service_id],
            "type": ["app"],
            "direction": "backward",
            "startTime": start.isoformat().replace("+00:00", "Z"),
            "endTime": end.isoformat().replace("+00:00", "Z"),
            "limit": "100",
        }
        query = urllib.parse.urlencode(parameters, doseq=True)
        summary = render.summarize_build_logs(client._read_with_retry(f"/logs?{query}"))
        services.append(
            {
                "name": target["name"],
                "status": service.get("suspended"),
                "service_id": service_id,
                "runtime_logs": summary,
            }
        )
    return {
        "schema_version": "agent-bounties/open-competition-v2-beta3-render-diagnostic-v1",
        "observed_at": end.isoformat().replace("+00:00", "Z"),
        "services": services,
        "read_only": True,
        "secrets_redacted": True,
        "evidence_boundary": (
            "Runtime diagnostics can explain readiness failures. They cannot prove "
            "funding, qualification, settlement, payout, or refund."
        ),
    }


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    client = render.RenderClient(os.environ.get("RENDER_API_KEY", ""))
    result = collect(client, now=datetime.now(timezone.utc))
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(result, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

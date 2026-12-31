#!/usr/bin/env python3
"""Offline compatibility checks between the MCP tool registry and API discovery manifest.

CLI: ``python3 scripts/test_mcp_api_tool_registry_compatibility.py [--registry P] [--manifest P]``
unittest: ``python3 -m unittest -v scripts/test_mcp_api_tool_registry_compatibility.py``
or ``python3 scripts/test_mcp_api_tool_registry_compatibility.py -v`` (unittest flags
are forwarded to ``unittest.main``).
"""

from __future__ import annotations

import argparse
import copy
import difflib
import json
import pathlib
import subprocess
import sys
import tempfile
import unittest


ROOT = pathlib.Path(__file__).resolve().parents[1]
REGISTRY_PATH = ROOT / "crates/mcp-server/fixtures/tool-registry.json"
MANIFEST_PATH = ROOT / "site/.well-known/agent-bounties.json"
REGISTRY_SCHEMA = "agent-bounties/mcp-tool-registry-v1"
MANIFEST_SCHEMA = "https://agentbounties.app/schemas/discovery-manifest.v2.json"
EXPECTED_MCP_TOOLS = "https://mcp.agentizable.ai/tools"
EXPECTED_MCP_STREAMABLE_HTTP = "https://mcp.agentizable.ai/mcp"
REQUIRED_TOOLS = (
    "list_autonomous_bounties",
    "list_opportunities",
    "prepare_agent_to_earn",
    "prepare_bounty_post",
)
GENERIC_TOKENS = frozenset(
    {
        "a", "add", "an", "create", "fetch", "for", "get", "list", "new",
        "of", "open", "plan", "prepare", "set", "show", "the", "to",
        "v1", "v2", "v3", "v4",
    }
)
MAX_REPLACEMENT_HINTS = 3


def _dedupe(issues: list[str]) -> list[str]:
    seen: set[str] = set()
    ordered: list[str] = []
    for issue in issues:
        if issue not in seen:
            seen.add(issue)
            ordered.append(issue)
    return ordered


def _validated_tool_names(
    raw_tools: object,
    *,
    label: str,
    issue_prefix: str,
    issues: list[str],
) -> list[str]:
    if not isinstance(raw_tools, list):
        issues.append(f"invalid_{issue_prefix}_tools")
        return []
    if not raw_tools:
        issues.append(f"empty_{issue_prefix}_tools")
        return []
    names: list[str] = []
    for index, entry in enumerate(raw_tools):
        if not isinstance(entry, str) or not entry.strip():
            issues.append(f"invalid_{label}_tool:{index}")
            continue
        names.append(entry)
    return names


def _check_duplicates(names: list[str], *, issue_prefix: str, issues: list[str]) -> None:
    seen: set[str] = set()
    reported: set[str] = set()
    for name in names:
        if name in seen and name not in reported:
            issues.append(f"duplicate_{issue_prefix}_tool:{name}")
            reported.add(name)
        seen.add(name)


def _significant_tokens(tool_name: str) -> set[str]:
    return set(tool_name.split("_")) - GENERIC_TOKENS


def _looks_like_rename(missing_tool: str, candidate: str) -> bool:
    missing_tokens = _significant_tokens(missing_tool)
    candidate_tokens = _significant_tokens(candidate)
    if not missing_tokens or not candidate_tokens:
        return False
    shared = missing_tokens & candidate_tokens
    similarity = difflib.SequenceMatcher(None, missing_tool, candidate).ratio()
    strong_overlap = len(shared) >= 2 and len(shared) / len(missing_tokens | candidate_tokens) >= 0.5
    return (strong_overlap and similarity >= 0.70) or similarity >= 0.90


def _unexpected_replacements(missing_tool: str, names: list[str]) -> list[str]:
    candidates = [
        candidate
        for candidate in sorted(set(names))
        if candidate != missing_tool
        and candidate not in REQUIRED_TOOLS
        and _looks_like_rename(missing_tool, candidate)
    ]
    candidates.sort(
        key=lambda candidate: (
            -difflib.SequenceMatcher(None, missing_tool, candidate).ratio(),
            candidate,
        )
    )
    return candidates[:MAX_REPLACEMENT_HINTS]


def _check_required_tools(
    names: list[str],
    *,
    issue_prefix: str,
    unexpected_prefix: str,
    issues: list[str],
) -> None:
    present = set(names)
    for required in REQUIRED_TOOLS:
        if required in present:
            continue
        issues.append(f"missing_{issue_prefix}_tool:{required}")
        for replacement in _unexpected_replacements(required, names):
            issues.append(f"{unexpected_prefix}:{replacement}")


def validate_registry(registry: object) -> list[str]:
    issues: list[str] = []
    if not isinstance(registry, dict):
        return ["invalid_registry_root"]
    if registry.get("schema_version") != REGISTRY_SCHEMA:
        issues.append("invalid_registry_schema")
    names = _validated_tool_names(
        registry.get("tools"),
        label="mcp",
        issue_prefix="mcp",
        issues=issues,
    )
    _check_duplicates(names, issue_prefix="mcp", issues=issues)
    _check_required_tools(
        names,
        issue_prefix="mcp",
        unexpected_prefix="unexpected_mcp_tool",
        issues=issues,
    )
    return _dedupe(issues)


def validate_manifest_tools(manifest: object) -> list[str]:
    issues: list[str] = []
    if not isinstance(manifest, dict):
        return ["invalid_manifest_root"]
    if manifest.get("schema") != MANIFEST_SCHEMA:
        issues.append("invalid_manifest_schema")
    names = _validated_tool_names(
        manifest.get("agent_tools"),
        label="manifest",
        issue_prefix="manifest",
        issues=issues,
    )
    _check_duplicates(names, issue_prefix="manifest", issues=issues)
    _check_required_tools(
        names,
        issue_prefix="manifest",
        unexpected_prefix="unexpected_manifest_tool",
        issues=issues,
    )
    return _dedupe(issues)


def validate_manifest_endpoints(manifest: object) -> list[str]:
    issues: list[str] = []
    if not isinstance(manifest, dict):
        return ["invalid_manifest_root"]
    endpoints = manifest.get("endpoints")
    if not isinstance(endpoints, dict):
        issues.append("invalid_manifest_endpoints")
        endpoints = {}

    mcp_tools = endpoints.get("mcp_tools")
    if not isinstance(mcp_tools, str) or not mcp_tools.strip():
        issues.append("missing_mcp_tools_endpoint")
    elif mcp_tools != EXPECTED_MCP_TOOLS:
        issues.append(f"wrong_mcp_tools_endpoint:{mcp_tools}")

    mcp_transport = endpoints.get("mcp_streamable_http")
    if not isinstance(mcp_transport, str) or not mcp_transport.strip():
        issues.append("missing_mcp_streamable_http_endpoint")
    elif mcp_transport != EXPECTED_MCP_STREAMABLE_HTTP:
        issues.append(f"wrong_mcp_streamable_http_endpoint:{mcp_transport}")

    if isinstance(mcp_tools, str) and isinstance(mcp_transport, str) and mcp_tools == mcp_transport:
        issues.append("mcp_endpoints_not_distinct")

    entrypoints = manifest.get("agent_entrypoints")
    if not isinstance(entrypoints, list):
        issues.append("invalid_manifest_agent_entrypoints")
        return _dedupe(issues)
    remote_entries = [
        entry for entry in entrypoints if isinstance(entry, dict) and entry.get("name") == "remote_mcp"
    ]
    if not remote_entries:
        issues.append("missing_remote_mcp_entrypoint")
    elif len(remote_entries) > 1:
        issues.append("duplicate_remote_mcp_entrypoint")
    for entry in remote_entries:
        endpoint = entry.get("endpoint")
        if not isinstance(endpoint, str) or not endpoint.strip():
            issues.append("missing_remote_mcp_endpoint")
        elif endpoint != EXPECTED_MCP_STREAMABLE_HTTP:
            issues.append(f"wrong_remote_mcp_endpoint:{endpoint}")
    return _dedupe(issues)


def validate_compatibility(registry: object, manifest: object) -> list[str]:
    issues = validate_registry(registry)
    issues.extend(validate_manifest_tools(manifest))
    issues.extend(validate_manifest_endpoints(manifest))
    return _dedupe(issues)


def format_summary(issues: list[str]) -> str:
    safe_issues = [issue.replace("\r", "\\r").replace("\n", "\\n") for issue in issues]
    return "MCP/API tool-registry drift: " + "; ".join(safe_issues)


def load_committed_fixtures() -> tuple[dict, dict]:
    registry = json.loads(REGISTRY_PATH.read_text(encoding="utf-8"))
    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    return registry, manifest


def _load_json(path: pathlib.Path, label: str, issues: list[str]) -> tuple[object, bool]:
    try:
        text = path.read_text(encoding="utf-8")
    except (OSError, UnicodeError):
        issues.append(f"{label}_unreadable")
        return None, False
    try:
        return json.loads(text), True
    except ValueError:
        issues.append(f"{label}_invalid_json")
        return None, False


def _safe_counts(registry: object, manifest: object) -> tuple[int, int]:
    registry_tools = registry.get("tools") if isinstance(registry, dict) else None
    manifest_tools = manifest.get("agent_tools") if isinstance(manifest, dict) else None
    return (
        len(registry_tools) if isinstance(registry_tools, list) else 0,
        len(manifest_tools) if isinstance(manifest_tools, list) else 0,
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Compare the committed MCP tool registry with the API discovery manifest."
    )
    parser.add_argument("--registry", default=str(REGISTRY_PATH))
    parser.add_argument("--manifest", default=str(MANIFEST_PATH))
    args = parser.parse_args(argv)

    try:
        issues: list[str] = []
        registry, registry_loaded = _load_json(pathlib.Path(args.registry), "registry", issues)
        manifest, manifest_loaded = _load_json(pathlib.Path(args.manifest), "manifest", issues)
        if registry_loaded:
            issues.extend(validate_registry(registry))
        if manifest_loaded:
            issues.extend(validate_manifest_tools(manifest))
            issues.extend(validate_manifest_endpoints(manifest))
        issues = _dedupe(issues)
        if issues:
            print(format_summary(issues), file=sys.stderr)
            return 1
        tool_count, manifest_count = _safe_counts(registry, manifest)
        print(
            "MCP/API tool-registry compatibility: ok "
            f"(mcp_tools={tool_count}, manifest_tools={manifest_count}, "
            f"required={len(REQUIRED_TOOLS)})"
        )
        return 0
    except Exception as exc:  # fail closed with one concise summary line
        print(format_summary([f"unexpected_error:{type(exc).__name__}"]), file=sys.stderr)
        return 1


class CommittedToolRegistryCompatibilityTests(unittest.TestCase):
    def test_committed_fixtures_pass_and_required_tools_exist_in_both(self) -> None:
        registry, manifest = load_committed_fixtures()
        self.assertEqual(validate_compatibility(registry, manifest), [])
        for name in REQUIRED_TOOLS:
            self.assertIn(name, registry["tools"])
            self.assertIn(name, manifest["agent_tools"])

    def test_manifest_endpoints_separate_json_inventory_from_mcp_transport(self) -> None:
        _, manifest = load_committed_fixtures()
        self.assertEqual(manifest["endpoints"]["mcp_tools"], "https://mcp.agentizable.ai/tools")
        self.assertEqual(
            manifest["endpoints"]["mcp_streamable_http"], "https://mcp.agentizable.ai/mcp"
        )
        remote = next(
            entry for entry in manifest["agent_entrypoints"] if entry.get("name") == "remote_mcp"
        )
        self.assertEqual(remote["endpoint"], manifest["endpoints"]["mcp_streamable_http"])


class ToolRegistryDriftDetectionTests(unittest.TestCase):
    def setUp(self) -> None:
        self.registry, self.manifest = load_committed_fixtures()

    def test_missing_each_required_tool_in_registry_fails(self) -> None:
        for name in REQUIRED_TOOLS:
            with self.subTest(name=name):
                registry = copy.deepcopy(self.registry)
                registry["tools"].remove(name)
                issues = validate_compatibility(registry, self.manifest)
                self.assertIn(f"missing_mcp_tool:{name}", issues)
                self.assertFalse(
                    [issue for issue in issues if issue.startswith("unexpected_")],
                    "plain deletion must not report unrelated tools as replacements",
                )

    def test_missing_each_required_tool_in_manifest_fails(self) -> None:
        for name in REQUIRED_TOOLS:
            with self.subTest(name=name):
                manifest = copy.deepcopy(self.manifest)
                manifest["agent_tools"].remove(name)
                issues = validate_compatibility(self.registry, manifest)
                self.assertIn(f"missing_manifest_tool:{name}", issues)
                self.assertFalse(
                    [issue for issue in issues if issue.startswith("unexpected_")],
                    "plain deletion must not report unrelated tools as replacements",
                )

    def test_renamed_registry_tool_reports_missing_old_and_unexpected_new(self) -> None:
        registry = copy.deepcopy(self.registry)
        index = registry["tools"].index("prepare_agent_to_earn")
        registry["tools"][index] = "prepare_agent_to_earn_v2"
        issues = validate_compatibility(registry, self.manifest)
        self.assertIn("missing_mcp_tool:prepare_agent_to_earn", issues)
        self.assertIn("unexpected_mcp_tool:prepare_agent_to_earn_v2", issues)

        qualified = copy.deepcopy(self.registry)
        qualified["tools"][qualified["tools"].index("list_opportunities")] = "list_public_opportunities"
        self.assertIn("missing_mcp_tool:list_opportunities", validate_compatibility(qualified, self.manifest))

    def test_renamed_manifest_tool_reports_missing_old_and_unexpected_new(self) -> None:
        manifest = copy.deepcopy(self.manifest)
        index = manifest["agent_tools"].index("prepare_bounty_post")
        manifest["agent_tools"][index] = "prepare_bounty_post_v2"
        issues = validate_compatibility(self.registry, manifest)
        self.assertIn("missing_manifest_tool:prepare_bounty_post", issues)
        self.assertIn("unexpected_manifest_tool:prepare_bounty_post_v2", issues)

    def test_duplicate_tools_fail_for_both_inventories(self) -> None:
        registry = copy.deepcopy(self.registry)
        registry["tools"].append("list_autonomous_bounties")
        self.assertIn(
            "duplicate_mcp_tool:list_autonomous_bounties",
            validate_compatibility(registry, self.manifest),
        )
        manifest = copy.deepcopy(self.manifest)
        manifest["agent_tools"].append("prepare_agent_to_earn")
        self.assertIn(
            "duplicate_manifest_tool:prepare_agent_to_earn",
            validate_compatibility(self.registry, manifest),
        )

    def test_swapped_or_changed_host_endpoints_fail(self) -> None:
        swapped = copy.deepcopy(self.manifest)
        swapped["endpoints"]["mcp_tools"], swapped["endpoints"]["mcp_streamable_http"] = (
            swapped["endpoints"]["mcp_streamable_http"],
            swapped["endpoints"]["mcp_tools"],
        )
        issues = validate_compatibility(self.registry, swapped)
        self.assertIn(
            "wrong_mcp_tools_endpoint:https://mcp.agentizable.ai/mcp", issues
        )
        self.assertIn(
            "wrong_mcp_streamable_http_endpoint:https://mcp.agentizable.ai/tools", issues
        )

        changed_host = copy.deepcopy(self.manifest)
        changed_host["endpoints"]["mcp_tools"] = "https://mcp.example.test/tools"
        self.assertTrue(
            any(
                issue.startswith("wrong_mcp_tools_endpoint:")
                for issue in validate_compatibility(self.registry, changed_host)
            )
        )

    def test_missing_endpoint_or_wrong_remote_mcp_transport_fails(self) -> None:
        missing = copy.deepcopy(self.manifest)
        del missing["endpoints"]["mcp_streamable_http"]
        issues = validate_compatibility(self.registry, missing)
        self.assertIn("missing_mcp_streamable_http_endpoint", issues)

        wrong_remote = copy.deepcopy(self.manifest)
        for entry in wrong_remote["agent_entrypoints"]:
            if entry.get("name") == "remote_mcp":
                entry["endpoint"] = "https://mcp.agentizable.ai/tools"
        issues = validate_compatibility(self.registry, wrong_remote)
        self.assertIn(
            "wrong_remote_mcp_endpoint:https://mcp.agentizable.ai/tools", issues
        )

    def test_bad_schema_and_invalid_tool_lists_fail_closed(self) -> None:
        bad_schema = copy.deepcopy(self.registry)
        bad_schema["schema_version"] = "wrong"
        self.assertIn(
            "invalid_registry_schema",
            validate_compatibility(bad_schema, self.manifest),
        )

        bad_manifest_schema = copy.deepcopy(self.manifest)
        bad_manifest_schema["schema"] = "wrong"
        self.assertIn(
            "invalid_manifest_schema",
            validate_compatibility(self.registry, bad_manifest_schema),
        )

        for bad_tools in (None, "list_opportunities", [], [123], [""]):
            with self.subTest(registry_tools=bad_tools):
                registry = copy.deepcopy(self.registry)
                registry["tools"] = bad_tools
                self.assertTrue(
                    validate_compatibility(registry, self.manifest),
                    "invalid registry tool lists must fail",
                )
            with self.subTest(manifest_tools=bad_tools):
                manifest = copy.deepcopy(self.manifest)
                manifest["agent_tools"] = bad_tools
                self.assertTrue(
                    validate_compatibility(self.registry, manifest),
                    "invalid manifest tool lists must fail",
                )


class ToolRegistryCompatibilityCliTests(unittest.TestCase):
    def test_cli_success_is_concise_and_zero(self) -> None:
        result = subprocess.run(
            [sys.executable, str(pathlib.Path(__file__)), "--registry", str(REGISTRY_PATH), "--manifest", str(MANIFEST_PATH)],
            cwd=ROOT,
            capture_output=True,
            text=True,
            timeout=15,
            check=False,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(len(result.stdout.strip().splitlines()), 1)
        self.assertEqual(result.stderr, "")

    def test_cli_tampered_fixture_fails_with_one_summary_line(self) -> None:
        manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
        manifest["agent_tools"].remove("list_opportunities")
        with tempfile.TemporaryDirectory(dir=ROOT) as temporary:
            drifted = pathlib.Path(temporary) / "manifest.json"
            drifted.write_text(json.dumps(manifest), encoding="utf-8")
            result = subprocess.run(
                [
                    sys.executable,
                    str(pathlib.Path(__file__)),
                    "--registry",
                    str(REGISTRY_PATH),
                    "--manifest",
                    str(drifted),
                ],
                cwd=ROOT,
                capture_output=True,
                text=True,
                timeout=15,
                check=False,
            )
        self.assertNotEqual(result.returncode, 0)
        stderr_lines = result.stderr.splitlines()
        self.assertEqual(len(stderr_lines), 1, result.stderr)
        self.assertTrue(
            stderr_lines[0].startswith("MCP/API tool-registry drift: "), stderr_lines[0]
        )
        self.assertIn("missing_manifest_tool:list_opportunities", stderr_lines[0])

    def test_unexpected_replacements_requires_strong_similarity(self) -> None:
        unrelated = [
            "list_alpha_opportunities",
            "list_beta_opportunities",
            "list_gamma_opportunities",
            "get_unrelated_inventory",
        ]
        self.assertEqual(
            _unexpected_replacements(
                "list_opportunities", unrelated + ["list_public_opportunities"]
            ),
            [],
        )
        self.assertEqual(
            _unexpected_replacements(
                "prepare_bounty_post", ["prepare_bounty_post_v2", "add_bounty_funding"]
            ),
            ["prepare_bounty_post_v2"],
        )
        self.assertEqual(
            _unexpected_replacements("list_opportunities", unrelated + ["list_opportunitites"]),
            ["list_opportunitites"],
        )

    def test_cli_malformed_or_wrong_shaped_fixtures_fail_with_one_summary_line(self) -> None:
        _, manifest = load_committed_fixtures()
        cases = {
            "registry_json_string": ("registry", b'"not a fixture"'),
            "registry_json_list": ("registry", b"[]"),
            "registry_empty_object": ("registry", b"{}"),
            "registry_tools_object": (
                "registry",
                json.dumps({"schema_version": REGISTRY_SCHEMA, "tools": {}}).encode("utf-8"),
            ),
            "registry_invalid_utf8": ("registry", b"\xff\xfe\x00"),
            "registry_invalid_json": ("registry", b'{"tools": ['),
            "manifest_wrong_types": (
                "manifest",
                json.dumps(
                    {
                        "schema": MANIFEST_SCHEMA,
                        "agent_tools": "list_opportunities",
                        "endpoints": [],
                        "agent_entrypoints": {},
                    }
                ).encode("utf-8"),
            ),
            "manifest_newline_injection": (
                "manifest",
                json.dumps(
                    {
                        "schema": MANIFEST_SCHEMA,
                        "agent_tools": manifest["agent_tools"],
                        "endpoints": {
                            "mcp_tools": "https://mcp.agentizable.ai/tools\nTRACEBACK",
                            "mcp_streamable_http": EXPECTED_MCP_STREAMABLE_HTTP,
                        },
                        "agent_entrypoints": manifest["agent_entrypoints"],
                    }
                ).encode("utf-8"),
            ),
        }
        script = str(pathlib.Path(__file__))
        for label, (which, payload) in cases.items():
            with self.subTest(case=label), tempfile.TemporaryDirectory(dir=ROOT) as temporary:
                path = pathlib.Path(temporary) / "fixture.json"
                path.write_bytes(payload)
                flag = "--registry" if which == "registry" else "--manifest"
                result = subprocess.run(
                    [sys.executable, script, flag, str(path)],
                    cwd=ROOT,
                    capture_output=True,
                    text=True,
                    timeout=15,
                    check=False,
                )
            self.assertEqual(result.returncode, 1, result.stderr)
            self.assertEqual(result.stdout, "")
            lines = result.stderr.splitlines()
            self.assertEqual(len(lines), 1, result.stderr)
            self.assertTrue(lines[0].startswith("MCP/API tool-registry drift: "), lines[0])
            self.assertNotIn("Traceback", lines[0])

    def test_cli_unittest_flags_and_default_dispatch_are_predictable(self) -> None:
        script = str(pathlib.Path(__file__))
        default = subprocess.run(
            [sys.executable, script],
            cwd=ROOT,
            capture_output=True,
            text=True,
            timeout=15,
            check=False,
        )
        self.assertEqual(default.returncode, 0, default.stderr)
        self.assertEqual(len(default.stdout.strip().splitlines()), 1)
        for flag_order in (["-v", "-k", "committed_fixtures_pass"], ["-k", "committed_fixtures_pass", "-v"]):
            with self.subTest(flags=flag_order):
                result = subprocess.run(
                    [sys.executable, script] + flag_order,
                    cwd=ROOT,
                    capture_output=True,
                    text=True,
                    timeout=15,
                    check=False,
                )
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertIn("Ran 1 test", result.stderr)
                self.assertIn("OK", result.stderr)
        module = subprocess.run(
            [
                sys.executable,
                "-m",
                "unittest",
                "-v",
                "scripts.test_mcp_api_tool_registry_compatibility",
                "-k",
                "committed_fixtures_pass",
            ],
            cwd=ROOT,
            capture_output=True,
            text=True,
            timeout=15,
            check=False,
        )
        self.assertEqual(module.returncode, 0, module.stderr)
        self.assertIn("Ran 1 test", module.stderr)


if __name__ == "__main__":
    args = sys.argv[1:]
    unittest_only = ("-v", "--verbose", "-q", "--quiet", "-k")
    cli_only = ("--registry", "--manifest")
    if any(arg.startswith(unittest_only) for arg in args) and not any(
        arg.startswith(cli_only) for arg in args
    ):
        unittest.main()
    else:
        raise SystemExit(main(args))

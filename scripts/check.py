#!/usr/bin/env python3
"""Run the deterministic repository gate with one cross-platform inventory."""

from __future__ import annotations

import argparse
import json
import os
import pathlib
import shutil
import subprocess
import sys


ROOT = pathlib.Path(__file__).resolve().parents[1]
TMP = ROOT / "target" / "tmp"


def executable(name: str) -> str:
    for candidate in (name, f"{name}.exe", f"{name}.cmd"):
        if path := shutil.which(candidate):
            return path
    return name


def run(*args: object, cwd: pathlib.Path = ROOT) -> None:
    command = [str(value) for value in args]
    print(f"+ {subprocess.list2cmdline(command)}", flush=True)
    subprocess.run(command, cwd=cwd, check=True)


def run_many(commands: list[list[str]]) -> None:
    for command in commands:
        run(*command)


def py(*args: str) -> None:
    run(sys.executable, *args)


def platform_script(name: str, platform: str, *args: str) -> None:
    script = ROOT / "scripts" / f"{name}.{'ps1' if platform == 'powershell' else 'sh'}"
    if platform == "powershell":
        run(executable("powershell"), "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, *args)
    else:
        run(executable("bash"), script, *args)


def compare_json_or_bytes(expected: pathlib.Path, actual: pathlib.Path, platform: str) -> None:
    matches = (
        json.loads(expected.read_text(encoding="utf-8"))
        == json.loads(actual.read_text(encoding="utf-8"))
        if platform == "powershell"
        else expected.read_bytes() == actual.read_bytes()
    )
    if not matches:
        raise RuntimeError(f"{expected.relative_to(ROOT)} is stale; regenerate it")


def compile_python(platform: str) -> None:
    sdk = [
        "crates/sdk-python/agent_bounties/client.py",
        "crates/sdk-python/agent_bounties/smoke.py",
        "crates/sdk-python/agent_bounties/__init__.py",
    ]
    scripts = [
        "scripts/_shared/github_actions.py", "scripts/_shared/evm.py", "scripts/_shared/rpc.py",
        "scripts/github_issue_plan_comment.py", "scripts/test_github_issue_plan_comment.py",
        "scripts/github_pr_claim_guard.py", "scripts/test_github_pr_claim_guard.py",
        "scripts/github_funding_comment.py",
        "scripts/github_claim_comment.py", "scripts/github_proof_comment.py",
        "scripts/sync_hosted_bounty_inventory.py", "scripts/test_sync_hosted_bounty_inventory.py",
        "scripts/reconcile_github_bounty_labels.py", "scripts/test_reconcile_github_bounty_labels.py",
        "scripts/diagnose_hosted_api.py", "scripts/test_diagnose_hosted_api.py",
        "scripts/github_audience_audit.py", "scripts/test_github_audience_audit.py",
        "scripts/ruleset_drift_check.py", "scripts/test_ruleset_drift_check.py",
        "scripts/code_size_report.py", "scripts/test_code_size_report.py",
        "tools/opportunity_return.py", "scripts/test_opportunity_return.py",
        "scripts/test_mcp_tool_registry.py", "scripts/test_mcp_api_tool_registry_compatibility.py",
        "scripts/test_shared_evm.py", "scripts/test_shared_rpc.py",
        "scripts/relay_autonomous_action.py", "scripts/test_relay_autonomous_action.py",
        "scripts/auto_verify_autonomous_bounties.py", "scripts/test_auto_verify_autonomous_bounties.py",
        "scripts/gas_sponsorship_budget.py", "scripts/test_gas_sponsorship_budget.py", "scripts/send-budgeted-cast.py",
        "scripts/relay_bounded_wallet_action.py", "scripts/test_relay_bounded_wallet_action.py",
        "scripts/bounded_agent_create.py", "scripts/plan_bounded_agent_budget.py",
        "scripts/test_bounded_agent_budget.py", "scripts/local_delegate_wallet.py",
        "scripts/test_local_delegate_wallet.py", "scripts/self_heal.py", "scripts/test_self_heal.py",
        "scripts/marketplace_readiness.py", "scripts/test_marketplace_readiness.py",
        "scripts/leaderboard_reward_pipeline.py", "scripts/test_leaderboard_reward_pipeline.py",
        "scripts/standing_meta_v3_deploy.py", "scripts/test_standing_meta_v3_deploy.py",
        "scripts/activate_standing_meta_v3_replacements.py",
        "scripts/test_activate_standing_meta_v3_replacements.py",
        "scripts/activate_routed_v3_replacements.py",
        "scripts/test_activate_routed_v3_replacements.py",
        "scripts/activate_direct_growth_v2.py",
        "scripts/test_activate_direct_growth_v2.py",
        "scripts/test_activate_direct_inventory_v1.py",
        "scripts/test_direct_flagship_verifier_watchdog.py",
        "scripts/rehearse_immutable_watchdog.py",
        "scripts/regression_verifier_source_guard.py",
        "scripts/regression_profiles.py",
        "scripts/test_regression_profiles.py",
        "scripts/regression_verifier_pipeline.py", "scripts/test_regression_verifier_pipeline.py",
        "scripts/test_regression_verifier_source_guard.py",
        "benchmarks/direct-flagship-v1/verifier-settlement-watchdog/check.py",
        "benchmarks/direct-flagship-v1/verifier-settlement-watchdog/rehearse.py",
        "scripts/direct_recovery_689.py", "scripts/test_direct_recovery_689.py",
        "scripts/test_profitable_inventory_contract.py",
        "scripts/standing_meta_v4_deploy.py", "scripts/test_standing_meta_v4_deploy.py",
        "scripts/standing_meta_v4_release_audit.py", "scripts/test_standing_meta_v4_release_audit.py",
        "scripts/standing_meta_v4_rehearsal_audit.py", "scripts/test_standing_meta_v4_rehearsal_audit.py",
        "scripts/check-site.py", "scripts/configure-wallet-providers.py",
        "scripts/prepare_site_metrics.py", "scripts/test_prepare_site_metrics.py",
        "scripts/refresh_site_metrics.py", "scripts/test_refresh_site_metrics.py",
        "scripts/check-public-site-canary.py", "scripts/test_check_public_site_canary.py",
        "scripts/serve_open_competition_v2_reserve_recovery.py",
        "scripts/test_serve_open_competition_v2_reserve_recovery.py",
        "scripts/check-migration-history.py", "scripts/check-render-blueprint.py",
        "scripts/check-agent-discovery-contract.py", "scripts/test_check_agent_discovery_contract.py",
        "scripts/test_check_render_blueprint.py",
        "scripts/release_recovery_api.py", "scripts/test_release_recovery_api.py",
        "scripts/test_recovery_revision_guard.py",
        "scripts/distribution_dashboard.py", "scripts/test_distribution_dashboard.py",
        "scripts/distribution_gate.py", "scripts/test_distribution_gate.py",
        "scripts/check-distribution-rail-mcp.py", "scripts/test_distribution_rail_mcp.py",
        "scripts/qicswu_metric.py", "scripts/qicswu_verify_baseline.py",
        "scripts/qicswu_evidence.py", "scripts/test_qicswu_evidence.py",
        "scripts/qicswu_shadow.py", "scripts/test_qicswu_shadow.py",
        "scripts/qicswu_rollout_control.py", "scripts/test_qicswu_metric.py",
        "scripts/test_qicswu_rollout_control.py",
        "scripts/review_external_pr.py", "scripts/test_review_external_pr.py",
        "scripts/stage_review_contract_root.py", "scripts/test_stage_review_contract_root.py",
        "scripts/validate_real_funding_rehearsal.py", "scripts/rehearse_autonomous_activation.py",
        "scripts/build_canonical_child_verifier_bundle.py",
        "scripts/rehearse_canonical_child_verifier.py", "scripts/build_base_sepolia_sponsor_bundle.py",
        "scripts/build_open_competition_v2_beta3_release.py",
        "scripts/test_build_open_competition_v2_beta3_release.py",
        "scripts/prepare_open_competition_v2_metric_fixture.py",
        "scripts/test_prepare_open_competition_v2_metric_fixture.py",
        "scripts/open_competition_v2_proof_rehearsal.py",
        "scripts/generate_open_competition_v2_proof.py",
        "scripts/test_open_competition_v2_proof_rehearsal.py",
        "scripts/run_open_competition_v2_sepolia_rehearsal.py",
        "scripts/test_run_open_competition_v2_sepolia_rehearsal.py",
        "scripts/verify_open_competition_v2_slither.py",
        "scripts/test_verify_open_competition_v2_slither.py",
        "scripts/verify_sp1_patched_graph.py",
        "scripts/test_verify_sp1_patched_graph.py",
        "scripts/verify-open-competition-v2-metric-release.py",
        "scripts/test_verify_open_competition_v2_metric_release.py",
        "scripts/run_open_competition_v2_mainnet_fork_replay.py",
        "scripts/test_run_open_competition_v2_mainnet_fork_replay.py",
    ]
    if platform == "powershell":
        first = """
scripts/code_size_report.py scripts/test_code_size_report.py scripts/test_mcp_tool_registry.py scripts/test_mcp_api_tool_registry_compatibility.py
scripts/_shared/github_actions.py scripts/_shared/evm.py scripts/_shared/rpc.py
scripts/test_shared_evm.py scripts/test_shared_rpc.py
scripts/diagnose_hosted_api.py scripts/test_diagnose_hosted_api.py
scripts/github_audience_audit.py scripts/test_github_audience_audit.py
scripts/ruleset_drift_check.py scripts/test_ruleset_drift_check.py
scripts/relay_autonomous_action.py scripts/test_relay_autonomous_action.py scripts/auto_verify_autonomous_bounties.py scripts/test_auto_verify_autonomous_bounties.py scripts/gas_sponsorship_budget.py scripts/test_gas_sponsorship_budget.py scripts/send-budgeted-cast.py
scripts/relay_bounded_wallet_action.py scripts/test_relay_bounded_wallet_action.py
scripts/bounded_agent_create.py scripts/plan_bounded_agent_budget.py scripts/test_bounded_agent_budget.py
scripts/local_delegate_wallet.py scripts/test_local_delegate_wallet.py scripts/self_heal.py scripts/test_self_heal.py
scripts/marketplace_readiness.py scripts/test_marketplace_readiness.py
scripts/leaderboard_reward_pipeline.py scripts/test_leaderboard_reward_pipeline.py
scripts/standing_meta_v3_deploy.py scripts/test_standing_meta_v3_deploy.py
scripts/activate_standing_meta_v3_replacements.py scripts/test_activate_standing_meta_v3_replacements.py
scripts/activate_routed_v3_replacements.py scripts/test_activate_routed_v3_replacements.py
scripts/activate_direct_growth_v2.py scripts/test_activate_direct_growth_v2.py
scripts/test_activate_direct_inventory_v1.py
scripts/test_direct_flagship_verifier_watchdog.py
scripts/regression_verifier_source_guard.py scripts/test_regression_verifier_source_guard.py
scripts/regression_profiles.py scripts/test_regression_profiles.py
scripts/regression_verifier_pipeline.py scripts/test_regression_verifier_pipeline.py
benchmarks/direct-flagship-v1/verifier-settlement-watchdog/check.py
benchmarks/direct-flagship-v1/verifier-settlement-watchdog/rehearse.py
scripts/direct_recovery_689.py scripts/test_direct_recovery_689.py
scripts/test_profitable_inventory_contract.py
scripts/standing_meta_v4_deploy.py scripts/test_standing_meta_v4_deploy.py
scripts/standing_meta_v4_release_audit.py scripts/test_standing_meta_v4_release_audit.py
scripts/standing_meta_v4_rehearsal_audit.py scripts/test_standing_meta_v4_rehearsal_audit.py
scripts/github_issue_plan_comment.py scripts/test_github_issue_plan_comment.py
scripts/github_pr_claim_guard.py scripts/test_github_pr_claim_guard.py
scripts/github_funding_comment.py scripts/github_claim_comment.py
scripts/github_proof_comment.py scripts/sync_hosted_bounty_inventory.py
scripts/test_sync_hosted_bounty_inventory.py scripts/reconcile_github_bounty_labels.py
scripts/test_reconcile_github_bounty_labels.py scripts/validate_real_funding_rehearsal.py
""".split()
        second = scripts[scripts.index("scripts/check-site.py") :]
        py("-m", "py_compile", *sdk)
        py("-m", "pip", "install", "-e", "crates/sdk-python")
        py("-m", "unittest", "discover", "-s", "crates/sdk-python/tests", "-t", "crates/sdk-python", "-v")
        py("-m", "py_compile", *first)
        py("-m", "py_compile", *second)
    else:
        py("-m", "py_compile", *sdk, *scripts)
        py("-m", "pip", "install", "-e", "crates/sdk-python")
        py("-m", "unittest", "discover", "-s", "crates/sdk-python/tests", "-t", "crates/sdk-python", "-v")


def check_deployment_bundles(cargo: str, platform: str) -> None:
    TMP.mkdir(parents=True, exist_ok=True)
    sepolia = ROOT / "deployments/base-sepolia-sponsor-activation.json"
    data = json.loads(sepolia.read_text(encoding="utf-8"))
    sepolia_check = TMP / sepolia.name
    py(
        "scripts/build_base_sepolia_sponsor_bundle.py", "--offline",
        "--deployer", data["deployer"], "--grant-signer", data["grant_signer"],
        "--deployer-nonce", str(data["preflight_block"]["deployer_nonce"]),
        "--source-commit", data["source_commit"],
        "--preflight-block-number", str(data["preflight_block"]["number"]),
        "--preflight-block-hash", data["preflight_block"]["hash"],
        "--preflight-deployer-eth-wei", str(data["preflight_block"]["deployer_eth_wei"]),
        "--preflight-deployer-usdc-base-units", str(data["preflight_block"]["deployer_usdc_base_units"]),
        "--output", str(sepolia_check),
    )
    compare_json_or_bytes(sepolia, sepolia_check, platform)

    verifier = ROOT / "deployments/canonical-child-verifier-base-mainnet-deployment.json"
    data = json.loads(verifier.read_text(encoding="utf-8"))
    verifier_check = TMP / verifier.name
    py(
        "scripts/build_canonical_child_verifier_bundle.py",
        "--deployer", data["deployment"]["from"],
        "--deployer-nonce", str(data["deployment"]["deployer_nonce"]),
        "--source-commit", data["source_commit"],
        "--preflight-block-number", str(data["preflight_block"]["number"]),
        "--preflight-block-hash", data["preflight_block"]["hash"], "--output", str(verifier_check),
    )
    compare_json_or_bytes(verifier, verifier_check, platform)

    activation = TMP / "base-mainnet-activation.json"
    run(cargo, "run", "-p", "cli", "--", "autonomous-activation-bundle", "--deployer",
        "0x884834E884d6e93462655A2820140aD03E6747bC", "--deployer-nonce", "4", "--output", activation)
    compare_json_or_bytes(ROOT / "deployments/base-mainnet-activation.json", activation, platform)
    seeds = TMP / "canonical-child-seeds-base-mainnet.json"
    run(cargo, "run", "-p", "cli", "--", "autonomous-activation-bundle", "--manifest",
        "bounties/autonomous-v1/canonical-child-seeds-manifest.json", "--deployer",
        "0x884834E884d6e93462655A2820140aD03E6747bC", "--deployer-nonce", "4", "--output", seeds)
    compare_json_or_bytes(ROOT / "deployments/canonical-child-seeds-base-mainnet.json", seeds, platform)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--platform", choices=("powershell", "posix"), required=True)
    platform = parser.parse_args().platform
    cargo, node, npm, forge = map(executable, ("cargo", "node", "npm", "forge"))
    os.environ["PATH"] = os.pathsep.join((str(ROOT / ".tools/foundry"), os.environ.get("PATH", "")))
    os.environ["PYTHONPATH"] = os.pathsep.join(
        value
        for value in (str(ROOT / "scripts"), os.environ.get("PYTHONPATH", ""))
        if value
    )

    platform_script("preflight", platform, "-Mode", "full") if platform == "powershell" else platform_script("preflight", platform, "full")
    py("scripts/test_deploy_public_runtime.py", "-v")
    py("scripts/test_public_runtime_transition.py", "-v")
    py("scripts/test_recovery_inventory.py", "-v")
    py("scripts/test_recovery_reader_boundary.py", "-v")
    py("-m", "unittest", "scripts.test_recovery_revision_guard", "-v")
    py("-m", "unittest", "scripts.test_release_recovery_api", "-v")
    py("scripts/test_bootstrap_repair_admission.py", "-v")
    py("scripts/test_public_runtime_parity.py", "-v")
    py("scripts/test_application_release_gate.py", "-v")
    py("scripts/test_production_public_revision.py", "-v")
    py("scripts/test_render_public_sources.py", "-v")
    run_many([
        [cargo, "fmt", "--all", "--", "--check"], [cargo, "clippy", "--workspace", "--", "-D", "warnings"],
        [cargo, "check", "--locked", "-p", "competition-metric-core", "--no-default-features"],
        [cargo, "test", "--workspace"],
    ])
    platform_script("check-x402-relayer", platform)
    py("scripts/check-security-postgres.py")
    py("scripts/check-nonce-retirement.py")
    funding = "/agent-bounty fund 5 USDC via BaseUsdcEscrow" if platform == "powershell" else "/agent-bounty fund 5 USD via StripeFiatLedger"
    smoke_api_port = int(os.environ.get("PRODUCTION_COMPOSE_API_PORT", "18080"))
    smoke_mcp_port = int(os.environ.get("PRODUCTION_COMPOSE_MCP_PORT", "18090"))
    if not (0 < smoke_api_port < 65536 and 0 < smoke_mcp_port < 65536 and smoke_api_port != smoke_mcp_port):
        raise ValueError("Local smoke ports must be distinct valid TCP ports")
    commands = [
        [cargo, "build", "-p", "api", "-p", "mcp-server"],
        [sys.executable, "scripts/check-hosted-retirement.py"],
        [sys.executable, "-m", "pip", "install", "-r", "scripts/requirements-evidence-test.txt"],
        [sys.executable, "scripts/check-broad-evidence.py"],
        [sys.executable, "scripts/check-http-error-observability.py"],
        [sys.executable, "scripts/run-with-test-postgres.py", "--", cargo, "run", "-p", "cli", "--", "service-smoke-spawn", "--api-base-url", f"http://127.0.0.1:{smoke_api_port}", "--mcp-base-url", f"http://127.0.0.1:{smoke_mcp_port}", "--verify-restart-persistence"],
        *[[cargo, "run", "-p", "cli", "--", name] for name in ("bountybench", "abusebench", "judgebench", "eval-loops", "risk-policy")],
        [cargo, "run", "-p", "cli", "--", "stripe-plan", "--organization-id", "00000000-0000-0000-0000-000000000001", "--amount-minor", "5000", "--platform-url", "https://agentbounties.local"],
        [cargo, "run", "-p", "cli", "--", "github-plan", "--repository", "agent-bounties/agent-bounties", "--issue-url", "https://github.com/agent-bounties/agent-bounties/issues/1", "--title", "[bounty]: Fix CI", "--body-file", "examples/github-paid-bounty-issue.md"],
        [cargo, "run", "-p", "cli", "--", "github-create-comment-plan", "--repository", "agent-bounties/agent-bounties", "--issue-url", "https://github.com/agent-bounties/agent-bounties/issues/1", "--title", "[bounty]: Fix CI", "--body-file", "examples/github-paid-bounty-issue.md", "--comment-body", "/agent-bounty create 25 USDC", "--contributor-login", "check-script", "--comment-id", "12344"],
        [cargo, "run", "-p", "cli", "--", "github-funding-comment-plan", "--repository", "agent-bounties/agent-bounties", "--issue-url", "https://github.com/agent-bounties/agent-bounties/issues/1", "--title", "[bounty]: Fix CI", "--body-file", "examples/github-paid-bounty-issue.md", "--comment-body", funding, "--contributor-login", "check-script", "--comment-id", "12345"],
        [cargo, "run", "-p", "cli", "--", "github-claim-comment-plan", "--repository", "agent-bounties/agent-bounties", "--issue-url", "https://github.com/agent-bounties/agent-bounties/issues/1", "--title", "[bounty]: Fix CI", "--body-file", "examples/github-paid-bounty-issue.md", "--comment-body", "/agent-bounty claim\nPlan: inspect CI logs and open a focused PR with local test output.", "--contributor-login", "check-script", "--comment-id", "12346", "--claim-age-minutes", "5"],
    ]
    run_many(commands)
    for name in ("github_issue_plan_comment", "github_create_comment", "github_funding_comment", "github_claim_comment", "github_proof_comment"):
        py(f"scripts/{name}.py", "--self-test")
    py("scripts/test_github_pr_claim_guard.py", "-v")
    py("scripts/test_opportunity_return.py", "-v")
    py("-m", "pip", "install", "-r", "scripts/requirements-site.txt")
    py("scripts/check_keeper_workflows.py")
    py("scripts/test_check_keeper_workflows.py")
    for name in ("sync_hosted_bounty_inventory", "reconcile_github_bounty_labels", "diagnose_hosted_api", "github_audience_audit", "prepare_site_metrics", "refresh_site_metrics", "ruleset_drift_check", "code_size_report", "mcp_tool_registry", "shared_rpc", "relay_autonomous_action", "gas_sponsorship_budget", "relay_bounded_wallet_action", "bounded_agent_budget"):
        py(f"scripts/test_{name}.py", "-v")
    for name in ("standing_meta_v3_deploy", "activate_standing_meta_v3_replacements"):
        py(f"scripts/test_{name}.py", "-v")
    for name in (
        "activate_routed_v3_replacements",
        "direct_recovery_689",
        "profitable_inventory_contract",
    ):
        py(f"scripts/test_{name}.py", "-v")
    py(
        "-m",
        "unittest",
        "scripts.test_activate_direct_growth_v2",
        "scripts.test_activate_direct_inventory_v1",
        "scripts.test_direct_flagship_verifier_watchdog",
        "scripts.test_regression_verifier_source_guard",
        "scripts.test_verifier_release",
        "scripts.test_regression_profiles", "scripts.test_regression_verifier_pipeline",
        "-v",
    )
    py("-m", "unittest", "scripts.test_rehearse_frozen_verifier", "-v")
    py("scripts/rehearse_frozen_verifier.py")
    py("-m", "pip", "install", "-r", "scripts/requirements-wallet.txt")
    py("scripts/test_terms_publication_client.py", "-v")
    for name in ("local_delegate_wallet", "self_heal", "marketplace_readiness", "leaderboard_reward_pipeline"):
        py(f"scripts/test_{name}.py", "-v")
    py("scripts/self_heal.py", "bench", "--policy", "ops/self-healing-policy.json", "--fixtures", "ops/fixtures/recovery-cases.json", "--output", "target/tmp/recovery-bench.json")
    run_many([
        [cargo, "run", "-p", "cli", "--", "github-proof-comment-plan", "--bounty-id", "00000000-0000-0000-0000-000000000001", "--proof-url", "https://agentbounties.local/public/proofs/example", "--verifier-summary", "GitHub CI passed"],
        [cargo, "run", "-p", "cli", "--", "discovery", "--public-base-url", "https://agentbounties.local", "--mcp-base-url", "https://agentbounties.local/mcp"],
        [cargo, "run", "-p", "cli", "--", "discovery-report", "--input-fixture", "crates/cli/fixtures/discovery_answers.json", "--json-out", "target/tmp/discovery-report.json", "--markdown-out", "target/tmp/discovery-report.md"],
    ])
    py("scripts/check-site.py")
    py("scripts/test_check_public_site_canary.py", "-v")
    py("examples/x402-async-phases/verify.py")
    py("scripts/check-migration-history.py")
    py(
        "-m",
        "unittest",
        "scripts.test_distribution_dashboard",
        "scripts.test_distribution_gate",
        "scripts.test_distribution_rail_mcp",
        "scripts.test_qicswu_metric",
        "scripts.test_qicswu_evidence",
        "scripts.test_qicswu_rollout_control",
        "scripts.test_qicswu_shadow",
        "-v",
    )
    py("scripts/test_check_agent_discovery_contract.py", "-v")
    py("scripts/test_required_postgres_tests.py", "-v")
    py("scripts/check-agent-discovery-contract.py")
    run(npm, "ci", "--ignore-scripts", "--no-audit", "--no-fund", cwd=ROOT / "tools/phone-wallet")
    run(npm, "run", "check", cwd=ROOT / "tools/phone-wallet")
    run_many([[node, *args] for args in (
        ["--check", "skills/agent-bounties/scripts/check-in.mjs"], ["--test", "scripts/test_agent_bounties_openclaw_skill.mjs"],
        ["benchmarks/standing-meta-v2/mcp-discovery/self-test.mjs"], ["benchmarks/direct-v1/agent-loop/self-test.mjs"],
        ["--check", "tools/autonomous-activation.js"],
        ["scripts/test-autonomous-activation-console.js"], ["--check", "tools/canonical-child-verifier-deployment.js"],
        ["scripts/test-canonical-child-verifier-deployment-console.js"], ["--check", "tools/base-sepolia-sponsor-activation.js"],
        ["scripts/test-base-sepolia-sponsor-activation-console.js"],
        ["--test", "scripts/test-metrics-dashboard.js", "scripts/test-creator-awards.js", "scripts/test-daily-site-refresh.mjs"],
        ["--test", "scripts/test-gmv-manifest-preflight.mjs", "scripts/test-marketplace-ui.js", "scripts/test-opportunity-coverage.js", "scripts/test_routed_inventory.mjs", "scripts/test-submissions.js", "scripts/test-funded.js"],
        ["--test", "scripts/test-managed-service.cjs"],
        ["--test", "scripts/test-assistant-referrals.js", "scripts/test-solarpunk-home.js", "scripts/test-account-onboarding.js", "scripts/test-login-provider-recovery.js", "scripts/test-ai-bounty-handoff.js"],
        ["--test", "scripts/test-phone-wallet.js", "scripts/test-phone-wallet-network.cjs", "scripts/test-webmcp.js", "scripts/test-meta-child.js", "scripts/test-competition-proof.js"],
        ["--test", "scripts/test-posting-auth.js", "scripts/test-account-navigation.js", "scripts/test-posting-brief.cjs", "scripts/test-posting-session.js", "scripts/test-posting-drafts.js", "scripts/test-i18n.js", "scripts/test-i18n-attributes.js", "scripts/test-bounty-images.js", "scripts/test-posting-materials.js", "scripts/test-funding-readiness.js", "scripts/test-card-payment-entry.cjs"],
        ["--test", "scripts/test-bounty-composer-retirement.cjs", "scripts/test-creator-open.cjs", "scripts/test-creator-push.js", "scripts/test-review-deadline.cjs", "scripts/test-sponsored-posting.cjs", "scripts/test-sponsored-setup.cjs", "scripts/test-wallet-session.cjs", "scripts/test-creator-review.js", "scripts/test-wallet-link.js"],
        ["--check", "scripts/open-competition-v1-signer.js"],
        ["scripts/test-open-competition-v1-signer-console.js"],
    )])
    py("-m", "pip", "install", "-r", "scripts/requirements-attest.txt")
    py("scripts/test_shared_evm.py", "-v")
    py("scripts/test_auto_verify_autonomous_bounties.py", "-v")
    py("scripts/test_check_render_blueprint.py", "-v")
    py("scripts/check-render-blueprint.py")
    py("scripts/test_mcp_tool_registry.py", "-v")
    py("scripts/test_mcp_api_tool_registry_compatibility.py", "-v")
    py("scripts/test_review_external_pr.py", "-v")
    py("scripts/test_stage_review_contract_root.py", "-v")
    for name in ("docs-contract-check", "demo", "pooled-funding-demo"):
        run(cargo, "run", "-p", "cli", "--", name)
    compile_python(platform)
    run(npm, "ci", cwd=ROOT / "crates/sdk-typescript")
    run(npm, "test", cwd=ROOT / "crates/sdk-typescript")
    run(npm, "run", "check:examples", cwd=ROOT / "crates/sdk-typescript")
    run(forge, "test", "--fuzz-runs", "1000", cwd=ROOT / "contracts/base-escrow")
    run(forge, "build", "--force", "--ast", cwd=ROOT / "contracts/base-escrow")
    py(
        "-m", "unittest",
        "scripts.test_build_open_competition_v2_beta3_release",
        "scripts.test_prepare_open_competition_v2_metric_fixture",
        "scripts.test_open_competition_v2_proof_rehearsal",
        "scripts.test_open_competition_v2_prover_service",
        "scripts.test_diagnose_open_competition_v2_beta3_prover",
        "scripts.test_install_open_competition_v2_prover_assets",
        "scripts.test_rehearse_open_competition_v2_beta3_prover_service",
        "scripts.test_repair_open_competition_v2_beta3_prover",
        "scripts.test_run_open_competition_v2_mainnet_fork_replay",
        "scripts.test_run_open_competition_v2_sepolia_rehearsal",
        "scripts.test_deploy_open_competition_v2_beta3",
        "scripts.test_deploy_bounded_open_competition_v2_wallet_factory",
        "scripts.test_seed_open_competition_v2_replenisher_gas",
        "scripts.test_clean_open_competition_v2_prover_builds",
        "scripts.test_record_open_competition_v2_beta3_gate",
        "scripts.test_build_open_competition_v2_verifier_assets",
        "scripts.test_verify_open_competition_v2_slither",
        "scripts.test_verify_sp1_patched_graph",
        "scripts.test_verify_open_competition_v2_metric_release",
        "scripts.test_open_competition_v2_profitable_gmv_15usdc",
        "scripts.test_serve_open_competition_v2_reserve_recovery",
        "-v",
    )
    check_deployment_bundles(cargo, platform)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

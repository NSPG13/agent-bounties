import json
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent

PRERELEASE_FIXTURE = [
    {"tag_name": "cli-v9.9.9", "draft": True, "prerelease": False},
    {"tag_name": "cli-v1.1.0-beta", "draft": False, "prerelease": True},
    {"tag_name": "v2.0.0", "draft": False, "prerelease": False},
    {"tag_name": "cli-v1.0.0", "draft": False, "prerelease": False},
]


class CliInstallerContractTest(unittest.TestCase):
    def test_release_workflow_covers_windows_linux_macos_and_scoped_permissions(self) -> None:
        workflow = (ROOT / ".github" / "workflows" / "cli-release.yml").read_text(encoding="utf-8")
        self.assertIn("windows-latest", workflow)
        self.assertIn("ubuntu-latest", workflow)
        self.assertIn("macos-latest", workflow)
        self.assertIn("target_name: windows-x86_64", workflow)
        self.assertIn("target_name: linux-x86_64", workflow)
        self.assertIn("target_name: macos-aarch64", workflow)
        self.assertIn("agent-bounties-${{ matrix.target_name }}.zip", workflow)
        self.assertIn("agent-bounties-${{ matrix.target_name }}.tar.gz", workflow)
        self.assertIn("SHA256SUMS.txt", workflow)
        self.assertIn("permissions:\n  contents: read", workflow)
        self.assertIn("github.repository == 'NSPG13/agent-bounties'", workflow)
        self.assertIn("GH_REPO: ${{ github.repository }}", workflow)
        self.assertIn('--repo "$GH_REPO"', workflow)
        self.assertNotIn("--clobber", workflow)
        self.assertIn("already points to $existing_sha", workflow)
        self.assertIn("--latest=false", workflow)
        self.assertIn("--verify-tag", workflow)
        self.assertIn('if [[ "$tag_code" == "404" ]]', workflow)
        self.assertIn('if [[ "$tag_code" != "200" ]]', workflow)
        self.assertIn('elif [[ "$rel_code" != "404" ]]', workflow)
        self.assertNotIn("2>/dev/null", workflow)

    def test_windows_powershell_installer_verifies_sha256_and_pins_repo(self) -> None:
        ps1 = (ROOT / "site" / "install.ps1").read_text(encoding="utf-8")
        self.assertIn("NSPG13/agent-bounties", ps1)
        self.assertIn("agent-bounties-windows-x86_64.zip", ps1)
        self.assertIn("Get-FileHash", ps1)
        self.assertIn("SHA256SUMS.txt", ps1)
        self.assertIn("Tls12", ps1)
        self.assertIn("agent-bounties.exe", ps1)
        self.assertIn("api.github.com/repos/$Repo/releases", ps1)
        self.assertNotIn("/releases/latest/download", ps1)
        self.assertIn("https://agentizable.ai/agent-bounties.ps1", ps1)
        self.assertIn("Install-PowerShellFallback", ps1)

    def test_windows_powershell_workspace_cli_pins_origin_and_disables_redirects(self) -> None:
        cli_ps1 = (ROOT / "site" / "agent-bounties.ps1").read_text(encoding="utf-8")
        self.assertIn("https://agentizable.ai/workspace/mcp", cli_ps1)
        self.assertIn("https://agentizable.ai/workspace/v1/collaboration/join", cli_ps1)
        self.assertIn("AllowAutoRedirect = $false", cli_ps1)
        self.assertIn("Tls12", cli_ps1)
        self.assertIn("AGENTIZABLE_WORKSPACE_TOKEN_FILE", cli_ps1)
        self.assertIn("AGENTIZABLE_WORKSPACE_LINK", cli_ps1)
        self.assertIn("--until-update", cli_ps1)

    def test_posix_installer_verifies_sha256_and_pins_https(self) -> None:
        sh = (ROOT / "site" / "install.sh").read_text(encoding="utf-8")
        self.assertIn("NSPG13/agent-bounties", sh)
        self.assertIn("agent-bounties-linux-x86_64.tar.gz", sh)
        self.assertIn("agent-bounties-macos-aarch64.tar.gz", sh)
        self.assertIn("--proto '=https' --tlsv1.2", sh)
        self.assertIn("SHA256SUMS.txt", sh)
        self.assertIn("api.github.com/repos/${REPO}/releases", sh)
        self.assertNotIn("/releases/latest/download", sh)
        self.assertNotIn("grep -oE", sh)
        self.assertIn("Set AGENT_BOUNTIES_VERSION=cli-vX.Y.Z explicitly", sh)

    def test_prerelease_fixture_selects_stable_cli_release_only(self) -> None:
        sh = (ROOT / "site" / "install.sh").read_text(encoding="utf-8")
        py_match = re.search(r"python3 -c '([^']+)'", sh)
        self.assertIsNotNone(py_match)
        proc = subprocess.run(
            [sys.executable, "-c", py_match.group(1)],
            input=json.dumps(PRERELEASE_FIXTURE),
            text=True,
            capture_output=True,
            check=True,
        )
        self.assertEqual(proc.stdout.strip(), "cli-v1.0.0")

        node = shutil.which("node")
        if node:
            node_match = re.search(r"node -e '([^']+)'", sh)
            self.assertIsNotNone(node_match)
            node_proc = subprocess.run(
                [node, "-e", node_match.group(1)],
                input=json.dumps(PRERELEASE_FIXTURE),
                text=True,
                capture_output=True,
                check=True,
            )
            self.assertEqual(node_proc.stdout.strip(), "cli-v1.0.0")

    def test_posix_installer_fails_closed_without_json_parser(self) -> None:
        sh_bin = shutil.which("sh")
        if not sh_bin or sys.platform == "win32":
            # Still verify fail-closed else branch structure on Windows hosts.
            sh = (ROOT / "site" / "install.sh").read_text(encoding="utf-8")
            else_block = sh.split("elif command -v node", 1)[1].split("\n  fi", 1)[0]
            self.assertIn("\n  else\n", else_block)
            self.assertIn("exit 1", else_block)
            return

        with tempfile.TemporaryDirectory() as tmp:
            fake_bin = pathlib.Path(tmp) / "bin"
            fake_bin.mkdir()
            for tool in ("uname", "mktemp", "rm", "grep", "awk"):
                src = shutil.which(tool)
                if src:
                    (fake_bin / tool).symlink_to(src)
            curl_stub = fake_bin / "curl"
            curl_stub.write_text(
                f"#!/bin/sh\nprintf '%s' '{json.dumps(PRERELEASE_FIXTURE)}'\n",
                encoding="utf-8",
            )
            curl_stub.chmod(0o755)
            proc = subprocess.run(
                [sh_bin, str(ROOT / "site" / "install.sh")],
                env={"PATH": str(fake_bin), "HOME": tmp},
                text=True,
                capture_output=True,
                check=False,
            )
            self.assertNotEqual(proc.returncode, 0)
            self.assertIn("AGENT_BOUNTIES_VERSION", proc.stderr)

    def test_simulated_tag_lookup_failure_fails_closed_in_publish_guard(self) -> None:
        workflow = (ROOT / ".github" / "workflows" / "cli-release.yml").read_text(encoding="utf-8")
        # Extract the publish guard logic from cli-release.yml and verify a simulated 500
        # on tag lookup exits non-zero before invoking gh release create.
        guard_start = workflow.index('rel_code="$(api_get')
        guard_end = workflow.index('gh release create "$TAG"', guard_start)
        guard_block = workflow[guard_start:guard_end]
        bash_bin = shutil.which("bash")
        if not bash_bin or sys.platform == "win32":
            self.assertIn('if [[ "$tag_code" != "200" ]]', guard_block)
            self.assertIn("failing closed", guard_block)
            return

        script = (
            "set -euo pipefail\n"
            'GH_REPO="NSPG13/agent-bounties"\n'
            'TAG="cli-v0.1.0"\n'
            'TARGET_SHA="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"\n'
            "api_get() {\n"
            '  if [[ "$1" == *"/releases/tags/"* ]]; then echo 404; else echo 500; fi\n'
            "}\n"
            + guard_block
            + "echo SHOULD_NOT_REACH\n"
        )
        proc = subprocess.run([bash_bin, "-c", script], text=True, capture_output=True, check=False)
        self.assertNotEqual(proc.returncode, 0)
        self.assertNotIn("SHOULD_NOT_REACH", proc.stdout)
        self.assertIn("HTTP 500", proc.stderr)

    def test_setup_rust_guards_empty_arrays_for_macos_bash_3_2(self) -> None:
        action = (ROOT / ".github" / "actions" / "setup-rust" / "action.yml").read_text(encoding="utf-8")
        self.assertIn('${components[@]+"${components[@]}"}', action)
        self.assertIn('${component_args[@]+"${component_args[@]}"}', action)

    def test_docs_reference_prebuilt_installers_without_git_or_cargo(self) -> None:
        skill = (ROOT / "skills" / "agent-bounties" / "SKILL.md").read_text(encoding="utf-8")
        guide = (ROOT / "docs" / "interaction-guide.md").read_text(encoding="utf-8")
        self.assertIn("https://agentizable.ai/install.ps1", skill)
        self.assertIn("https://agentizable.ai/install.sh", skill)
        self.assertIn("https://agentizable.ai/install.ps1", guide)
        self.assertIn("https://agentizable.ai/install.sh", guide)


if __name__ == "__main__":
    unittest.main()

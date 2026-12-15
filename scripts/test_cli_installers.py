import pathlib
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent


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
        self.assertIn('elif [[ "$tag_code" != "404" ]]', workflow)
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

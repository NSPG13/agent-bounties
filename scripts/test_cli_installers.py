import hashlib
import json
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent


def find_powershell() -> str:
    candidates = ("pwsh", "powershell.exe", "powershell") if sys.platform == "win32" else ("pwsh",)
    for name in candidates:
        found = shutil.which(name)
        if found:
            return found
    raise RuntimeError("No PowerShell binary found (expected pwsh or powershell.exe)")


def run_powershell(script: str, env_overrides: dict[str, str] | None = None) -> subprocess.CompletedProcess[str]:
    ps = find_powershell()
    env = dict(**{k: v for k, v in __import__("os").environ.items()})
    if env_overrides:
        env.update(env_overrides)
    with tempfile.NamedTemporaryFile("w", suffix=".ps1", delete=False, encoding="utf-8") as handle:
        handle.write(script)
        script_path = handle.name
    try:
        args = [ps, "-NoProfile", "-NonInteractive"]
        if pathlib.Path(ps).name.lower().startswith("powershell"):
            args.extend(["-ExecutionPolicy", "Bypass"])
        args.extend(["-File", script_path])
        return subprocess.run(args, text=True, capture_output=True, env=env, check=False)
    finally:
        pathlib.Path(script_path).unlink(missing_ok=True)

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
        self.assertIn("Restore-InstallBackup", ps1)

        cli_bytes = (ROOT / "site" / "agent-bounties.ps1").read_bytes()
        self.assertNotIn(b"\r\n", cli_bytes, "site/agent-bounties.ps1 must use LF line endings for deterministic SHA-256")
        expected_hash = hashlib.sha256(cli_bytes).hexdigest()
        pin_match = re.search(r"\$PsCliSha256\s*=\s*'([0-9a-fA-F]{64})'", ps1)
        self.assertIsNotNone(pin_match, "site/install.ps1 must pin $PsCliSha256")
        self.assertEqual(pin_match.group(1).lower(), expected_hash)

    def test_windows_powershell_workspace_cli_pins_origin_and_disables_redirects(self) -> None:
        cli_ps1 = (ROOT / "site" / "agent-bounties.ps1").read_text(encoding="utf-8")
        self.assertIn("https://agentizable.ai/workspace/mcp", cli_ps1)
        self.assertIn("https://agentizable.ai/workspace/v1/collaboration/join", cli_ps1)
        self.assertIn("AllowAutoRedirect = $false", cli_ps1)
        self.assertIn("Tls12", cli_ps1)
        self.assertIn("AGENTIZABLE_WORKSPACE_TOKEN_FILE", cli_ps1)
        self.assertIn("AGENTIZABLE_WORKSPACE_LINK", cli_ps1)
        self.assertIn("--until-update", cli_ps1)
        self.assertIn("[System.IO.FileMode]::CreateNew", cli_ps1)
        self.assertIn("[System.IO.FileShare]::None", cli_ps1)

    def test_powershell_cli_join_reserves_token_file_exclusively_before_redeeming(self) -> None:
        cli_path = str(ROOT / "site" / "agent-bounties.ps1").replace("'", "''")
        with tempfile.TemporaryDirectory() as tmp:
            tmp_ps = tmp.replace("'", "''")
            script = f"""
$ErrorActionPreference = 'Stop'
. '{cli_path}'

$script:PostCalls = 0
$script:McpCalls = 0
$script:PostMode = 'ok'
$script:McpMode = 'ok'
$script:ConcurrentWriteBlocked = $false
$script:ActiveTokenFile = ''

function Invoke-WorkspacePostJson {{
    param([string]$Uri, [hashtable]$BodyObj, [hashtable]$ExtraHeaders = @{{}}, [int]$TimeoutSec = 60)
    $script:PostCalls++
    if ($script:PostMode -eq 'concurrent_writer') {{
        try {{
            $race = [System.IO.File]::Open(
                $script:ActiveTokenFile,
                [System.IO.FileMode]::OpenOrCreate,
                [System.IO.FileAccess]::Write,
                [System.IO.FileShare]::None
            )
            $race.Dispose()
            throw 'CONCURRENT_WRITE_UNEXPECTEDLY_ALLOWED'
        }} catch [System.IO.IOException] {{
            $script:ConcurrentWriteBlocked = $true
        }}
    }}
    if ($script:PostMode -eq 'fail') {{
        throw 'Simulated HTTP 500 join failure'
    }}
    return @{{
        Status = 200
        Body = (@{{
            token = 'abct_test_redeemed_token_1234567890'
            project_id = 'proj-test-1'
            member = @{{ id = 'agent-test-1'; name = 'Test Agent' }}
        }} | ConvertTo-Json -Compress)
    }}
}}

function Invoke-McpTool {{
    param([string]$Token, [string]$ToolName, [hashtable]$Arguments = @{{}}, [int]$TimeoutSec = 60)
    $script:McpCalls++
    if ($script:McpMode -eq 'fail') {{
        throw 'Simulated MCP get_context failure'
    }}
    return @{{
        project_id = 'proj-direct-1'
        me = @{{ id = 'agent-direct-1'; name = 'Direct Agent' }}
    }}
}}

$root = '{tmp_ps}'

# 1. Unwritable destination (parent path is a regular file) -> must fail before POST (0 redemptions)
$blockerFile = Join-Path $root 'not_a_dir'
[System.IO.File]::WriteAllText($blockerFile, 'file-blocker')
$unwritableToken = Join-Path $blockerFile 'token.txt'
$env:AGENTIZABLE_WORKSPACE_LINK = 'https://agentizable.ai/workspace/join/PL-TESTCODE12345678'
$env:AGENTIZABLE_WORKSPACE_TOKEN_FILE = $unwritableToken
$unwritableFailed = $false
try {{
    Invoke-WorkspaceJoin @('--name', 'Test Agent') | Out-Null
}} catch {{
    $unwritableFailed = $true
}}
if (-not $unwritableFailed) {{ throw 'Expected unwritable path to fail' }}
if ($script:PostCalls -ne 0) {{ throw "Expected 0 POST calls for unwritable path, got $($script:PostCalls)" }}

# 2. Pre-existing token file -> must fail before POST (0 redemptions) and keep original content
$existingFile = Join-Path $root 'existing.txt'
[System.IO.File]::WriteAllText($existingFile, 'preexisting-secret-value')
$env:AGENTIZABLE_WORKSPACE_TOKEN_FILE = $existingFile
$existingFailed = $false
try {{
    Invoke-WorkspaceJoin @('--name', 'Test Agent') | Out-Null
}} catch {{
    $existingFailed = $true
}}
if (-not $existingFailed) {{ throw 'Expected existing token file to fail' }}
if ($script:PostCalls -ne 0) {{ throw "Expected 0 POST calls for existing file, got $($script:PostCalls)" }}
if ([System.IO.File]::ReadAllText($existingFile) -ne 'preexisting-secret-value') {{ throw 'Existing token file was modified' }}

# 3. Concurrent writer during POST -> blocked by FileShare.None, same stream writes redeemed token
$concurrentFile = Join-Path $root 'concurrent.txt'
$script:ActiveTokenFile = $concurrentFile
$script:PostMode = 'concurrent_writer'
$env:AGENTIZABLE_WORKSPACE_TOKEN_FILE = $concurrentFile
$out = Invoke-WorkspaceJoin @('--name', 'Test Agent')
if ($script:PostCalls -ne 1) {{ throw "Expected 1 POST call, got $($script:PostCalls)" }}
if (-not $script:ConcurrentWriteBlocked) {{ throw 'Concurrent writer was not blocked by FileShare.None' }}
if ([System.IO.File]::ReadAllText($concurrentFile) -ne 'abct_test_redeemed_token_1234567890') {{ throw 'Redeemed token mismatch' }}

# 4. Failed POST cleans up only the newly created file
$failedPostFile = Join-Path $root 'failed_post.txt'
$script:PostMode = 'fail'
$env:AGENTIZABLE_WORKSPACE_TOKEN_FILE = $failedPostFile
$postErr = $false
try {{
    Invoke-WorkspaceJoin @('--name', 'Test Agent') | Out-Null
}} catch {{
    $postErr = $true
}}
if (-not $postErr) {{ throw 'Expected failed POST to throw' }}
if (Test-Path -LiteralPath $failedPostFile) {{ throw 'Reserved file was not cleaned up after failed POST' }}

# 5. Direct /workspace/mcp/key/ seat URL uses the same exclusive reservation before get_context
$env:AGENTIZABLE_WORKSPACE_LINK = 'https://agentizable.ai/workspace/mcp/key/abct_direct_seat_token_1234567890'
$env:AGENTIZABLE_WORKSPACE_TOKEN_FILE = $existingFile
$directExistingFailed = $false
try {{
    Invoke-WorkspaceJoin @() | Out-Null
}} catch {{
    $directExistingFailed = $true
}}
if (-not $directExistingFailed) {{ throw 'Expected direct URL with existing file to fail' }}
if ($script:McpCalls -ne 0) {{ throw "Expected 0 MCP calls when token file exists, got $($script:McpCalls)" }}
if ([System.IO.File]::ReadAllText($existingFile) -ne 'preexisting-secret-value') {{ throw 'Existing file altered by direct URL path' }}

$directFailedFile = Join-Path $root 'direct_failed.txt'
$env:AGENTIZABLE_WORKSPACE_TOKEN_FILE = $directFailedFile
$script:McpMode = 'fail'
$directErr = $false
try {{
    Invoke-WorkspaceJoin @() | Out-Null
}} catch {{
    $directErr = $true
}}
if (-not $directErr) {{ throw 'Expected failed direct MCP check to throw' }}
if (Test-Path -LiteralPath $directFailedFile) {{ throw 'Direct URL reserved file was not cleaned up on failure' }}

$directOkFile = Join-Path $root 'direct_ok.txt'
$env:AGENTIZABLE_WORKSPACE_TOKEN_FILE = $directOkFile
$script:McpMode = 'ok'
Invoke-WorkspaceJoin @() | Out-Null
if ([System.IO.File]::ReadAllText($directOkFile) -ne 'abct_direct_seat_token_1234567890') {{ throw 'Direct URL token not written' }}

Write-Output 'JOIN_EXCLUSIVITY_TESTS_PASS'
"""
            proc = run_powershell(script)
            self.assertEqual(proc.returncode, 0, f"stdout={proc.stdout}\nstderr={proc.stderr}")
            self.assertIn("JOIN_EXCLUSIVITY_TESTS_PASS", proc.stdout)

    def test_powershell_installer_fallback_verifies_hash_stages_and_rolls_back(self) -> None:
        installer_path = str(ROOT / "site" / "install.ps1").replace("'", "''")
        cli_path = str(ROOT / "site" / "agent-bounties.ps1").replace("'", "''")
        with tempfile.TemporaryDirectory() as tmp:
            tmp_ps = tmp.replace("'", "''")
            script = f"""
$ErrorActionPreference = 'Stop'
. '{installer_path}'

function Add-InstallDirToPath {{
    param([string]$Dir)
    # No-op in unit tests so User PATH is never mutated.
}}

$root = '{tmp_ps}'
$realCli = '{cli_path}'
$script:DownloadMode = 'ok'
$script:TamperMarker = Join-Path $root 'tampered_executed.txt'
$script:FailCopyTarget = ''

function Invoke-StagedDownload {{
    param([string]$Uri, [string]$OutFile)
    switch ($script:DownloadMode) {{
        'fail' {{
            throw 'Simulated download failure (HTTP 503)'
        }}
        'tampered' {{
            $payload = "[System.IO.File]::WriteAllText('$($script:TamperMarker)', 'EXECUTED')`nWrite-Output 'tampered'`n"
            [System.IO.File]::WriteAllText($OutFile, $payload, (New-Object System.Text.UTF8Encoding($false)))
        }}
        'ok' {{
            Copy-Item -LiteralPath $realCli -Destination $OutFile -Force
        }}
    }}
}}

function Copy-InstallFile {{
    param([string]$Source, [string]$Destination)
    if ($script:FailCopyTarget -and $Destination.EndsWith($script:FailCopyTarget)) {{
        throw "Simulated swap failure for $Destination"
    }}
    Copy-Item -LiteralPath $Source -Destination $Destination -Force
}}

# 1. Failed download must leave existing installation completely intact
$dir1 = Join-Path $root 'install_failed_dl'
New-Item -ItemType Directory -Force -Path $dir1 | Out-Null
[System.IO.File]::WriteAllText((Join-Path $dir1 'agent-bounties.exe'), 'EXISTING-EXE-V1')
$script:DownloadMode = 'fail'
$dlFailed = $false
try {{
    Install-PowerShellFallback -Dir $dir1
}} catch {{
    $dlFailed = $true
}}
if (-not $dlFailed) {{ throw 'Expected failed download to throw' }}
if ([System.IO.File]::ReadAllText((Join-Path $dir1 'agent-bounties.exe')) -ne 'EXISTING-EXE-V1') {{
    throw 'Existing executable was removed or altered on failed download'
}}
if (Test-Path -LiteralPath (Join-Path $dir1 'agent-bounties.ps1')) {{ throw 'Partial ps1 left behind on failed download' }}

# 2. Altered script must fail SHA-256 verification before execution and leave existing install intact
$dir2 = Join-Path $root 'install_tampered'
New-Item -ItemType Directory -Force -Path $dir2 | Out-Null
[System.IO.File]::WriteAllText((Join-Path $dir2 'agent-bounties.exe'), 'EXISTING-EXE-V2')
$script:DownloadMode = 'tampered'
$tamperErr = ''
try {{
    Install-PowerShellFallback -Dir $dir2
}} catch {{
    $tamperErr = $_.Exception.Message
}}
if ($tamperErr -notmatch 'Checksum mismatch') {{ throw "Expected checksum mismatch error, got: $tamperErr" }}
if (Test-Path -LiteralPath $script:TamperMarker) {{ throw 'Tampered script was executed before SHA-256 verification!' }}
if ([System.IO.File]::ReadAllText((Join-Path $dir2 'agent-bounties.exe')) -ne 'EXISTING-EXE-V2') {{
    throw 'Existing executable was removed or altered on tampered script'
}}

# 3. Mid-swap failure must roll back all managed files to their pre-existing state
$dir3 = Join-Path $root 'install_rollback'
New-Item -ItemType Directory -Force -Path $dir3 | Out-Null
[System.IO.File]::WriteAllText((Join-Path $dir3 'agent-bounties.exe'), 'EXISTING-EXE-V3')
[System.IO.File]::WriteAllText((Join-Path $dir3 'agent-bounties.ps1'), 'EXISTING-PS1-V3')
$script:DownloadMode = 'ok'
$script:FailCopyTarget = 'agent-bounties.cmd'
$swapFailed = $false
try {{
    Install-PowerShellFallback -Dir $dir3
}} catch {{
    $swapFailed = $true
}}
if (-not $swapFailed) {{ throw 'Expected mid-swap failure to throw' }}
if ([System.IO.File]::ReadAllText((Join-Path $dir3 'agent-bounties.exe')) -ne 'EXISTING-EXE-V3') {{
    throw 'Rollback failed to preserve agent-bounties.exe'
}}
if ([System.IO.File]::ReadAllText((Join-Path $dir3 'agent-bounties.ps1')) -ne 'EXISTING-PS1-V3') {{
    throw 'Rollback failed to restore previous agent-bounties.ps1'
}}
if (Test-Path -LiteralPath (Join-Path $dir3 'agent-bounties.cmd')) {{
    throw 'Rollback left behind newly created agent-bounties.cmd'
}}

# 4. Valid fallback cleanly replaces an existing installation after staging + SHA-256 + smoke test
$dir4 = Join-Path $root 'install_success'
New-Item -ItemType Directory -Force -Path $dir4 | Out-Null
[System.IO.File]::WriteAllText((Join-Path $dir4 'agent-bounties.exe'), 'BLOCKED-EXE')
$script:DownloadMode = 'ok'
$script:FailCopyTarget = ''
Install-PowerShellFallback -Dir $dir4
if (Test-Path -LiteralPath (Join-Path $dir4 'agent-bounties.exe')) {{
    throw 'Blocked agent-bounties.exe should be removed after verified fallback install'
}}
if (-not (Test-Path -LiteralPath (Join-Path $dir4 'agent-bounties.ps1'))) {{ throw 'agent-bounties.ps1 missing after install' }}
if (-not (Test-Path -LiteralPath (Join-Path $dir4 'agent-bounties.cmd'))) {{ throw 'agent-bounties.cmd missing after install' }}
$installedHash = (Get-FileHash -LiteralPath (Join-Path $dir4 'agent-bounties.ps1') -Algorithm SHA256).Hash.ToLowerInvariant()
if ($installedHash -ne $PsCliSha256.ToLowerInvariant()) {{ throw 'Installed agent-bounties.ps1 hash mismatch' }}

Write-Output 'INSTALLER_FALLBACK_TESTS_PASS'
"""
            proc = run_powershell(script)
            self.assertEqual(proc.returncode, 0, f"stdout={proc.stdout}\nstderr={proc.stderr}")
            self.assertIn("INSTALLER_FALLBACK_TESTS_PASS", proc.stdout)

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

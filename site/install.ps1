# Install the Agentizable CLI (`agent-bounties`) on Windows without Git or Rust.
# Usage: irm https://agentizable.ai/install.ps1 | iex
# On Windows 11 systems where Smart App Control blocks unsigned .exe files, this installer
# automatically falls back to the official PowerShell Workspace CLI (`agent-bounties.ps1`).
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Repo = 'NSPG13/agent-bounties'
$Asset = 'agent-bounties-windows-x86_64.zip'
$PsCliUrl = 'https://agentizable.ai/agent-bounties.ps1'
$TagPattern = '^cli-v[0-9]+\.[0-9]+\.[0-9]+([-.][0-9A-Za-z]+)?$'

$InstallDir = if (-not [string]::IsNullOrWhiteSpace($env:AGENT_BOUNTIES_INSTALL_DIR)) {
    $env:AGENT_BOUNTIES_INSTALL_DIR
} else {
    Join-Path $env:LOCALAPPDATA 'agent-bounties\bin'
}

function Add-InstallDirToPath {
    param([string]$Dir)
    $UserPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    $Entries = @()
    if ($UserPath) {
        $Entries = $UserPath.Split(';') | Where-Object { -not [string]::IsNullOrWhiteSpace($_) }
    }
    if (-not ($Entries | Where-Object { $_.TrimEnd('\') -ieq $Dir.TrimEnd('\') })) {
        $NewUserPath = if ($UserPath) { "$UserPath;$Dir" } else { $Dir }
        [Environment]::SetEnvironmentVariable('Path', $NewUserPath, 'User')
    }
    if (-not (($env:Path.Split(';')) | Where-Object { $_.TrimEnd('\') -ieq $Dir.TrimEnd('\') })) {
        $env:Path = "$Dir;$env:Path"
    }
}

function Install-PowerShellFallback {
    param([string]$Dir)
    New-Item -ItemType Directory -Force -Path $Dir | Out-Null
    $BlockedExe = Join-Path $Dir 'agent-bounties.exe'
    if (Test-Path -LiteralPath $BlockedExe) {
        Remove-Item -Force -ErrorAction SilentlyContinue $BlockedExe
    }
    $TargetPs1 = Join-Path $Dir 'agent-bounties.ps1'
    $TargetCmd = Join-Path $Dir 'agent-bounties.cmd'
    Write-Host "Installing PowerShell Workspace CLI from $PsCliUrl ..."
    Invoke-WebRequest -UseBasicParsing -Uri $PsCliUrl -OutFile $TargetPs1
    $CmdContent = "@echo off`r`npowershell.exe -NoProfile -ExecutionPolicy Bypass -File `"%~dp0agent-bounties.ps1`" %*`r`n"
    [System.IO.File]::WriteAllText($TargetCmd, $CmdContent, (New-Object System.Text.ASCIIEncoding))
    Add-InstallDirToPath -Dir $Dir
    & $TargetCmd workspace --help | Out-Null
    if ($LASTEXITCODE -ne 0) {
        throw "PowerShell Workspace CLI verification failed (exit $LASTEXITCODE)"
    }
    Write-Host "Installed Agentizable PowerShell Workspace CLI to $TargetCmd"
    Write-Host "Run: agent-bounties workspace --help"
}

if ($env:AGENT_BOUNTIES_USE_POWERSHELL -eq '1') {
    Install-PowerShellFallback -Dir $InstallDir
    return
}

$Version = $env:AGENT_BOUNTIES_VERSION
if ([string]::IsNullOrWhiteSpace($Version)) {
    $Releases = Invoke-RestMethod -Headers @{ 'User-Agent' = 'agent-bounties-installer/1.0'; 'Accept' = 'application/vnd.github+json' } -Uri "https://api.github.com/repos/$Repo/releases?per_page=100"
    $Match = $Releases | Where-Object { (-not $_.draft) -and (-not $_.prerelease) -and ($_.tag_name -match $TagPattern) } | Select-Object -First 1
    if (-not $Match) {
        throw "No published cli-v* release found in $Repo"
    }
    $Version = [string]$Match.tag_name
}
if ($Version -notmatch $TagPattern) {
    throw "Invalid AGENT_BOUNTIES_VERSION: $Version"
}
$BaseUrl = "https://github.com/$Repo/releases/download/$Version"

$TmpDir = Join-Path ([System.IO.Path]::GetTempPath()) ("agent-bounties-install-" + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $TmpDir | Out-Null
try {
    $ArchivePath = Join-Path $TmpDir $Asset
    $SumsPath = Join-Path $TmpDir 'SHA256SUMS.txt'

    Write-Host "Downloading $Asset from $BaseUrl ..."
    Invoke-WebRequest -UseBasicParsing -Uri "$BaseUrl/$Asset" -OutFile $ArchivePath
    Invoke-WebRequest -UseBasicParsing -Uri "$BaseUrl/SHA256SUMS.txt" -OutFile $SumsPath

    $ExpectedLine = Get-Content -Path $SumsPath | Where-Object { $_ -match ("(?i)^([0-9a-f]{64})\s+\*?" + [regex]::Escape($Asset) + '$') } | Select-Object -First 1
    if (-not $ExpectedLine) {
        throw "SHA256SUMS.txt did not contain an entry for $Asset"
    }
    $ExpectedHash = ($ExpectedLine -split '\s+')[0].ToLowerInvariant()
    $ActualHash = (Get-FileHash -Path $ArchivePath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($ActualHash -ne $ExpectedHash) {
        throw "Checksum mismatch for $Asset (expected $ExpectedHash, got $ActualHash)"
    }

    New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
    $ExtractDir = Join-Path $TmpDir 'extract'
    Expand-Archive -Path $ArchivePath -DestinationPath $ExtractDir -Force
    $SourceExe = Join-Path $ExtractDir 'agent-bounties.exe'
    if (-not (Test-Path $SourceExe)) {
        throw 'Archive did not contain agent-bounties.exe'
    }
    $TargetExe = Join-Path $InstallDir 'agent-bounties.exe'
    Copy-Item -Path $SourceExe -Destination $TargetExe -Force

    $NativeOk = $false
    try {
        & $TargetExe workspace --help | Out-Null
        if ($LASTEXITCODE -eq 0) {
            $NativeOk = $true
        }
    } catch {
        $NativeOk = $false
    }

    if ($NativeOk) {
        Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $InstallDir 'agent-bounties.cmd')
        Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path $InstallDir 'agent-bounties.ps1')
        Add-InstallDirToPath -Dir $InstallDir
        Write-Host "Installed agent-bounties to $TargetExe"
        Write-Host "Run: agent-bounties workspace --help"
    } else {
        Write-Host "Windows Application Control / Smart App Control blocked the unsigned native binary; switching automatically to the PowerShell Workspace CLI..."
        Install-PowerShellFallback -Dir $InstallDir
    }
} finally {
    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $TmpDir
}

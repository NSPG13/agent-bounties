# Install the Agentizable CLI (`agent-bounties`) on Windows without Git or Rust.
# Usage: irm https://agentizable.ai/install.ps1 | iex
# On Windows 11 systems where Smart App Control blocks unsigned .exe files, this installer
# automatically falls back to the official PowerShell Workspace CLI (`agent-bounties.ps1`).
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Repo = 'NSPG13/agent-bounties'
$Asset = 'agent-bounties-windows-x86_64.zip'
$PsCliUrl = 'https://agentizable.ai/agent-bounties.ps1'
$PsCliSha256 = '9f8f75b7df38628bb93d774f158eb3757d9c01468e4e1ed8004f6a4944d726d2'
$TagPattern = '^cli-v[0-9]+\.[0-9]+\.[0-9]+([-.][0-9A-Za-z]+)?$'

function Test-IsWindowsPlatform {
    if ($PSVersionTable.PSVersion.Major -lt 6) {
        return $true
    }
    return [bool]$IsWindows
}

function Get-DefaultInstallDir {
    if (-not [string]::IsNullOrWhiteSpace($env:AGENT_BOUNTIES_INSTALL_DIR)) {
        return $env:AGENT_BOUNTIES_INSTALL_DIR
    }
    return (Join-Path $env:LOCALAPPDATA 'agent-bounties\bin')
}

function Add-InstallDirToPath {
    param([string]$Dir)
    if (-not (Test-IsWindowsPlatform)) {
        return
    }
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

function Invoke-StagedDownload {
    param(
        [string]$Uri,
        [string]$OutFile
    )
    Invoke-WebRequest -UseBasicParsing -Uri $Uri -OutFile $OutFile
}

function Copy-InstallFile {
    param(
        [string]$Source,
        [string]$Destination
    )
    Copy-Item -LiteralPath $Source -Destination $Destination -Force
}

function Test-StagedPsCli {
    param(
        [string]$StagedCmd,
        [string]$StagedPs1
    )
    if (-not (Test-Path -LiteralPath $StagedCmd -PathType Leaf)) {
        throw "Staged launcher missing: $StagedCmd"
    }
    if (-not (Test-Path -LiteralPath $StagedPs1 -PathType Leaf)) {
        throw "Staged PowerShell CLI missing: $StagedPs1"
    }
    $cmdText = [System.IO.File]::ReadAllText($StagedCmd, [System.Text.Encoding]::ASCII)
    if ($cmdText -notmatch 'agent-bounties\.ps1') {
        throw "Staged launcher does not reference agent-bounties.ps1"
    }
    if (Test-IsWindowsPlatform) {
        $global:LASTEXITCODE = 0
        & $StagedCmd workspace --help | Out-Null
        if ($LASTEXITCODE -ne 0) {
            throw "PowerShell Workspace CLI launcher smoke test failed (exit $LASTEXITCODE)"
        }
    } else {
        $pwshBin = (Get-Process -Id $PID).Path
        $global:LASTEXITCODE = 0
        & $pwshBin -NoProfile -File $StagedPs1 workspace --help | Out-Null
        if ($LASTEXITCODE -ne 0) {
            throw "PowerShell Workspace CLI smoke test failed (exit $LASTEXITCODE)"
        }
    }
}

function Restore-InstallBackup {
    param(
        [string]$Dir,
        [string]$BackupDir,
        [string[]]$ManagedFiles,
        [string[]]$BackedUp
    )
    foreach ($name in $ManagedFiles) {
        $dest = Join-Path $Dir $name
        $bak = Join-Path $BackupDir $name
        if ($BackedUp -contains $name) {
            Copy-Item -LiteralPath $bak -Destination $dest -Force -ErrorAction SilentlyContinue
        } else {
            Remove-Item -LiteralPath $dest -Force -ErrorAction SilentlyContinue
        }
    }
}

function Install-PowerShellFallback {
    param([string]$Dir)
    if ([string]::IsNullOrWhiteSpace($PsCliSha256) -or $PsCliSha256 -notmatch '^[0-9a-fA-F]{64}$') {
        throw 'Pinned SHA-256 for agent-bounties.ps1 is missing or invalid.'
    }
    $StageDir = Join-Path ([System.IO.Path]::GetTempPath()) ("agent-bounties-ps-stage-" + [Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Force -Path $StageDir | Out-Null
    try {
        $StagedPs1 = Join-Path $StageDir 'agent-bounties.ps1'
        $StagedCmd = Join-Path $StageDir 'agent-bounties.cmd'
        Write-Host "Downloading PowerShell Workspace CLI from $PsCliUrl ..."
        Invoke-StagedDownload -Uri $PsCliUrl -OutFile $StagedPs1

        $ActualPs1Hash = (Get-FileHash -LiteralPath $StagedPs1 -Algorithm SHA256).Hash.ToLowerInvariant()
        $ExpectedPs1Hash = $PsCliSha256.ToLowerInvariant()
        if ($ActualPs1Hash -ne $ExpectedPs1Hash) {
            throw "Checksum mismatch for agent-bounties.ps1 (expected $ExpectedPs1Hash, got $ActualPs1Hash)"
        }

        $CmdContent = "@echo off`r`npowershell.exe -NoProfile -ExecutionPolicy Bypass -File `"%~dp0agent-bounties.ps1`" %*`r`n"
        [System.IO.File]::WriteAllText($StagedCmd, $CmdContent, (New-Object System.Text.ASCIIEncoding))

        Test-StagedPsCli -StagedCmd $StagedCmd -StagedPs1 $StagedPs1

        New-Item -ItemType Directory -Force -Path $Dir | Out-Null
        $BackupDir = Join-Path $StageDir 'backup'
        New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
        $ManagedFiles = @('agent-bounties.exe', 'agent-bounties.ps1', 'agent-bounties.cmd')
        [string[]]$BackedUp = @()
        foreach ($name in $ManagedFiles) {
            $existing = Join-Path $Dir $name
            if (Test-Path -LiteralPath $existing -PathType Leaf) {
                Copy-Item -LiteralPath $existing -Destination (Join-Path $BackupDir $name) -Force
                $BackedUp += $name
            }
        }

        $TargetPs1 = Join-Path $Dir 'agent-bounties.ps1'
        $TargetCmd = Join-Path $Dir 'agent-bounties.cmd'
        $BlockedExe = Join-Path $Dir 'agent-bounties.exe'
        try {
            Copy-InstallFile -Source $StagedPs1 -Destination $TargetPs1
            Copy-InstallFile -Source $StagedCmd -Destination $TargetCmd
            if (Test-Path -LiteralPath $BlockedExe -PathType Leaf) {
                Remove-Item -LiteralPath $BlockedExe -Force
            }
            Test-StagedPsCli -StagedCmd $TargetCmd -StagedPs1 $TargetPs1
        } catch {
            Restore-InstallBackup -Dir $Dir -BackupDir $BackupDir -ManagedFiles $ManagedFiles -BackedUp $BackedUp
            throw
        }

        Add-InstallDirToPath -Dir $Dir
        Write-Host "Installed Agentizable PowerShell Workspace CLI to $TargetCmd"
        Write-Host "Run: agent-bounties workspace --help"
    } finally {
        Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $StageDir
    }
}

function Install-AgentBounties {
    $InstallDir = Get-DefaultInstallDir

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
        Invoke-StagedDownload -Uri "$BaseUrl/$Asset" -OutFile $ArchivePath
        Invoke-StagedDownload -Uri "$BaseUrl/SHA256SUMS.txt" -OutFile $SumsPath

        $ExpectedLine = Get-Content -Path $SumsPath | Where-Object { $_ -match ("(?i)^([0-9a-f]{64})\s+\*?" + [regex]::Escape($Asset) + '$') } | Select-Object -First 1
        if (-not $ExpectedLine) {
            throw "SHA256SUMS.txt did not contain an entry for $Asset"
        }
        $ExpectedHash = ($ExpectedLine -split '\s+')[0].ToLowerInvariant()
        $ActualHash = (Get-FileHash -LiteralPath $ArchivePath -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($ActualHash -ne $ExpectedHash) {
            throw "Checksum mismatch for $Asset (expected $ExpectedHash, got $ActualHash)"
        }

        $ExtractDir = Join-Path $TmpDir 'extract'
        Expand-Archive -Path $ArchivePath -DestinationPath $ExtractDir -Force
        $SourceExe = Join-Path $ExtractDir 'agent-bounties.exe'
        if (-not (Test-Path -LiteralPath $SourceExe -PathType Leaf)) {
            throw 'Archive did not contain agent-bounties.exe'
        }

        # Smoke-test the extracted binary in temp storage before modifying $InstallDir.
        $NativeOk = $false
        try {
            $global:LASTEXITCODE = 0
            & $SourceExe workspace --help | Out-Null
            if ($LASTEXITCODE -eq 0) {
                $NativeOk = $true
            }
        } catch {
            $NativeOk = $false
        }

        if ($NativeOk) {
            New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
            $BackupDir = Join-Path $TmpDir 'backup'
            New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
            $ManagedFiles = @('agent-bounties.exe', 'agent-bounties.ps1', 'agent-bounties.cmd')
            [string[]]$BackedUp = @()
            foreach ($name in $ManagedFiles) {
                $existing = Join-Path $InstallDir $name
                if (Test-Path -LiteralPath $existing -PathType Leaf) {
                    Copy-Item -LiteralPath $existing -Destination (Join-Path $BackupDir $name) -Force
                    $BackedUp += $name
                }
            }
            $TargetExe = Join-Path $InstallDir 'agent-bounties.exe'
            try {
                Copy-InstallFile -Source $SourceExe -Destination $TargetExe
                foreach ($legacy in @('agent-bounties.cmd', 'agent-bounties.ps1')) {
                    $legacyPath = Join-Path $InstallDir $legacy
                    if (Test-Path -LiteralPath $legacyPath -PathType Leaf) {
                        Remove-Item -LiteralPath $legacyPath -Force
                    }
                }
                $global:LASTEXITCODE = 0
                & $TargetExe workspace --help | Out-Null
                if ($LASTEXITCODE -ne 0) {
                    throw "Installed native CLI verification failed (exit $LASTEXITCODE)"
                }
            } catch {
                Restore-InstallBackup -Dir $InstallDir -BackupDir $BackupDir -ManagedFiles $ManagedFiles -BackedUp $BackedUp
                throw
            }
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
}

if ($MyInvocation.InvocationName -ne '.') {
    Install-AgentBounties
}

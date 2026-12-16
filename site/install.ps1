# Install the prebuilt Agentizable CLI (`agent-bounties.exe`) on Windows without Git or Rust.
# Usage: irm https://agentizable.ai/install.ps1 | iex
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Repo = 'NSPG13/agent-bounties'
$Asset = 'agent-bounties-windows-x86_64.zip'
$TagPattern = '^cli-v[0-9]+\.[0-9]+\.[0-9]+([-.][0-9A-Za-z]+)?$'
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

$InstallDir = if (-not [string]::IsNullOrWhiteSpace($env:AGENT_BOUNTIES_INSTALL_DIR)) {
    $env:AGENT_BOUNTIES_INSTALL_DIR
} else {
    Join-Path $env:LOCALAPPDATA 'agent-bounties\bin'
}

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

    $UserPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    $Entries = @()
    if ($UserPath) {
        $Entries = $UserPath.Split(';') | Where-Object { -not [string]::IsNullOrWhiteSpace($_) }
    }
    if (-not ($Entries | Where-Object { $_.TrimEnd('\') -ieq $InstallDir.TrimEnd('\') })) {
        $NewUserPath = if ($UserPath) { "$UserPath;$InstallDir" } else { $InstallDir }
        [Environment]::SetEnvironmentVariable('Path', $NewUserPath, 'User')
    }
    if (-not (($env:Path.Split(';')) | Where-Object { $_.TrimEnd('\') -ieq $InstallDir.TrimEnd('\') })) {
        $env:Path = "$InstallDir;$env:Path"
    }

    & $TargetExe workspace --help | Out-Null
    Write-Host "Installed agent-bounties to $TargetExe"
    Write-Host "Run: agent-bounties workspace --help"
} finally {
    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $TmpDir
}

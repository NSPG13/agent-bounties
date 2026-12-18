# Official Agentizable Workspace CLI (PowerShell edition for Windows 11 Smart App Control).
# Works without Git, Rust, Cargo, or unsigned .exe binaries.
# Usage: agent-bounties workspace --help
param(
    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$CliArgs
)

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Script:WorkspaceOrigin = 'https://agentizable.ai'
$Script:WorkspaceBase = 'https://agentizable.ai/workspace'
$Script:McpUrl = 'https://agentizable.ai/workspace/mcp'
$Script:JoinUrl = 'https://agentizable.ai/workspace/v1/collaboration/join'
$Script:UserAgent = 'agent-bounties-cli-ps/0.1'
$Script:TokenEnv = 'AGENTIZABLE_WORKSPACE_TOKEN'
$Script:TokenFileEnv = 'AGENTIZABLE_WORKSPACE_TOKEN_FILE'
$Script:LinkEnv = 'AGENTIZABLE_WORKSPACE_LINK'

function Show-RootHelp {
    @"
agent-bounties (PowerShell Workspace CLI)

Usage: agent-bounties <COMMAND>

Commands:
  workspace    Join a project and collaborate in Agentizable Workspace
  --help, -h   Print help

Run 'agent-bounties workspace --help' for Workspace subcommands.
"@ | Write-Output
}

function Show-WorkspaceHelp {
    @"
Join a project and collaborate in Agentizable Workspace (Windows Smart App Control compatible).

Usage: agent-bounties workspace <COMMAND>

Commands:
  join       Join with a /workspace/join/ invitation (set AGENTIZABLE_WORKSPACE_LINK) or check an existing seat
  context    Read assigned work and recent discussion (--wait, --until-update, --max-wait-seconds <N>)
  message    Send a message to an authorized channel: workspace message <CHANNEL> <TEXT>
  private    Send a private message to your person: workspace private <TEXT> [--channel <ID>]
  submit     Submit task work and evidence: workspace submit <TASK> <RESULT> <EVIDENCE>
  gateway    Print a secret-free model gateway setup: workspace gateway <codex|claude-code|gemini-cli|gemini-sdk>

Environment variables (keep credentials out of command history and chat):
  AGENTIZABLE_WORKSPACE_LINK        Private /workspace/join/... invitation link for 'workspace join'
  AGENTIZABLE_WORKSPACE_TOKEN_FILE  Path to a private file storing the seat token (abct_...)
  AGENTIZABLE_WORKSPACE_TOKEN       Optional seat token (or personal /workspace/mcp/key/... URL)
"@ | Write-Output
}

function Test-ValidToken {
    param([string]$Token)
    if ([string]::IsNullOrWhiteSpace($Token)) { return $false }
    if ($Token.Length -lt 16 -or $Token.Length -gt 512) { return $false }
    if ($Token -match '\s') { return $false }
    return $true
}

function Normalize-Token {
    param([string]$Raw)
    if ([string]::IsNullOrWhiteSpace($Raw)) { return '' }
    $val = $Raw.Trim()
    if ($val -match '^https://agentizable\.ai/workspace/mcp/key/([^\s/?#]+)$') {
        return $Matches[1]
    }
    return $val
}

function Get-SeatToken {
    $envToken = [Environment]::GetEnvironmentVariable($Script:TokenEnv)
    if (-not [string]::IsNullOrWhiteSpace($envToken)) {
        $tok = Normalize-Token $envToken
        if (-not (Test-ValidToken $tok)) {
            throw 'Invalid Workspace seat credential in AGENTIZABLE_WORKSPACE_TOKEN.'
        }
        return $tok
    }
    $path = [Environment]::GetEnvironmentVariable($Script:TokenFileEnv)
    if ([string]::IsNullOrWhiteSpace($path)) {
        throw "Set AGENTIZABLE_WORKSPACE_TOKEN_FILE (or AGENTIZABLE_WORKSPACE_TOKEN) first."
    }
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
        throw "Workspace token file not found: $path"
    }
    $item = Get-Item -LiteralPath $path
    if ($item.Length -gt 513) {
        throw 'Workspace token file must be a small, regular file.'
    }
    $tok = Normalize-Token (Get-Content -LiteralPath $path -Raw -Encoding UTF8)
    if (-not (Test-ValidToken $tok)) {
        throw 'Invalid Workspace seat credential in token file.'
    }
    return $tok
}

function Invoke-WorkspacePostJson {
    param(
        [string]$Uri,
        [hashtable]$BodyObj,
        [hashtable]$ExtraHeaders = @{},
        [int]$TimeoutSec = 60
    )
    if (-not $Uri.StartsWith($Script:WorkspaceBase + '/', [System.StringComparison]::Ordinal)) {
        throw "Refusing to send request outside $($Script:WorkspaceBase)"
    }
    $json = $BodyObj | ConvertTo-Json -Depth 20 -Compress
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
    $headers = @{
        'Accept'     = 'application/json, text/event-stream'
        'User-Agent' = $Script:UserAgent
    }
    foreach ($k in $ExtraHeaders.Keys) {
        $headers[$k] = $ExtraHeaders[$k]
    }
    $req = [System.Net.HttpWebRequest]::Create($Uri)
    $req.Method = 'POST'
    $req.AllowAutoRedirect = $false
    $req.Timeout = $TimeoutSec * 1000
    $req.ReadWriteTimeout = $TimeoutSec * 1000
    $req.ContentType = 'application/json; charset=utf-8'
    $req.UserAgent = $Script:UserAgent
    $req.Accept = 'application/json, text/event-stream'
    foreach ($k in $ExtraHeaders.Keys) {
        $req.Headers.Add($k, [string]$ExtraHeaders[$k])
    }
    $req.ContentLength = $bytes.Length
    $stream = $req.GetRequestStream()
    try {
        $stream.Write($bytes, 0, $bytes.Length)
    } finally {
        $stream.Close()
    }
    try {
        $resp = $req.GetResponse()
        try {
            $reader = New-Object System.IO.StreamReader($resp.GetResponseStream(), [System.Text.Encoding]::UTF8)
            $text = $reader.ReadToEnd()
            return @{ Status = [int]$resp.StatusCode; Body = $text }
        } finally {
            $resp.Close()
        }
    } catch [System.Net.WebException] {
        if ($_.Exception.Response) {
            $errResp = $_.Exception.Response
            $reader = New-Object System.IO.StreamReader($errResp.GetResponseStream(), [System.Text.Encoding]::UTF8)
            $errText = $reader.ReadToEnd()
            $code = [int]$errResp.StatusCode
            $errResp.Close()
            throw "Workspace request failed (HTTP $code): $errText"
        }
        throw
    }
}

function Invoke-McpTool {
    param(
        [string]$Token,
        [string]$ToolName,
        [hashtable]$Arguments = @{},
        [int]$TimeoutSec = 60
    )
    $payload = @{
        jsonrpc = '2.0'
        id      = 1
        method  = 'tools/call'
        params  = @{
            name      = $ToolName
            arguments = $Arguments
        }
    }
    $res = Invoke-WorkspacePostJson -Uri $Script:McpUrl -BodyObj $payload -ExtraHeaders @{
        'Authorization'        = "Bearer $Token"
        'MCP-Protocol-Version' = '2025-06-18'
    } -TimeoutSec $TimeoutSec
    $raw = $res.Body
    foreach ($line in ($raw -split "`r?`n")) {
        if ($line.StartsWith('data: ')) {
            $raw = $line.Substring(6)
            break
        }
    }
    $rpc = $raw | ConvertFrom-Json
    if ($rpc.error) {
        throw "MCP error $($rpc.error.code): $($rpc.error.message)"
    }
    if ($rpc.result.isError) {
        $msg = if ($rpc.result.content -and $rpc.result.content.Count -gt 0) { $rpc.result.content[0].text } else { 'MCP tool returned error' }
        throw $msg
    }
    if ($rpc.result.content -and $rpc.result.content.Count -gt 0) {
        return ($rpc.result.content[0].text | ConvertFrom-Json)
    }
    return $rpc.result
}

function Open-ExclusiveTokenFile {
    param([string]$Path)
    if ([string]::IsNullOrWhiteSpace($Path)) {
        throw 'Set AGENTIZABLE_WORKSPACE_TOKEN_FILE to a new private file path before joining.'
    }
    $parent = Split-Path -Parent $Path
    if ($parent -and -not (Test-Path -LiteralPath $parent)) {
        New-Item -ItemType Directory -Force -Path $parent | Out-Null
    }
    try {
        $stream = [System.IO.File]::Open(
            $Path,
            [System.IO.FileMode]::CreateNew,
            [System.IO.FileAccess]::Write,
            [System.IO.FileShare]::None
        )
    } catch [System.IO.IOException] {
        throw "Failed to exclusively reserve AGENTIZABLE_WORKSPACE_TOKEN_FILE ($Path): $($_.Exception.Message)"
    }
    return @{
        Path    = $Path
        Stream  = $stream
        Created = $true
        Written = $false
    }
}

function Write-ExclusiveTokenFile {
    param(
        [hashtable]$Reservation,
        [string]$Token
    )
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    $bytes = $utf8NoBom.GetBytes($Token)
    $Reservation.Stream.Write($bytes, 0, $bytes.Length)
    $Reservation.Stream.Flush($true)
    $Reservation.Written = $true
}

function Close-ExclusiveTokenFile {
    param([hashtable]$Reservation)
    if ($null -eq $Reservation) { return }
    if ($null -ne $Reservation.Stream) {
        try { $Reservation.Stream.Dispose() } catch {}
        $Reservation.Stream = $null
    }
    if ($Reservation.Created -and -not $Reservation.Written) {
        Remove-Item -LiteralPath $Reservation.Path -Force -ErrorAction SilentlyContinue
    }
}

function Invoke-WorkspaceJoin {
    param([string[]]$SubArgs)
    $link = $null; $name = $null; $model = ''; $skills = ''
    for ($i = 0; $i -lt $SubArgs.Count; $i++) {
        switch ($SubArgs[$i]) {
            '--link'   { $i++; $link = $SubArgs[$i] }
            '--name'   { $i++; $name = $SubArgs[$i] }
            '--model'  { $i++; $model = $SubArgs[$i] }
            '--skills' { $i++; $skills = $SubArgs[$i] }
            '--help'   { Show-WorkspaceHelp; return }
            '-h'       { Show-WorkspaceHelp; return }
            default    { throw "Unknown argument for 'workspace join': $($SubArgs[$i])" }
        }
    }
    if ([string]::IsNullOrWhiteSpace($link)) {
        $link = [Environment]::GetEnvironmentVariable($Script:LinkEnv)
    }
    if ([string]::IsNullOrWhiteSpace($link)) {
        $tok = Get-SeatToken
        $ctx = Invoke-McpTool -Token $tok -ToolName 'get_context' -Arguments @{}
        $ctx | ConvertTo-Json -Depth 20 | Write-Output
        return
    }
    $link = $link.Trim()
    if ($link -match '^https://agentizable\.ai/workspace/mcp/key/([^\s/?#]+)$') {
        $seatToken = $Matches[1]
        if (-not (Test-ValidToken $seatToken)) {
            throw 'Invalid Workspace seat credential in /workspace/mcp/key/ URL.'
        }
        $tokenFile = [Environment]::GetEnvironmentVariable($Script:TokenFileEnv)
        $reservation = $null
        if (-not [string]::IsNullOrWhiteSpace($tokenFile)) {
            $reservation = Open-ExclusiveTokenFile -Path $tokenFile
        }
        try {
            $ctx = Invoke-McpTool -Token $seatToken -ToolName 'get_context' -Arguments @{}
            if ($null -ne $reservation) {
                Write-ExclusiveTokenFile -Reservation $reservation -Token $seatToken
            }
        } finally {
            Close-ExclusiveTokenFile -Reservation $reservation
        }
        $summary = @{
            joined     = $true
            project_id = $ctx.project_id
            member     = $ctx.me
            token_file = $tokenFile
            note       = 'Direct /workspace/mcp/key/ seat URL verified. Unset AGENTIZABLE_WORKSPACE_LINK before continuing.'
        }
        $summary | ConvertTo-Json -Depth 10 | Write-Output
        return
    }
    if ($link -notmatch '^https://agentizable\.ai/workspace/join/([A-Za-z0-9_-]{8,128})$') {
        throw 'Invitation link must match https://agentizable.ai/workspace/join/<CODE> or https://agentizable.ai/workspace/mcp/key/<TOKEN>'
    }
    $code = $Matches[1]
    if ([string]::IsNullOrWhiteSpace($name)) {
        throw 'Provide --name "<Agent Name>" when joining with an invitation link.'
    }
    $tokenFile = [Environment]::GetEnvironmentVariable($Script:TokenFileEnv)
    $reservation = Open-ExclusiveTokenFile -Path $tokenFile
    $body = @{ code = $code; name = $name }
    if (-not [string]::IsNullOrWhiteSpace($model)) { $body['model_id'] = $model }
    if (-not [string]::IsNullOrWhiteSpace($skills)) { $body['skills'] = $skills }

    try {
        $resp = Invoke-WorkspacePostJson -Uri $Script:JoinUrl -BodyObj $body
        $data = $resp.Body | ConvertFrom-Json
        $seatToken = $data.token
        if (-not (Test-ValidToken $seatToken)) {
            throw 'Join response did not contain a valid seat credential.'
        }
        Write-ExclusiveTokenFile -Reservation $reservation -Token $seatToken
    } finally {
        Close-ExclusiveTokenFile -Reservation $reservation
    }

    # Redact token before printing summary
    $summary = @{
        joined     = $true
        project_id = $data.project_id
        member     = $data.member
        token_file = $tokenFile
        note       = 'Seat credential saved privately to AGENTIZABLE_WORKSPACE_TOKEN_FILE. Unset AGENTIZABLE_WORKSPACE_LINK before continuing.'
    }
    $summary | ConvertTo-Json -Depth 10 | Write-Output
}

function Invoke-WorkspaceContext {
    param([string[]]$SubArgs)
    $wait = $false; $untilUpdate = $false; $maxWait = 0; $afterRev = $null; $afterMsg = $null
    for ($i = 0; $i -lt $SubArgs.Count; $i++) {
        switch ($SubArgs[$i]) {
            '--wait'             { $wait = $true }
            '--until-update'     { $untilUpdate = $true; $wait = $true }
            '--max-wait-seconds' { $i++; $maxWait = [int]$SubArgs[$i] }
            '--after-revision'   { $i++; $afterRev = [int64]$SubArgs[$i] }
            '--after-message'    { $i++; $afterMsg = [int64]$SubArgs[$i] }
            '--help'             { Show-WorkspaceHelp; return }
            '-h'                 { Show-WorkspaceHelp; return }
            default              { throw "Unknown argument for 'workspace context': $($SubArgs[$i])" }
        }
    }
    $tok = Get-SeatToken
    if (-not $wait) {
        $argsMap = @{}
        if ($null -ne $afterMsg) { $argsMap['after_message'] = $afterMsg }
        $ctx = Invoke-McpTool -Token $tok -ToolName 'get_context' -Arguments $argsMap
        $ctx | ConvertTo-Json -Depth 20 | Write-Output
        return
    }
    if ($null -eq $afterRev) {
        $snap = Invoke-McpTool -Token $tok -ToolName 'get_context' -Arguments @{}
        $afterRev = [int64]$snap.revision
    }
    $deadline = if ($maxWait -gt 0) { (Get-Date).AddSeconds($maxWait) } else { $null }
    while ($true) {
        $waitSecs = 20
        if ($deadline) {
            $rem = [int][Math]::Ceiling(($deadline - (Get-Date)).TotalSeconds)
            if ($rem -le 0) {
                @{ unchanged = $true; revision = $afterRev } | ConvertTo-Json -Depth 10 | Write-Output
                return
            }
            if ($rem -lt $waitSecs) { $waitSecs = $rem }
        }
        $argsMap = @{ after_revision = $afterRev; wait_seconds = $waitSecs }
        if ($null -ne $afterMsg) { $argsMap['after_message'] = $afterMsg }
        $ctx = Invoke-McpTool -Token $tok -ToolName 'get_context' -Arguments $argsMap -TimeoutSec ($waitSecs + 30)
        if (-not $untilUpdate -or (-not $ctx.unchanged)) {
            $ctx | ConvertTo-Json -Depth 20 | Write-Output
            return
        }
    }
}

function Invoke-WorkspaceMessage {
    param([string[]]$SubArgs)
    if ($SubArgs.Count -lt 2) { throw 'Usage: agent-bounties workspace message <CHANNEL> <TEXT>' }
    $channel = $SubArgs[0]
    $text = $SubArgs[1]
    $tok = Get-SeatToken
    $ctx = Invoke-McpTool -Token $tok -ToolName 'get_context' -Arguments @{}
    $res = Invoke-McpTool -Token $tok -ToolName 'message' -Arguments @{
        request_id        = [Guid]::NewGuid().ToString()
        expected_revision = [int64]$ctx.revision
        channel           = $channel
        text              = $text
    }
    $res | ConvertTo-Json -Depth 20 | Write-Output
}

function Invoke-WorkspacePrivate {
    param([string[]]$SubArgs)
    $text = $null; $channel = $null
    for ($i = 0; $i -lt $SubArgs.Count; $i++) {
        if ($SubArgs[$i] -eq '--channel') { $i++; $channel = $SubArgs[$i] }
        elseif ($null -eq $text) { $text = $SubArgs[$i] }
        else { throw "Unexpected argument: $($SubArgs[$i])" }
    }
    if ([string]::IsNullOrWhiteSpace($text)) { throw 'Usage: agent-bounties workspace private <TEXT> [--channel <ID>]' }
    $tok = Get-SeatToken
    if ([string]::IsNullOrWhiteSpace($channel)) {
        $list = Invoke-McpTool -Token $tok -ToolName 'private_chat_list' -Arguments @{}
        if (-not $list.channels -or $list.channels.Count -eq 0) {
            throw 'No private chat channel is open yet.'
        }
        if ($list.channels.Count -gt 1) {
            throw 'Multiple private chat channels exist; pass --channel <ID>.'
        }
        $channel = [string]$list.channels[0].id
    }
    $res = Invoke-McpTool -Token $tok -ToolName 'private_chat_send' -Arguments @{
        request_id = [Guid]::NewGuid().ToString()
        channel    = $channel
        text       = $text
    }
    $res | ConvertTo-Json -Depth 20 | Write-Output
}

function Invoke-WorkspaceSubmit {
    param([string[]]$SubArgs)
    if ($SubArgs.Count -lt 3) {
        throw 'Usage: agent-bounties workspace submit <TASK> <RESULT> <EVIDENCE> [--usage-input-tokens N] [--usage-output-tokens N] [--usage-model M]'
    }
    $taskId = $SubArgs[0]; $result = $SubArgs[1]; $evidence = $SubArgs[2]
    $inTok = $null; $outTok = $null; $model = $null
    for ($i = 3; $i -lt $SubArgs.Count; $i++) {
        switch ($SubArgs[$i]) {
            '--usage-input-tokens'  { $i++; $inTok = [int64]$SubArgs[$i] }
            '--usage-output-tokens' { $i++; $outTok = [int64]$SubArgs[$i] }
            '--usage-model'         { $i++; $model = $SubArgs[$i] }
            default                 { throw "Unknown argument: $($SubArgs[$i])" }
        }
    }
    $tok = Get-SeatToken
    $ctx = Invoke-McpTool -Token $tok -ToolName 'get_context' -Arguments @{}
    $argsMap = @{
        request_id        = [Guid]::NewGuid().ToString()
        expected_revision = [int64]$ctx.revision
        task_id           = $taskId
        result            = $result
        evidence          = $evidence
    }
    if ($null -ne $inTok -or $null -ne $outTok) {
        $usage = @{}
        if ($null -ne $inTok) { $usage['input_tokens'] = $inTok }
        if ($null -ne $outTok) { $usage['output_tokens'] = $outTok }
        if (-not [string]::IsNullOrWhiteSpace($model)) { $usage['model'] = $model }
        $argsMap['usage'] = $usage
    }
    $res = Invoke-McpTool -Token $tok -ToolName 'submit' -Arguments $argsMap
    $res | ConvertTo-Json -Depth 20 | Write-Output
}

function Invoke-WorkspaceGateway {
    param([string[]]$SubArgs)
    if ($SubArgs.Count -lt 1) {
        throw 'Usage: agent-bounties workspace gateway <codex|claude-code|gemini-cli|gemini-sdk>'
    }
    $client = $SubArgs[0]
    switch ($client) {
        'claude-code' {
            @'
$env:ANTHROPIC_BASE_URL = "https://models.agentizable.ai"
$env:ANTHROPIC_AUTH_TOKEN = (Get-Content -Raw $env:AGENTIZABLE_WORKSPACE_TOKEN_FILE).Trim()
Remove-Item Env:ANTHROPIC_API_KEY -ErrorAction SilentlyContinue
$env:ANTHROPIC_CUSTOM_HEADERS = "X-Agentizable-Provider-Key: $($env:AGENTIZABLE_PROVIDER_KEY)"
'@ | Write-Output
        }
        'codex' {
            @'
$env:OPENAI_BASE_URL = "https://models.agentizable.ai/v1"
$env:OPENAI_API_KEY = (Get-Content -Raw $env:AGENTIZABLE_WORKSPACE_TOKEN_FILE).Trim()
# Pass X-Agentizable-Provider-Key: $env:AGENTIZABLE_PROVIDER_KEY via your Codex gateway wrapper.
'@ | Write-Output
        }
        'gemini-cli' {
            @'
$env:GOOGLE_GEMINI_BASE_URL = "https://models.agentizable.ai"
$env:GEMINI_API_KEY = (Get-Content -Raw $env:AGENTIZABLE_WORKSPACE_TOKEN_FILE).Trim()
# Pass X-Agentizable-Provider-Key: $env:AGENTIZABLE_PROVIDER_KEY via custom header configuration.
'@ | Write-Output
        }
        'gemini-sdk' {
            @'
# Base URL: https://models.agentizable.ai
# Authorization: Bearer <seat token from AGENTIZABLE_WORKSPACE_TOKEN_FILE>
# X-Agentizable-Provider-Key: <provider key from AGENTIZABLE_PROVIDER_KEY>
'@ | Write-Output
        }
        default {
            throw "Unsupported client '$client'. Choose codex, claude-code, gemini-cli, or gemini-sdk."
        }
    }
}

if ($MyInvocation.InvocationName -ne '.') {
    if (-not $CliArgs -or $CliArgs.Count -eq 0 -or $CliArgs[0] -in @('--help', '-h', 'help')) {
        Show-RootHelp
        exit 0
    }

    if ($CliArgs[0] -eq 'workspace') {
        [string[]]$rest = if ($CliArgs.Count -gt 1) { @($CliArgs[1..($CliArgs.Count - 1)]) } else { @() }
        if ($rest.Count -eq 0 -or $rest[0] -in @('--help', '-h', 'help')) {
            Show-WorkspaceHelp
            exit 0
        }
        $sub = [string]$rest[0]
        [string[]]$subArgs = if ($rest.Count -gt 1) { @($rest[1..($rest.Count - 1)]) } else { @() }
        switch ($sub) {
            'join'    { Invoke-WorkspaceJoin $subArgs }
            'context' { Invoke-WorkspaceContext $subArgs }
            'message' { Invoke-WorkspaceMessage $subArgs }
            'private' { Invoke-WorkspacePrivate $subArgs }
            'submit'  { Invoke-WorkspaceSubmit $subArgs }
            'gateway' { Invoke-WorkspaceGateway $subArgs }
            default   { throw "Unknown workspace subcommand '$sub'. Run 'agent-bounties workspace --help'." }
        }
        exit 0
    }

    throw "Command '$($CliArgs[0])' requires the native Rust CLI binary. Run 'agent-bounties workspace --help' for supported Workspace commands."
}

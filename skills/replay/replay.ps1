# Builds the player page from a Copilot session log and opens it in the browser (Windows).
# Needs neither Python nor Node: the script only joins files; the log is parsed in the browser.
# Works with Windows PowerShell 5.1 and PowerShell 7. Save this file as UTF-8 with BOM (for 5.1).
#
# Usage:
#   powershell -NoProfile -ExecutionPolicy Bypass -File replay.ps1                    the latest session
#   ... -File replay.ps1 2,5                  prompts 2 and 5 of the latest session (a range like 3-6 works too)
#   ... -File replay.ps1 <session-id> [2,5]   a given session (the start of the id is enough)
#   ... -File replay.ps1 <events.jsonl> [2,5] a given log file
#   ... -File replay.ps1 --sessions           lists the last 10 sessions
#   ... -File replay.ps1 ... --no-open        doesn't open the page, only prints its path
#   ... -File replay.ps1 ... --no-redact      keeps likely secrets (keys, tokens); by default they become [REDACTED]
#
# The page is written to ~\.copilot\replay\<session-id>.html (version 0.3 and earlier wrote to
# ~\.copilot\oynatici\). The Turkish option names --oturumlar and --acma still work.
$ErrorActionPreference = 'Stop'

$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$Root = (Resolve-Path (Join-Path $Here '..\..')).Path
$Template = Join-Path $Root 'copilot_player_template.html'
$Parser = Join-Path $Root 'copilot_log_parser.js'
$LangDir = Join-Path $Root 'locales'
$CopilotHome = if ($env:COPILOT_HOME) { $env:COPILOT_HOME } else { Join-Path $HOME '.copilot' }
$State = Join-Path $CopilotHome 'session-state'
$OutDir = Join-Path $CopilotHome 'replay'

function Fail($m) { [Console]::Error.WriteLine("replay: $m"); exit 1 }
if (-not (Test-Path $Template) -or -not (Test-Path $Parser) -or -not (Test-Path $LangDir)) { Fail "template, parser or language files not found ($Root)" }
if (-not (Test-Path $State)) { Fail "no session folder: $State" }

$Utf8 = New-Object System.Text.UTF8Encoding($false)
# Opened shared so the log can be read while Copilot is still writing it
function Read-Text($path) {
  $fs = New-Object System.IO.FileStream($path, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::ReadWrite)
  try { $sr = New-Object System.IO.StreamReader($fs, $Utf8, $true); return $sr.ReadToEnd() } finally { $fs.Dispose() }
}
function Get-Field($dir, $name) {
  $y = Join-Path $dir 'workspace.yaml'
  if (-not (Test-Path $y)) { return '' }
  foreach ($s in (Read-Text $y) -split "`r?`n") {
    if ($s -match "^${name}:\s*(.*)$") { return ($Matches[1] -replace '^"(.*)"$', '$1') }
  }
  return ''
}
function Get-Sessions {
  Get-ChildItem -Path $State -Directory | ForEach-Object { Get-Item -LiteralPath (Join-Path $_.FullName 'events.jsonl') -ErrorAction SilentlyContinue } |
    Where-Object { $_ } | Sort-Object LastWriteTime -Descending
}

$Open = $true; $Redact = $true; $Log = $null; $Prompts = $null
foreach ($a in $args) {
  $a = [string]$a
  if ($a -eq '--no-open' -or $a -eq '--acma') { $Open = $false }
  elseif ($a -eq '--no-redact') { $Redact = $false }
  elseif ($a -eq '--sessions' -or $a -eq '--oturumlar') {
    Get-Sessions | Select-Object -First 10 | ForEach-Object {
      $id = $_.Directory.Name
      '{0}  {1}  {2}' -f $id.Substring(0, [Math]::Min(8, $id.Length)), $_.LastWriteTime.ToString('yyyy-MM-dd HH:mm'), (Get-Field $_.DirectoryName 'name')
    }
    exit 0
  }
  elseif ($a -eq '-h' -or $a -eq '--help') { Get-Content -LiteralPath $MyInvocation.MyCommand.Path -TotalCount 15 -Encoding UTF8 | Select-Object -Skip 1 | ForEach-Object { $_ -replace '^# ?', '' }; exit 0 }
  elseif ($a -match '^\d+([,-]\d+)*$') { $Prompts = $a }
  elseif (Test-Path -LiteralPath $a -PathType Leaf) { $Log = (Resolve-Path -LiteralPath $a).Path }
  else {
    $k = Get-ChildItem -Path $State -Directory -Filter "$a*" | ForEach-Object { Get-Item -LiteralPath (Join-Path $_.FullName 'events.jsonl') -ErrorAction SilentlyContinue } |
      Where-Object { $_ } | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if (-not $k) { Fail "session not found: $a (list them with --sessions)" }
    $Log = $k.FullName
  }
}
if (-not $Log) {
  $k = Get-Sessions | Select-Object -First 1
  if (-not $k) { Fail "no session logs at all: $State" }
  $Log = $k.FullName
}

$LogDir = Split-Path -Parent $Log
$Id = if ((Split-Path -Leaf $Log) -eq 'events.jsonl') { Split-Path -Leaf $LogDir } else { [IO.Path]::GetFileNameWithoutExtension($Log) }
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$Out = Join-Path $OutDir "$Id.html"

# A JSON string: backslash, quote and control characters escaped
function ConvertTo-JsonText($s) {
  $b = New-Object System.Text.StringBuilder
  foreach ($c in $s.ToCharArray()) {
    if ($c -eq '\') { [void]$b.Append('\\') }
    elseif ($c -eq '"') { [void]$b.Append('\"') }
    elseif ([int]$c -lt 32) { [void]$b.Append(('\u{0:x4}' -f [int]$c)) }
    else { [void]$b.Append($c) }
  }
  return '"' + $b.ToString() + '"'
}
$Settings = '{"home": ' + (ConvertTo-JsonText $HOME)
if ($Prompts) { $Settings += ', "prompts": ' + (ConvertTo-JsonText $Prompts) }
$Name = Get-Field $LogDir 'name'
if ($Name) { $Settings += ', "session": ' + (ConvertTo-JsonText $Name) }
if (-not $Redact) { $Settings += ', "redact": false' }
# Which client ran the harness (Copilot CLI, VS Code...) is written only in workspace.yaml
$Client = Get-Field $LogDir 'client_name'
if ($Client) { $Settings += ', "client": ' + (ConvertTo-JsonText $Client) }
$Settings += '}'

# Language files (locales/<lang>.json): embedded as {"en": <en.json>, "tr": <tr.json>}
$Langs = Get-ChildItem -LiteralPath $LangDir -Filter '*.json' | Sort-Object Name |
  ForEach-Object { (ConvertTo-JsonText $_.BaseName) + ': ' + (Read-Text $_.FullName).TrimEnd() }
if (-not $Langs) { Fail "no language files: $LangDir" }
$LangsJson = '{' + (@($Langs) -join ', ') + '}'

# Replace the marker lines with the files. In JSON "<" can only occur inside a string; writing it as \u003c
# doesn't change the value, but a "</script>" or "<!--" in the log can't break the page.
$Esc = '\u003c'

# Likely secrets (keys, tokens, private keys, passwords in URLs) in the log are written as [REDACTED] before embedding.
# The table is the same as SECRETS in copilot_log_parser.js and in replay.sh: pattern, shortest and longest match
# (0 = no limit), text kept before and after. [regex]::Replace is case-sensitive, unlike the -replace operator.
$Secrets = @(
  @('-----BEGIN [A-Z ]*PRIVATE KEY-----[^"]*-----END [A-Z ]*PRIVATE KEY-----', 0, 0, '', ''),
  @('gh[pousr]_[A-Za-z0-9]+', 40, 0, '', ''),
  @('github_pat_[A-Za-z0-9_]+', 40, 0, '', ''),
  @('sk-(ant|proj|svcacct)-[A-Za-z0-9_-]+', 30, 0, '', ''),
  @('sk-[A-Za-z0-9]+', 35, 0, '', ''),
  @('(AKIA|ASIA)[0-9A-Z]+', 20, 20, '', ''),
  @('AIza[0-9A-Za-z_-]+', 39, 39, '', ''),
  @('xox[abprs]-[A-Za-z0-9-]+', 24, 0, '', ''),
  @('eyJ[A-Za-z0-9_-]+[.]eyJ[A-Za-z0-9_-]+[.][A-Za-z0-9_-]+', 40, 0, '', ''),
  @('://[^/ :@"\\]+:[^/ :@"\\]+@', 0, 0, '://', '@')
)
function Hide-Secrets($s) {
  foreach ($r in $Secrets) {
    $min = $r[1]; $max = $r[2]; $pre = $r[3]; $post = $r[4]
    $s = [regex]::Replace($s, $r[0], [System.Text.RegularExpressions.MatchEvaluator] {
      param($m)
      if (($min -and $m.Length -lt $min) -or ($max -and $m.Length -gt $max)) { $m.Value } else { $pre + '[REDACTED]' + $post }
    })
  }
  return $s
}
$sb = New-Object System.Text.StringBuilder
foreach ($line in (Read-Text $Template) -split "`n") {
  $t = $line.TrimEnd("`r")
  if ($t -eq '//__PARSER__') { [void]$sb.Append((Read-Text $Parser)).Append("`n") }
  elseif ($t -eq '//__EVENTS__') { $logText = Read-Text $Log; if ($Redact) { $logText = Hide-Secrets $logText }; [void]$sb.Append($logText.Replace('<', $Esc)).Append("`n") }
  elseif ($t -eq '//__SETTINGS__') { [void]$sb.Append($Settings.Replace('<', $Esc)).Append("`n") }
  elseif ($t -eq '//__LANGS__') { [void]$sb.Append($LangsJson.Replace('<', $Esc)).Append("`n") }
  else { [void]$sb.Append($line).Append("`n") }
}
$text = $sb.ToString()
if ($text.EndsWith("`n`n")) { $text = $text.Substring(0, $text.Length - 1) }
[IO.File]::WriteAllText($Out, $text, $Utf8)

Write-Output $Out
if ($Open) { Start-Process -FilePath $Out }

# Copilot oturum logundan oynatıcı sayfası üretir ve tarayıcıda açar (Windows).
# Python ya da Node gerekmez: betik yalnızca dosyaları birleştirir, log tarayıcıda ayrıştırılır.
# Windows PowerShell 5.1 ve PowerShell 7 ile çalışır. Bu dosya UTF-8 BOM'lu kaydedilmeli (5.1 için).
#
# Kullanım:
#   powershell -NoProfile -ExecutionPolicy Bypass -File replay.ps1                    en son oturum
#   ... -File replay.ps1 2,5                  en son oturumun 2. ve 5. prompt'u (3-6 gibi aralık da olur)
#   ... -File replay.ps1 <oturum-id> [2,5]    belirli bir oturum (id'nin başı yeter)
#   ... -File replay.ps1 <events.jsonl> [2,5] belirli bir log dosyası
#   ... -File replay.ps1 --oturumlar          son 10 oturumu listeler
#   ... -File replay.ps1 ... --acma           sayfayı açmaz, yalnızca yolunu yazar
$ErrorActionPreference = 'Stop'

$Burasi = Split-Path -Parent $MyInvocation.MyCommand.Path
$Kok = (Resolve-Path (Join-Path $Burasi '..\..')).Path
$Sablon = Join-Path $Kok 'copilot_player_template.html'
$Ayristirici = Join-Path $Kok 'copilot_log_ayristirici.js'
$DilKlasoru = Join-Path $Kok 'locales'
$CopilotEv = if ($env:COPILOT_HOME) { $env:COPILOT_HOME } else { Join-Path $HOME '.copilot' }
$Durum = Join-Path $CopilotEv 'session-state'
$CiktiKlasoru = Join-Path $CopilotEv 'oynatici'

function Hata($m) { [Console]::Error.WriteLine("replay: $m"); exit 1 }
if (-not (Test-Path $Sablon) -or -not (Test-Path $Ayristirici) -or -not (Test-Path $DilKlasoru)) { Hata "şablon, ayrıştırıcı ya da dil dosyaları bulunamadı ($Kok)" }
if (-not (Test-Path $Durum)) { Hata "oturum klasörü yok: $Durum" }

$Utf8 = New-Object System.Text.UTF8Encoding($false)
# Copilot logu yazarken de okunabilsin diye paylaşımlı açılır
function Oku($yol) {
  $fs = New-Object System.IO.FileStream($yol, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::ReadWrite)
  try { $sr = New-Object System.IO.StreamReader($fs, $Utf8, $true); return $sr.ReadToEnd() } finally { $fs.Dispose() }
}
function Alan($klasor, $ad) {
  $y = Join-Path $klasor 'workspace.yaml'
  if (-not (Test-Path $y)) { return '' }
  foreach ($s in (Oku $y) -split "`r?`n") {
    if ($s -match "^${ad}:\s*(.*)$") { return ($Matches[1] -replace '^"(.*)"$', '$1') }
  }
  return ''
}
function Oturumlar {
  Get-ChildItem -Path $Durum -Directory | ForEach-Object { Get-Item -LiteralPath (Join-Path $_.FullName 'events.jsonl') -ErrorAction SilentlyContinue } |
    Where-Object { $_ } | Sort-Object LastWriteTime -Descending
}

$Ac = $true; $Log = $null; $Promptlar = $null
foreach ($a in $args) {
  $a = [string]$a
  if ($a -eq '--acma') { $Ac = $false }
  elseif ($a -eq '--oturumlar') {
    Oturumlar | Select-Object -First 10 | ForEach-Object {
      $id = $_.Directory.Name
      '{0}  {1}  {2}' -f $id.Substring(0, [Math]::Min(8, $id.Length)), $_.LastWriteTime.ToString('yyyy-MM-dd HH:mm'), (Alan $_.DirectoryName 'name')
    }
    exit 0
  }
  elseif ($a -eq '-h' -or $a -eq '--help') { Get-Content -LiteralPath $MyInvocation.MyCommand.Path -TotalCount 11 -Encoding UTF8 | Select-Object -Skip 1 | ForEach-Object { $_ -replace '^# ?', '' }; exit 0 }
  elseif ($a -match '^\d+([,-]\d+)*$') { $Promptlar = $a }
  elseif (Test-Path -LiteralPath $a -PathType Leaf) { $Log = (Resolve-Path -LiteralPath $a).Path }
  else {
    $k = Get-ChildItem -Path $Durum -Directory -Filter "$a*" | ForEach-Object { Get-Item -LiteralPath (Join-Path $_.FullName 'events.jsonl') -ErrorAction SilentlyContinue } |
      Where-Object { $_ } | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if (-not $k) { Hata "oturum bulunamadı: $a (--oturumlar ile listeleyin)" }
    $Log = $k.FullName
  }
}
if (-not $Log) {
  $k = Oturumlar | Select-Object -First 1
  if (-not $k) { Hata "hiç oturum logu yok: $Durum" }
  $Log = $k.FullName
}

$LogKlasoru = Split-Path -Parent $Log
$Id = if ((Split-Path -Leaf $Log) -eq 'events.jsonl') { Split-Path -Leaf $LogKlasoru } else { [IO.Path]::GetFileNameWithoutExtension($Log) }
New-Item -ItemType Directory -Force -Path $CiktiKlasoru | Out-Null
$Cikti = Join-Path $CiktiKlasoru "$Id.html"

# JSON metni: ters bölü, tırnak ve kontrol karakterleri kaçışlı
function JsonMetin($s) {
  $b = New-Object System.Text.StringBuilder
  foreach ($c in $s.ToCharArray()) {
    if ($c -eq '\') { [void]$b.Append('\\') }
    elseif ($c -eq '"') { [void]$b.Append('\"') }
    elseif ([int]$c -lt 32) { [void]$b.Append(('\u{0:x4}' -f [int]$c)) }
    else { [void]$b.Append($c) }
  }
  return '"' + $b.ToString() + '"'
}
$Ayarlar = '{"home": ' + (JsonMetin $HOME)
if ($Promptlar) { $Ayarlar += ', "promptlar": ' + (JsonMetin $Promptlar) }
$Ad = Alan $LogKlasoru 'name'
if ($Ad) { $Ayarlar += ', "oturum": ' + (JsonMetin $Ad) }
$Ayarlar += '}'

# Dil dosyaları (locales/<dil>.json): {"tr": <tr.json>, "en": <en.json>} olarak gömülür
$Diller = Get-ChildItem -LiteralPath $DilKlasoru -Filter '*.json' | Sort-Object Name |
  ForEach-Object { (JsonMetin $_.BaseName) + ': ' + (Oku $_.FullName).TrimEnd() }
if (-not $Diller) { Hata "dil dosyası yok: $DilKlasoru" }
$DillerJson = '{' + (@($Diller) -join ', ') + '}'

# İşaret satırlarını dosyalarla değiştir. JSON'da "<" yalnızca metin içinde geçebilir; onu \u003c yazmak
# değeri değiştirmez ama logdaki "</script>" ya da "<!--" sayfayı bozamaz.
$Kac = '\u003c'
$sb = New-Object System.Text.StringBuilder
foreach ($satir in (Oku $Sablon) -split "`n") {
  $t = $satir.TrimEnd("`r")
  if ($t -eq '//__AYRISTIRICI__') { [void]$sb.Append((Oku $Ayristirici)).Append("`n") }
  elseif ($t -eq '//__OLAYLAR__') { [void]$sb.Append((Oku $Log).Replace('<', $Kac)).Append("`n") }
  elseif ($t -eq '//__AYARLAR__') { [void]$sb.Append($Ayarlar.Replace('<', $Kac)).Append("`n") }
  elseif ($t -eq '//__DILLER__') { [void]$sb.Append($DillerJson.Replace('<', $Kac)).Append("`n") }
  else { [void]$sb.Append($satir).Append("`n") }
}
$metin = $sb.ToString()
if ($metin.EndsWith("`n`n")) { $metin = $metin.Substring(0, $metin.Length - 1) }
[IO.File]::WriteAllText($Cikti, $metin, $Utf8)

Write-Output $Cikti
if ($Ac) { Start-Process -FilePath $Cikti }

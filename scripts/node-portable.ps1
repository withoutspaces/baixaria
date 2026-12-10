# Baixa um Node portátil para .runtime\node. Usado pelo Baixaria.bat quando não há Node 18+ instalado.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue' # a barra de progresso deixa o download muito lento
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$rt = Join-Path (Split-Path -Parent $PSScriptRoot) '.runtime'
$arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
$base = 'https://nodejs.org/dist/latest-v24.x'

$sums = (Invoke-WebRequest "$base/SHASUMS256.txt" -UseBasicParsing).Content
$line = $sums -split "`n" | Where-Object { $_ -match " node-v[\d.]+-win-$arch\.zip$" } | Select-Object -First 1
if (-not $line) { throw "Nao achei o Node para win-$arch." }
$hash, $file = $line.Trim() -split '\s+'

if (Test-Path $rt) { Remove-Item -Recurse -Force $rt }
New-Item -ItemType Directory -Force $rt | Out-Null
$zip = Join-Path $rt $file
Invoke-WebRequest "$base/$file" -OutFile $zip -UseBasicParsing
# confere se o arquivo chegou inteiro
if ((Get-FileHash $zip -Algorithm SHA256).Hash -ne $hash) { throw 'O Node baixado veio corrompido. Tenta de novo.' }

$tmp = Join-Path $rt 'tmp'
Expand-Archive $zip $tmp
Move-Item (Get-ChildItem $tmp | Select-Object -First 1).FullName (Join-Path $rt 'node')
Remove-Item -Recurse -Force $tmp, $zip

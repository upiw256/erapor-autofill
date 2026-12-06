$ErrorActionPreference = 'Stop'

$root = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$releasePath = [System.IO.Path]::GetFullPath((Join-Path $root 'extension-obfuscated'))
$rootPrefix = $root.TrimEnd([System.IO.Path]::DirectorySeparatorChar) + [System.IO.Path]::DirectorySeparatorChar
if (-not $releasePath.StartsWith($rootPrefix, [System.StringComparison]::OrdinalIgnoreCase) -or
    (Split-Path -Leaf $releasePath) -ne 'extension-obfuscated') {
  throw 'Release path is outside the project folder.'
}

if (Test-Path -LiteralPath $releasePath) {
  Remove-Item -LiteralPath $releasePath -Recurse -Force
}
New-Item -ItemType Directory -Path $releasePath | Out-Null

$staticFiles = @('manifest.json', 'popup.html', 'xlsx.full.min.js')
foreach ($file in $staticFiles) {
  Copy-Item -LiteralPath (Join-Path $root $file) -Destination (Join-Path $releasePath $file)
}

$cachePath = Join-Path $root '.npm-cache'
$jsFiles = @('content.js', 'popup.js', 'license-config.js')
foreach ($file in $jsFiles) {
  $sourcePath = Join-Path $root $file
  $outputPath = Join-Path $releasePath $file
  & npx.cmd --yes --cache $cachePath javascript-obfuscator $sourcePath --output $outputPath --target browser-no-eval --compact true --string-array true --string-array-encoding base64 --string-array-threshold 0.5 --rename-globals false --control-flow-flattening false --dead-code-injection false --self-defending false
  if ($LASTEXITCODE -ne 0) {
    throw "Obfuscation failed for $file."
  }
}

$zipPath = Join-Path $root 'erapor-autofill-obfuscated.zip'
Compress-Archive -Path (Join-Path $releasePath '*') -DestinationPath $zipPath -Force
Write-Output "Obfuscated release folder: $releasePath"
Write-Output "Obfuscated release ZIP: $zipPath"

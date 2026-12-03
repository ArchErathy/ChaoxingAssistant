param(
    [string]$ExtensionId,
    [ValidateSet('Chrome', 'Edge')][string]$Browser = 'Chrome',
    [switch]$PromptForBrowser
)
$ErrorActionPreference = 'Stop'
if ($PromptForBrowser) {
    $choice = (Read-Host 'Browser (Chrome or Edge, Enter for Chrome)').Trim()
    if ($choice -in 'Chrome', 'Edge') { $Browser = $choice }
    elseif ($choice) { throw 'Choose Chrome or Edge.' }
}
if (!$ExtensionId) { $ExtensionId = Read-Host "Enter the extension ID shown in $($Browser.ToLowerInvariant())://extensions" }
$ExtensionId = $ExtensionId.Trim().ToLowerInvariant()
if ($ExtensionId -notmatch '^[a-p]{32}$') { throw 'Invalid extension ID' }

$hostDirectory = Join-Path $PSScriptRoot 'native-host'
$manifestPath = Join-Path $hostDirectory 'manifest.installed.json'
$hostPath = Join-Path $hostDirectory 'ocr-host.cmd'
$hostName = 'com.erathy.chaoxing_ocr'
$browserRegistry = @{ Chrome = 'Google\Chrome'; Edge = 'Microsoft\Edge' }
$registryPath = "HKCU:\Software\$($browserRegistry[$Browser])\NativeMessagingHosts\$hostName"
if (Test-Path -LiteralPath $registryPath) {
    $previous = (Get-Item -LiteralPath $registryPath).GetValue('')
    if ($previous -ne $manifestPath) { throw "$Browser OCR is registered at another path: $previous. Uninstall that registration first." }
}
if (!(Test-Path -LiteralPath $hostPath -PathType Leaf)) { throw 'OCR host script is missing.' }
$origins = @()
$hasManifest = Test-Path -LiteralPath $manifestPath
if ($hasManifest) {
    $existing = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($existing.name -ne $hostName -or $existing.type -ne 'stdio') {
        throw 'The existing OCR manifest belongs to a different host.'
    }
    $origins = @($existing.allowed_origins | Where-Object { $_ -cmatch '^chrome-extension://[a-p]{32}/$' })
}
$origin = "chrome-extension://$ExtensionId/"
$manifest = @{
    name = $hostName
    description = 'Local Windows OCR for Chaoxing Assistant'
    path = $hostPath
    type = 'stdio'
    allowed_origins = @(($origins + $origin) | Select-Object -Unique)
}
$stagedManifest = "$manifestPath.$([Guid]::NewGuid().ToString('N')).tmp"
try {
    [IO.File]::WriteAllText($stagedManifest, ($manifest | ConvertTo-Json -Depth 4), [Text.UTF8Encoding]::new($false))
    if ($hasManifest) { [IO.File]::Replace($stagedManifest, $manifestPath, [NullString]::Value) }
    else { [IO.File]::Move($stagedManifest, $manifestPath) }
} finally {
    [IO.File]::Delete($stagedManifest)
}
if (!(Test-Path -LiteralPath $registryPath)) { New-Item -Path $registryPath -Force | Out-Null }
Set-Item -LiteralPath $registryPath -Value $manifestPath
Write-Output "Local OCR registered for $Browser. No administrator permission required."

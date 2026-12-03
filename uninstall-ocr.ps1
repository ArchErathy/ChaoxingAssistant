param(
    [ValidateSet('Chrome', 'Edge')][string]$Browser = 'Chrome',
    [switch]$PromptForBrowser
)
$ErrorActionPreference = 'Stop'
if ($PromptForBrowser) {
    $choice = (Read-Host 'Browser (Chrome or Edge, Enter for Chrome)').Trim()
    if ($choice -in 'Chrome', 'Edge') { $Browser = $choice }
    elseif ($choice) { throw 'Choose Chrome or Edge.' }
}
$browserRegistry = @{ Chrome = 'Google\Chrome'; Edge = 'Microsoft\Edge' }
$registryPath = "HKCU:\Software\$($browserRegistry[$Browser])\NativeMessagingHosts\com.erathy.chaoxing_ocr"
$manifestPath = Join-Path $PSScriptRoot 'native-host\manifest.installed.json'
if (Test-Path -LiteralPath $registryPath) {
    if ((Get-Item -LiteralPath $registryPath).GetValue('') -ne $manifestPath) { throw 'Registration belongs to another directory; not removed.' }
    Remove-Item -LiteralPath $registryPath
}
Write-Output "Local OCR registration cleared for $Browser."

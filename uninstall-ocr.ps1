$ErrorActionPreference = 'Stop'
$registryPath = 'HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.erathy.chaoxing_ocr'
$manifestPath = Join-Path $PSScriptRoot 'native-host\manifest.installed.json'
if (Test-Path -LiteralPath $registryPath) {
    if ((Get-Item -LiteralPath $registryPath).GetValue('') -ne $manifestPath) { throw 'Registration belongs to another directory; not removed.' }
    Remove-Item -LiteralPath $registryPath
}
Write-Output 'This OCR registration removed. No extension files or saved keys were deleted.'

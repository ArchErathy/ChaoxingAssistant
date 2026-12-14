param(
    [string]$ExtensionId,
    [ValidateSet('Chrome', 'Edge')][string]$Browser = 'Chrome',
    [switch]$PromptForBrowser
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'ocr-registration.ps1')
if ($PromptForBrowser) {
    & (Join-Path $PSScriptRoot 'ocr-workbench.ps1') -Browser $Browser
    return
}
if (!$ExtensionId) { $ExtensionId = Read-Host "Extension ID" }
$previous = Get-OcrRegistration $Browser
if ($previous -and $previous -ne $ocrManifest) {
    throw "OCR 已注册到 $previous 。请双击 OCR工作台.cmd，确认迁移或解除注册。"
}
Invoke-OcrChange { Set-OcrRegistration $Browser $ExtensionId $previous }
Write-Output "OCR registration updated for $Browser."

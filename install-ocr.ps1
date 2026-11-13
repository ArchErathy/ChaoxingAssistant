param([string]$ExtensionId)
$ErrorActionPreference = 'Stop'
if (!$ExtensionId) { $ExtensionId = Read-Host 'Enter the extension ID shown in chrome://extensions' }
if ($ExtensionId -notmatch '^[a-p]{32}$') { throw 'Invalid Chrome extension ID' }
$hostDirectory = Join-Path $PSScriptRoot 'native-host'
$manifestPath = Join-Path $hostDirectory 'manifest.installed.json'
$registryPath = 'HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.erathy.chaoxing_ocr'
if (Test-Path -LiteralPath $registryPath) {
    $previous = (Get-Item -LiteralPath $registryPath).GetValue('')
    if ($previous -ne $manifestPath) { throw "OCR is registered at another path: $previous. Uninstall that registration first." }
}
$manifest = @{ name='com.erathy.chaoxing_ocr'; description='Local Windows OCR for Chaoxing Assistant'; path=(Join-Path $hostDirectory 'ocr-host.cmd'); type='stdio'; allowed_origins=@("chrome-extension://$ExtensionId/") }
[IO.File]::WriteAllText($manifestPath, ($manifest | ConvertTo-Json -Depth 4), [Text.UTF8Encoding]::new($false))
New-Item -Path $registryPath -Force | Out-Null
Set-Item -LiteralPath $registryPath -Value $manifestPath
Write-Output 'Local OCR registered for this extension. No administrator permission required.'

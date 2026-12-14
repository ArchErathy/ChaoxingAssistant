$ocrName = 'com.erathy.chaoxing_ocr'
$ocrDirectory = Join-Path $PSScriptRoot 'native-host'
$ocrManifest = Join-Path $ocrDirectory 'manifest.installed.json'
$ocrLauncher = Join-Path $ocrDirectory 'ocr-host.cmd'

function Get-OcrKey([ValidateSet('Chrome','Edge')][string]$Browser) {
    $vendor = @{ Chrome = 'Google\Chrome'; Edge = 'Microsoft\Edge' }
    return "Software\$($vendor[$Browser])\NativeMessagingHosts\$ocrName"
}

function Get-OcrRegistration([string]$Browser) {
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey((Get-OcrKey $Browser))
    if (!$key) { return '' }
    try { return [string]$key.GetValue('') }
    finally { $key.Dispose() }
}

function Read-OcrOrigins {
    if (![IO.File]::Exists($ocrManifest)) { return }
    $existing = [IO.File]::ReadAllText($ocrManifest) | ConvertFrom-Json
    if ($existing.name -ne $ocrName -or $existing.type -ne 'stdio') {
        throw '当前目录的清单格式有误。请先备份 native-host 下的 manifest.installed.json，再移走该文件并重试。'
    }
    $existing.allowed_origins | Where-Object { $_ -cmatch '^chrome-extension://[a-p]{32}/$' }
}

function Test-OcrFiles {
    foreach ($file in @($ocrLauncher, (Join-Path $ocrDirectory 'ocr-host.ps1'))) {
        if (![IO.File]::Exists($file)) { throw "缺少 $file ，请完整解压安装包。" }
    }
}

function Set-OcrRegistration {
    param([string]$Browser, [string]$ExtensionId, [string]$ExpectedPath)
    $id = $ExtensionId.Trim().ToLowerInvariant()
    if ($id -cnotmatch '^[a-p]{32}$') { throw '请从扩展首页复制 32 位扩展 ID。' }
    Test-OcrFiles
    $origins = @(Read-OcrOrigins)
    $config = @{
        name = $ocrName
        description = 'Local Windows OCR for Chaoxing Assistant'
        path = $ocrLauncher
        type = 'stdio'
        allowed_origins = @(($origins + "chrome-extension://$id/") | Select-Object -Unique)
    }
    $temp = "$ocrManifest.$([Guid]::NewGuid().ToString('N')).tmp"
    $backup = "$temp.bak"
    $hadFile = [IO.File]::Exists($ocrManifest)
    $published = $false
    $registry = [Microsoft.Win32.Registry]::CurrentUser
    $subkey = Get-OcrKey $Browser
    try {
        [IO.File]::WriteAllText($temp, ($config | ConvertTo-Json -Depth 4), [Text.UTF8Encoding]::new($false))
        if ((Get-OcrRegistration $Browser) -ne $ExpectedPath) { throw '注册位置已改变，请重新检查后再操作。' }
        if ($hadFile) { [IO.File]::Replace($temp, $ocrManifest, $backup) }
        else { [IO.File]::Move($temp, $ocrManifest) }
        $published = $true
        $key = $registry.CreateSubKey($subkey)
        try { $key.SetValue('', $ocrManifest) }
        finally { $key.Dispose() }
        if ((Get-OcrRegistration $Browser) -ne $ocrManifest) { throw '注册写入未通过验证。' }
    } catch {
        if ($published) {
            if ($hadFile) { [IO.File]::Replace($backup, $ocrManifest, [NullString]::Value) }
            else { [IO.File]::Delete($ocrManifest) }
            if ((Get-OcrRegistration $Browser) -eq $ocrManifest -and $ExpectedPath -ne $ocrManifest) {
                if ($ExpectedPath) {
                    $key = $registry.OpenSubKey($subkey, $true)
                    try { $key.SetValue('', $ExpectedPath) } finally { $key.Dispose() }
                } else { $registry.DeleteSubKey($subkey, $false) }
            }
        }
        throw
    } finally { [IO.File]::Delete($temp) }
    if ($hadFile) { [IO.File]::Delete($backup) }
}

function Remove-OcrRegistration([string]$Browser, [string]$ExpectedPath) {
    if ((Get-OcrRegistration $Browser) -ne $ExpectedPath) { throw '注册位置已改变，请重新检查后再操作。' }
    if ($ExpectedPath) {
        [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKey((Get-OcrKey $Browser), $false)
    }
}

# Chrome and Edge may share a single manifest. Serialize updates from either launcher.
function Invoke-OcrChange([scriptblock]$Action) {
    $mutex = [Threading.Mutex]::new($false, 'Local\ChaoxingAssistant.OcrRegistration')
    try {
        try { $locked = $mutex.WaitOne(5000) }
        catch [Threading.AbandonedMutexException] { $locked = $true }
        if (!$locked) { throw '另一个工作台正在更新，请稍后重试。' }
        try { & $Action } finally { $mutex.ReleaseMutex() }
    } finally { $mutex.Dispose() }
}

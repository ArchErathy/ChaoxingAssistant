param([ValidateSet('Chrome','Edge')][string]$Browser = 'Chrome', [switch]$ShowRemoval)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationFramework
. (Join-Path $PSScriptRoot 'ocr-registration.ps1')
$version = (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
$window = [Windows.Markup.XamlReader]::Parse([IO.File]::ReadAllText((Join-Path $PSScriptRoot 'ocr-workbench.xaml')))
$window.MaxHeight = [Windows.SystemParameters]::WorkArea.Height
$ui = @{}
foreach ($name in 'Browser','State','Engine','Previous','Folder','ExtensionId','Install','Check','Result','Remove','Directory','Guide','Version') {
    $ui[$name] = $window.FindName($name)
}
$ui.Version.Text = "学习通助手  $version　·　仅管理当前 Windows 用户"
$ui.Folder.Text = $ui.Folder.ToolTip = $PSScriptRoot
$ui.Browser.SelectedIndex = [int]($Browser -eq 'Edge')

function Show-OcrStatus([string]$Message, [bool]$Failed = $false) {
    $ui.Result.Text = $Message
    $ui.Result.Foreground = if ($Failed) { '#A6332B' } else { '#165A62' }
}

function Update-OcrView([switch]$ResetId) {
    $script:chosen = $ui.Browser.SelectedItem.Content
    if ($ResetId) { $ui.ExtensionId.Clear() }
    $ui.Install.IsEnabled = $ui.Remove.IsEnabled = $false
    $ui.Engine.Text = $ui.Previous.Text = ''
    $ui.State.Text = '正在检查注册信息'
    $ui.Previous.ToolTip = $null
    try {
        $script:registered = Get-OcrRegistration $chosen
        $ui.Remove.IsEnabled = [bool]$registered
        $ui.Previous.Text = if ($registered) { $registered } else { '未注册' }
        $ui.Previous.ToolTip = $registered
        $ui.State.Foreground = '#985300'
        $ui.State.Text = if (!$registered) { "$chosen 尚未安装" }
            elseif (![IO.File]::Exists($registered)) { '原清单已丢失，可以直接修复' }
            elseif ($registered -ne $ocrManifest) { '已绑定其他目录，可迁移至此处' }
            else { '已注册到当前目录' }
        Test-OcrFiles
        $origins = @(Read-OcrOrigins)
        if ($registered -eq $ocrManifest -and $origins.Count) {
            if ($ResetId -and $origins.Count -eq 1) { $ui.ExtensionId.Text = $origins[0].Split('/')[2] }
            $config = [IO.File]::ReadAllText($ocrManifest) | ConvertFrom-Json
            if ($config.path -ne $ocrLauncher) { $ui.State.Text = '宿主路径已变化，请更新 OCR' }
            elseif ($origins -contains "chrome-extension://$($ui.ExtensionId.Text.Trim())/") {
                $ui.State.Foreground = '#087059'
                $ui.State.Text = "$chosen 已注册，扩展 ID 匹配"
            } else { $ui.State.Text = '已注册，请粘贴当前 ID 核对或添加' }
        }
        $language = [Windows.Globalization.Language,Windows,ContentType=WindowsRuntime]::new('zh-Hans-CN')
        $engine = [Windows.Media.Ocr.OcrEngine,Windows,ContentType=WindowsRuntime]::TryCreateFromLanguage($language)
        if (!$engine) { throw '请在 Windows 语言设置中安装简体中文的光学字符识别组件。' }
        $ui.Engine.Text = "Windows 识别引擎可用 · $($engine.RecognizerLanguage.LanguageTag)"
        $ui.Install.IsEnabled = $true
        Show-OcrStatus '安装后回到扩展首页点「检查 OCR」，验证浏览器连接。'
        return $true
    } catch {
        Show-OcrStatus $_.Exception.Message $true
        return $false
    }
}

function Confirm-OcrChange([string]$Message) {
    return [Windows.MessageBox]::Show($window, $Message, '确认更改', 'YesNo', 'Question', 'No') -eq 'Yes'
}
$ui.Browser.Add_SelectionChanged({ $null = Update-OcrView -ResetId })
$ui.ExtensionId.Add_TextChanged({
    if ($ui.State.Text -like '*ID 匹配') {
        $ui.State.Text = 'ID 已变更，点「重新检查」核对'
        $ui.State.Foreground = '#985300'
        Show-OcrStatus '如果更换了扩展 ID，请点「一键安装 / 更新 OCR」。'
    }
})
$ui.Check.Add_Click({ $null = Update-OcrView })
$ui.Install.Add_Click({
    try {
        if (!(Update-OcrView)) { return }
        $id = $ui.ExtensionId.Text.Trim().ToLowerInvariant()
        if ($id -cnotmatch '^[a-p]{32}$') { throw '请从扩展首页复制 32 位扩展 ID。' }
        if ($registered -and $registered -ne $ocrManifest) {
            $prompt = "将 $chosen 的 OCR 注册从以下位置迁移到当前目录吗？" + [Environment]::NewLine +
                $registered + [Environment]::NewLine + "→ $ocrManifest" + [Environment]::NewLine +
                '旧目录的文件会保留。其他个人资料如需使用，请在此目录添加各自的 ID。'
            if (!(Confirm-OcrChange $prompt)) { Show-OcrStatus '已取消迁移，原注册已保留。'; return }
        }
        Invoke-OcrChange { Set-OcrRegistration $chosen $id $registered }
        if (Update-OcrView) { Show-OcrStatus "已更新 $chosen 的 OCR 注册。请回到扩展首页点「检查 OCR」。" }
    } catch { Show-OcrStatus $_.Exception.Message $true }
})
$ui.Remove.Add_Click({
    try {
        $path = Get-OcrRegistration $chosen
        if (!$path) { $null = Update-OcrView; return }
        if (!(Confirm-OcrChange ("解除 $chosen 的 OCR 注册吗？该浏览器的所有个人资料都会受影响，文件会保留。" + [Environment]::NewLine + $path))) { return }
        Invoke-OcrChange { Remove-OcrRegistration $chosen $path }
        $null = Update-OcrView -ResetId
        Show-OcrStatus "已解除 $chosen 的 OCR 注册。"
    } catch { Show-OcrStatus $_.Exception.Message $true }
})
$ui.Directory.Add_Click({ Invoke-Item -LiteralPath $PSScriptRoot })
$ui.Guide.Add_Click({ Invoke-Item -LiteralPath (Join-Path $PSScriptRoot '使用说明.txt') })
$null = Update-OcrView -ResetId
if ($ShowRemoval -and $registered) { Show-OcrStatus '请核对浏览器和注册位置，再点右下角「解除注册」。' }
$null = $window.ShowDialog()

param([string]$Origin)
$ErrorActionPreference = 'Stop'
$config = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'manifest.installed.json') -Raw -Encoding UTF8 | ConvertFrom-Json
if (!$Origin -or $Origin -notin $config.allowed_origins) { exit 2 }
$inputStream = [Console]::OpenStandardInput()
$outputStream = [Console]::OpenStandardOutput()
function Read-Bytes([int]$Count) {
    $buffer = New-Object byte[] $Count
    $offset = 0
    while ($offset -lt $Count) {
        $n = $inputStream.Read($buffer, $offset, $Count - $offset)
        if ($n -eq 0) { if ($offset -eq 0) { return $null }; throw 'Incomplete native message' }
        $offset += $n
    }
    return ,$buffer
}
function Write-Frame($Value) {
    $bytes = [Text.Encoding]::UTF8.GetBytes(($Value | ConvertTo-Json -Compress -Depth 10))
    if ($bytes.Length -gt 900000) { throw 'OCR response too large' }
    $header = [BitConverter]::GetBytes([uint32]$bytes.Length)
    $outputStream.Write($header, 0, 4)
    $outputStream.Write($bytes, 0, $bytes.Length)
    $outputStream.Flush()
}
function Await-WinRt($Operation, [type]$ResultType) {
    $task = $script:asTask.MakeGenericMethod($ResultType).Invoke($null, @($Operation))
    return $task.GetAwaiter().GetResult()
}
$engine = $null
function Initialize-Ocr {
    if ($script:engine) { return }
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $script:asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() |
        Where-Object { $_.Name -eq 'AsTask' -and $_.IsGenericMethodDefinition -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } |
        Select-Object -First 1
    $script:streamType = [Windows.Storage.Streams.InMemoryRandomAccessStream,Windows,ContentType=WindowsRuntime]
    $script:writerType = [Windows.Storage.Streams.DataWriter,Windows,ContentType=WindowsRuntime]
    $script:decoderType = [Windows.Graphics.Imaging.BitmapDecoder,Windows,ContentType=WindowsRuntime]
    $script:bitmapType = [Windows.Graphics.Imaging.SoftwareBitmap,Windows,ContentType=WindowsRuntime]
    $script:resultType = [Windows.Media.Ocr.OcrResult,Windows,ContentType=WindowsRuntime]
    $script:ocrType = [Windows.Media.Ocr.OcrEngine,Windows,ContentType=WindowsRuntime]
    $language = [Windows.Globalization.Language,Windows,ContentType=WindowsRuntime]::new('zh-Hans-CN')
    $script:engine = $ocrType::TryCreateFromLanguage($language)
    if (-not $script:engine) { throw '未安装 Windows 简体中文 OCR 语言组件' }
}
while ($true) {
    $header = Read-Bytes 4
    if ($null -eq $header) { break }
    $length = [BitConverter]::ToUInt32($header, 0)
    if ($length -lt 2 -or $length -gt 16000000) { break }
    $payload = Read-Bytes ([int]$length)
    if ($null -eq $payload) { break }
    $request = $null
    try {
        $request = [Text.Encoding]::UTF8.GetString($payload) | ConvertFrom-Json
        if (-not ($request.id -is [string]) -or $request.id.Length -gt 80) { throw 'Invalid request id' }
        Initialize-Ocr
        if ($request.type -eq 'ping') {
            Write-Frame @{ id=$request.id; ok=$true; language=$engine.RecognizerLanguage.LanguageTag; maxDimension=$ocrType::MaxImageDimension }
            continue
        }
        if ($request.type -ne 'ocr' -or -not ($request.png -is [string]) -or $request.png.Length -gt 12000000) { throw 'Invalid OCR request' }
        $timer = [Diagnostics.Stopwatch]::StartNew()
        $bytes = [Convert]::FromBase64String($request.png)
        if ($bytes.Length -gt 8000000 -or $bytes.Length -lt 8 -or [BitConverter]::ToString($bytes,0,8) -ne '89-50-4E-47-0D-0A-1A-0A') { throw 'Only bounded PNG input is supported' }
        $stream = $streamType::new()
        $bitmap = $null
        try {
            $writer = $writerType::new($stream)
            try {
                $writer.WriteBytes($bytes)
                $null = Await-WinRt ($writer.StoreAsync()) ([uint32])
                $null = $writer.DetachStream()
            } finally { $writer.Dispose() }
            $stream.Seek(0)
            $decoder = Await-WinRt ($decoderType::CreateAsync($stream)) $decoderType
            if ($decoder.PixelWidth -gt 2400 -or $decoder.PixelHeight -gt 2400) { throw 'Image must fit within 2400 x 2400' }
            $bitmap = Await-WinRt ($decoder.GetSoftwareBitmapAsync()) $bitmapType
            $result = Await-WinRt ($engine.RecognizeAsync($bitmap)) $resultType
            $words = @($result.Lines | ForEach-Object { $_.Words } | ForEach-Object {
                @{ text=$_.Text; x=$_.BoundingRect.X; y=$_.BoundingRect.Y; width=$_.BoundingRect.Width; height=$_.BoundingRect.Height }
            })
            $timer.Stop()
            Write-Frame @{ id=$request.id; ok=$true; language=$engine.RecognizerLanguage.LanguageTag; elapsedMs=$timer.ElapsedMilliseconds; words=$words }
        } finally {
            if ($bitmap) { $bitmap.Dispose() }
            $stream.Dispose()
        }
    } catch {
        Write-Frame @{ id=$request.id; ok=$false; error=$_.Exception.Message }
    }
}

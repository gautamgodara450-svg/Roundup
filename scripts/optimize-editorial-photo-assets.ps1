$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$editorialDirectory = [System.IO.Path]::GetFullPath("$PSScriptRoot\..\artifacts\editorial-2026-11-21")
$photoDownloads = Get-Content -LiteralPath "$editorialDirectory\photo-downloads.json" -Raw -Encoding UTF8 | ConvertFrom-Json
$photoJpegCodec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object MimeType -eq 'image/jpeg'
$photoJpegParams = New-Object System.Drawing.Imaging.EncoderParameters(1)
$photoJpegParams.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]76)
foreach ($property in $photoDownloads.PSObject.Properties) {
    $asset = $property.Value
    $target = "$editorialDirectory\$($asset.id).jpg"
    if (Test-Path -LiteralPath $target) { continue }
    $original = [System.Drawing.Image]::FromFile($asset.path)
    $maximum = if ($asset.kind -eq 'avatar') { 320 } else { 720 }
    $scale = [Math]::Min(1.0, $maximum / [double][Math]::Max($original.Width, $original.Height))
    $newWidth = [Math]::Max(1, [int]($original.Width * $scale))
    $newHeight = [Math]::Max(1, [int]($original.Height * $scale))
    $result = New-Object System.Drawing.Bitmap($newWidth, $newHeight)
    $drawing = [System.Drawing.Graphics]::FromImage($result)
    $drawing.Clear([System.Drawing.Color]::White)
    $drawing.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $drawing.DrawImage($original, 0, 0, $newWidth, $newHeight)
    $result.Save($target, $photoJpegCodec, $photoJpegParams)
    $drawing.Dispose(); $result.Dispose(); $original.Dispose()
}
$photoJpegParams.Dispose()
Write-Output 'Downloaded photos optimized without adding frames or text.'

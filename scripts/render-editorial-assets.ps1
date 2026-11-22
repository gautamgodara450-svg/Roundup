param([string]$Manifest = "$PSScriptRoot\..\artifacts\editorial-2026-11-21\manifest.json")
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$collection = Get-Content -LiteralPath $Manifest -Raw -Encoding UTF8 | ConvertFrom-Json
$jpegCodec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object MimeType -eq 'image/jpeg'
$jpegParameters = New-Object System.Drawing.Imaging.EncoderParameters(1)
$jpegParameters.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]75)
foreach ($asset in $collection.files) {
    $avatar = $asset.kind -eq 'avatar'
    $width = if ($avatar) { 320 } else { 600 }
    $height = if ($avatar) { 320 } else { 750 }
    $bitmap = New-Object System.Drawing.Bitmap($width, $height)
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $graphics.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
    $background = [System.Drawing.ColorTranslator]::FromHtml($asset.background)
    $foreground = [System.Drawing.ColorTranslator]::FromHtml($asset.foreground)
    $graphics.Clear($background)
    if (-not $avatar) { $graphics.ScaleTransform([single](2.0 / 3.0), [single](2.0 / 3.0)) }
    $ink = New-Object System.Drawing.SolidBrush($foreground)
    $format = New-Object System.Drawing.StringFormat
    $format.Trimming = [System.Drawing.StringTrimming]::Word
    if ($avatar) {
        $format.Alignment = [System.Drawing.StringAlignment]::Center
        $format.LineAlignment = [System.Drawing.StringAlignment]::Center
        $font = New-Object System.Drawing.Font('Segoe UI', 96, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
        $graphics.DrawString($asset.text, $font, $ink, [System.Drawing.RectangleF]::new(0, 0, $width, $height), $format)
        $font.Dispose()
        $bitmap.Save($asset.path, [System.Drawing.Imaging.ImageFormat]::Png)
    } else {
        $labelFont = New-Object System.Drawing.Font('Segoe UI', 20, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
        $label = if ($asset.kind -eq 'memes') { 'A LITTLE TOO RELATABLE' } else { 'SOMETHING WORTH KNOWING' }
        $graphics.DrawString($label, $labelFont, $ink, [System.Drawing.PointF]::new(64, 65))
        $pen = New-Object System.Drawing.Pen($foreground, 3)
        $graphics.DrawLine($pen, 64, 120, 836, 120)
        $titleFont = New-Object System.Drawing.Font('Segoe UI', 63, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
        $titleRect = [System.Drawing.RectangleF]::new(64, 166, 772, 270)
        $graphics.DrawString($asset.title, $titleFont, $ink, $titleRect, $format)
        $bodySize = if ($asset.kind -eq 'memes') { 48 } else { 42 }
        $bodyFont = New-Object System.Drawing.Font('Segoe UI', $bodySize, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
        $bodyRect = [System.Drawing.RectangleF]::new(64, 480, 772, 460)
        $measured = $graphics.MeasureString($asset.text, $bodyFont, [System.Drawing.SizeF]::new(772, 10000), $format)
        if ($measured.Height -gt 455) { throw "Text would clip: $($asset.id)" }
        $graphics.DrawString($asset.text, $bodyFont, $ink, $bodyRect, $format)
        $graphics.DrawString($asset.credit, $labelFont, $ink, [System.Drawing.PointF]::new(64, 1030))
        $graphics.DrawString('ROUNDUP', $labelFont, $ink, [System.Drawing.PointF]::new(710, 1030))
        $bitmap.Save($asset.path, $jpegCodec, $jpegParameters)
        $pen.Dispose(); $titleFont.Dispose(); $bodyFont.Dispose(); $labelFont.Dispose()
    }
    $format.Dispose(); $ink.Dispose(); $graphics.Dispose(); $bitmap.Dispose()
}
$jpegParameters.Dispose()
Write-Output "Rendered $($collection.files.Count) original editorial assets."

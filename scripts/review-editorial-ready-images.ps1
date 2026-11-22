$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$reviewRoot = [System.IO.Path]::GetFullPath("$PSScriptRoot\..\artifacts\editorial-ready-posts-2026-11-21")
$reviewPlan = Get-Content -LiteralPath "$reviewRoot\collection-plan.json" -Raw -Encoding UTF8 | ConvertFrom-Json
$reviewDownloads = Get-Content -LiteralPath "$reviewRoot\collection-downloads.json" -Raw -Encoding UTF8 | ConvertFrom-Json
$reviewFont = New-Object System.Drawing.Font('Segoe UI', 13, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
for ($page = 0; $page -lt 10; $page++) {
  $canvas = New-Object System.Drawing.Bitmap(1500, 1500)
  $drawing = [System.Drawing.Graphics]::FromImage($canvas)
  $drawing.Clear([System.Drawing.Color]::White)
  $drawing.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  for ($cell = 0; $cell -lt 25; $cell++) {
    $index = $page * 25 + $cell
    $post = $reviewPlan[$index]
    $asset = $reviewDownloads.($post.postId)
    $x = ($cell % 5) * 300
    $y = [Math]::Floor($cell / 5) * 300
    $drawing.DrawString("$index $($post.postId)", $reviewFont, [System.Drawing.Brushes]::Black, [System.Drawing.PointF]::new($x + 5, $y + 2))
    if (-not $asset) { continue }
    try {
      $image = [System.Drawing.Image]::FromFile($asset.path)
      $scale = [Math]::Min(290.0 / $image.Width, 270.0 / $image.Height)
      $width = [single]($image.Width * $scale)
      $height = [single]($image.Height * $scale)
      $drawing.DrawImage($image, [System.Drawing.RectangleF]::new([single]($x + (300 - $width) / 2), [single]($y + 25 + (270 - $height) / 2), $width, $height))
      $image.Dispose()
    } catch { $drawing.DrawString('Needs individual format review', $reviewFont, [System.Drawing.Brushes]::Gray, [System.Drawing.PointF]::new($x + 5, $y + 100)) }
  }
  $canvas.Save("$reviewRoot\review-$page.jpg", [System.Drawing.Imaging.ImageFormat]::Jpeg)
  $drawing.Dispose()
  $canvas.Dispose()
}
$reviewFont.Dispose()
Write-Output 'Review sheets generated; source images unchanged.'

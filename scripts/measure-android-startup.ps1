param(
  [int]$Runs = 3,
  [string]$Serial = '',
  [string]$PackageName = 'com.roundup.app',
  [string]$Activity = '.MainActivity'
)

$ErrorActionPreference = 'Stop'
if ($Runs -lt 1 -or $Runs -gt 10) { throw 'Runs must be between 1 and 10.' }
$adbCommand = Get-Command adb -ErrorAction SilentlyContinue
$adbPath = if ($adbCommand) { $adbCommand.Source } else { Join-Path $env:LOCALAPPDATA 'Android\Sdk\platform-tools\adb.exe' }
if (!(Test-Path -LiteralPath $adbPath)) { throw 'Android platform-tools adb is unavailable.' }
$deviceArguments = if ($Serial) { @('-s', $Serial) } else { @() }
$packageInfo = (& $adbPath @deviceArguments shell dumpsys package $PackageName) -join "`n"
if ($LASTEXITCODE -ne 0) { throw 'Could not inspect the installed package.' }
$debugBuild = $packageInfo -match '\bDEBUGGABLE\b'
if ($debugBuild) { Write-Warning 'Debug/Metro build: do not compare these timings with store apps.' }

$times = @()
for ($run = 1; $run -le $Runs; $run++) {
  # Stop only this app's process. Never clear storage or sign the user out.
  $output = (& $adbPath @deviceArguments shell am start -W -S -n "$PackageName/$Activity") -join "`n"
  if ($LASTEXITCODE -ne 0 -or $output -notmatch 'TotalTime:\s*(\d+)') { throw "Startup measurement failed: $output" }
  $elapsed = [int]$Matches[1]
  $times += $elapsed
  Write-Output "Cold launch ${run}: ${elapsed} ms"
}
$ordered = @($times | Sort-Object)
Write-Output (ConvertTo-Json -Compress @{
  debuggable = $debugBuild
  runs = $times
  minimumMs = $ordered[0]
  medianMs = $ordered[[math]::Floor($ordered.Count / 2)]
  maximumMs = $ordered[-1]
})

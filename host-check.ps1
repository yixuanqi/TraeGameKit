# Run in a dedicated TRAE Beta terminal. Does not publish or edit the game.
param([switch]$HostOnly, [switch]$ListOnly, [switch]$Diagnose, [string]$HostDiscovery, [string]$BetaExe)
$ErrorActionPreference = 'Stop'
function Invoke-ProbeStep {
  param([string]$Program, [string[]]$Arguments)
  & $Program @Arguments
  if ($LASTEXITCODE -ne 0) { throw "Step failed ($LASTEXITCODE) $Program $Arguments" }
}
Push-Location $PSScriptRoot
try {
  if (-not $Diagnose) {
    Invoke-ProbeStep 'node' @('--version')
    Invoke-ProbeStep 'git' @('rev-parse','HEAD')
  }
  if (-not ($HostOnly -or $ListOnly -or $Diagnose)) {
    Invoke-ProbeStep 'npm.cmd' @('ci','--ignore-scripts','--no-fund','--no-audit')
    Invoke-ProbeStep 'npm.cmd' @('--prefix','planet','ci','--ignore-scripts','--no-fund','--no-audit')
    Invoke-ProbeStep 'npm.cmd' @('--prefix','planet','run','build')
    Invoke-ProbeStep 'npm.cmd' @('--prefix','planet','run','check')
    Invoke-ProbeStep 'node' @('planet/verify.mjs','--run','.','fixture','6','page')
  }
  $probeArgs = @('planet/host.mjs')
  $instances = @(Get-Process -Name 'Trae CN - Beta' -ErrorAction SilentlyContinue)
  $probeArgs += @('--processes', [string]$instances.Count)
  try {
    $pipes = @([IO.Directory]::GetFiles('\\.\pipe\') | Where-Object { $_.StartsWith('\\.\pipe\trae-app-dev-') })
    $probeArgs += @('--pipes', [string]$pipes.Count)
  } catch { } # Unknown on restricted machines.
  if (!$BetaExe) {
    $BetaExe = $instances | Where-Object Path | Select-Object -First 1 -ExpandProperty Path
    if (!$BetaExe) {
      try {
        $link = Join-Path ([Environment]::GetFolderPath('Programs')) 'TRAE CN - Beta\TRAE CN - Beta.lnk'
        if (Test-Path -LiteralPath $link) {
          $target = (New-Object -ComObject WScript.Shell).CreateShortcut($link).TargetPath
          if ($target -match '^[A-Za-z]:\\.*\\Trae CN - Beta\.exe$') { $BetaExe = $target }
        }
      } catch { }
    }
  }
  if ($BetaExe -and (Test-Path -LiteralPath $BetaExe -PathType Leaf)) {
    $file = Get-Item -LiteralPath $BetaExe
    $probeArgs += @('--exe', $file.FullName)
    if ($file.VersionInfo.ProductVersion) { $probeArgs += @('--version', $file.VersionInfo.ProductVersion) }
  }
  if ($Diagnose) { $probeArgs += '--diagnose' }
  if ($ListOnly) { $probeArgs += '--list' }
  if ($HostDiscovery) { $probeArgs += @('--discovery', $HostDiscovery) }
  & node @probeArgs
  $result = $LASTEXITCODE
  if ($result -ne 0) { exit $result }
} finally { Pop-Location }

# Run in a dedicated TRAE Beta terminal. Does not publish or edit the game.
param([switch]$HostOnly, [switch]$ListOnly, [string]$HostDiscovery)
$ErrorActionPreference = 'Stop'
function Invoke-ProbeStep {
  param([string]$Program, [string[]]$Arguments)
  & $Program @Arguments
  if ($LASTEXITCODE -ne 0) { throw "Step failed ($LASTEXITCODE) $Program $Arguments" }
}
Push-Location $PSScriptRoot
try {
  Invoke-ProbeStep 'node' @('--version')
  Invoke-ProbeStep 'git' @('rev-parse','HEAD')
  if (-not ($HostOnly -or $ListOnly)) {
    Invoke-ProbeStep 'npm.cmd' @('ci','--ignore-scripts','--no-fund','--no-audit')
    Invoke-ProbeStep 'npm.cmd' @('--prefix','planet','ci','--ignore-scripts','--no-fund','--no-audit')
    Invoke-ProbeStep 'npm.cmd' @('--prefix','planet','run','build')
    Invoke-ProbeStep 'npm.cmd' @('--prefix','planet','run','check')
    Invoke-ProbeStep 'node' @('planet/verify.mjs','--run','.','fixture','6','page')
  }
  $probeArgs = @('planet/host.mjs')
  if ($ListOnly) { $probeArgs += '--list' }
  if ($HostDiscovery) { $probeArgs += @('--discovery', $HostDiscovery) }
  & node @probeArgs
  $result = $LASTEXITCODE
  if ($result -ne 0) { exit $result }
} finally { Pop-Location }

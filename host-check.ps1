# Run in a dedicated TRAE Beta terminal. Does not publish or edit the game.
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
  Invoke-ProbeStep 'npm.cmd' @('ci','--ignore-scripts','--no-fund','--no-audit')
  Invoke-ProbeStep 'npm.cmd' @('--prefix','planet','ci','--ignore-scripts','--no-fund','--no-audit')
  Invoke-ProbeStep 'npm.cmd' @('--prefix','planet','run','build')
  Invoke-ProbeStep 'npm.cmd' @('--prefix','planet','run','check')
  Invoke-ProbeStep 'node' @('planet/verify.mjs','--run','.','fixture','6','page')
  Set-Location planet
  $cli = Join-Path $PWD 'node_modules/.bin/trae-app.cmd'
  Invoke-ProbeStep $cli @('hosts','list')
  Invoke-ProbeStep $cli @('dev','--events')
} finally { Pop-Location }

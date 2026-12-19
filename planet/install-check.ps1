# Verify a clean local CLI install without relying on the development node_modules.
[CmdletBinding()]
param([switch]$Offline)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$stage = Join-Path ([IO.Path]::GetTempPath()) ("tgk-install-" + [guid]::NewGuid())
$before = $env:TGK_HOME
New-Item -ItemType Directory -Path $stage | Out-Null
Push-Location -LiteralPath $stage
try {
  $env:TGK_HOME = Join-Path $stage 'jobs'
  foreach ($item in @('package.json','package-lock.json','runner.mjs','state.mjs','segments.mjs','profile.mjs','versions.mjs','goal.mjs','multi.mjs','cost.mjs','probe.mjs','endurance.mjs')) {
    Copy-Item -LiteralPath (Join-Path $root $item) -Destination $stage
  }
  $flags = @('ci','--ignore-scripts','--no-audit','--no-fund')
  if ($Offline) { $flags += '--offline' }
  & npm.cmd @flags
  if ($LASTEXITCODE -ne 0) { throw 'Dependency install failed' }
  if (!(Test-Path -LiteralPath 'node_modules/playwright-core/package.json')) { throw 'Missing browser driver' }
  New-Item -ItemType Directory -Path sample | Out-Null
  Copy-Item -LiteralPath (Join-Path $root 'fixture/index.html') -Destination sample
  git init --quiet --template= sample
  if ($LASTEXITCODE) { throw 'Cannot create isolated sample repository' }
  git -C sample add index.html
  if ($LASTEXITCODE) { throw 'Cannot stage sample' }
  git -C sample -c user.name=TraeGameKit -c user.email=fixture@example.invalid -c commit.gpgSign=false -c core.hooksPath=disabled-hooks commit -qm fixture
  if ($LASTEXITCODE) { throw 'Cannot commit isolated sample' }
  $rev = git -C sample rev-parse HEAD
  if ($LASTEXITCODE) { throw 'Cannot read sample revision' }
  $result = @(node runner.mjs hold sample . 6 page commit $rev)
  if ($LASTEXITCODE -or $result.Count -ne 2) { throw 'Missing start or final receipt' }
  $start = $result[0] | ConvertFrom-Json
  $end = $result[1] | ConvertFrom-Json
  $summary = node runner.mjs summary $start.id | ConvertFrom-Json
  if ($LASTEXITCODE -or $end.status -ne 'passed' -or $summary.status -ne 'passed' -or
      $summary.id -ne $end.id -or $summary.commit -ne $rev -or $summary.elapsed -lt 6 -or
      $summary.samples -lt 1 -or $summary.profile -ne 'page' -or $summary.tree -ne $start.tree) {
    throw 'Local fixture failed or receipt mismatch'
  }
  $summary | ConvertTo-Json -Compress

  # Start in one process, cancel from another and wait for the worker to finalize.
  $other = node runner.mjs start sample . 30 page commit $rev | ConvertFrom-Json
  if ($LASTEXITCODE -or !$other.id -or $other.id -eq $start.id) { throw 'Missing independent task' }
  function Wait-FixtureState([string]$TaskId, [string]$Phase) {
    $timer = [Diagnostics.Stopwatch]::StartNew()
    do {
      Start-Sleep -Milliseconds 250
      $job = node runner.mjs status $TaskId | ConvertFrom-Json
      if ($LASTEXITCODE -or $job.id -ne $TaskId) { throw 'Cannot read task' }
      if ($job.stage -eq 'finished') { return $job }
      if ($Phase -eq 'sampling' -and $job.samples -gt 0) { return $job }
    } while ($timer.Elapsed.TotalSeconds -lt 20)
    throw "Timed out waiting for $Phase"
  }
  try {
    $live = Wait-FixtureState $other.id sampling
    if ($live.status -ne 'running' -or $live.samples -lt 1) { throw 'No live samples' }
  } finally {
    node runner.mjs cancel $other.id | Out-Null
    if ($LASTEXITCODE) { throw 'Cannot request cancellation' }
  }
  $done = Wait-FixtureState $other.id finished
  $receipt = node runner.mjs summary $other.id | ConvertFrom-Json
  if ($LASTEXITCODE -or $done.status -ne 'cancelled' -or $receipt.status -ne 'cancelled' -or
      $receipt.id -ne $other.id -or $receipt.commit -ne $rev -or $receipt.tree -ne $summary.tree -or
      $receipt.samples -lt $live.samples) { throw 'Cancelled receipt mismatch' }
  $receipt | ConvertTo-Json -Compress
} finally {
  Pop-Location
  $env:TGK_HOME = $before
  Write-Host "Local evidence retained in $stage"
}
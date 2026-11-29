<#
  Task "\RF Health\Jobs" (every few minutes, NETWORK SERVICE). Runs
  `npm run jobs` once (scripts/jobs.ts) when this version of the app has it;
  otherwise logs that there is nothing to run. Settings come from .env.local.
#>
param([string]$Root = "C:\RFHealth", [string]$JobsArgs = "")
$App = Join-Path $Root "app"
$Log = Join-Path $Root "logs\jobs.log"
Set-Location $App
$pkg = Get-Content (Join-Path $App "package.json") -Raw | ConvertFrom-Json
$hasScript = $null -ne $pkg.scripts -and $null -ne $pkg.scripts.PSObject.Properties["jobs"]
if (-not (Test-Path (Join-Path $App "scripts\jobs.ts")) -or -not $hasScript) {
  Add-Content -Path $Log -Value "$(Get-Date -Format s) scripts/jobs.ts or the jobs npm script is not in this version; nothing to run"
  exit 0
}
Add-Content -Path $Log -Value "$(Get-Date -Format s) npm run jobs $JobsArgs"
if ($JobsArgs) { & npm.cmd run --silent jobs -- $JobsArgs.Split(" ") *>> $Log } else { & npm.cmd run --silent jobs *>> $Log }
Add-Content -Path $Log -Value "$(Get-Date -Format s) jobs exited with code $LASTEXITCODE"
exit $LASTEXITCODE

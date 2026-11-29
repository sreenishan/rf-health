<#
  Task "\RF Health\App" (at startup, NETWORK SERVICE). Runs the built app on
  127.0.0.1:3000 (reachable only from this machine; Caddy serves the LAN) and
  restarts it if it ever exits. Settings come from <Root>\app\.env.local,
  which `next start` reads by itself.
#>
param([string]$Root = "C:\RFHealth")
$App = Join-Path $Root "app"
$Log = Join-Path $Root "logs\app.log"
$env:NODE_ENV = "production"
$env:NEXT_TELEMETRY_DISABLED = "1"
Set-Location $App
while ($true) {
  Add-Content -Path $Log -Value "$(Get-Date -Format s) starting next start"
  & node "node_modules\next\dist\bin\next" start -H 127.0.0.1 -p 3000 *>> $Log
  Add-Content -Path $Log -Value "$(Get-Date -Format s) app exited with code $LASTEXITCODE; restarting in 5 s"
  Start-Sleep -Seconds 5
}

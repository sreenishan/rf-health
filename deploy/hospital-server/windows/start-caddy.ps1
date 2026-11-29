<#
  Task "\RF Health\HTTPS" (at startup, NETWORK SERVICE). Caddy serves
  https://<HostName> to the LAN with its own local certificate authority (no
  internet) and forwards to the app on 127.0.0.1:3000. Uses the same
  Caddyfile as the Docker setup.
#>
param([string]$Root = "C:\RFHealth", [string]$HostName = "rfhealth.lan")
$Caddy = Join-Path $Root "caddy\caddy.exe"
$Config = Join-Path $Root "app\deploy\hospital-server\Caddyfile"
$Log = Join-Path $Root "logs\caddy.log"
$env:HMS_HOSTNAME = $HostName
$env:HMS_UPSTREAM = "127.0.0.1:3000"
# Keeps Caddy's certificate authority in <Root>\caddy\data (not in the service
# account's profile), so it is easy to find and back up.
$env:XDG_DATA_HOME = Join-Path $Root "caddy\data"
$env:XDG_CONFIG_HOME = Join-Path $Root "caddy\config"
while ($true) {
  Add-Content -Path $Log -Value "$(Get-Date -Format s) starting caddy"
  & $Caddy run --config $Config --adapter caddyfile *>> $Log
  Add-Content -Path $Log -Value "$(Get-Date -Format s) caddy exited with code $LASTEXITCODE; restarting in 5 s"
  Start-Sleep -Seconds 5
}

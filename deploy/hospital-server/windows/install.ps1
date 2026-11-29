<#
.SYNOPSIS
  RF Health on a Windows PC/server inside the hospital, WITHOUT Docker.

.DESCRIPTION
  OUTLINE SCRIPT: read it, then run it step by step the first time (it stops
  at the first error). It has been syntax-checked, not run on a real hospital
  machine; the IT person should watch each step.

  What it sets up (default folder C:\RFHealth):
    C:\RFHealth\app       the code (this repository), built with next build
    C:\RFHealth\backups   nightly pg_dump files (put this on a SECOND disk if you can: -BackupDir)
    C:\RFHealth\caddy     caddy.exe and its local certificate authority
    C:\RFHealth\logs      app, caddy, jobs and backup logs

  and four Task Scheduler tasks under "\RF Health\" running as NETWORK SERVICE:
    App      at startup: npm start (127.0.0.1:3000, only this machine)
    HTTPS    at startup: Caddy on ports 80/443 for the LAN
    Jobs     every -JobsEveryMinutes: npm run jobs (when the app version has it)
    Backup   daily at -BackupAt: pg_dump with rotation

  BEFORE running, install (while the internet is up):
    1. Node.js 24 LTS             winget install OpenJS.NodeJS.LTS
    2. PostgreSQL 16 for Windows  https://www.postgresql.org/download/windows/ (EDB installer;
                                  remember the "postgres" superuser password you choose)
    3. Git                        winget install Git.Git
    4. Caddy (one .exe)           https://caddyserver.com/download (Windows amd64), save as
                                  C:\RFHealth\caddy\caddy.exe
    5. Clone the code:            git clone <repository URL> C:\RFHealth\app

  Then, in PowerShell opened with "Run as administrator":
    Set-ExecutionPolicy -Scope Process Bypass
    C:\RFHealth\app\deploy\hospital-server\windows\install.ps1 -HostName rfhealth.lan

  The script asks for the PostgreSQL "postgres" password (hidden) and, if you
  are moving data from the cloud, the Aadhaar key (hidden). It generates the
  app's own database password itself and writes it ONLY into
  C:\RFHealth\app\.env.local, readable by Administrators, SYSTEM and NETWORK
  SERVICE. Nothing secret is printed.

.PARAMETER Root
  Install folder. Default C:\RFHealth.
.PARAMETER HostName
  The name staff type in the browser (https://<HostName>). Point it at this
  PC's fixed IP in the router/DNS. Default rfhealth.lan.
.PARAMETER PgBin
  PostgreSQL's bin folder. Default C:\Program Files\PostgreSQL\16\bin.
#>
[CmdletBinding()]
param(
  [string]$Root = "C:\RFHealth",
  [string]$HostName = "rfhealth.lan",
  [string]$PgBin = "C:\Program Files\PostgreSQL\16\bin",
  [string]$DbName = "rfhealth",
  [string]$DbUser = "rfhealth",
  [string]$BackupDir = "",
  [string]$BackupAt = "02:00",
  [int]$BackupKeepDays = 14,
  [int]$JobsEveryMinutes = 15,
  [switch]$SkipBuild
)

$ErrorActionPreference = "Stop"
$App = Join-Path $Root "app"
$Logs = Join-Path $Root "logs"
$CaddyDir = Join-Path $Root "caddy"
if (-not $BackupDir) { $BackupDir = Join-Path $Root "backups" }
$Scripts = Join-Path $App "deploy\hospital-server\windows"
$EnvFile = Join-Path $App ".env.local"

function Write-Step([string]$text) { Write-Host ""; Write-Host "== $text" -ForegroundColor Cyan }
function Get-PlainText([System.Security.SecureString]$secure) {
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}
function New-HexSecret([int]$bytes) {
  $buf = New-Object byte[] $bytes
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($buf)
  return (($buf | ForEach-Object { $_.ToString("x2") }) -join "")
}

# ---------------------------------------------------------------------------
Write-Step "1. Checking prerequisites"
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw "Run this in PowerShell opened with 'Run as administrator'." }
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw "Node.js is not installed (winget install OpenJS.NodeJS.LTS)." }
$nodeMajor = [int]((node -v).TrimStart("v").Split(".")[0])
if ($nodeMajor -lt 20) { throw "Node.js 20.9 or newer is needed (found $(node -v))." }
foreach ($exe in @("psql.exe", "pg_dump.exe", "pg_restore.exe")) {
  if (-not (Test-Path (Join-Path $PgBin $exe))) { throw "$exe not found in $PgBin. Install PostgreSQL 16 or pass -PgBin." }
}
if (-not (Test-Path (Join-Path $App "package.json"))) { throw "The code is not in $App (git clone it there first)." }
if (-not (Test-Path (Join-Path $CaddyDir "caddy.exe"))) { throw "caddy.exe is not in $CaddyDir (download it from caddyserver.com first)." }
New-Item -ItemType Directory -Force $Logs, $BackupDir, (Join-Path $CaddyDir "data") | Out-Null

# ---------------------------------------------------------------------------
Write-Step "2. Creating the database and its login (skipped if .env.local already exists)"
if (Test-Path $EnvFile) {
  Write-Host "$EnvFile exists: keeping it and the database as they are."
} else {
  $pgSuper = Read-Host "PostgreSQL 'postgres' superuser password" -AsSecureString
  $env:PGPASSWORD = Get-PlainText $pgSuper
  try {
    $appPassword = New-HexSecret 24   # letters and digits only: it goes into a URL
    $psql = Join-Path $PgBin "psql.exe"
    & $psql -h localhost -U postgres -d postgres -v ON_ERROR_STOP=1 -q -c "CREATE ROLE $DbUser LOGIN PASSWORD '$appPassword';"
    if ($LASTEXITCODE -ne 0) { throw "Could not create the role $DbUser (does it exist already?)." }
    & $psql -h localhost -U postgres -d postgres -v ON_ERROR_STOP=1 -q -c "CREATE DATABASE $DbName OWNER $DbUser ENCODING 'UTF8' TEMPLATE template0;"
    if ($LASTEXITCODE -ne 0) { throw "Could not create the database $DbName." }
  } finally {
    Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
  }

  $aadhaar = Get-PlainText (Read-Host "Aadhaar key from the cloud deployment (AADHAAR_ENCRYPTION_KEY). Press Enter to generate a new one for a NEW hospital with no cloud data" -AsSecureString)
  if (-not $aadhaar) {
    $buf = New-Object byte[] 32
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($buf)
    $aadhaar = [Convert]::ToBase64String($buf)
    Write-Host "A new Aadhaar key was generated into .env.local. BACK IT UP NOW (sealed copy with the owner)." -ForegroundColor Yellow
  }

  # The app's own settings. Next.js reads .env.local at `next start`; the db
  # scripts read it through `npm run db:migrate` etc. sslmode=disable: the
  # database is on this same machine (localhost) and has no TLS certificate.
  $lines = @(
    "# RF Health hospital server settings. Written by install.ps1. NEVER commit or share this file.",
    "DATABASE_URL=postgres://${DbUser}:${appPassword}@localhost:5432/${DbName}?sslmode=disable",
    "HMS_ENV=production",
    "AADHAAR_ENCRYPTION_KEY=$aadhaar",
    "NEXT_TELEMETRY_DISABLED=1"
  )
  [IO.File]::WriteAllLines($EnvFile, $lines, (New-Object Text.UTF8Encoding($false)))
  $appPassword = $null; $aadhaar = $null
  # Only Administrators, SYSTEM and the service account may read it.
  icacls $EnvFile /inheritance:r /grant:r "*S-1-5-32-544:F" "*S-1-5-18:F" "*S-1-5-20:R" | Out-Null
}

# ---------------------------------------------------------------------------
Write-Step "3. Installing packages and building (needs internet for npm ci)"
Push-Location $App
try {
  if (-not $SkipBuild) {
    & npm.cmd ci --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw "npm ci failed." }
    & npm.cmd run build
    if ($LASTEXITCODE -ne 0) { throw "npm run build failed." }
  }

  Write-Step "4. Applying database migrations"
  & npm.cmd run db:migrate
  if ($LASTEXITCODE -ne 0) { throw "Migrations failed. Nothing else was changed." }
} finally {
  Pop-Location
}

# ---------------------------------------------------------------------------
Write-Step "5. Folder permissions for the service account (NETWORK SERVICE)"
# Read the code, write .next\cache, the logs, the backups and Caddy's data.
icacls $App /grant "*S-1-5-20:(OI)(CI)RX" /T /Q | Out-Null
icacls (Join-Path $App ".next") /grant "*S-1-5-20:(OI)(CI)M" /T /Q | Out-Null
foreach ($d in @($Logs, $BackupDir, (Join-Path $CaddyDir "data"))) { icacls $d /grant "*S-1-5-20:(OI)(CI)M" /T /Q | Out-Null }

# ---------------------------------------------------------------------------
Write-Step "6. Registering the scheduled tasks"
$taskPath = "\RF Health\"
$svc = New-ScheduledTaskPrincipal -UserId "NT AUTHORITY\NETWORK SERVICE" -LogonType ServiceAccount -RunLevel Limited
$forever = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
$short = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
  -ExecutionTimeLimit (New-TimeSpan -Hours 2) -MultipleInstances IgnoreNew

function New-PsAction([string]$script, [string]$extra) {
  $file = Join-Path $Scripts $script
  New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$file`" -Root `"$Root`" $extra"
}

Register-ScheduledTask -Force -TaskPath $taskPath -TaskName "App" -Principal $svc -Settings $forever `
  -Trigger (New-ScheduledTaskTrigger -AtStartup) -Action (New-PsAction "start-app.ps1" "") | Out-Null
Register-ScheduledTask -Force -TaskPath $taskPath -TaskName "HTTPS" -Principal $svc -Settings $forever `
  -Trigger (New-ScheduledTaskTrigger -AtStartup) -Action (New-PsAction "start-caddy.ps1" "-HostName `"$HostName`"") | Out-Null
$jobsTrigger = New-ScheduledTaskTrigger -Once -At ((Get-Date).AddMinutes(2)) -RepetitionInterval (New-TimeSpan -Minutes $JobsEveryMinutes) -RepetitionDuration (New-TimeSpan -Days 3650)
Register-ScheduledTask -Force -TaskPath $taskPath -TaskName "Jobs" -Principal $svc -Settings $short `
  -Trigger $jobsTrigger -Action (New-PsAction "run-jobs.ps1" "") | Out-Null
Register-ScheduledTask -Force -TaskPath $taskPath -TaskName "Backup" -Principal $svc -Settings $short `
  -Trigger (New-ScheduledTaskTrigger -Daily -At $BackupAt) `
  -Action (New-PsAction "backup.ps1" "-BackupDir `"$BackupDir`" -KeepDays $BackupKeepDays -PgBin `"$PgBin`"") | Out-Null

# ---------------------------------------------------------------------------
Write-Step "7. Firewall: HTTPS from the hospital LAN only"
# Ports 3000 (app) and 5432 (database) stay closed to the network: the app
# listens on 127.0.0.1 and PostgreSQL should too (postgresql.conf:
# listen_addresses = 'localhost'). Only Caddy's 80/443 open, Private profile.
foreach ($p in @(80, 443)) {
  $name = "RF Health HTTPS $p"
  if (-not (Get-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue)) {
    New-NetFirewallRule -DisplayName $name -Direction Inbound -Protocol TCP -LocalPort $p -Action Allow -Profile Private -RemoteAddress LocalSubnet | Out-Null
  }
}

Write-Step "8. Starting"
Start-ScheduledTask -TaskPath $taskPath -TaskName "App"
Start-ScheduledTask -TaskPath $taskPath -TaskName "HTTPS"
Write-Host ""
Write-Host "Done. In a minute open https://$HostName on this PC."
Write-Host "Next (README.md): trust Caddy's root certificate on every PC, then load the data (restore) or set up the first administrator."
Write-Host "Root certificate to distribute: $CaddyDir\data\caddy\pki\authorities\local\root.crt"

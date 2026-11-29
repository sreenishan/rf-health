<#
  Task "\RF Health\Backup" (daily, NETWORK SERVICE). The Windows twin of
  backup/backup.sh: pg_dump (custom format) into BackupDir, checks the dump
  can be read back, keeps a monthly copy, and only then deletes daily files
  older than KeepDays (monthly copies after KeepMonths). Writes LAST_SUCCESS /
  LAST_FAILURE in BackupDir.

  Manual run (PowerShell as administrator):
    C:\RFHealth\app\deploy\hospital-server\windows\backup.ps1

  The database login is read from <Root>\app\.env.local (DATABASE_URL) and
  given to pg_dump through PGPASSWORD for this process only; it is never
  printed.
#>
param(
  [string]$Root = "C:\RFHealth",
  [string]$BackupDir = "",
  [int]$KeepDays = 14,
  [int]$KeepMonths = 12,
  [string]$PgBin = "C:\Program Files\PostgreSQL\16\bin"
)
$ErrorActionPreference = "Stop"
if (-not $BackupDir) { $BackupDir = Join-Path $Root "backups" }
$Log = Join-Path $Root "logs\backup.log"
function Write-Log([string]$text) { Add-Content -Path $Log -Value "$(Get-Date -Format s) $text" }

New-Item -ItemType Directory -Force $BackupDir, (Join-Path $BackupDir "monthly"), (Split-Path $Log) | Out-Null

try {
  $line = Get-Content (Join-Path $Root "app\.env.local") | Where-Object { $_ -match '^\s*DATABASE_URL\s*=' } | Select-Object -Last 1
  if (-not $line) { throw "DATABASE_URL is not in .env.local" }
  $u = [Uri](($line -replace '^\s*DATABASE_URL\s*=\s*', '').Trim().Trim('"', "'"))
  $userInfo = $u.UserInfo.Split(":", 2)
  $env:PGHOST = $u.Host
  $env:PGPORT = if ($u.Port -gt 0) { "$($u.Port)" } else { "5432" }
  $env:PGUSER = [Uri]::UnescapeDataString($userInfo[0])
  $env:PGPASSWORD = [Uri]::UnescapeDataString($userInfo[1])
  $env:PGDATABASE = $u.AbsolutePath.TrimStart("/")

  $stamp = Get-Date -Format "yyyy-MM-dd_HHmm"
  $out = Join-Path $BackupDir "rfhealth-$stamp.dump"
  $tmp = Join-Path $BackupDir ".rfhealth-$stamp.dump.partial"

  & (Join-Path $PgBin "pg_dump.exe") --format=custom --compress=6 --no-owner "--file=$tmp"
  if ($LASTEXITCODE -ne 0) { throw "pg_dump failed (exit $LASTEXITCODE)" }
  & (Join-Path $PgBin "pg_restore.exe") --list $tmp | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "the dump could not be read back" }
  Move-Item $tmp $out
  $size = "{0:N1} MB" -f ((Get-Item $out).Length / 1MB)
  Write-Log "ok: $out ($size)"
  Set-Content -Path (Join-Path $BackupDir "LAST_SUCCESS") -Value "$(Get-Date -Format s) $(Split-Path $out -Leaf)"

  $month = Join-Path $BackupDir ("monthly\rfhealth-{0}.dump" -f (Get-Date -Format "yyyy-MM"))
  if (-not (Test-Path $month)) { Copy-Item $out $month; Write-Log "monthly copy: $month" }

  # Rotation, only after a good backup.
  Get-ChildItem $BackupDir -Filter "rfhealth-*.dump" -File | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-$KeepDays) } | Remove-Item
  Get-ChildItem (Join-Path $BackupDir "monthly") -Filter "rfhealth-*.dump" -File | Where-Object { $_.LastWriteTime -lt (Get-Date).AddMonths(-$KeepMonths) } | Remove-Item
  Get-ChildItem $BackupDir -Filter ".rfhealth-*.partial" -File -Force | Remove-Item
} catch {
  Write-Log "FAILED: $($_.Exception.Message). Nothing was rotated."
  Set-Content -Path (Join-Path $BackupDir "LAST_FAILURE") -Value "$(Get-Date -Format s) $($_.Exception.Message)"
  exit 1
} finally {
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
}

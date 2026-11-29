#!/usr/bin/env bash
# Nightly PostgreSQL backup for the hospital server (runs in the "backup"
# container, which is the stock postgres:16 image, so pg_dump matches the
# server's version).
#
#   bash /scripts/backup.sh          wait for BACKUP_AT every day, back up, rotate
#   bash /scripts/backup.sh now      one backup right now, then exit
#
# Manual run from the host:
#   docker compose exec backup bash /scripts/backup.sh now
#
# Output in /backups (./data/backups on the host):
#   rfhealth-YYYY-MM-DD_HHMM.dump    daily, custom format (pg_restore), kept BACKUP_KEEP_DAYS days
#   monthly/rfhealth-YYYY-MM.dump    the first backup of each month, kept BACKUP_KEEP_MONTHS months
#   LAST_SUCCESS                     time and file of the last good backup (check it!)
#   LAST_FAILURE                     written when a backup fails
#
# Old files are only deleted after a backup has succeeded, so a run of failed
# nights never empties the folder. Connection details come from PGHOST,
# PGUSER, PGDATABASE and PGPASSWORD (docker-compose.yml); nothing is printed
# but file names and sizes.
set -u

DIR=/backups
AT="${BACKUP_AT:-02:00}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
KEEP_MONTHS="${BACKUP_KEEP_MONTHS:-12}"

log() { echo "$(date '+%Y-%m-%d %H:%M:%S') backup: $*"; }

run_backup() {
  mkdir -p "$DIR/monthly"
  local stamp out tmp month
  stamp="$(date +%Y-%m-%d_%H%M)"
  out="$DIR/rfhealth-$stamp.dump"
  tmp="$DIR/.rfhealth-$stamp.dump.partial"

  if ! pg_dump --format=custom --compress=6 --no-owner --file="$tmp"; then
    rm -f "$tmp"
    date '+%Y-%m-%d %H:%M:%S pg_dump failed' > "$DIR/LAST_FAILURE"
    log "FAILED: pg_dump returned an error. Nothing was rotated."
    return 1
  fi
  # A dump pg_restore cannot list is not a backup.
  if ! pg_restore --list "$tmp" > /dev/null; then
    rm -f "$tmp"
    date '+%Y-%m-%d %H:%M:%S dump unreadable' > "$DIR/LAST_FAILURE"
    log "FAILED: the dump could not be read back. Nothing was rotated."
    return 1
  fi
  mv "$tmp" "$out"
  log "ok: $out ($(du -h "$out" | cut -f1))"
  printf '%s %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$(basename "$out")" > "$DIR/LAST_SUCCESS"

  month="$DIR/monthly/rfhealth-$(date +%Y-%m).dump"
  if [ ! -f "$month" ]; then
    cp "$out" "$month"
    log "monthly copy: $month"
  fi

  # Rotation, only after a good backup.
  find "$DIR" -maxdepth 1 -name 'rfhealth-*.dump' -mtime +"$KEEP_DAYS" -print -delete
  find "$DIR/monthly" -maxdepth 1 -name 'rfhealth-*.dump' -mtime +"$((KEEP_MONTHS * 31))" -print -delete
  find "$DIR" -maxdepth 1 -name '.rfhealth-*.partial' -mtime +1 -delete
  return 0
}

if [ "${1:-}" = "now" ]; then
  run_backup
  exit $?
fi

log "nightly backups at $AT (${TZ:-server time}), keeping $KEEP_DAYS days and $KEEP_MONTHS monthly copies"
while true; do
  now="$(date +%s)"
  next="$(date -d "today $AT" +%s)"
  [ "$next" -le "$now" ] && next="$(date -d "tomorrow $AT" +%s)"
  sleep "$((next - now))"
  run_backup || true
done

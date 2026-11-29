#!/bin/sh
# Optional off-site copy of the nightly backups (the "offsite" container,
# profile "offsite"). Every OFFSITE_INTERVAL_HOURS it copies new files from
# /backups to OFFSITE_REMOTE with rclone. With the internet down the copy
# fails, is logged, and is simply tried again next time: nothing in the
# hospital depends on it.
#
# ONE-WAY and copy-only: files are added to the remote, never deleted there
# and never brought back. Keep how long the remote holds files with the
# bucket's own lifecycle rule.
#
# OFFSITE_REMOTE names a remote in ./rclone/rclone.conf, ideally an rclone
# "crypt" remote so the provider only ever sees encrypted files, e.g.
#   OFFSITE_REMOTE=rfhealth-crypt:
# See README.md, "Off-site copy". No credentials live in this repository.
set -u

INTERVAL="${OFFSITE_INTERVAL_HOURS:-6}"
case "$INTERVAL" in ''|*[!0-9]*) INTERVAL=6 ;; esac
[ "$INTERVAL" -lt 1 ] && INTERVAL=1

log() { echo "$(date '+%Y-%m-%d %H:%M:%S') offsite: $*"; }

if [ -z "${OFFSITE_REMOTE:-}" ]; then
  log "OFFSITE_REMOTE is not set in .env; nothing to do. Stop this service or set it."
  while true; do sleep 86400; done
fi

log "copying /backups to $OFFSITE_REMOTE every $INTERVAL hour(s)"
while true; do
  if rclone copy /backups "$OFFSITE_REMOTE" \
      --include 'rfhealth-*.dump' --include 'monthly/rfhealth-*.dump' \
      --immutable --retries 3 --low-level-retries 5 --stats-one-line -v; then
    date '+%Y-%m-%d %H:%M:%S' > /tmp/offsite-last-success
    log "copy ok"
  else
    log "copy FAILED (internet down or remote not reachable); will retry in $INTERVAL hour(s)"
  fi
  sleep "$((INTERVAL * 3600))"
done

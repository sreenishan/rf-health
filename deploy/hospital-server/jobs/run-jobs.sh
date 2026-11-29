#!/bin/sh
# Jobs runner for the hospital server (the "jobs" container, same image as
# the app). Every JOBS_INTERVAL_MINUTES it runs `npm run jobs` (scripts/jobs.ts,
# the scheduled-jobs CLI), with JOBS_ARGS appended when set.
#
# Guarded: a version of the app without scripts/jobs.ts or without a "jobs"
# npm script just logs that there is nothing to run and keeps waiting, so the
# container never crash-loops. A failed run is logged and retried next time.
set -u

INTERVAL="${JOBS_INTERVAL_MINUTES:-15}"
case "$INTERVAL" in ''|*[!0-9]*) INTERVAL=15 ;; esac
[ "$INTERVAL" -lt 1 ] && INTERVAL=1

log() { echo "$(date '+%Y-%m-%d %H:%M:%S') jobs: $*"; }

has_jobs() {
  [ -f scripts/jobs.ts ] || return 1
  node -e "process.exit(require('./package.json').scripts && require('./package.json').scripts.jobs ? 0 : 1)"
}

log "running every $INTERVAL minute(s)"
while true; do
  if has_jobs; then
    # shellcheck disable=SC2086
    if npm run --silent jobs -- ${JOBS_ARGS:-}; then
      log "run finished"
    else
      log "run FAILED (exit $?); will try again in $INTERVAL minute(s)"
    fi
  else
    log "scripts/jobs.ts or the \"jobs\" npm script is not in this version; nothing to run"
  fi
  sleep "$((INTERVAL * 60))"
done

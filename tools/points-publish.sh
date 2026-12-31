#!/usr/bin/env bash
# The publish decision for feeds/points, as noaa-points.yml's "Collect, check and stage each model on its own" step makes
# it, in a file of its own so tools/points-publish-test.py can run it on fake feeds (heads-up#84, ws2's test-gap list).
#
#   tools/points-publish.sh decide JOB NEW DEST STATUS
#       NEW is the collector's file for JOB, DEST the published copy (feeds/points/JOB.json), STATUS out/status.txt.
#       NEW replaces DEST only if it passes the feed checks, carries only reviewed sites, is publishable (no decode errors, no missing field, no hour lost
#       to an unpublished file) and is a strictly newer cycle, compared as times, never as strings. One line goes to STATUS.
#       Exit 0: updated.  Exit 3: unchanged, already have this cycle or a newer one.  Exit 1: failed or kept the last good file.
#   tools/points-publish.sh finish OK DIR STATUS
#       After every model: warns about each published file in DIR whose cycle is older than twice its cadence (a model
#       that has stopped updating: the job itself stays green, so this is the only sign), prints STATUS, adds it to the
#       step summary, and exits 1 if no model succeeded (OK = 0).
#       Stale files are a warning, never a failure: turning the job red changes alerting, which is Brad's call.
# POINTS_CHECK replaces the checker (default: python tools/point-feed-check.py) and NOW the clock, for the offline test.
set -uo pipefail
# the feed checks on their own (not tools/noaa-points-test.py's whole suite: one unrelated assertion there would block
# every model)
CHECK="${POINTS_CHECK:-python tools/point-feed-check.py}"

# cycle FILE: the file's cycle as UTC "YYYY-MM-DDTHH:MM:SSZ", or nothing (exit 1) if it has none or it isn't a time
cycle() {
  python3 - "$1" <<'PY' 2>/dev/null
import datetime as dt, json, sys
c = json.load(open(sys.argv[1]))["cycle"]
t = dt.datetime.fromisoformat(c.replace("Z", "+00:00"))
if t.tzinfo is None: sys.exit(1)   # a time with no zone can't be compared
print(t.astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"))
PY
}

# cadence JOB: hours between the cycles this job publishes (noaa-points.yml's schedules)
cadence() {
  case "$1" in
    hrrr-sites|hrrr-snowmaking-region|nbm-sites|gfs-sites|gefs-sites|rrfs-sites|rrfsens-sites) echo 6 ;;   # RRFS: --every 6
    ifs-sites|aifs-sites|ens-sites|gem-sites) echo 12 ;;   # GEM: 00/12Z
    *) return 1 ;;
  esac
}

# sites JOB: the reviewed points file this job's sites come from (noaa-points.yml's --points for it)
sites() {
  case "$1" in
    hrrr-snowmaking-region) echo tools/points/region-snowmaking.json ;;
    *) echo tools/points/points.json ;;
  esac
}

decide() {
  local j="$1" new="$2" dest="$3" status="$4" why newc oldc
  # the feed checks, and every site in it one of the reviewed sites for this job (the reason stays out of the status)
  if ! $CHECK --feed "$new" --sites "$(sites "$j")" > /dev/null 2>&1; then
    echo "$j: FAILED (feed validation)" >> "$status"; return 1; fi
  # no pipe here: the exit status must be the check's own, whatever the shell's pipefail setting
  if ! why="$($CHECK --publishable "$new" 2>&1)"; then
    echo "$j: KEPT last good file (${why##*$'\n'})" >> "$status"; return 1; fi
  if ! newc="$(cycle "$new")"; then
    echo "$j: KEPT last good file (the new file's cycle isn't a time)" >> "$status"; return 1; fi
  if [ -f "$dest" ] && oldc="$(cycle "$dest")" && ! [[ "$newc" > "$oldc" ]]; then   # both normalized: same width, UTC
    echo "$j: unchanged (have $oldc, new run $newc)" >> "$status"; return 3; fi
  cp "$new" "$dest" || { echo "$j: FAILED (copy)" >> "$status"; return 1; }
  echo "$j: updated to $newc" >> "$status"
}

finish() {
  local ok="$1" dir="$2" status="$3" now f j c h age
  now="${NOW:-$(date -u +%Y-%m-%dT%H:%M:%SZ)}"
  for f in "$dir"/*.json; do
    [ -e "$f" ] || continue
    j="$(basename "$f" .json)"; h="$(cadence "$j")" || continue
    if ! c="$(cycle "$f")"; then
      echo "::warning title=point file unreadable::$j: the published file's cycle can't be read"
      echo "$j: WARNING: the published file's cycle can't be read" >> "$status"; continue; fi
    age="$(python3 -c 'import datetime as d,sys;p=lambda s:d.datetime.fromisoformat(s.replace("Z","+00:00"));print(int((p(sys.argv[1])-p(sys.argv[2])).total_seconds()//3600))' "$now" "$c")"
    if [ "$age" -gt $((2 * h)) ]; then
      echo "::warning title=stale point file::$j: published cycle $c is ${age} h old, more than twice its ${h} h cadence"
      echo "$j: WARNING: stale, published cycle $c is ${age} h old (cadence ${h} h)" >> "$status"
    fi
  done
  cat "$status"; [ -n "${GITHUB_STEP_SUMMARY:-}" ] && cat "$status" >> "$GITHUB_STEP_SUMMARY"
  if [ "$ok" = 0 ]; then echo "every model failed"; return 1; fi
}

cmd="${1:-}"; shift || true
case "$cmd" in
  decide) [ $# = 4 ] || { echo "usage: $0 decide JOB NEW DEST STATUS" >&2; exit 2; }; decide "$@" ;;
  finish) [ $# = 3 ] || { echo "usage: $0 finish OK DIR STATUS" >&2; exit 2; }; finish "$@" ;;
  *) echo "usage: $0 decide JOB NEW DEST STATUS | finish OK DIR STATUS" >&2; exit 2 ;;
esac

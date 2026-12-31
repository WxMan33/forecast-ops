#!/usr/bin/env bash
# GEM (ECCC GDPS 15 km) from ECCC's AMQPS announcements, for the noaa-points workflow: the collector job and the manual probe.
# Licence register r23 (tools/licence): rows eccc-gdps-15km (data) and gem-amqp-client (packages). Every step that installs,
# runs or downloads is checked by the licence preflight first (fail-closed, audited), and a refusal stops it there:
#   1. the package pins (tools/requirements-gem-amqp.txt), before they are installed;
#   2. the venv as installed (--strict-env: no unregistered distribution), before sr3 runs;
#   3. every file URL the read will fetch (scope P), before anything is downloaded.
# Usage: bash tools/gem-collect.sh OUT_DIR [intl-points options, e.g. --newer-than FILE or --max-hour N]
# Exit: 0 read into OUT_DIR; 4 no newer complete cycle announced (nothing downloaded); 5 refused by the licence preflight;
#       anything else failed. The preflight's records go to $LICENCE_AUDIT (default out/licence-audit.jsonl).
set -uo pipefail
out="$1"; shift
V="${GEM_VENV:-${RUNNER_TEMP:-/tmp}/gem-venv}"
A="${LICENCE_AUDIT:-out/licence-audit.jsonl}"
W="$(mktemp -d)"; trap 'rm -rf "$W"' EXIT   # the announcements are copied to OUT_DIR; the audit keeps each manifest's SHA-256
mkdir -p "$(dirname "$A")" "$out"
preflight() {   # preflight PYTHON MANIFEST [--strict-env]: exit 5 on a refusal
  local py="$1" m="$2"; shift 2
  "$py" -I tools/licence/preflight.py check --manifest "$m" --audit "$A" "$@" || { echo "gem: licence preflight refused $m"; exit 5; }
}

# 1. the pins, checked before pip fetches them
pins="$(sed -n 's/^\([A-Za-z0-9._-]*==[^ ]*\) .*/"\1"/p' tools/requirements-gem-amqp.txt | paste -sd, -)"
printf '{"job": "gem-sites install", "worker": "noaa-points workflow", "action": "build", "scope": "P", "cost_estimate_usd": 0, "packages": [%s]}\n' \
  "$pins" > "$W/packages.json"
preflight python "$W/packages.json"
python -m venv "$V" &&
  "$V/bin/python" -m pip install -q --only-binary=:all: --require-hashes -r tools/requirements-gem-amqp.txt &&
  "$V/bin/python" -m pip uninstall -q -y pip || { echo "gem: venv install failed"; exit 1; }

# 2. the installed venv, strictly, before sr3 runs in it
sed 's/"gem-sites install"/"gem-sites listen"/; s/"build"/"run"/' "$W/packages.json" > "$W/run.json"
preflight "$V/bin/python" "$W/run.json" --strict-env
# sr3 from this venv only; gem_amqp.py reads a missing sr3 as upstream_unavailable (exit 4 below), so it fails here instead
[ -x "$V/bin/sr3" ] || { echo "gem: sr3 is not in the venv"; exit 1; }
PATH="$V/bin:$PATH" "$V/bin/python" tools/gem_amqp.py listen --seconds 120 --out "$W/announced.jsonl" || { echo "gem: AMQPS listen failed"; exit 1; }
cp "$W/announced.jsonl" "$out/announced.jsonl"

# 3. the exact files of the newest complete announced cycle, before the read
rc=0; "$V/bin/python" tools/intl-points.py --model gem --announced "$W/announced.jsonl" "$@" --out "$out" --manifest "$W/data.json" || rc=$?
[ "$rc" = 0 ] || exit "$rc"   # 4: no newer complete cycle announced
preflight "$V/bin/python" "$W/data.json" --strict-env
"$V/bin/python" tools/intl-points.py --model gem --announced "$W/announced.jsonl" "$@" --out "$out"

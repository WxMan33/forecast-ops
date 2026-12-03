#!/usr/bin/env bash
# Publish a built CONUS preview feed to the data-only branch (PROPOSED; heads-up #76 feed-path plan).
# Usage: publish-conus-feed.sh FEED_DIR DATA_WORKTREE SOURCE_ROOT BRANCH MESSAGE
#   FEED_DIR       built feed (*.json from conus_preview_build.py build)
#   DATA_WORKTREE  a checkout of BRANCH (data only: assets/severe-conus, assets/severe-conus-display, assets/severe-conus-land.json)
#   SOURCE_ROOT    a code checkout that has tools/build-conus-display.py and the viewer's contour code
# Commits ONLY the three data paths; a no-op when nothing changed; pushes with bounded rebase retries.
set -euo pipefail
feed=$(cd "$1" && pwd); data=$(cd "$2" && pwd); src=$(cd "$3" && pwd); branch=$4; msg=$5
[ -f "$data/assets/severe-conus-land.json" ] || { echo "::error::data branch has no land mask"; exit 1; }
mkdir -p "$data/assets/severe-conus" "$data/assets/severe-conus-display"
rm -f "$data"/assets/severe-conus/*.json "$data"/assets/severe-conus-display/*.json
cp "$feed"/*.json "$data/assets/severe-conus/"
python3 "$src/tools/build-conus-display.py" --feed "$data/assets/severe-conus" \
  --out "$data/assets/severe-conus-display" --land "$data/assets/severe-conus-land.json"
cd "$data"
stray=$(git status --porcelain --untracked-files=all | awk '{print $2}' | grep -vE '^assets/severe-conus(/|-display/|-land\.json$)' || true)
[ -z "$stray" ] || { echo "::error::refusing to publish non-data paths: $stray"; exit 1; }
git add -A -- assets/severe-conus assets/severe-conus-display assets/severe-conus-land.json
if git diff --cached --quiet; then echo "feed unchanged: nothing to publish"; exit 0; fi
git commit -q -m "$msg"
for i in 1 2 3 4; do
  git push -q origin "HEAD:$branch" && { echo "published $(git rev-parse HEAD) to $branch"; exit 0; }
  sleep $((i*5)); git pull -q --rebase origin "$branch"
done
echo "::error::could not publish to $branch"; exit 1

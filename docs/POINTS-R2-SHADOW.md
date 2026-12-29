# Point files on R2: shadow delivery and safe retention

**Status: local only.** No credentials, no R2 writes, no workflow change and no spending. Nothing reads R2 yet. The point files keep publishing to `feeds/points/` on `main` exactly as before.

This follows ws2's design (heads-up #84 8170397774 and addendum 8170416452).

## Layout

| Key | What | Retention may delete it? |
|---|---|---|
| `data/runs/points/<file>/<cycle>.json` | one immutable file per checked cycle (`cache-control: immutable`) | **yes**, only here: older than N days, and never a file's two newest or one a pointer names |
| `data/keep/points/<file>/last-good-a.json`, `-b.json` | the newest checked copy, in two slots | **never** |
| `data/keep/points/<file>/latest.json` | pointer: cycle, `runs/` key, SHA-256, bytes, the live last-good slot, `written` | **never** |
| `data/keep/points/index.json` | every pointer, written last | **never** |

**Why two last-good slots:** with one slot, a sync that died just after overwriting `last-good.json` would leave the live pointer naming a file whose SHA-256 no longer matches. The test that stops the sync after every possible number of writes found this. Each sync now writes the slot the live pointer doesn't name, then flips the pointer. Nothing under `keep/` is ever deleted, only overwritten.

**The live slot comes from each file's `latest.json`**, which is what readers follow, not from the index. If a sync died between a pointer and the index, the next sync first rewrites the index from the pointers, then writes the free slot. ws2 found this in review: before the fix, the next sync could overwrite the slot a pointer still named. An unreadable `latest.json` is rewritten from the index, and the run stops if the index has no entry for it either.

**Write order:** `runs/` files, then last-good, then pointers, then the index, then deletes. If a sync stops at any point, the old index or the new one is whole and valid.

**Pointers are rewritten every sync**, even when nothing changed, so a pointer's age tells a reader when the sync last ran.

## 1. Sync planner: `tools/points-r2-plan.py`

```
python3 tools/points-r2-plan.py --feeds feeds/points --remote BUCKET_DIR [--lifecycle rules.json] [--days 7] [--verify tools/noaa-points-test.py] [--apply]
```

- **Dry run by default:** it prints the uploads, last-good writes, pointer rewrites and deletes. `--json` gives the full plan.
- **`--apply` writes only to a local folder** standing in for the bucket. The tool has no R2 client.
- **Guards** (exit 2, nothing applied):
  - never deletes under `data/keep/`, and no delete leaves `data/runs/`;
  - never writes a pointer or index naming an object that won't exist with that SHA-256 (including a carried-forward pointer whose object vanished);
  - stops if any lifecycle rule, enabled or not, covers anything but `data/runs/` (no prefix, `data/`, `data/keep/`, `data/conus/`). Both Cloudflare and S3 rule forms are read;
  - `runs/` files are immutable: the same cycle with different bytes stops the run.
- **Only a strictly newer cycle replaces** a file's pointer, as in `noaa-points.yml`. A file missing from the input keeps its last pointer.
- **First plan from today's real `feeds/points`:** 25 writes (8 `runs/`, 8 last-good, 8 pointers and the index), 2.08 MB, no deletes.

## 2. Client loader: `assets/points-r2.js`

`PointsR2.load(file, {base, fallbacks, staleHours = 9, timeoutMs = 8000})` returns `{doc, source, url, cycle, ageH, notes}`.

- **Order:** R2 newest, then R2 last-good, then `https://wxman33.github.io/forecast-ops/feeds/points/<file>.json`, then `https://raw.githubusercontent.com/WxMan33/forecast-ops/main/feeds/points/<file>.json`.
- **Checks:** every R2 file is checked against the pointer's byte count, SHA-256 and cycle. The SHA-256 check needs a secure context; otherwise only the size is checked.
- **Pointer limits:** a pointer may only name this file's own `runs/` folder or its last-good slots (no `..`, other files or absolute URLs).
- **Stale pointer** (not rewritten for 9 h, three missed syncs): the sync has stopped, so the GitHub copy is used first. R2 is used only if every GitHub copy fails, labelled `r2-stale`.
- **Errors:** never throws for one bad source; throws only when every source failed, naming each reason.

**Test** (`tests/points-r2.test.js`, 39 checks): it runs a local HTTP server over a bucket folder built by the planner from the real `feeds/points`, plus a second server standing in for GitHub. It covers:
- fresh, for all 8 real files, content-identical to the feed;
- missing `runs/` object (last-good used), damaged object (SHA mismatch, last-good used), both missing (GitHub used), pointer 404;
- stale pointer, with GitHub up and with it down;
- a new cycle synced (the loader follows the pointer);
- hostile pointers;
- R2 down and R2 hanging (timeout);
- second fallback, and every source failing.

**Two-sync crash test** (ws2's case): sync N stops after every possible number of writes, and every `latest.json` and the index are checked after each write of sync N+1. The planner before the fix fails it.

**Mutations caught (10 of 10):**
- planner: lifecycle accepting `data/`, no missing-object guard, retention ignoring pointers or the two newest, pointers written before files, a single last-good slot, mutable `runs/`;
- loader: no SHA check, stale pointer ignored, any key followed, no timeout.

## 3. Measured: `tools/points-r2-measure.py`

This runs the planner itself over simulated days, with today's real file sizes and `noaa-points.yml`'s schedule: 10 job runs a day, each followed by one sync, and at most 26 new files a day. Dec 28 actually had 21.

| Retention N | Class A writes/day | Writes/month | Share of free 1 M | Deletes/day (free) | Objects held | Storage held | Share of free 10 GB |
|---|---|---|---|---|---|---|---|
| 3 days | 142 | 4,260 | 0.43% | 26 | 95 | 11.2 MB | 0.11% |
| 7 days | 142 | 4,260 | 0.43% | 26 | 199 | 24.7 MB | 0.25% |
| 30 days | 142 | 4,260 | 0.43% | 26 | 797 | 102.2 MB | 1.02% |

- **With ws2's ring and airports** (ens +2.8 MB, gefs +1.9 MB per file): writes are unchanged. Storage is 121.8 MB at 7 days and 502.9 MB at 30 days (5% of free).
- **Writes per day:** 142 = 26 `runs/` + 26 last-good + 10 syncs × 9 pointers and index. Rewriting the pointers every sync is 90 of the 142; it's what makes a stalled sync visible to readers.
- **Reads (Class B, 10 M/month free):** a page reading k files makes at most 2k reads (pointer plus file). At 3 files per view, that's at most 6 reads, or about 1.6 M views a month within the free tier. Immutable `runs/` files can be cached by browsers. A custom domain lets Cloudflare's cache serve them too, while `r2.dev` doesn't cache and is rate-limited.
- **Free tier assumed:** R2 Standard, 10 GB-month storage, 1 M Class A and 10 M Class B a month, no egress fees. These are Cloudflare's published numbers, not rechecked today.

## Not done (needs Brad or ws0)

- **R2 write path and credentials:** a sync job would call the planner, then put objects in its order.
- **A production domain with CORS** for our sites, before any page reads R2.
- **CI steps for the two tests:** that edits `.github/workflows/tests.yml`, which this task excludes. To run them by hand:
  - `python3 tools/points-r2-plan-test.py`
  - `NO_PROXY=127.0.0.1 node tests/points-r2.test.js`

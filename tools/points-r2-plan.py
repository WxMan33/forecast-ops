#!/usr/bin/env python3
"""Plan (and, against a local folder only, apply) the R2 layout for the public NOAA point files (feeds/points/*.json).

Shadow delivery, ws2's layout (heads-up #84 8170397774 + 8170416452):
  data/runs/points/<file>/<cycle>.json   immutable, one per checked cycle; the only prefix retention may delete
  data/keep/points/<file>/last-good-{a,b}.json  full copy of the newest checked cycle (what a reader shows if runs/ fails),
                                          in two slots: each sync writes the slot the live pointer doesn't name, then
                                          flips the pointer, so a sync that dies part-way never breaks the live one
  data/keep/points/<file>/latest.json     small pointer: newest cycle's runs/ key + SHA-256, and the last-good slot
  data/keep/points/index.json             every file's pointer, written last

Guards (each a hard stop, exit 2, nothing applied):
  - nothing under data/keep/ is ever deleted, and no delete leaves data/runs/
  - no pointer or index may name an object that won't exist (with that SHA-256) once the uploads are done
  - a lifecycle rule must be limited to data/runs/ (a rule with no prefix, or covering data/ or data/keep/, stops the run)

This tool never talks to R2: --remote and --apply take a local folder standing in for the bucket. No credentials.

  points-r2-plan.py --feeds feeds/points --remote BUCKET_DIR [--lifecycle rules.json] [--days 7] [--now ISO] [--apply]
"""
import argparse, datetime as dt, hashlib, json, os, re, subprocess, sys
from pathlib import Path

RUNS, KEEP = "data/runs/points/", "data/keep/points/"
INDEX = KEEP + "index.json"
CACHE = {"run": "public, max-age=31536000, immutable", "keep": "no-cache"}
FILE_RE = re.compile(r"^[a-z0-9]+(-[a-z0-9]+)*$")
MIN_RUNS = 2   # always keep a file's two newest cycles under runs/, however old


class Stop(Exception):
    """A guard refused the plan: nothing may be applied."""


def sha(b): return hashlib.sha256(b).hexdigest()
def iso(t): return t.astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
def parse_time(s): return dt.datetime.fromisoformat(s.replace("Z", "+00:00")).astimezone(dt.timezone.utc)
def cycle_tag(c): return parse_time(c).strftime("%Y%m%dT%H%MZ")
def jbytes(o): return (json.dumps(o, indent=1, sort_keys=True) + "\n").encode()


def rule_prefix(rule):
    """The prefix a lifecycle rule covers, in Cloudflare's (conditions.prefix) or S3's (Filter.Prefix / Prefix) form."""
    for path in (("conditions", "prefix"), ("Filter", "Prefix"), ("filter", "prefix"), ("Filter", "And", "Prefix"), ("Prefix",), ("prefix",)):
        v = rule
        for k in path: v = v.get(k) if isinstance(v, dict) else None
        if isinstance(v, str): return v
    return ""


def check_lifecycle(doc):
    """Stop unless every rule is limited to data/runs/. Disabled rules count too: enabling one later must stay safe."""
    # every rules list anywhere it can be (Cloudflare, S3, Cloudflare's API envelope) is checked: never just the first
    if isinstance(doc, list): lists = [doc]
    elif isinstance(doc, dict):
        holders = [doc] + ([doc["result"]] if isinstance(doc.get("result"), dict) else [])
        lists = [h[k] for h in holders for k in ("rules", "Rules") if k in h]
        if not lists and doc: raise Stop("lifecycle: no 'rules' or 'Rules' list in the document (refusing to treat it as no rules)")
    else: raise Stop("lifecycle: expected a list of rules")
    if not all(isinstance(x, list) and all(isinstance(r, dict) for r in x) for x in lists): raise Stop("lifecycle: expected a list of rules")
    rules = [r for x in lists for r in x]
    for i, r in enumerate(rules):
        p = rule_prefix(r)
        if not p.startswith("data/runs/"):
            raise Stop(f"lifecycle rule {r.get('id', r.get('ID', i))!r} covers {p or 'the whole bucket'!r}: rules must be limited to data/runs/")
    return len(rules)


def load_feeds(folder, verify=None):
    """{file: (bytes, doc)} for each feeds/points/<file>.json; with verify, files failing the publish checks are left out."""
    out, skipped = {}, {}
    for p in sorted(Path(folder).glob("*.json")):
        name = p.stem
        if not FILE_RE.match(name): skipped[name] = "name is not a plain file id"; continue
        b = p.read_bytes()
        try: doc = json.loads(b); parse_time(doc["cycle"]); doc["model"]
        except Exception as e: skipped[name] = f"not a point feed ({type(e).__name__})"; continue
        if verify:
            r = subprocess.run([sys.executable, verify, "--feed", str(p)], capture_output=True, text=True)
            if r.returncode: skipped[name] = "fails --feed: " + (r.stdout + r.stderr).strip().splitlines()[-1][:200]; continue
        out[name] = (b, doc)
    return out, skipped


def read_remote(folder):
    """{key: sha256} for the stand-in bucket folder."""
    root, objs = Path(folder), {}
    if root.exists():
        for p in root.rglob("*"):
            if p.is_file(): objs[p.relative_to(root).as_posix()] = sha(p.read_bytes())
    return objs


def plan(feeds, remote, now, days, lifecycle=None):
    """The ordered actions for one sync. Raises Stop on any guard."""
    rules = check_lifecycle(lifecycle) if lifecycle is not None else None
    old_index = None
    if INDEX in remote and remote.get("_index_doc") is not None: old_index = remote["_index_doc"]
    uploads, keep_writes, notes = [], [], []
    after = {k: v for k, v in remote.items() if not k.startswith("_")}
    # each file's latest.json is what readers follow, so it decides the live last-good slot; the index only fills in
    # for a file with no pointer. Files missing from today's input keep their last pointer.
    indexed = dict((old_index or {}).get("files", {}))
    pointers = {**indexed, **{n: {k: v for k, v in d.items() if k != "written"} for n, d in remote.get("_pointers", {}).items()}}
    realign = []
    for n in remote.get("_bad_pointers", []):
        if n not in pointers: raise Stop(f"{KEEP}{n}/latest.json is unreadable and the index has no entry for it")
        notes.append(f"{n}: latest.json was unreadable; rewritten from the index")
    same = lambda a, b: a is not None and b is not None and (a["key"], a["sha256"], a["lastGood"]) == (b["key"], b["sha256"], b["lastGood"])
    if old_index is not None and any(not same(indexed.get(n), pointers[n]) for n in pointers):
        # a sync died between a pointer and the index: rewrite the index from the pointers first, so neither names
        # the slot this sync is about to overwrite
        fix = {"written": iso(now), "layout": "ws2 keep/runs v1", "files": {n: pointers[n] for n in sorted(pointers)}}
        for ptr in fix["files"].values():
            for ref, want in ((ptr["key"], ptr["sha256"]), (ptr["lastGood"]["key"], ptr["lastGood"]["sha256"])):
                if after.get(ref) != want: raise Stop(f"realigning the index: {ref} is missing or different")
        realign.append({"key": INDEX, "bytes": len(jbytes(fix)), "cache": CACHE["keep"], "body": "index (realigned)", "doc": fix})
        notes.append("index disagreed with the pointers (an earlier sync stopped part-way): rewritten from them first")
    for name, (b, doc) in sorted(feeds.items()):
        cyc, h = doc["cycle"], sha(b)
        old = pointers.get(name)
        if old and parse_time(old["cycle"]) > parse_time(cyc):
            notes.append(f"{name}: kept {old['cycle']} (input {cyc} is older)"); continue
        run_key = f"{RUNS}{name}/{cycle_tag(cyc)}.json"
        if run_key in after and after[run_key] != h:
            raise Stop(f"{run_key} already exists with different contents: run files are immutable")
        if run_key not in after:
            uploads.append({"key": run_key, "file": name, "bytes": len(b), "sha256": h, "cache": CACHE["run"]})
            after[run_key] = h
        live = (old or {}).get("lastGood", {}).get("key")
        if live and after.get(live) == h: lg_key = live            # this copy is already the live last-good
        else:
            lg_key = f"{KEEP}{name}/last-good-{'b' if live and live.endswith('-a.json') else 'a'}.json"
            keep_writes.append({"key": lg_key, "file": name, "bytes": len(b), "sha256": h, "cache": CACHE["keep"], "body": "feed"})
            after[lg_key] = h
        pointers[name] = {"file": name, "model": doc["model"], "cycle": cyc, "key": run_key, "sha256": h, "bytes": len(b),
                          "lastGood": {"key": lg_key, "cycle": cyc, "sha256": h}}
    # every pointer (and the index) is rewritten every run, so its age always says when the sync last ran
    pointer_docs = {}
    for name, ptr in sorted(pointers.items()):
        d = {**ptr, "written": iso(now)}
        pointer_docs[f"{KEEP}{name}/latest.json"] = d
    index_doc = {"written": iso(now), "layout": "ws2 keep/runs v1", "files": {n: pointers[n] for n in sorted(pointers)}}
    # guard: nothing written may name an object that won't be there
    for key, d in list(pointer_docs.items()) + [(INDEX, index_doc)]:
        refs = [r for ptr in ([d] if "key" in d else d["files"].values())
                for r in ((ptr["key"], ptr["sha256"]), (ptr["lastGood"]["key"], ptr["lastGood"]["sha256"]))]
        for ref, want in refs:
            if after.get(ref) != want: raise Stop(f"{key} would name {ref} (sha {want[:12]}), which is missing or different")
    # retention: runs/ only, older than `days`, never one a pointer names, never a file's two newest
    named = {p["key"] for p in pointers.values()}
    by_file = {}
    for k in after:
        m = re.match(rf"^{re.escape(RUNS)}([^/]+)/(\d{{8}}T\d{{4}}Z)\.json$", k)
        if m: by_file.setdefault(m.group(1), []).append((m.group(2), k))
    deletes = []
    cutoff = now - dt.timedelta(days=days)
    for name, items in by_file.items():
        items.sort(reverse=True)
        for i, (tag, k) in enumerate(items):
            t = dt.datetime.strptime(tag, "%Y%m%dT%H%MZ").replace(tzinfo=dt.timezone.utc)
            if i >= MIN_RUNS and t < cutoff and k not in named: deletes.append({"key": k, "file": name, "cycle": tag})
    for d in deletes:
        if not d["key"].startswith("data/runs/") or d["key"].startswith("data/keep/"): raise Stop(f"refusing to delete {d['key']}")
    writes = [{"key": k, "bytes": len(jbytes(d)), "cache": CACHE["keep"], "body": "pointer", "doc": d} for k, d in pointer_docs.items()]
    writes.append({"key": INDEX, "bytes": len(jbytes(index_doc)), "cache": CACHE["keep"], "body": "index", "doc": index_doc})
    return {"now": iso(now), "days": days, "lifecycle_rules": rules, "realign": realign, "uploads": uploads, "keep": keep_writes,
            "pointers": writes, "deletes": sorted(deletes, key=lambda d: d["key"]), "notes": notes}


def apply(p, feeds, bucket, put=None):
    """Carry out a plan against the stand-in folder, in the safe order: a realigned index if needed, runs/, last-good,
    pointers, index, then deletes."""
    root = Path(bucket)
    def _put(key, b):
        dest = root / key; dest.parent.mkdir(parents=True, exist_ok=True)
        tmp = dest.with_suffix(dest.suffix + ".part"); tmp.write_bytes(b); os.replace(tmp, dest)
    put = put or _put
    for w in p.get("realign", []): put(w["key"], jbytes(w["doc"]))
    for u in p["uploads"] + p["keep"]: put(u["key"], feeds[u["file"]][0])
    for w in p["pointers"]: put(w["key"], jbytes(w["doc"]))
    for d in p["deletes"]: (root / d["key"]).unlink()


def remote_state(bucket):
    r = read_remote(bucket)
    ip = Path(bucket) / INDEX
    if ip.exists(): r["_index_doc"] = json.loads(ip.read_bytes())
    r["_pointers"] = {}
    for lp in sorted((Path(bucket) / KEEP).glob("*/latest.json")):
        try: d = json.loads(lp.read_bytes())
        except ValueError: d = None
        if isinstance(d, dict) and all(k in d for k in ("key", "sha256", "lastGood", "cycle")): r["_pointers"][lp.parent.name] = d
        else: r.setdefault("_bad_pointers", []).append(lp.parent.name)   # readers fall back on it too; the index fills in
    return r


def summary(p):
    mb = lambda n: f"{n / 1e6:.2f} MB"
    up = sum(u["bytes"] for u in p.get("realign", []) + p["uploads"] + p["keep"] + p["pointers"])
    lines = [f"plan at {p['now']} (retention {p['days']} days; lifecycle rules checked: {p['lifecycle_rules'] if p['lifecycle_rules'] is not None else 'not given'})",
             f"  writes (Class A): {len(p.get('realign', [])) + len(p['uploads']) + len(p['keep']) + len(p['pointers'])}  ({len(p['uploads'])} runs/, {len(p['keep'])} last-good, {len(p['pointers'])} pointers + index), {mb(up)}",
             f"  deletes (runs/ only): {len(p['deletes'])}"]
    lines += [f"  + {u['key']}  {mb(u['bytes'])}" for u in p["uploads"]]
    lines += [f"  - {d['key']}" for d in p["deletes"]]
    lines += [f"  note: {n}" for n in p["notes"]]
    return "\n".join(lines)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--feeds", required=True, help="folder of point feeds (forecast-ops feeds/points)")
    ap.add_argument("--remote", required=True, help="local folder standing in for the bucket (read; written only with --apply)")
    ap.add_argument("--lifecycle", help="the bucket's lifecycle rules as JSON (Cloudflare or S3 form); checked before anything else")
    ap.add_argument("--days", type=float, default=7, help="delete runs/ objects older than this (default 7)")
    ap.add_argument("--now", help="ISO time to plan as (default: now)")
    ap.add_argument("--verify", help="path to noaa-points-test.py: leave out feeds failing its --feed check")
    ap.add_argument("--apply", action="store_true", help="carry out the plan on the --remote folder (never R2)")
    ap.add_argument("--json", action="store_true", help="print the plan as JSON")
    a = ap.parse_args(argv)
    now = parse_time(a.now) if a.now else dt.datetime.now(dt.timezone.utc)
    try:
        lifecycle = json.loads(Path(a.lifecycle).read_text()) if a.lifecycle else None
        feeds, skipped = load_feeds(a.feeds, a.verify)
        p = plan(feeds, remote_state(a.remote), now, a.days, lifecycle)
    except Stop as e:
        print(f"STOP: {e}", file=sys.stderr); return 2
    p["skipped"] = skipped
    if a.json: print(json.dumps({k: v for k, v in p.items()}, indent=1, default=str))
    else: print(summary(p) + "".join(f"\n  skipped {n}: {w}" for n, w in skipped.items()))
    if a.apply: apply(p, feeds, a.remote)
    return 0


if __name__ == "__main__":
    sys.exit(main())

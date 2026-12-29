#!/usr/bin/env python3
"""Offline checks for tools/points-r2-plan.py: layout, idempotence, retention limited to data/runs/, the
keep/ and missing-object guards, lifecycle rules, and the write order (index last). No network, no R2."""
import copy, datetime as dt, importlib.util, json, shutil, sys, tempfile
from pathlib import Path

s = importlib.util.spec_from_file_location("r2plan", Path(__file__).with_name("points-r2-plan.py"))
m = importlib.util.module_from_spec(s); s.loader.exec_module(m)
T = lambda x: m.parse_time(x)
tmp = Path(tempfile.mkdtemp())


def feed(model, cycle, extra=0):
    return {"model": model, "cycle": cycle, "times": [cycle], "points": [], "pad": "x" * extra}


def write_feeds(folder, docs):
    folder = Path(folder); shutil.rmtree(folder, ignore_errors=True); folder.mkdir(parents=True)
    for name, d in docs.items(): (folder / f"{name}.json").write_text(json.dumps(d))
    return folder


def sync(feeds_dir, bucket, now, days=7, lifecycle=None):
    feeds, _ = m.load_feeds(feeds_dir)
    p = m.plan(feeds, m.remote_state(bucket), T(now), days, lifecycle)
    m.apply(p, feeds, bucket)
    return p


def stops(fn, words):
    try: fn()
    except m.Stop as e:
        assert words in str(e), (words, str(e)); return
    raise AssertionError(f"expected a stop mentioning {words!r}")


def consistent(bucket):
    """Every pointer and the index name objects that exist with the stated SHA-256."""
    have = m.read_remote(bucket)
    idx = json.loads((Path(bucket) / m.INDEX).read_text())
    for name, p in idx["files"].items():
        ptr = json.loads((Path(bucket) / f"{m.KEEP}{name}/latest.json").read_text())
        for d in (p, ptr):
            assert have.get(d["key"]) == d["sha256"], (name, d["key"])
            assert have.get(d["lastGood"]["key"]) == d["lastGood"]["sha256"], (name, "lastGood")
    return idx


# 1. first sync from an empty bucket: one runs/ object, one last-good and one pointer per file, then the index
F, B = tmp / "feeds", tmp / "bucket"
write_feeds(F, {"hrrr-sites": feed("hrrr", "2026-12-28T18:00:00Z"), "ens-sites": feed("ens", "2026-12-28T12:00:00Z")})
p = sync(F, B, "2026-12-28T20:00Z")
assert [u["key"] for u in p["uploads"]] == ["data/runs/points/ens-sites/20261228T1200Z.json", "data/runs/points/hrrr-sites/20261228T1800Z.json"]
assert len(p["keep"]) == 2 and [w["key"] for w in p["pointers"]][-1] == m.INDEX, "the index is the last write"
assert all(w["key"].startswith(m.KEEP) for w in p["keep"] + p["pointers"]) and not p["deletes"]
idx = consistent(B)
assert idx["files"]["hrrr-sites"]["cycle"] == "2026-12-28T18:00:00Z" and idx["written"] == "2026-12-28T20:00:00Z"

# 2. same input again: nothing uploaded, but every pointer and the index are rewritten (their age = time since last sync)
p = sync(F, B, "2026-12-28T21:00Z")
assert not p["uploads"] and not p["keep"] and len(p["pointers"]) == 3 and not p["deletes"]
assert json.loads((B / f"{m.KEEP}hrrr-sites/latest.json").read_text())["written"] == "2026-12-28T21:00:00Z"

# 3. a new cycle for one file: one runs/ upload and its last-good; the other file's pointer is carried forward
write_feeds(F, {"hrrr-sites": feed("hrrr", "2026-12-29T00:00:00Z")})   # ens missing from today's input
p = sync(F, B, "2026-12-29T02:00Z")
assert [u["file"] for u in p["uploads"]] == ["hrrr-sites"] and [k["file"] for k in p["keep"]] == ["hrrr-sites"]
idx = consistent(B)
assert idx["files"]["ens-sites"]["cycle"] == "2026-12-28T12:00:00Z", "a file absent from the input keeps its last pointer"

# 3b. last-good alternates between two slots: the new copy goes in the slot the live pointer doesn't name
lg = lambda b, n: json.loads((Path(b) / f"{m.KEEP}{n}/latest.json").read_text())["lastGood"]["key"].rsplit("/", 1)[1]
assert lg(B, "hrrr-sites") == "last-good-b.json" and lg(B, "ens-sites") == "last-good-a.json", (lg(B, "hrrr-sites"), lg(B, "ens-sites"))
assert (B / f"{m.KEEP}hrrr-sites/last-good-a.json").exists(), "the previous slot is overwritten later, never deleted"

# 4. an older cycle never replaces a newer one
write_feeds(F, {"hrrr-sites": feed("hrrr", "2026-12-28T06:00:00Z")})
p = sync(F, B, "2026-12-29T03:00Z")
assert not p["uploads"] and "kept 2026-12-29T00:00:00Z" in p["notes"][0]
assert consistent(B)["files"]["hrrr-sites"]["cycle"] == "2026-12-29T00:00:00Z"

# 5. retention: 6-hourly cycles for 10 days, 3-day retention -> only runs/ older than 3 days go; keep/ untouched;
#    the two newest always stay, even when the job has stalled for longer than the retention
B2 = tmp / "bucket2"; t0 = T("2026-12-01T00:00Z")
for i in range(40):
    c = t0 + dt.timedelta(hours=6 * i)
    write_feeds(F, {"gfs-sites": feed("gfs", m.iso(c))}); last = sync(F, B2, m.iso(c + dt.timedelta(hours=4)), days=3)
runs = sorted(k for k in m.read_remote(B2) if k.startswith(m.RUNS))
oldest = dt.datetime.strptime(runs[0].rsplit("/", 1)[1][:-5], "%Y%m%dT%H%MZ").replace(tzinfo=dt.timezone.utc)
assert (t0 + dt.timedelta(hours=6 * 39 + 4)) - oldest <= dt.timedelta(days=3, hours=6), oldest
assert 12 <= len(runs) <= 13, len(runs)
assert all(k.startswith("data/runs/") for d in [last] for k in (x["key"] for x in d["deletes"]))
keep_before = {k: v for k, v in m.read_remote(B2).items() if k.startswith("data/keep/")}
p = sync(F, B2, "2027-01-30T00:00Z", days=3)                      # stalled a month: same input, far later
runs = sorted(k for k in m.read_remote(B2) if k.startswith(m.RUNS))
assert len(runs) == 2, f"a stalled file keeps its two newest cycles: {runs}"
assert all(k in m.read_remote(B2) for k in keep_before), "keep/ objects are never deleted"
consistent(B2)

# 6. lifecycle rules: limited to data/runs/ is fine (Cloudflare or S3 form); anything else stops before planning
ok_cf = {"rules": [{"id": "runs-7d", "enabled": True, "conditions": {"prefix": "data/runs/"}, "deleteObjectsTransition": {"condition": {"type": "Age", "maxAge": 604800}}}]}
ok_s3 = {"Rules": [{"ID": "pts", "Status": "Enabled", "Filter": {"Prefix": "data/runs/points/"}, "Expiration": {"Days": 7}}]}
assert m.check_lifecycle(ok_cf) == 1 and m.check_lifecycle(ok_s3) == 1 and m.check_lifecycle({"rules": []}) == 0
assert m.check_lifecycle({"result": ok_cf, "success": True}) == 1 and m.check_lifecycle({"result": {"rules": []}}) == 0
for bad, why in [({"result": {"rules": [{"id": "env", "conditions": {"prefix": "data/"}}]}, "success": True}, "'data/'"),   # Cloudflare API envelope
                 ({"lifecycle": [{"id": "x"}]}, "no 'rules'"), ({"rules": ["data/runs/"]}, "list of rules"),
                 ({"rules": [], "Rules": [{"ID": "s3", "Filter": {"Prefix": "data/"}}]}, "'data/'"),                 # ws2: both lists read
                 ({"result": {"rules": []}, "rules": [{"id": "top", "conditions": {"prefix": "data/"}}]}, "'data/'"),  # envelope and top level
                 ({"result": {"rules": [{"id": "in", "conditions": {"prefix": "data/keep/"}}]}, "rules": []}, "data/keep/")]:
    stops(lambda: m.check_lifecycle(bad), why)
feeds, _ = m.load_feeds(F)
for bad, why in [({"rules": [{"id": "all", "enabled": True, "conditions": {}}]}, "whole bucket"),
                 ({"rules": [{"id": "data", "enabled": True, "conditions": {"prefix": "data/"}}]}, "'data/'"),
                 ({"rules": [{"id": "keep", "enabled": True, "conditions": {"prefix": "data/keep/"}}]}, "data/keep/"),
                 ({"rules": [{"id": "off", "enabled": False, "conditions": {"prefix": ""}}]}, "whole bucket"),
                 ({"Rules": [{"ID": "s3all", "Status": "Enabled", "Filter": {}}]}, "whole bucket"),
                 ({"rules": [ok_cf["rules"][0], {"id": "conus", "conditions": {"prefix": "data/conus/"}}]}, "data/conus/")]:
    stops(lambda: m.plan(feeds, m.remote_state(B), T("2026-12-29T04:00Z"), 7, bad), why)
(tmp / "bad-rule.json").write_text(json.dumps({"rules": [{"id": "x", "conditions": {"prefix": "data/"}}]}))
before = m.read_remote(B)
assert m.main(["--feeds", str(F), "--remote", str(B), "--lifecycle", str(tmp / "bad-rule.json"), "--apply"]) == 2
assert m.read_remote(B) == before, "a stopped run applies nothing"

# 7. never publish an index naming a missing object: a carried-forward pointer whose object vanished stops the run
(B / "data/runs/points/ens-sites/20261228T1200Z.json").unlink()
stops(lambda: m.plan(feeds, m.remote_state(B), T("2026-12-29T05:00Z"), 7), "ens-sites")
(B / "data/runs/points/ens-sites/20261228T1200Z.json").write_text(json.dumps(feed("ens", "2026-12-28T12:00:00Z", extra=3)))  # different bytes
stops(lambda: m.plan(feeds, m.remote_state(B), T("2026-12-29T05:00Z"), 7), "missing or different")

# 8. run files are immutable: same cycle, different contents stops the run
B3 = tmp / "bucket3"
write_feeds(F, {"nbm-sites": feed("nbm", "2026-12-28T18:00:00Z")}); sync(F, B3, "2026-12-28T20:00Z")
write_feeds(F, {"nbm-sites": feed("nbm", "2026-12-28T18:00:00Z", extra=5)})
feeds, _ = m.load_feeds(F)
stops(lambda: m.plan(feeds, m.remote_state(B3), T("2026-12-28T21:00Z"), 7), "immutable")

# 9. the delete guard: a plan can never carry a delete outside data/runs/ (the retention pass only reads runs/ keys)
B4 = tmp / "bucket4"
write_feeds(F, {"nbm-sites": feed("nbm", "2026-12-01T00:00:00Z")}); sync(F, B4, "2026-12-01T02:00Z")
lookalike = B4 / "data/keep/points/nbm-sites/20201201T0000Z.json"; lookalike.write_text("{}")
for i in range(1, 6):
    write_feeds(F, {"nbm-sites": feed("nbm", m.iso(T("2026-12-01T00:00Z") + dt.timedelta(days=i)))})
    p = sync(F, B4, m.iso(T("2026-12-01T02:00Z") + dt.timedelta(days=i)), days=1)
assert lookalike.exists() and all(d["key"].startswith(m.RUNS) for d in p["deletes"])

# 10. write order: a sync that dies after any number of writes leaves a whole, valid index (old or new)
B5 = tmp / "bucket5"
write_feeds(F, {"gfs-sites": feed("gfs", "2026-12-28T12:00:00Z"), "nbm-sites": feed("nbm", "2026-12-28T12:00:00Z")})
sync(F, B5, "2026-12-28T14:00Z")
for i in range(3):   # some old cycles so the plan also deletes
    write_feeds(F, {"gfs-sites": feed("gfs", m.iso(T("2026-12-20T00:00Z") + dt.timedelta(hours=6 * i)))})
write_feeds(F, {"gfs-sites": feed("gfs", "2026-12-28T18:00:00Z"), "nbm-sites": feed("nbm", "2026-12-28T18:00:00Z")})
feeds, _ = m.load_feeds(F); p = m.plan(feeds, m.remote_state(B5), T("2026-12-28T20:00Z"), 7)
total = len(p["uploads"]) + len(p["keep"]) + len(p["pointers"])
assert total == 2 + 2 + 3, total
for k in range(total + 1):
    Bk = tmp / f"crash{k}"; shutil.copytree(B5, Bk)
    n = [0]
    def dying(key, b, Bk=Bk, k=k):
        if n[0] == k: raise RuntimeError("sync died")
        n[0] += 1; dest = Bk / key; dest.parent.mkdir(parents=True, exist_ok=True); dest.write_bytes(b)
    try: m.apply(p, feeds, Bk, put=dying)
    except RuntimeError: pass
    idx = consistent(Bk)
    assert idx["files"]["gfs-sites"]["cycle"] in ("2026-12-28T12:00:00Z", "2026-12-28T18:00:00Z")
m.apply(p, feeds, B5); assert consistent(B5)["files"]["gfs-sites"]["cycle"] == "2026-12-28T18:00:00Z"

# 11. input checks: a file that isn't a point feed is skipped (its last pointer stays)
(F / "gfs-sites.json").write_text("{not json"); (F / "Bad Name.json").write_text("{}")
feeds, skipped = m.load_feeds(F)
assert set(feeds) == {"nbm-sites"} and set(skipped) == {"gfs-sites", "Bad Name"}
p = m.plan(feeds, m.remote_state(B5), T("2026-12-28T21:00Z"), 7)
assert not p["uploads"] and p["pointers"][0]["doc"]["cycle"] == "2026-12-28T18:00:00Z"

# 12. two syncs (ws2's case): sync N dies after any number of writes; then every latest.json (what readers follow) and
#     the index stay valid after EACH write of sync N+1, including the slot it overwrites
def pointers_ok(bucket):
    have = m.read_remote(bucket)
    for lp in (Path(bucket) / m.KEEP).glob("*/latest.json"):
        d = json.loads(lp.read_text())
        assert have.get(d["key"]) == d["sha256"] and have.get(d["lastGood"]["key"]) == d["lastGood"]["sha256"], (lp.parent.name, d["lastGood"]["key"])
    consistent(bucket)
B6 = tmp / "bucket6"
write_feeds(F, {"gfs-sites": feed("gfs", "2026-12-28T06:00:00Z"), "nbm-sites": feed("nbm", "2026-12-28T06:00:00Z")}); sync(F, B6, "2026-12-28T08:00Z")
cyc = ["2026-12-28T12:00:00Z", "2026-12-28T18:00:00Z"]
write_feeds(F, {"gfs-sites": feed("gfs", cyc[0]), "nbm-sites": feed("nbm", cyc[0])}); f1, _ = m.load_feeds(F)
p1 = m.plan(f1, m.remote_state(B6), T("2026-12-28T14:00Z"), 7); n1 = len(p1["uploads"] + p1["keep"] + p1["pointers"])
write_feeds(F, {"gfs-sites": feed("gfs", cyc[1]), "nbm-sites": feed("nbm", cyc[1])}); f2, _ = m.load_feeds(F)
realigned = 0
for k in range(n1 + 1):
    Bk = tmp / f"two{k}"; shutil.copytree(B6, Bk); n = [0]
    def dying(key, b, Bk=Bk, k=k):
        if n[0] == k: raise RuntimeError("sync died")
        n[0] += 1; dest = Bk / key; dest.parent.mkdir(parents=True, exist_ok=True); dest.write_bytes(b)
    try: m.apply(p1, f1, Bk, put=dying)
    except RuntimeError: pass
    pointers_ok(Bk)
    p2 = m.plan(f2, m.remote_state(Bk), T("2026-12-28T20:00Z"), 7); realigned += bool(p2.get("realign"))
    def checking(key, b, Bk=Bk):
        dest = Bk / key; dest.parent.mkdir(parents=True, exist_ok=True); dest.write_bytes(b); pointers_ok(Bk)
    m.apply(p2, f2, Bk, put=checking)
    assert consistent(Bk)["files"]["gfs-sites"]["cycle"] == cyc[1]
assert realigned, "some crash point leaves the index behind a pointer, and the next sync realigns it first"

# 13. an unreadable pointer is rewritten from the index; with no index entry either, the run stops
Bk = tmp / "two0"; (Bk / f"{m.KEEP}nbm-sites/latest.json").write_text("{not json")
p = m.plan(f2, m.remote_state(Bk), T("2026-12-28T21:00Z"), 7)
assert any("unreadable" in n for n in p["notes"]) and any(w["key"].endswith("nbm-sites/latest.json") for w in p["pointers"])
m.apply(p, f2, Bk); pointers_ok(Bk)
(Bk / f"{m.KEEP}nbm-sites/latest.json").write_text("[]")
idx = json.loads((Bk / m.INDEX).read_text()); idx["files"].pop("nbm-sites"); (Bk / m.INDEX).write_text(json.dumps(idx))
stops(lambda: m.plan(f2, m.remote_state(Bk), T("2026-12-28T22:00Z"), 7), "unreadable")

print("ok - points-r2-plan checks")

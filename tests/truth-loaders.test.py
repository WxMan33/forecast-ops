"""M-13 loader skeleton: refusal order, integrity and column allowlists, on synthetic fixtures. No network, no data."""
import hashlib
import importlib.util
import json
import os
import sys

_spec = importlib.util.spec_from_file_location("truth_loaders", os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools", "truth", "loaders.py"))
L = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(L)

FAILS = []


def check(name, cond):
    print(("PASS " if cond else "FAIL ") + name)
    if not cond:
        FAILS.append(name)


def sha(b):
    return hashlib.sha256(b).hexdigest()


FILES = {"dev/e1/a.csv": b"x,y\n1,2\n", "dev/e1/b.csv": b"z\n3\n", "holdout/h1/a.csv": b"secret\n", "cases/h1/a.csv": b"secret\n"}
calls = []


def opener(path):
    """Opening any holdout path fails loudly, so a refusal that comes too late can't pass."""
    calls.append(("open", path))
    if path.startswith("holdout/") or "/h1/" in path:
        raise AssertionError("a holdout file was opened: " + path)
    return FILES[path]


def preflight(paths):
    calls.append(("preflight", tuple(paths)))
    return {"decision": "ALLOW"}


hl = json.dumps({"holdouts": ["h1", "h2"]}).encode()
hold = L.load_holdouts(hl, sha(hl))
dl = json.dumps({"cases": [{"case": "e1", "split": "fold2"}]}).encode()
dev = L.load_devlist(dl, sha(dl), hold)
check("holdouts: pinned list loads", hold == {"h1", "h2"})
try:
    L.load_holdouts(hl, "0" * 64)
    check("holdouts: a list that isn't the pinned one is refused", False)
except L.IntegrityError:
    check("holdouts: a list that isn't the pinned one is refused", True)
disg = json.dumps({"cases": [{"case": "e1", "split": "fold2"}, {"case": "h1", "split": "fold1"}]}).encode()
try:
    L.load_devlist(disg, sha(disg), hold)
    check("item 1: a holdout listed as fold1 in a pinned development list is refused", False)
except L.HoldoutRefused:
    check("item 1: a holdout listed as fold1 in a pinned development list is refused", True)
try:
    L.Loader({"e1": "fold2", "h1": "fold1"}, hold, {}, lambda p: {"decision": "ALLOW"}, lambda p: b"")
    check("item 1: a Loader whose development and holdout ids overlap is refused", False)
except L.HoldoutRefused:
    check("item 1: a Loader whose development and holdout ids overlap is refused", True)
check("devlist: pinned list loads", dev == {"e1": "fold2"})
for bad, exc, name in ((json.dumps({"cases": [{"case": "h1", "split": "holdout_chrono"}]}).encode(), L.HoldoutRefused, "a list naming a holdout is refused"),
                       (json.dumps({"cases": [{"case": "e1", "split": "fold1"}, {"case": "e1", "split": "fold2"}]}).encode(), L.IntegrityError, "a duplicated case is refused")):
    try:
        L.load_devlist(bad, sha(bad), hold)
        check("devlist: " + name, False)
    except exc:
        check("devlist: " + name, True)
try:
    L.load_devlist(dl, "0" * 64, hold)
    check("devlist: a list that isn't the pinned one is refused", False)
except L.IntegrityError:
    check("devlist: a list that isn't the pinned one is refused", True)

MAN = {"e1": {"dev/e1/a.csv": sha(FILES["dev/e1/a.csv"]), "dev/e1/b.csv": sha(FILES["dev/e1/b.csv"])},
       "h1": {"holdout/h1/a.csv": sha(FILES["holdout/h1/a.csv"])}}
mraw = json.dumps({"cases": MAN}).encode()
man = L.load_manifest(mraw, sha(mraw))
try:
    L.load_manifest(mraw, "0" * 64)
    check("manifest: a manifest that isn't the pinned one is refused", False)
except L.IntegrityError:
    check("manifest: a manifest that isn't the pinned one is refused", True)
check("item 2: open_case takes no caller-supplied files", list(__import__("inspect").signature(L.Loader.open_case).parameters) == ["self", "case"])
ld = L.Loader(dev, hold, man, preflight, opener)
for case in ("h1", "unknown", None):
    calls.clear()
    try:
        ld.open_case(case)
        check("refuse first: case %r" % (case,), False)
    except L.HoldoutRefused:
        check("refuse first: case %r is refused before the preflight and before any file is opened" % (case,), calls == [])
calls.clear()
out = ld.open_case("e1")
check("order: preflight, then the files", [c[0] for c in calls] == ["preflight", "open", "open"] and calls[0][1] == ("dev/e1/a.csv", "dev/e1/b.csv"))
check("read: a development case returns its bytes", out["dev/e1/b.csv"] == b"z\n3\n")
calls.clear()
try:
    L.Loader(dev, hold, man, lambda p: {"decision": "REFUSE"}, opener).open_case("e1")
    check("licence: a refusal opens nothing", False)
except PermissionError:
    check("licence: a refusal opens nothing", calls == [])
try:
    L.Loader(dev, hold, man, lambda p: None, opener).open_case("e1")
    check("licence: a result that isn't a dict is a refusal", False)
except PermissionError:
    check("licence: a result that isn't a dict is a refusal", True)
try:
    L.Loader(dev, hold, {"e1": {"dev/e1/a.csv": "0" * 64}}, preflight, opener).open_case("e1")
    check("integrity: a hash mismatch is refused", False)
except L.IntegrityError:
    check("integrity: a hash mismatch is refused", True)
try:
    L.Loader(dev, hold, {"e1": {}}, preflight, opener).open_case("e1")
    check("integrity: a case with no files is refused", False)
except L.IntegrityError:
    check("integrity: a case with no files is refused", True)

calls.clear()
try:
    L.Loader(dev, hold, {"e1": {"dev/e1/a.csv": sha(FILES["dev/e1/a.csv"]), "cases/h1/a.csv": sha(FILES["cases/h1/a.csv"])}}, preflight, opener).open_case("e1")
    check("item 2: a development case whose manifest names a holdout's folder opens nothing", False)
except L.HoldoutRefused:
    check("item 2: a development case whose manifest names a holdout's folder opens nothing", calls == [])

calls.clear()
try:
    L.Loader(dev, hold, {"h1": MAN["h1"]}, preflight, opener).open_case("e1")
    check("item 2: a case missing from the manifest opens nothing (never another case's files)", False)
except L.IntegrityError:
    check("item 2: a case missing from the manifest opens nothing (never another case's files)", calls == [])
odd = json.dumps({"cases": [{"case": "x9", "split": "test"}]}).encode()
try:
    L.load_devlist(odd, sha(odd), hold)
    check("devlist: a non-fold split is refused even for an id not on the holdout list", False)
except L.HoldoutRefused:
    check("devlist: a non-fold split is refused even for an id not on the holdout list", True)

# column allowlists
se = "EVENT_ID,EVENT_TYPE,BEGIN_LAT,BEGIN_LON,EPISODE_NARRATIVE,EVENT_NARRATIVE,MAGNITUDE\n1,Hail,39.1,-84.5,long text,more text,1.75\n"
seen = []
rows = L.read_table(se, "storm-events", check_columns=lambda s, c: seen.append((s, tuple(c))))
check("table: narratives never kept", all("NARRATIVE" not in k for k in rows[0]) and rows[0]["EVENT_TYPE"] == "Hail")
check("table: a missing allowlisted column is None, not filled", rows[0]["TOR_F_SCALE"] is None)
check("table: check_columns sees only kept columns", seen and all("NARRATIVE" not in c for c in seen[0][1]) and seen[0][0] == "storm-events")
spc = "Time,Size,Location,County,State,Lat,Lon,Comments\n1830,175,2 N X,Boone,KY,39.0,-84.7,free text\n"
check("table: SPC Comments never kept", "Comments" not in L.read_table(spc, "spc-reports")[0])
lsr = "valid,lat,lon,typetext,magnitude,unit,county,state,remark\n2021-05-01T18:30Z,39.0,-84.7,HAIL,1.00,INCH,BOONE,KY,free text\n"
check("table: LSR remarks never kept", "remark" not in L.read_table(lsr, "nws-lsr")[0])
check("table: no allowlist holds a free-text column",
      not any(any(w in c.upper() for w in ("NARRATIVE", "COMMENT", "REMARK")) for cols in L.KEEP.values() for c in cols))

print("%d failed" % len(FAILS))
sys.exit(1 if FAILS else 0)

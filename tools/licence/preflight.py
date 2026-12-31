#!/usr/bin/env python3
"""Fail-closed licence preflight.

Every download, replay, benchmark or training job calls this immediately
before it runs. It checks every data source, field, station, package, git pin
and source tarball the job declares against the machine-readable licence
register (register.json, kept in step with the human register on heads-up #84).

Anything absent from the register, HOLD or REJECT in the requested scope,
out of scope, unresolvable (field or station cannot be determined) or over its
cost ceiling is refused. Any error is a refusal.

Exit codes: 0 allowed, 2 refused, 3 error (treat as refused).

Usage:
  preflight.py check --manifest job.json [--register register.json]
                     [--audit audit.jsonl] [--strict-env]
  preflight.py columns --row storm-events --columns "BEGIN_DATE,EVENT_TYPE"
  preflight.py record --row storm-events --file StormEvents_details-...csv.gz

As a module:
  from preflight import check
  audit_id = check(manifest_dict, audit_path="runs/licence-audit.jsonl")  # raises if not allowed

Standard library only. No network access.
"""

import argparse
import csv
import datetime as _dt
import fnmatch
import hashlib
import json
import os
import re
import sys
from urllib.parse import parse_qs, urlsplit

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_REGISTER = os.path.join(HERE, "register.json")
DEFAULT_AUDIT = os.environ.get("LICENCE_PREFLIGHT_AUDIT")  # no default: the audit path must be given

VERDICTS = ("CLEAR", "HOLD", "REJECT")
SEVERITY = {"CLEAR": 0, "HOLD": 1, "REJECT": 2}
PATHS = ("viable", "conditional", "none", "unknown")
SCOPES = ("R", "P")
ACTIONS = ("download", "replay", "benchmark", "train", "run", "build")


class Refused(Exception):
    """The job must not run."""

    def __init__(self, message, result=None):
        super().__init__(message)
        self.result = result


class RegisterError(Exception):
    """The register or manifest is invalid; everything is refused."""


# --------------------------------------------------------------------------
# Register loading and validation


def _sha256_bytes(b):
    return hashlib.sha256(b).hexdigest()


def load_register(path=DEFAULT_REGISTER):
    with open(path, "rb") as f:
        raw = f.read()
    try:
        reg = json.loads(raw)
    except ValueError as e:
        raise RegisterError("register is not valid JSON: %s" % e)
    validate_register(reg)
    reg["_sha256"] = _sha256_bytes(raw)
    reg["_path"] = path
    return reg


def validate_register(reg):
    if not isinstance(reg, dict) or reg.get("schema") != "licence-register/1":
        raise RegisterError("unknown register schema")
    if not isinstance(reg.get("revision"), str) or not reg["revision"]:
        raise RegisterError("register has no revision")
    rows = reg.get("rows")
    if not isinstance(rows, list) or not rows:
        raise RegisterError("register has no rows")
    ids = set()
    for row in rows:
        rid = row.get("id")
        if not rid or rid in ids:
            raise RegisterError("missing or duplicate row id: %r" % rid)
        ids.add(rid)
        if row.get("kind") not in ("data", "software"):
            raise RegisterError("%s: kind must be data or software" % rid)
        v = row.get("verdict")
        if not isinstance(v, dict) or any(v.get(s) not in VERDICTS for s in SCOPES):
            raise RegisterError("%s: verdict must give R and P as CLEAR/HOLD/REJECT" % rid)
        cp = row.get("commercial_path")
        if cp not in PATHS:
            raise RegisterError("%s: commercial_path must be one of %s" % (rid, PATHS))
        if (v["P"] == "CLEAR") != (cp == "viable"):
            raise RegisterError("%s: P CLEAR if and only if commercial_path is viable" % rid)
        if v["P"] == "REJECT" and cp != "none":
            raise RegisterError("%s: a P REJECT row has commercial_path none" % rid)
        if SEVERITY[v["R"]] > SEVERITY[v["P"]]:
            raise RegisterError("%s: P cannot be more permissive than R" % rid)
        c = row.get("cost_ceiling_usd")
        if isinstance(c, bool) or not isinstance(c, (int, float)) or c != c or c < 0:
            raise RegisterError("%s: cost_ceiling_usd must be a number >= 0" % rid)
        for src in row.get("sources", []):
            if ("s3" in src) == ("https" in src):
                raise RegisterError("%s: each source names exactly one of s3 or https" % rid)
            for k in ("field_regex", "station_regex", "station_match", "station_not_match"):
                if k in src:
                    try:
                        re.compile(src[k])
                    except re.error as e:
                        raise RegisterError("%s: bad %s: %s" % (rid, k, e))
            if "field_regex" in src and not row.get("fields"):
                raise RegisterError("%s: field_regex needs a fields list" % rid)
    for row in rows:
        for pin in row.get("git", []):
            if not re.fullmatch(r"[0-9a-f]{40}", str(pin.get("commit", ""))) or not pin.get("repo"):
                raise RegisterError("%s: git pins need a repo and a full 40-character lowercase SHA" % row["id"])
        for t in row.get("sources_tar", []):
            if not re.fullmatch(r"[0-9a-f]{64}", str(t.get("sha256", ""))):
                raise RegisterError("%s: tarball pins need a 64-character sha256" % row["id"])
        for pk in row.get("packages", []):
            if not pk.get("name") or not pk.get("version"):
                raise RegisterError("%s: packages need a name and a version" % row["id"])
            if pk["version"] == "*" and row["verdict"]["R"] == "REJECT":
                continue  # a deny list may name every version
            if not re.fullmatch(r"[0-9A-Za-z][0-9A-Za-z.+!_-]*", str(pk["version"])):
                raise RegisterError("%s: package %s needs one exact version, not %r" % (row["id"], pk["name"], pk["version"]))
        for dep in row.get("requires_rows", []):
            if dep not in ids:
                raise RegisterError("%s requires unknown row %s" % (row["id"], dep))


def _row_index(reg):
    return {r["id"]: r for r in reg["rows"]}


# --------------------------------------------------------------------------
# Data location parsing and matching


S3_QUERY_KEYS = ("list-type", "prefix", "delimiter", "max-keys", "continuation-token", "start-after", "encoding-type")


def _check_path(path, loc):
    """Refuse anything a client could normalise to a different path (ws12 review item 1)."""
    if "%" in path or "\\" in path:
        raise RegisterError("percent-encoding and backslashes are refused in paths: %s" % loc)
    segs = path.split("/")
    body = segs[1:] if path.startswith("/") else segs
    if body and body[-1] == "":
        body = body[:-1]  # one trailing slash is fine
    for seg in body:
        if seg in ("", ".", ".."):
            raise RegisterError("empty, '.' or '..' path segments are refused: %s" % loc)


def parse_location(loc):
    """Return (scheme, authority, path, query) with S3-over-HTTPS normalised to s3.

    For an S3 list request (empty key with a prefix= query) the prefix is used as the path.
    """
    if not isinstance(loc, str) or not loc:
        raise RegisterError("data item must be a non-empty string")
    u = urlsplit(loc)
    if u.fragment or u.username or u.password or u.port:
        raise RegisterError("fragments, credentials and ports are refused: %s" % loc)
    if u.scheme == "s3":
        scheme, auth, path = "s3", u.netloc, u.path[1:] if u.path.startswith("/") else u.path
    elif u.scheme != "https":
        raise RegisterError("only s3:// and https:// locations are accepted: %s" % loc)
    else:
        host = u.hostname or ""
        m = re.match(r"^([a-z0-9.\-]+)\.s3(?:[.\-][a-z0-9\-]+)?\.amazonaws\.com$", host)
        if m:
            scheme, auth, path = "s3", m.group(1), u.path[1:] if u.path.startswith("/") else u.path
        elif re.match(r"^s3(?:[.\-][a-z0-9\-]+)?\.amazonaws\.com$", host):
            parts = u.path[1:].split("/", 1) if u.path.startswith("/") else ["", ""]
            scheme, auth, path = "s3", parts[0], parts[1] if len(parts) > 1 else ""
        else:
            scheme, auth, path = "https", host, u.path or "/"
    _check_path(path, loc)
    query = u.query
    if scheme == "s3" and query:
        q = parse_qs(query, keep_blank_values=True)
        bad = [k for k in q if k not in S3_QUERY_KEYS]
        if bad:
            raise RegisterError("S3 query keys %s are refused: %s" % (bad, loc))
        if path != "" and any(k != "versionId" for k in q):
            raise RegisterError("an object key cannot carry list-request keys: %s" % loc)
        if path == "" and q.get("prefix"):
            if len(q["prefix"]) != 1:
                raise RegisterError("one prefix per list request: %s" % loc)
            path = q["prefix"][0]
            _check_path(path, loc)
        query = ""
    return (scheme, auth, path, query)


def _source_location_matches(src, scheme, auth, path):
    if scheme == "s3":
        if src.get("s3") != auth:
            return False
    else:
        if src.get("https") != auth:
            return False
    if "exact" in src:
        return path in src["exact"]
    if "prefix" in src and not path.startswith(src["prefix"]):
        return False
    if "suffix" in src and not path.endswith(src["suffix"]):
        return False
    return True


def _query_matches(src, query):
    """https sources take no query unless they list query_keys (ws12 review item 2)."""
    got = parse_qs(query, keep_blank_values=True)
    if any(k not in src.get("query_keys", []) for k in got):
        return False
    if any(len(v) != 1 for v in got.values()):
        return False
    want = src.get("query_equals") or {}
    return all(got.get(k) == [v] for k, v in want.items())


def _isd_country(station, ctx):
    table = ctx.get("isd_countries")
    if table is None:
        return None
    return table.get(station.replace("-", ""))


def load_isd_history(path):
    out = {}
    with open(path, newline="", encoding="utf-8", errors="replace") as f:
        for rec in csv.DictReader(f):
            usaf = (rec.get("USAF") or "").strip()
            wban = (rec.get("WBAN") or "").strip()
            if usaf and wban:
                out[usaf + wban] = (rec.get("CTRY") or "").strip()
    if not out:
        raise RegisterError("ISD history table is empty or unreadable: %s" % path)
    return out


def _station_values(src, path, query):
    if "station_query" in src:
        vals = parse_qs(query).get(src["station_query"], [])
        ids = [s.strip().upper() for v in vals for s in v.split(",") if s.strip()]
        return ids or None
    m = re.search(src["station_regex"], path)
    return [m.group(1)] if m else None


def _listing_ids(path, expected_code="LSR"):
    """Ids of entries whose productCode is expected_code in an api.weather.gov listing JSON
    (@graph[].id or the tail of @id). Entries without that productCode are ignored."""
    try:
        with open(path, encoding="utf-8") as f:
            doc = json.load(f)
    except (OSError, ValueError):
        return set()
    ids = set()
    graph = doc.get("@graph") if isinstance(doc, dict) else None
    for it in graph if isinstance(graph, list) else []:
        if not isinstance(it, dict) or it.get("productCode") != expected_code:
            continue
        if isinstance(it.get("id"), str):
            ids.add(it["id"].lower())
        if isinstance(it.get("@id"), str):
            ids.add(it["@id"].rstrip("/").rsplit("/", 1)[-1].lower())
    return ids


def evaluate_data_item(loc, reg, ctx):
    """Return a list of per-station results for one data location.

    A location is a URL string, or {"url": ..., "parent": ..., "parent_file": ...}
    for sources that require a parent: parent is the listing URL the item's
    address was taken from (itself checked like any location), and
    parent_file is that listing as already downloaded, under its own
    preflight. The item's id must appear in the listing's @graph. This stays
    offline (ws12 review v2, item 6).
    """
    parent = parent_file = parent_sha = None
    if isinstance(loc, dict):
        parent = loc.get("parent")
        parent_file = loc.get("parent_file")
        parent_sha = str(loc.get("parent_sha256") or "").lower()
        loc = loc.get("url")
    try:
        scheme, auth, path, query = parse_location(loc)
    except RegisterError as e:
        return [{"item": str(loc), "status": "unresolved", "reason": str(e)}]
    located = []
    for row in reg["rows"]:
        if row["kind"] != "data":
            continue
        for src in row.get("sources", []):
            if _source_location_matches(src, scheme, auth, path) and _query_matches(src, query):
                need = src.get("requires_parent")
                if need:
                    if not isinstance(parent, str) or not parent_file or not re.fullmatch(r"[0-9a-f]{64}", parent_sha):
                        continue
                    try:
                        if file_sha256(parent_file) != parent_sha:
                            continue  # the listing must be the exact file recorded for it
                    except OSError:
                        continue
                    pp = evaluate_data_item(parent, reg, ctx)
                    if not (len(pp) == 1 and pp[0]["status"] == "matched" and need in pp[0]["rows"]):
                        continue
                    m = re.fullmatch(src["id_regex"], path)
                    if not m or m.group(1).lower() not in _listing_ids(parent_file):
                        continue
                located.append((row, src))
    if not located:
        return [{"item": loc, "status": "absent", "reason": "no register row covers this location"}]

    # Station-ruled sources: evaluate each station separately.
    station_srcs = [(r, s) for r, s in located if "station_regex" in s or "station_query" in s]
    plain_rows = [r for r, s in located if not ("station_regex" in s or "station_query" in s or "field_regex" in s)]
    if station_srcs and any("field_regex" in s for _, s in located):
        return [{"item": loc, "status": "unresolved", "reason": "location is covered by both station and field rules"}]
    if station_srcs:
        stations = None
        for _, s in station_srcs:
            stations = _station_values(s, path, query)
            if stations:
                break
        if not stations:
            return [{"item": loc, "status": "unresolved", "reason": "cannot determine the station from the location; name each station file"}]
        results = []
        for st in stations:
            hits, unresolved = [], []
            for row, src in station_srcs:
                if "station_match" in src and not re.search(src["station_match"], st):
                    continue
                if "station_not_match" in src and re.search(src["station_not_match"], st):
                    continue
                if "station_isd_country" in src or "station_isd_country_not" in src:
                    ctry = _isd_country(st, ctx)
                    if ctry is None:
                        unresolved.append("no ISD history entry for %s (pass isd_history)" % st)
                        continue
                    if "station_isd_country" in src and ctry != src["station_isd_country"]:
                        continue
                    if "station_isd_country_not" in src and ctry == src["station_isd_country_not"]:
                        continue
                hits.append(row)
            if hits or unresolved:
                hits.extend(plain_rows)  # a bucket-wide row also binds (worst verdict wins)
            results.append(_combine(loc + ("" if len(stations) == 1 else " [station %s]" % st), hits, unresolved, station=st))
        return results

    # Field-ruled sources.
    hits, unresolved = [], []
    for row, src in located:
        if "field_regex" in src:
            m = re.search(src["field_regex"], path)
            if not m:
                unresolved.append("cannot determine the field from the location under %s" % row["id"])
                continue
            field = m.group("field") if "field" in m.re.groupindex else m.group(1)
            if not any(fnmatch.fnmatchcase(field, g) for g in row["fields"]):
                continue
            hits.append(row)
        else:
            hits.append(row)
    field_rows = [r for r, s in located if "field_regex" in s]
    if field_rows and not hits and not unresolved:
        return [{"item": loc, "status": "absent", "reason": "field is not in the register; ask ws11 to rule on it"}]
    return [_combine(loc, hits, unresolved)]


def _combine(item, hits, unresolved, station=None):
    out = {"item": item}
    if station:
        out["station"] = station
    if unresolved and not hits:
        out.update(status="unresolved", reason="; ".join(unresolved))
        return out
    if not hits:
        out.update(status="absent", reason="no register row covers this item")
        return out
    if unresolved:
        out.update(status="unresolved", reason="; ".join(unresolved), rows=[h["id"] for h in hits])
        return out
    out.update(status="matched", rows=sorted({h["id"] for h in hits}))
    return out


# --------------------------------------------------------------------------
# Software matching


def _norm_pkg(name):
    return re.sub(r"[-_.]+", "-", name.strip().lower())


def _norm_ver(v):
    v = str(v).strip()
    parts = v.split(".")
    return ".".join(str(int(p)) if p.isdigit() else p for p in parts)


def _package_rows(reg, name, version):
    hits = []
    for row in reg["rows"]:
        for p in row.get("packages", []):
            if _norm_pkg(p["name"]) != _norm_pkg(name):
                continue
            if p["version"] == "*" or version is None or _norm_ver(p["version"]) == _norm_ver(version):
                if version is None and p["version"] != "*":
                    continue
                hits.append(row)
    return hits


def evaluate_package(pkg, reg):
    if isinstance(pkg, str):
        m = re.match(r"^\s*([A-Za-z0-9_.\-]+)\s*==\s*([^\s;]+)", pkg)
        if not m:
            return {"item": pkg, "status": "unresolved", "reason": "give packages as name==version"}
        name, ver = m.group(1), m.group(2)
    else:
        name, ver = pkg.get("name"), pkg.get("version")
        if not name or not ver:
            return {"item": str(pkg), "status": "unresolved", "reason": "package needs name and version"}
    item = "%s==%s" % (name, ver)
    hits = _package_rows(reg, name, ver)
    if not hits:
        named = any(_norm_pkg(p["name"]) == _norm_pkg(name) for r in reg["rows"] for p in r.get("packages", []))
        why = "this version is not the pinned one" if named else "package is not in the register"
        return {"item": item, "status": "absent", "reason": why}
    return {"item": item, "status": "matched", "rows": sorted({h["id"] for h in hits})}


def evaluate_git(g, reg):
    repo = (g.get("repo") or "").strip().lower()
    commit = (g.get("commit") or "").strip().lower()
    item = "%s@%s" % (repo, commit)
    if not re.fullmatch(r"[0-9a-f]{40}", commit):
        return {"item": item, "status": "unresolved", "reason": "commit must be a full 40-character hex SHA"}
    pins, hits = [], []
    for row in reg["rows"]:
        for pin in row.get("git", []):
            if pin["repo"].lower() != repo:
                continue
            pc = pin["commit"].lower()
            pins.append(pc)
            if commit.startswith(pc):
                hits.append(row["id"])
    if hits:
        return {"item": item, "status": "matched", "rows": sorted(set(hits))}
    if pins:
        return {"item": item, "status": "absent", "reason": "commit is not a pinned one (%s)" % ", ".join(pins)}
    return {"item": item, "status": "absent", "reason": "repository is not in the register"}


def file_sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def evaluate_tarball(t, reg):
    url, sha = t.get("url"), (t.get("sha256") or "").lower()
    item = url or str(t)
    for row in reg["rows"]:
        for pin in row.get("sources_tar", []):
            if pin["url"] != url:
                continue
            if sha != pin["sha256"]:
                return {"item": item, "status": "absent", "reason": "sha256 does not match the pinned tarball"}
            if t.get("path"):
                actual = file_sha256(t["path"])
                if actual != pin["sha256"]:
                    return {"item": item, "status": "absent", "reason": "file on disk does not match the pinned sha256"}
            return {"item": item, "status": "matched", "rows": [row["id"]]}
    return {"item": item, "status": "absent", "reason": "tarball is not in the register"}


def _installed_distributions():
    try:
        from importlib import metadata
    except ImportError:  # pragma: no cover
        return []
    out = []
    for d in metadata.distributions():
        name = d.metadata.get("Name")
        if name:
            out.append((name, d.version))
    return out


# --------------------------------------------------------------------------
# Verdicts


def _effective(row_ids, reg, scope, seen=None):
    """Worst verdict across the rows and everything they require, plus collected rows."""
    idx = _row_index(reg)
    seen = set() if seen is None else seen
    worst, rows = "CLEAR", []
    for rid in row_ids:
        if rid in seen:
            continue
        seen.add(rid)
        row = idx[rid]
        rows.append(row)
        v = row["verdict"][scope]
        if SEVERITY[v] > SEVERITY[worst]:
            worst = v
        if row.get("requires_rows"):
            w2, r2 = _effective(row["requires_rows"], reg, scope, seen)
            rows.extend(r2)
            if SEVERITY[w2] > SEVERITY[worst]:
                worst = w2
    return worst, rows


def check_manifest(manifest, reg=None, audit_path=None, strict_env=False, installed=None, now=None):
    """Check a job manifest. Returns the result dict if allowed; raises Refused otherwise.

    audit_path is mandatory: no decision is made without an audit record.
    """
    if not audit_path:
        raise RegisterError("an audit path is required")
    if reg is None:
        reg = load_register()
    if not isinstance(manifest, dict):
        raise RegisterError("manifest must be a JSON object")
    scope = manifest.get("scope")
    if scope not in SCOPES:
        raise RegisterError("manifest scope must be R or P")
    action = manifest.get("action")
    if action not in ACTIONS:
        raise RegisterError("manifest action must be one of %s" % (ACTIONS,))
    for k in ("job", "worker"):
        if not manifest.get(k):
            raise RegisterError("manifest needs %s" % k)
    if "cost_estimate_usd" not in manifest:
        raise RegisterError("manifest must state cost_estimate_usd (0 for free sources)")
    cost = manifest["cost_estimate_usd"]
    if isinstance(cost, bool) or not isinstance(cost, (int, float)) or cost != cost or cost < 0:
        raise RegisterError("cost_estimate_usd must be a number >= 0")
    declared = sum(len(manifest.get(k) or []) for k in ("data", "packages", "git", "tarballs"))
    if declared == 0:
        raise RegisterError("manifest declares nothing to check")

    ctx = {}
    if manifest.get("isd_history"):
        ctx["isd_countries"] = load_isd_history(manifest["isd_history"])

    items = []
    for loc in manifest.get("data") or []:
        items.extend(evaluate_data_item(loc, reg, ctx))
    for p in manifest.get("packages") or []:
        items.append(evaluate_package(p, reg))
    for g in manifest.get("git") or []:
        items.append(evaluate_git(g, reg))
    for t in manifest.get("tarballs") or []:
        items.append(evaluate_tarball(t, reg))

    # Environment checks: denied packages are refused whenever present.
    inst = installed if installed is not None else _installed_distributions()
    deny = {_norm_pkg(p["name"]): r["id"] for r in reg["rows"] if r.get("deny_if_installed") for p in r.get("packages", [])}
    for name, ver in inst:
        if _norm_pkg(name) in deny:
            items.append({"item": "installed %s==%s" % (name, ver), "status": "matched", "rows": [deny[_norm_pkg(name)]]})
        elif strict_env:
            r = evaluate_package({"name": name, "version": ver}, reg)
            r["item"] = "installed " + r["item"]
            items.append(r)

    allowed = True
    obligations, ceilings = [], []
    for it in items:
        if it["status"] != "matched":
            it["decision"] = "REFUSE"
            allowed = False
            continue
        worst, rows = _effective(it["rows"], reg, scope)
        it["verdict"] = worst
        it["commercial_path"] = sorted({r["commercial_path"] for r in rows})
        ceilings.extend(r["cost_ceiling_usd"] for r in rows)
        if worst != "CLEAR":
            it["decision"] = "REFUSE"
            it["reason"] = "%s in scope %s" % (worst, scope)
            allowed = False
            continue
        if scope == "P" and any(r["commercial_path"] != "viable" for r in rows):
            it["decision"] = "REFUSE"
            it["reason"] = "no viable commercial path"
            allowed = False
            continue
        it["decision"] = "ALLOW"
        if scope == "R" and any(r["commercial_path"] != "viable" for r in rows):
            it["note"] = "research only: must not become a product dependency"
        for r in rows:
            for c in r.get("conditions", []):
                obligations.append("%s: %s" % (r["id"], c))
            if r.get("attribution"):
                obligations.append("%s: credit \"%s\"" % (r["id"], r["attribution"]))
            if r.get("hash_after_fetch"):
                obligations.append("%s: record name, size and SHA-256 after fetch (preflight.py record)" % r["id"])

    cost_ok = cost <= (min(ceilings) if ceilings else 0)
    if not cost_ok:
        allowed = False

    now = now or _dt.datetime.now(_dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    result = {
        "time": now,
        "decision": "ALLOW" if allowed else "REFUSE",
        "job": manifest["job"],
        "worker": manifest["worker"],
        "action": action,
        "scope": scope,
        "register_revision": reg["revision"],
        "register_sha256": reg.get("_sha256"),
        "manifest_sha256": _sha256_bytes(json.dumps(manifest, sort_keys=True).encode()),
        "cost_estimate_usd": cost,
        "cost_ok": cost_ok,
        "items": items,
        "obligations": sorted(set(obligations)),
    }
    _append_audit(audit_path, result)
    if not allowed:
        raise Refused("licence preflight refused job %s" % manifest["job"], result)
    return result


def check(manifest, audit_path=None, register_path=DEFAULT_REGISTER, strict_env=False):
    """Module entry point for jobs: returns an audit id, or raises Refused/RegisterError."""
    res = check_manifest(manifest, load_register(register_path), audit_path=audit_path, strict_env=strict_env)
    return "%s/%s/%s" % (res["register_revision"], res["time"], res["manifest_sha256"][:16])


def _append_audit(path, record):
    with open(path, "a", encoding="utf-8") as f:
        f.write(json.dumps(record, sort_keys=True) + "\n")
        f.flush()
        os.fsync(f.fileno())


def check_nws_product(product, audit_path, expected_id, file_path=None, expected_code="LSR",
                      register_path=DEFAULT_REGISTER):
    """Post-fetch check for an api.weather.gov product fetched by id.

    The product must carry the requested id and the expected productCode.
    Always writes an audit record with the register revision (no audit, no
    pass). On a mismatch it deletes file_path, if given, and raises Refused.
    """
    if not audit_path:
        raise RegisterError("an audit path is required")
    if not isinstance(expected_id, str) or not expected_id:
        raise RegisterError("expected_id (the requested product uuid) is required")
    reg = load_register(register_path)
    code = product.get("productCode") if isinstance(product, dict) else None
    pid = product.get("id") if isinstance(product, dict) else None
    ok = code == expected_code and isinstance(pid, str) and pid.lower() == expected_id.lower()
    rec = {
        "time": _dt.datetime.now(_dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "post_fetch_check": "nws-product",
        "register_revision": reg["revision"],
        "register_sha256": reg["_sha256"],
        "product_id": pid,
        "expected_id": expected_id,
        "productCode": code,
        "expected": expected_code,
        "decision": "ALLOW" if ok else "REFUSE",
    }
    if not ok and file_path and os.path.exists(file_path):
        os.remove(file_path)
        rec["deleted"] = os.path.basename(file_path)
    _append_audit(audit_path, rec)
    if not ok:
        raise Refused("product %r is %r, expected %s %s: discarded" % (pid, code, expected_id, expected_code))
    return True


def check_columns(row_id, columns, reg=None):
    """Refuse if a table keeps a column the register forbids (e.g. narratives)."""
    reg = reg or load_register()
    idx = _row_index(reg)
    if row_id not in idx:
        raise Refused("unknown row %s" % row_id)
    row = idx[row_id]
    forbidden = {f.strip().lower() for f in row.get("forbidden_columns", [])}
    pattern = row.get("forbidden_column_regex")
    bad = [c for c in columns
           if str(c).strip().lower() in forbidden or (pattern and re.search(pattern, str(c), re.I))]
    if bad:
        raise Refused("%s: drop forbidden columns %s" % (row_id, ", ".join(bad)))
    return True


# --------------------------------------------------------------------------
# CLI


def _print(obj):
    print(json.dumps(obj, indent=2, sort_keys=True))


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--register", default=DEFAULT_REGISTER)
    sub = ap.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("check", help="check a job manifest before it runs")
    c.add_argument("--manifest", required=True)
    c.add_argument("--audit", default=DEFAULT_AUDIT, required=DEFAULT_AUDIT is None)
    c.add_argument("--strict-env", action="store_true", help="refuse any installed package not in the register")
    k = sub.add_parser("columns", help="check a table's columns against forbidden columns")
    k.add_argument("--row", required=True)
    k.add_argument("--columns", required=True, help="comma-separated")
    r = sub.add_parser("record", help="record a fetched file's name, size and SHA-256")
    r.add_argument("--row", required=True)
    r.add_argument("--file", required=True)
    r.add_argument("--audit", default=DEFAULT_AUDIT, required=DEFAULT_AUDIT is None)
    a = ap.parse_args(argv)
    try:
        reg = load_register(a.register)
        if a.cmd == "check":
            with open(a.manifest, encoding="utf-8") as f:
                manifest = json.load(f)
            res = check_manifest(manifest, reg, audit_path=a.audit, strict_env=a.strict_env)
            _print(res)
            return 0
        if a.cmd == "columns":
            check_columns(a.row, [s.strip() for s in a.columns.split(",") if s.strip()], reg)
            print("ALLOW")
            return 0
        if a.cmd == "record":
            if a.row not in _row_index(reg):
                raise Refused("unknown row %s" % a.row)
            rec = {
                "time": _dt.datetime.now(_dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                "record": a.row,
                "register_revision": reg["revision"],
                "file": os.path.basename(a.file),
                "size": os.path.getsize(a.file),
                "sha256": file_sha256(a.file),
            }
            _append_audit(a.audit, rec)
            _print(rec)
            return 0
    except Refused as e:
        if e.result:
            _print(e.result)
        print("REFUSED: %s" % e, file=sys.stderr)
        return 2
    except Exception as e:  # fail closed on anything unexpected
        print("ERROR (refused): %s: %s" % (type(e).__name__, e), file=sys.stderr)
        return 3
    return 3


if __name__ == "__main__":
    sys.exit(main())

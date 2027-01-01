"""M-13 hazard-truth loaders: the skeleton (synthetic fixtures only; the real source loaders come after Jan 13).

Every case is opened in this order, and nothing is read before the step ahead of it passes (ws12's E-7 item 5, as in ws1b's
harness a75af5ad):
  1. the pinned development list, cross-checked against a separately pinned holdout list: a case that isn't a development
     case (holdouts, unknown ids) is refused before anything else, including the licence check, and before any file is opened;
     only the files the pinned case manifest lists for that case are ever opened, never paths a caller supplies;
  2. the licence preflight on a manifest of the case's files (an injected check, which must return ALLOW);
  3. the folder hash: each file's SHA-256 must match the case manifest;
  4. reading.
Tables keep only allowlisted columns, so a narrative or remarks column can never get through even if a source adds one.
Standard library only; no network.
"""
import csv
import hashlib
import io
import json

FOLDS = ("fold0", "fold1", "fold2", "fold3", "fold4")

# Event fields only. Free text (Storm Events narratives, SPC Comments, LSR remarks) is HOLD and is never kept.
KEEP = {
    "storm-events": ("EVENT_ID", "EPISODE_ID", "EVENT_TYPE", "STATE", "CZ_TYPE", "CZ_FIPS", "CZ_NAME", "CZ_TIMEZONE",
                     "BEGIN_DATE_TIME", "END_DATE_TIME", "BEGIN_LAT", "BEGIN_LON", "END_LAT", "END_LON",
                     "MAGNITUDE", "MAGNITUDE_TYPE", "TOR_F_SCALE", "FLOOD_CAUSE"),
    "spc-reports": ("Time", "F_Scale", "Speed", "Size", "Location", "County", "State", "Lat", "Lon"),
    "nws-lsr": ("valid", "lat", "lon", "typetext", "magnitude", "unit", "county", "state"),
}


class HoldoutRefused(Exception):
    pass


class IntegrityError(Exception):
    pass


def _pinned(raw, sha, what):
    if hashlib.sha256(raw).hexdigest() != sha:
        raise IntegrityError("%s does not match its pinned SHA-256" % what)
    return json.loads(raw)


def load_holdouts(raw, pinned_sha256):
    """The separately pinned holdout list (JSON bytes): {"holdouts": [id, ...]}. Returns a set of ids."""
    return set(_pinned(raw, pinned_sha256, "holdout list")["holdouts"])


def load_devlist(raw, pinned_sha256, holdouts):
    """The pinned development list (JSON bytes): {"cases": [{"case": id, "split": "foldN"}]}. Returns {case: split}.
    Refused if its SHA-256 isn't the pinned one, if any entry isn't a development fold, if a case appears twice, or if any
    case is on the holdout list, whatever split it claims (ws12 item 1)."""
    data = _pinned(raw, pinned_sha256, "development list")
    out = {}
    for e in data["cases"]:
        if e["case"] in holdouts:
            raise HoldoutRefused("the development list names a holdout: %r" % e["case"])
        if e["split"] not in FOLDS:
            raise HoldoutRefused("the development list names a non-development case: %r" % e["case"])
        if e["case"] in out:
            raise IntegrityError("case listed twice: %r" % e["case"])
        out[e["case"]] = e["split"]
    return out


def load_manifest(raw, pinned_sha256):
    """The pinned case manifest (JSON bytes): {"cases": {case: {path: sha256}}}. Returns the dict of cases."""
    return _pinned(raw, pinned_sha256, "case manifest")["cases"]


class Loader:
    """open_case(case) enforces the order above, opening only the pinned manifest's files for that case.
    preflight(paths) -> result dict; opener(path) -> bytes (both injected)."""

    def __init__(self, dev, holdouts, manifest, preflight, opener):
        bad = set(dev) & set(holdouts)
        if bad:
            raise HoldoutRefused("development and holdout lists overlap: %r" % sorted(bad))
        self.dev, self.holdouts, self.manifest = dict(dev), set(holdouts), dict(manifest)
        self.preflight, self.opener = preflight, opener

    def open_case(self, case):
        """Returns {path: bytes} for a development case's pinned files; raises otherwise (ws12 item 2)."""
        if case not in self.dev or case in self.holdouts:
            raise HoldoutRefused("not a development case: %r" % (case,))
        files = self.manifest.get(case)
        if not files:
            raise IntegrityError("case %r has no files in the pinned manifest" % (case,))
        for path in files:
            if any(seg in self.holdouts for seg in path.replace("\\", "/").split("/")):
                raise HoldoutRefused("manifest path for %r names a holdout: %s" % (case, path))
        res = self.preflight(sorted(files))
        if not isinstance(res, dict) or res.get("decision") != "ALLOW":
            raise PermissionError("licence preflight did not allow case %r" % (case,))
        out = {}
        for path in sorted(files):
            body = self.opener(path)
            if hashlib.sha256(body).hexdigest() != files[path]:
                raise IntegrityError("hash mismatch: %s" % path)
            out[path] = body
        return out


def read_table(text, source, check_columns=None):
    """CSV text -> rows holding only the source's allowlisted columns. `check_columns(source, columns)` (the preflight's
    check_columns) is called on the kept columns when given. A missing allowlisted column is None, never filled."""
    keep = KEEP[source]
    rd = csv.DictReader(io.StringIO(text))
    cols = [c for c in keep if c in (rd.fieldnames or [])]
    if check_columns is not None:
        check_columns(source, cols)
    return [{c: (row.get(c) if c in cols else None) for c in keep} for row in rd]

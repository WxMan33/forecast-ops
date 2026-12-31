"""M-14 winter event set: readers for ISD reports and NCEI ASOS 1-minute pages 1 and 2 (rule #84 8259514969, sections 3-4).

Standard library only. Layouts follow the ISD format document (mandatory section POS 1-105; AU1-AU9;
REM/MET) and the NCEI DSI 6405 / 6406 documentation (2022-11-08). Missing is None, never zero.
"""
import datetime as dt
import re

UTC = dt.timezone.utc
BAD_QC = set("2367")
PRECIP_AU = {"01": "DZ", "02": "RA", "03": "SN", "04": "SG", "05": "IC", "06": "PL", "07": "GR", "08": "GS", "09": "UP"}
PRECIP = {"DZ", "RA", "SN", "SG", "IC", "PL", "GR", "GS", "UP"}
AU_RE = re.compile(r"AU[1-9]([0-49])([0-9])([0-9]{2})([0-9])([0-59])([1-39])([0-79M])")
WX_RE = re.compile(r"^(\+|-|VC)?((?:MI|PR|BC|DR|BL|SH|TS|FZ)*)((?:DZ|RA|SN|SG|IC|PL|GR|GS|UP)*)((?:BR|FG|FU|VA|DU|SA|HZ|PY)?)((?:PO|SQ|FC|SS|DS)?)$")


def _num(s, scale=1.0, missing=None):
    s = s.strip()
    if not s or (missing is not None and s.lstrip("+-") == missing):
        return None
    try:
        return int(s) / scale
    except ValueError:
        return None


def _wx_empty():
    return {"precip": set(), "fg": False, "br": False, "fzfg": False, "blsn": False, "sn": False}


def wx_from_au(add):
    """Present weather from AU1-AU9 in the additional-data text. Returns None if there is no usable AU group.
    Vicinity (intensity 4) is not at the station and is ignored. A group with a bad quality code makes the report unknown."""
    groups = AU_RE.findall(add)
    if not groups:
        return None
    wx = _wx_empty()
    for inten, desc, prec, obsc, _other, _comb, qc in groups:
        if qc in BAD_QC or prec == "99" or obsc == "9":  # 99 / 9 = missing, never "none" (ws12 item 4)
            return None
        if inten == "4":
            continue
        p = PRECIP_AU.get(prec)
        if p:
            wx["precip"].add(p)
            if p == "SN":
                wx["sn"] = True
                if desc == "5":
                    wx["blsn"] = True
        if obsc == "1":
            wx["br"] = True
        if obsc == "2":
            wx["fg"] = True
            if desc == "8":
                wx["fzfg"] = True
    return wx


def wx_from_metar(text):
    """Present weather from the original METAR/SPECI text (body before RMK). Returns None for empty text."""
    if not text or not text.strip():
        return None
    if re.search(r"\bPWINO\b", text):  # present-weather sensor out: a "no weather" can't be supported (ws12 item 4, ws8 ruling)
        return None
    body = text.split(" RMK")[0].split()
    wx = _wx_empty()
    for tok in body:
        m = WX_RE.match(tok)
        if not m or not (m.group(3) or m.group(4) or m.group(5)) or tok in ("SA",):
            continue
        inten, desc, prec, obsc = m.group(1), m.group(2), m.group(3), m.group(4)
        if inten == "VC":
            continue
        for i in range(0, len(prec), 2):
            p = prec[i:i + 2]
            wx["precip"].add(p)
            if p == "SN":
                wx["sn"] = True
                if "BL" in desc:
                    wx["blsn"] = True
        if obsc == "BR":
            wx["br"] = True
        if obsc == "FG":
            wx["fg"] = True
            if "FZ" in desc:
                wx["fzfg"] = True
    return wx


def parse_isd(line):
    """One ISD record. Returns None for report types other than FM-15/FM-16.
    Fields: usaf, wban, time (UTC datetime), rtype, lat, lon, vis_m, t_c, td_c, wx (dict or None = wx_unknown)."""
    if len(line) < 105:
        return None
    rtype = line[41:46]
    if rtype not in ("FM-15", "FM-16"):
        return None
    t = dt.datetime.strptime(line[15:27], "%Y%m%d%H%M").replace(tzinfo=UTC)
    vis = None if line[84] in BAD_QC else _num(line[78:84], missing="999999")
    tc = None if line[92] in BAD_QC else _num(line[87:92], 10.0, missing="9999")
    td = None if line[98] in BAD_QC else _num(line[93:98], 10.0, missing="9999")
    rest = line[105:]
    add, rem = rest, ""
    if "REM" in rest:
        add, rem = rest.split("REM", 1)
    if "EQD" in rem:
        rem = rem.split("EQD", 1)[0]
    wx = wx_from_au(add) if add.startswith("ADD") else None
    if re.search(r"\bPWINO\b", rem):
        return {"usaf": line[4:10], "wban": line[10:15], "time": t, "rtype": rtype,
                "lat": _num(line[28:34], 1000.0, missing="99999"), "lon": _num(line[34:41], 1000.0, missing="999999"),
                "vis_m": vis, "t_c": tc, "td_c": td, "wx": None}
    if wx is None:
        m = re.search(r"MET(\d{3})", rem)
        if m:
            n = int(m.group(1))
            wx = wx_from_metar(rem[m.end():m.end() + n])
    return {"usaf": line[4:10], "wban": line[10:15], "time": t, "rtype": rtype,
            "lat": _num(line[28:34], 1000.0, missing="99999"), "lon": _num(line[34:41], 1000.0, missing="999999"),
            "vis_m": vis, "t_c": tc, "td_c": td, "wx": wx}


HDR_RE = re.compile(r"^(\d{5})(\S{4}) ?\S{0,4}?(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})")


def _utc_from_header(m):
    y, mo, d, lh, lm, uh, um = (int(x) for x in m.groups()[2:])
    lst = dt.datetime(y, mo, d, lh, lm, tzinfo=UTC)
    off = ((uh * 60 + um) - (lh * 60 + lm)) % 1440
    return lst + dt.timedelta(minutes=off)


def _float(s):
    try:
        return float(s)
    except (TypeError, ValueError):
        return None


def _int(s):
    try:
        return int(s)
    except (TypeError, ValueError):
        return None


PG1_RE = re.compile(r"^\s*(\d*\.\d+)?\s*([DN])?\s+(\d*\.\d+)?\s*([DN])?\s+(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})")


def parse_pg1(line):
    """DSI 6405 record -> {icao, time (UTC), sigma, dn, sigma2, dn2, w2, d2, g5, dg}. Fields that cannot be read are None."""
    m = HDR_RE.match(line)
    if not m:
        return None
    out = {"icao": m.group(2), "time": _utc_from_header(m), "sigma": None, "dn": None, "sigma2": None, "dn2": None,
           "d2": None, "w2": None, "dg": None, "g5": None}
    d = PG1_RE.match(line[m.end():])
    if d:
        out.update(sigma=_float(d.group(1)), dn=d.group(2), sigma2=_float(d.group(3)), dn2=d.group(4),
                   d2=_int(d.group(5)), w2=_int(d.group(6)), dg=_int(d.group(7)), g5=_int(d.group(8)))
        if out["sigma"] is not None and out["dn"] is None:
            out["sigma"] = None
    return out


def parse_pg2(line):
    """DSI 6406 record -> {icao, time (UTC), pid, intensity, fz, tf, tdf}. Token-based; fields that cannot be read are None."""
    m = HDR_RE.match(line)
    if not m:
        return None
    toks = line[m.end():].split()
    out = {"icao": m.group(2), "time": _utc_from_header(m), "pid": None, "intensity": None, "fz": None, "tf": None, "tdf": None}
    i = 0
    if toks and re.fullmatch(r"[A-Z]{1,2}", toks[0]):
        out["pid"] = toks[0] if toks[0] in ("NP", "R", "S") else None  # only the documented IDs (DSI 6406); others are missing
        i = 1
        if len(toks) > 1 and toks[1] in ("-", "+"):
            out["intensity"] = toks[1]
            i = 2
    rest = toks[i:]
    for tok in rest:
        if re.fullmatch(r"\d{5}", tok):
            out["fz"] = float(tok)
            break
    if len(rest) >= 3 and all(re.fullmatch(r"-?\d{1,3}", x) for x in rest[-2:]) and "." in rest[-3]:
        out["tf"], out["tdf"] = int(rest[-2]), int(rest[-1])
    return out

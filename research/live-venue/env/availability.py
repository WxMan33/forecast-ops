"""Issue-time availability of model cycles (research only, local).

At issue time t a cycle may be used only if its files were published by t.
Every value carries its cycle, lead, age and kind ("analysis" for f00,
"forecast" otherwise), so model values are never mistaken for observations.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

# Publication delay after cycle time, in minutes, per model and lead band.
# Measured from NODD S3 LastModified for the pressure-level files (RAP
# awp130pgrb, HRRR wrfprs), 120 cycles each, 2026-12-26..30 (ws8, #84):
#   RAP  f00-f05 max 84.3, f06-f21 max 98.3;  HRRR f00-f04 max 70.7, f05-f18 max 104.8.
# Each bound is the observed maximum plus at least 6 minutes, rounded up to 5.
# Files stream out lead by lead, so a single per-cycle delay would leak late leads.
LATENCY_MIN = {"rap": ((5, 90), (21, 105)), "hrrr": ((4, 80), (18, 115))}  # (last lead, minutes)
MAX_LEAD_H = {"rap": 21, "hrrr": 18}  # hourly cycles; extended cycles ignored


def latency_min(model: str, lead_h: int, table: dict | None = None) -> float:
    """Minutes after cycle time by which the file for this lead is published."""
    for last, minutes in (table or LATENCY_MIN)[model]:
        if lead_h <= last:
            return minutes
    raise ValueError(f"lead {lead_h} h beyond {model} hourly range")


@dataclass(frozen=True)
class Pick:
    model: str
    cycle: datetime
    lead_h: int
    valid: datetime
    age_min: float  # issue time minus publication time
    kind: str       # "analysis" or "forecast"


def _utc(t: datetime) -> datetime:
    if t.tzinfo is None:
        raise ValueError("times must be timezone-aware (UTC)")
    return t.astimezone(timezone.utc)


def latest_cycle(model: str, issue: datetime, table: dict | None = None) -> datetime:
    """Newest hourly cycle whose analysis (f00) was published at or before issue."""
    t = _utc(issue) - timedelta(minutes=latency_min(model, 0, table))
    return t.replace(minute=0, second=0, microsecond=0)


def pick(model: str, issue: datetime, valid: datetime, table: dict | None = None) -> Pick:
    """The value valid at `valid`, from the newest cycle whose file for that lead was published by `issue`.

    The lead is rounded down to whole hours (hourly output). Late leads are
    published later than f00, so an older cycle is used when the newest one's
    file for the needed lead is not out yet. A valid time before the newest
    usable analysis is refused (that information is superseded).
    """
    issue, valid = _utc(issue), _utc(valid)
    newest = latest_cycle(model, issue, table)
    if valid < newest:
        raise ValueError(f"valid {valid:%Y-%m-%dT%H:%MZ} is before the newest usable cycle {newest:%Y-%m-%dT%HZ}")
    cyc = valid.replace(minute=0, second=0, microsecond=0)
    if cyc > newest:
        cyc = newest
    while True:
        lead = int((valid - cyc).total_seconds() // 3600)
        if lead > MAX_LEAD_H[model]:
            raise ValueError(f"no {model} cycle has lead {lead} h published by {issue:%Y-%m-%dT%H:%MZ}")
        pub = cyc + timedelta(minutes=latency_min(model, lead, table))
        if pub <= issue:
            return Pick(model, cyc, lead, cyc + timedelta(hours=lead),
                        (issue - pub).total_seconds() / 60, "analysis" if lead == 0 else "forecast")
        cyc -= timedelta(hours=1)

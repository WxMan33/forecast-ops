#!/usr/bin/env python3
"""Missed-day hardening for the daily research archive (PROTOTYPE; not wired into any workflow).

Background (2026-12-01): at 15:23 UTC one of that day's 12Z HRRR f24-f48 files returned 404, the "auto" date logic
fell back to the previous issue date, the day got no prospective record (ledger: bare "missed"), and the RRFS
collection, which takes its date from that same fallback, skipped the day's RRFS cycles too.

This module only provides decisions; nothing here changes the frozen rules:
  - prospective record: on time only if it exists before 12Z on D+1 (conus_prospective.ledger); unchanged;
  - lagged-HRRR arms: inputs must be listed before 15:10 UTC on D, else NaN (hrrr-lag/PROSPECTIVE.md); unchanged;
  - RRFS: each cycle must be listed before 15:10 UTC on D (rrfs/COLLECTION.md); unchanged.
It adds:
  1. rrfs_collection_date(): RRFS is collected for today's UTC date, independent of the HRRR date fallback;
  2. wait_for_hrrr(): a bounded retry for today's 12Z HRRR (default 30 min, 5-min polls) that never runs past
     the earliest frozen deadline (publication 18:00 UTC on D, record cutoff 12Z D+1). If the files are still
     missing at the deadline, the day is recorded as missed, with the missing files and the time;
  3. blocker_record()/annotate_ledger(): an explicit reason for a missed day instead of a bare "missed".
Nothing is ever back-filled or shown as on time after its cutoff.
"""
import json
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

RETRY_MINUTES = 30
POLL_MINUTES = 5
PUBLICATION_DEADLINE_UTC = (18, 0)  # rrfs/TRAINING-VERIFICATION-PLAN.md issuance deadline; never retry past it
HRRR_HOURS = range(24, 49)          # 12Z f24-f48: the Day 2 window


SCHEDULE_SLOT_UTC = (15, 10)  # main's severe-conus-preview-schedule.yml cron '10 15 * * *'


def bound_issue_date(run_started_at):
    """Bind the issue date ONCE per run (in the plan job) to the daily 15:10 UTC schedule slot the run belongs to:
    the date of the latest slot at or before the start. A schedule delayed past midnight still belongs to the
    previous day's slot, so a late start can never shift a forecast to the wrong issue date. Every later job and
    step uses this value, never its own clock. (A manual start before 15:10 UTC belongs to the previous day's slot;
    that day's record, if it exists, is never overwritten.)"""
    t = run_started_at.astimezone(timezone.utc)
    return (t - timedelta(hours=SCHEDULE_SLOT_UTC[0], minutes=SCHEDULE_SLOT_UTC[1])).date()


def rrfs_collection_date(bound_date):
    """RRFS is collected for the run's bound issue date, whatever date the HRRR 'current' build fell back to."""
    return bound_date


def record_cutoff(issue_date):
    """Frozen prospective on-time rule: the record must exist before 12Z on D+1 (= valid start)."""
    return datetime(issue_date.year, issue_date.month, issue_date.day, 12, tzinfo=timezone.utc) + timedelta(hours=24)


def publication_deadline(issue_date):
    return datetime(issue_date.year, issue_date.month, issue_date.day, *PUBLICATION_DEADLINE_UTC, tzinfo=timezone.utc)


def retry_limits(issue_date, started_at, minutes=RETRY_MINUTES):
    """The three bounds on the retry; the earliest one ends it."""
    return {"retry_window": started_at + timedelta(minutes=minutes), "publication_deadline": publication_deadline(issue_date),
            "record_cutoff": record_cutoff(issue_date)}


def retry_deadline(issue_date, started_at, minutes=RETRY_MINUTES):
    return min(retry_limits(issue_date, started_at, minutes).values())


def hrrr_missing(issue_date, listing=None):
    """12Z HRRR f24-f48 grib2/idx objects not yet listed on S3 for issue_date (uses conus_hrrr_lag.listing)."""
    if listing is None:
        from conus_hrrr_lag import listing as _listing
        listing = lambda d: _listing(d, 12)  # noqa: E731
    day = issue_date.strftime("%Y%m%d")
    objs = listing(day)
    need = [f"hrrr.{day}/conus/hrrr.t12z.wrfsfcf{f:02d}.grib2{s}" for f in HRRR_HOURS for s in ("", ".idx")]
    return [k for k in need if k not in objs]


def wait_for_hrrr(issue_date, check, now_fn, sleep_fn, minutes=RETRY_MINUTES, poll=POLL_MINUTES):
    """Poll check(issue_date) -> list of missing objects until none are missing or the bounded deadline passes.
    Returns (status, detail): status "ready" or "missed"; detail records every poll."""
    started = now_fn()
    limits = retry_limits(issue_date, started, minutes)
    ended_by, deadline = min(limits.items(), key=lambda kv: kv[1])
    polls = []
    while True:
        t = now_fn()
        missing = check(issue_date)
        polls.append({"at": t.isoformat(), "missing": len(missing), "first_missing": missing[:3]})
        if not missing:
            return "ready", {"started_at": started.isoformat(), "deadline": deadline.isoformat(), "polls": polls}
        if t + timedelta(minutes=poll) > deadline:
            # "retry_exhausted": our own retry budget ran out before any frozen deadline;
            # "deadline_reached": the publication deadline or the record cutoff ended the retry.
            status = "retry_exhausted" if ended_by == "retry_window" else "deadline_reached"
            what = {"retry_window": "retry budget", "publication_deadline": "publication deadline",
                    "record_cutoff": "record cutoff"}[ended_by]
            return status, {"started_at": started.isoformat(), "deadline": deadline.isoformat(), "ended_by": ended_by,
                            "polls": polls,
                            "reason": f"12Z HRRR incomplete at {t:%H:%M} UTC: {len(missing)} object(s) not listed "
                                      f"(first: {missing[0]}); {what} ended the retry at {deadline:%H:%M} UTC"}
        sleep_fn(poll * 60)


def blocker_record(issue_date, detail):
    return {"issue_date": issue_date.isoformat(), "status": "missed", "reason": detail.get("reason"),
            "ended_by": detail.get("ended_by"),
            "retry": {k: detail[k] for k in ("started_at", "deadline", "polls") if k in detail},
            "note": "explains a missed day; never turns it into an on-time record"}


def write_blocker(archive, issue_date, detail):
    p = Path(archive) / "blockers" / f"{issue_date.isoformat()}.json"
    if p.exists():  # persisted, never overwritten: a later run cannot erase or rewrite the first explanation
        return p
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(blocker_record(issue_date, detail), indent=1) + "\n")
    return p


def annotate_ledger(rows, archive):
    """Add the blocker's 'reason' (and 'ended_by') to ledger rows that have no record ('pending' on the same day,
    'missed' once the record cutoff passes). The status itself is never changed, and rows with a record (on_time or
    late) are never annotated. Rows without a blocker file are returned unchanged."""
    out = []
    for r in rows:
        b = Path(archive) / "blockers" / f"{r['issue_date']}.json"
        if r.get("status") in ("missed", "pending") and b.exists():
            blk = json.loads(b.read_text())
            r = {**r, "reason": blk.get("reason"), "ended_by": blk.get("ended_by")}
        out.append(r)
    return out

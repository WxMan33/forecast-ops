#!/usr/bin/env python3
"""GEM (GDPS 15 km) availability from ECCC's AMQPS notification service, for tools/intl-points.py.

ECCC's usage policy asks systematic downloads from MSC Datamart to follow its AMQPS announcements rather than poll
over HTTPS (https://eccc-msc.github.io/open-data/en/usage-policy/). This runs ECCC's own client, Sarracenia (sr3,
pinned with hashes in tools/requirements-gem-amqp.txt), for a short drain inside the existing points job: no new
schedule, no secret (the broker's public anonymous account).

What is subscribed, and why only the last hour. A GDPS cycle announces about 55,000 files (about 400 per hour folder
over 137 folders), and an anonymous queue holds at most 10,000 messages. It also finishes (about 4 to 5 h after the
run) before the 35 5,11,17,23 run starts, so the job can't simply listen while it is published. The queue is therefore
durable (it outlives the run, `expire` 2 days) and bound only to the 240 h folder: about 400 messages a cycle. When the
240 h file of every field GEM needs has been announced, the cycle is complete, and intl-points reads its files at the
announced address. No HTTPS request is made to find out whether a cycle exists.

  python tools/gem_amqp.py listen --seconds 90 --out gem-announced.jsonl   # needs sr3 on PATH; writes JSON lines
  python tools/gem_amqp.py complete gem-announced.jsonl                     # the newest complete cycle, or nothing

A failure (sr3 missing, broker unreachable, no message) writes one {"status": "upstream_unavailable", ...} line; GEM is
then skipped for that run and the published file ages (the client shows it as stale past its maxAgeH).
Messages are acknowledged as they are read, so a cycle is seen by one run only: if that run fails later, GEM waits for
the next cycle (12 h). The queue name is fixed so the queue survives between runs; ECCC asks that it name the user.
"""
import argparse, datetime as dt, json, os, re, shutil, subprocess, sys, tempfile, urllib.parse
from pathlib import Path

UTC = dt.timezone.utc
CONFIG = "fo_gdps_last_hour"
QUEUE = "q_anonymous.subscribe.fo_gdps_last_hour.forecastops"
LAST_HOUR = 240
CREDENTIALS = "amqps://anonymous:anonymous@dd.weather.gc.ca/\n"
# the GDPS fields intl-points reads (MODELS["gem"]["fields"]); kept equal by tools/intl-points-test.py
VARS = ("AirTemp_AGL-2m", "DewPoint_AGL-2m", "Precip-Accum_Sfc", "WindU_AGL-10m", "WindV_AGL-10m", "WindGust_AGL-10m",
        "TotalCloudCover_Sfc")
NAME = re.compile(r"(?P<run>\d{8}T\d{2})Z_MSC_GDPS_(?P<var>[A-Za-z0-9_.-]+?)_LatLon0\.15_PT(?P<h>\d{3})H\.grib2$")


def config_text(out):
    """The sr3 subscribe configuration. Bindings: the hour folder is the last topic word; both spellings ECCC has used
    (with and without a "grib2" level) are bound, and only 240 h folders match either."""
    return "\n".join([
        "# written by tools/gem_amqp.py: GDPS 15 km, 240 h folder only (the completion signal); no download",
        "broker amqps://anonymous@dd.weather.gc.ca/",
        "exchange xpublic",
        "topicPrefix v02.post",
        f"queueName {QUEUE}",
        "expire 2d",
        "durable on",
        "download off",
        "logStdout on",
        f"subtopic *.WXO-DD.model_gdps.15km.*.{LAST_HOUR}",
        f"subtopic *.WXO-DD.model_gdps.15km.grib2.*.{LAST_HOUR}",
        "acceptUnmatched off",
        f"accept .*_MSC_GDPS_({'|'.join(re.escape(v) for v in VARS)})_LatLon0\\.15_PT{LAST_HOUR}H\\.grib2",
        "flowCallback gem_amqp.Announce",
        f"set gem_amqp.Announce.announceOut {out}",
        ""])


try:  # the callback sr3 loads (flowCallback gem_amqp.Announce); this file is importable without sr3 for the checks
    from sarracenia.flowcb import FlowCB
except ImportError:
    FlowCB = object


class Announce(FlowCB):
    """sr3 flow callback: one JSON line per accepted announcement (its URL and publication time)."""
    def __init__(self, options=None):
        if FlowCB is not object: super().__init__(options)
        mine = (getattr(options, "settings", None) or {}).get("gem_amqp.Announce", {})
        self.out = getattr(options, "announceOut", None) or mine.get("announceOut") or os.environ.get("GEM_AMQP_OUT")

    def after_accept(self, worklist):
        with open(self.out, "a") as f:
            for m in worklist.incoming:
                f.write(json.dumps({"url": str(m.get("baseUrl", "")).rstrip("/") + "/" + str(m.get("relPath", "")).lstrip("/"),
                                    "pubTime": m.get("pubTime")}) + "\n")


def unavailable(out, reason):
    with open(out, "a") as f: f.write(json.dumps({"status": "upstream_unavailable", "reason": reason}) + "\n")
    print(f"gem: upstream_unavailable: {reason}")


def listen(seconds, out, sr3="sr3"):
    """Drain the queue for `seconds` with sr3 in the foreground, in a throwaway config and cache directory."""
    Path(out).write_text("")
    exe = shutil.which(sr3)
    if not exe: return unavailable(out, "sr3 is not installed")
    with tempfile.TemporaryDirectory() as home:
        conf = Path(home, "config", "sr3", "subscribe"); conf.mkdir(parents=True)
        (conf / f"{CONFIG}.conf").write_text(config_text(Path(out).resolve()))
        (conf.parent / "credentials.conf").write_text(CREDENTIALS)  # the broker's public anonymous account, not a secret
        Path(home, "cache", "sr3", "subscribe", CONFIG).mkdir(parents=True)
        env = dict(os.environ, GEM_AMQP_OUT=str(Path(out).resolve()), XDG_CONFIG_HOME=str(Path(home, "config")), XDG_CACHE_HOME=str(Path(home, "cache")),
                   PYTHONPATH=os.pathsep.join([str(Path(__file__).parent)] + [p for p in [os.environ.get("PYTHONPATH")] if p]))
        try:
            r = subprocess.run([exe, "foreground", f"subscribe/{CONFIG}"], env=env, timeout=seconds, capture_output=True, text=True)
            log = (r.stdout + r.stderr)[-2000:]
        except subprocess.TimeoutExpired as e:  # the normal end: sr3 runs until stopped
            log = ((e.stdout or b"").decode(errors="replace") + (e.stderr or b"").decode(errors="replace"))[-2000:]
    # sr3's own last lines, so a run shows whether it connected (the broker is public and anonymous: nothing secret)
    tail = log.strip().splitlines()[-15:]
    print("sr3 log (last lines):" if tail else "sr3 log: (empty)"); [print("  " + l) for l in tail]
    got = sum(1 for _ in read(out))
    if not got:
        # failure words only: a line saying it "connected" is not a failure
        failed = re.search(r"(?i)failed connection|connection (refused|reset|failed)|refused|unreachable|timed out|name or service not known|certificate verify failed", log)
        return unavailable(out, "no announcement received" + (" (broker connection failed)" if failed else ""))
    print(f"gem: {got} announcements for the {LAST_HOUR} h folder")


def read(path):
    for line in Path(path).read_text().splitlines():
        try: d = json.loads(line)
        except ValueError: continue
        if d.get("url"): yield d


def complete(path, vars_=VARS):
    """The newest cycle whose 240 h file is announced for every field, and the folder root its files sit under
    (the part of the announced URL before "{HH}/{hhh}/"), as (cycle, root); None when no cycle is complete."""
    seen = {}
    for d in read(path):
        url = d["url"]; m = NAME.search(url.rsplit("/", 1)[-1])
        if not m or int(m["h"]) != LAST_HOUR: continue
        run = dt.datetime.strptime(m["run"], "%Y%m%dT%H").replace(tzinfo=UTC)
        tail = f"{run:%H}/{LAST_HOUR:03d}/{url.rsplit('/', 1)[-1]}"
        if not url.endswith("/" + tail): continue
        seen.setdefault(run, {})[m["var"]] = url[: -len(tail)]
    # ECCC's mirrors (dd, dd1, dd2.weather.gc.ca) serve one tree and announcements name any of them, so a root is compared
    # by its path below the host; the host returned is the one most of the cycle's announcements named
    path = lambda root: urllib.parse.urlsplit(root).path
    for run in sorted(seen, reverse=True):
        roots = [seen[run][v] for v in vars_ if v in seen[run]]
        if all(v in seen[run] for v in vars_) and len({path(r) for r in roots}) == 1:
            return run, max(roots, key=roots.count)
    return None


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    a1 = sub.add_parser("listen"); a1.add_argument("--seconds", type=int, default=90); a1.add_argument("--out", required=True)
    a2 = sub.add_parser("complete"); a2.add_argument("file")
    a3 = sub.add_parser("config"); a3.add_argument("--out", default="gem-announced.jsonl")
    a = ap.parse_args()
    if a.cmd == "listen": listen(a.seconds, a.out)
    elif a.cmd == "config": sys.stdout.write(config_text(a.out))
    else:
        c = complete(a.file)
        print(f"{c[0]:%Y%m%d%H} {c[1]}" if c else "none")


if __name__ == "__main__":
    main()

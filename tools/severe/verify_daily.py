#!/usr/bin/env python3
"""Map and score one archived NadoCast daily forecast against SPC preliminary reports.

This is a descriptive report-verification snapshot, not a final severe-event truth set.
It preserves unknown report magnitudes as unknown, uses the forecast's 25-mile/24-hour
neighborhood target, and writes GeoJSON suitable for display over the forecast contours.
"""
import argparse
import csv
import hashlib
import json
import math
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path

RADIUS_KM = 40.2336
EARTH_KM = 6371.0088
HAZARDS = ("tornado", "wind", "hail")


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as stream:
        for chunk in iter(lambda: stream.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def storm_day_time(day, hhmm):
    if not re.fullmatch(r"\d{4}", hhmm):
        raise ValueError("invalid SPC report time")
    hour, minute = int(hhmm[:2]), int(hhmm[2:])
    if hour > 23 or minute > 59:
        raise ValueError("invalid SPC report time")
    start = datetime.fromisoformat(day).replace(tzinfo=timezone.utc)
    return start + timedelta(days=hour < 12, hours=hour, minutes=minute)


def parse_spc(path, valid_start, valid_end):
    """Read SPC's three-section filtered CSV; retain unknown magnitudes separately."""
    reports, section = [], None
    with open(path, newline="", encoding="utf-8-sig") as stream:
        for row in csv.reader(stream):
            if not row:
                continue
            if row[0] == "Time" and len(row) > 1:
                section = {"F_Scale": "tornado", "Speed": "wind", "Size": "hail"}.get(row[1])
                continue
            if section is None or len(row) < 7:
                raise ValueError("unrecognized SPC filtered report CSV")
            time_text, raw_mag, location, county, state, raw_lat, raw_lon, *comments = row
            try:
                observed = storm_day_time(valid_start.date().isoformat(), time_text)
                lat, lon = float(raw_lat), float(raw_lon)
            except (ValueError, TypeError):
                continue
            if not valid_start <= observed < valid_end or not (-90 <= lat <= 90 and -180 <= lon <= 180):
                continue
            try:
                magnitude = None if raw_mag.strip().upper() in ("", "UNK") else float(raw_mag)
            except ValueError:
                magnitude = None
            qualifies = section == "tornado" or (section == "wind" and magnitude is not None and magnitude * 0.868976 >= 50) or (section == "hail" and magnitude is not None and magnitude >= 1.0)
            unresolved = section != "tornado" and magnitude is None
            if not qualifies and not unresolved:
                continue
            reports.append({
                "id": f"spc-{section}-{observed:%Y%m%dT%H%MZ}-{lat:.2f}-{lon:.2f}",
                "hazard": section, "time_utc": observed.isoformat().replace("+00:00", "Z"),
                "lat": lat, "lon": lon, "magnitude": magnitude,
                "magnitude_unit": "mph" if section == "wind" else "in" if section == "hail" else None,
                "magnitude_unknown": unresolved, "location": location.strip(),
                "county": county.strip(), "state": state.strip(),
                "comments": ",".join(comments).strip(),
            })
    return reports


def distance_km(a, b):
    lon1, lat1 = map(math.radians, a)
    lon2, lat2 = map(math.radians, b)
    dlat, dlon = lat2 - lat1, lon2 - lon1
    x = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    return 2 * EARTH_KM * math.asin(min(1.0, math.sqrt(x)))


def score(forecast, grid, reports, hidden=()):
    start, end = datetime.fromisoformat(forecast["valid_start"].replace("Z", "+00:00")), datetime.fromisoformat(forecast["valid_end"].replace("Z", "+00:00"))
    if end - start != timedelta(hours=24) or start.hour != 12 or start.minute or start.second:
        raise ValueError("daily verification requires the exact 12Z–12Z 24-hour window")
    probabilities = forecast.get("probabilities")
    if not isinstance(probabilities, dict) or any(not isinstance(probabilities.get(h), list) or len(probabilities[h]) != len(grid) for h in HAZARDS):
        raise ValueError("forecast probability arrays do not match the grid")
    if any(not isinstance(p, (int, float)) or not math.isfinite(p) or not 0 <= p <= 1 for h in HAZARDS for p in probabilities[h]):
        raise ValueError("invalid forecast probability")
    if any(not isinstance(p, list) or len(p) != 2 or not all(math.isfinite(x) for x in p) for p in grid):
        raise ValueError("invalid grid coordinates")
    hidden = set(hidden)
    selected = [i for i in range(len(grid)) if i not in hidden]
    result = {"window": {"start": start.isoformat().replace("+00:00", "Z"), "end": end.isoformat().replace("+00:00", "Z")}, "radius_km": RADIUS_KM, "reports": {}, "hazards": {}}
    neighborhood_geojson = {}
    features = []
    for report in reports:
        features.append({"type": "Feature", "geometry": {"type": "Point", "coordinates": [report["lon"], report["lat"]]}, "properties": {k: v for k, v in report.items() if k not in ("lon", "lat")}})
    report_geojson = {"type": "FeatureCollection", "features": features}
    for hazard in HAZARDS:
        relevant = [r for r in reports if r["hazard"] == hazard]
        definite = [r for r in relevant if not r["magnitude_unknown"]]
        uncertain = [r for r in relevant if r["magnitude_unknown"]]
        labels, unknown = [], []
        for i in selected:
            coord = grid[i]
            positive = any(distance_km(coord, [r["lon"], r["lat"]]) <= RADIUS_KM for r in definite)
            unresolved = any(distance_km(coord, [r["lon"], r["lat"]]) <= RADIUS_KM for r in uncertain)
            labels.append((i, 1 if positive else 0 if not unresolved else None))
            if unresolved and not positive:
                unknown.append(i)
        known = [(i, y) for i, y in labels if y is not None]
        bs = sum((probabilities[hazard][i] - y) ** 2 for i, y in known) / len(known) if known else None
        positive_n = sum(y for _, y in known)
        result["reports"][hazard] = {"qualifying_report_count": len(definite), "unknown_magnitude_report_count": len(uncertain)}
        result["hazards"][hazard] = {
            "brier_snapshot": bs, "scored_sample_points": len(known), "excluded_unknown_points": len(unknown),
            "positive_sample_points": positive_n, "observed_report_neighborhood_rate": positive_n / len(known) if known else None,
            "mean_probability": sum(probabilities[hazard][i] for i, _ in known) / len(known) if known else None,
            "interpretation": "Descriptive, single-window SPC preliminary-report score; spatial samples overlap and are not independent; report absence is not proof of no hazard.",
        }
        neighborhood_geojson[hazard] = {"type": "FeatureCollection", "features": [
            {"type": "Feature", "geometry": {"type": "Point", "coordinates": grid[i]}, "properties": {"probability": probabilities[hazard][i], "observed_report_neighborhood": y}}
            for i, y in labels
        ]}
    return result, report_geojson, neighborhood_geojson


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--forecast", required=True, type=Path)
    p.add_argument("--grid", required=True, type=Path)
    p.add_argument("--reports", required=True, type=Path, help="SPC YYMMDD_rpts_filtered.csv for the matching 12Z–12Z report day")
    p.add_argument("--output", required=True, type=Path)
    p.add_argument("--hidden", type=Path, help="Optional JSON display mask with a hidden index array")
    args = p.parse_args()
    forecast, grid_data = json.loads(args.forecast.read_text()), json.loads(args.grid.read_text())
    grid = grid_data.get("coordinates")
    start, end = datetime.fromisoformat(forecast["valid_start"].replace("Z", "+00:00")), datetime.fromisoformat(forecast["valid_end"].replace("Z", "+00:00"))
    reports = parse_spc(args.reports, start, end)
    hidden = json.loads(args.hidden.read_text()).get("hidden", []) if args.hidden else []
    result, points, neighborhoods = score(forecast, grid, reports, hidden)
    result.update({"schema_version": 1, "forecast_id": forecast.get("id"), "model_sha256": forecast.get("model_sha256"),
                   "forecast_sha256": sha256(args.forecast), "grid_sha256": sha256(args.grid),
                   "report_source": "NOAA/NWS Storm Prediction Center filtered storm reports (preliminary)",
                   "report_file": args.reports.name, "report_file_sha256": sha256(args.reports),
                   "warning": "SPC reports are preliminary and subject to correction. This snapshot is not final verification, and display-masked/offshore points are excluded only when the optional display mask is supplied."})
    args.output.mkdir(parents=True, exist_ok=False)
    (args.output / "verification.json").write_text(json.dumps(result, separators=(",", ":"), allow_nan=False) + "\n")
    (args.output / "reports.geojson").write_text(json.dumps(points, separators=(",", ":"), allow_nan=False) + "\n")
    for hazard in HAZARDS:
        (args.output / f"{hazard}-neighborhoods.geojson").write_text(json.dumps(neighborhoods[hazard], separators=(",", ":"), allow_nan=False) + "\n")
    print(json.dumps({h: result["hazards"][h] for h in HAZARDS}, indent=2))


if __name__ == "__main__":
    main()

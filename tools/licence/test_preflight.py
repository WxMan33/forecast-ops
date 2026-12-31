#!/usr/bin/env python3
"""Tests for the licence preflight. Run: python3 -I tools/licence/test_preflight.py"""

import copy
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import preflight as pf  # noqa: E402

REG = pf.load_register()


def job(scope="R", **kw):
    m = {"job": "test", "worker": "ws11", "action": "download", "scope": scope, "cost_estimate_usd": 0}
    m.update(kw)
    return m


AUDIT = os.path.join(tempfile.mkdtemp(), "audit.jsonl")


def run(m, reg=REG, installed=(), **kw):
    kw.setdefault("audit_path", AUDIT)
    return pf.check_manifest(m, reg, installed=list(installed), **kw)


def refused(m, reg=REG, installed=(), **kw):
    try:
        run(m, reg, installed, **kw)
    except pf.Refused as e:
        return e.result
    raise AssertionError("expected a refusal")


MRMS = "s3://noaa-mrms-pds/CONUS/%s_00.50/20240101/MRMS_%s_00.50_20240101-000000.grib2.gz"


class Data(unittest.TestCase):
    def test_hrrr_research_and_product(self):
        u = "s3://noaa-hrrr-bdp-pds/hrrr.20240101/conus/hrrr.t00z.wrfsfcf01.grib2"
        self.assertEqual(run(job(data=[u]))["decision"], "ALLOW")
        self.assertEqual(run(job("P", data=[u]))["decision"], "ALLOW")

    def test_https_form_of_bucket_normalises(self):
        u = "https://noaa-hrrr-bdp-pds.s3.amazonaws.com/hrrr.20240101/conus/x.grib2"
        self.assertEqual(run(job(data=[u]))["decision"], "ALLOW")
        u2 = "https://s3.amazonaws.com/noaa-rap-pds/rap.20240101/x"
        self.assertEqual(run(job(data=[u2]))["decision"], "ALLOW")

    def test_eccc_gdps_fields(self):
        g = "https://%s/20261231/WXO-DD/model_gdps/15km/12/%s/20261231T12Z_MSC_GDPS_%s_LatLon0.15_PT%sH.grib2"
        for host in ("dd.weather.gc.ca", "dd1.weather.gc.ca", "dd2.weather.gc.ca"):
            for f in ("AirTemp_AGL-2m", "WindGust_AGL-10m", "TotalCloudCover_Sfc", "Precip-Accum_Sfc"):
                u = g % (host, "087", f, "087")
                self.assertEqual(run(job("P", data=[u]))["decision"], "ALLOW", u)
        for u in (g % ("dd.weather.gc.ca", "003", "Snow-Depth_Sfc", "003"),              # field not ruled
                  "https://dd.weather.gc.ca/20261231/WXO-DD/model_gdps/15km/12/003/",       # directory listing
                  g % ("dd.weather.gc.ca", "087", "AirTemp_AGL-2m", "084"),                # step folder vs file
                  "https://dd.weather.gc.ca/20261231/WXO-DD/model_gdps/15km/00/087/20261231T12Z_MSC_GDPS_AirTemp_AGL-2m_LatLon0.15_PT087H.grib2",  # run
                  "https://dd.weather.gc.ca/20261230/WXO-DD/model_gdps/15km/12/087/20261231T12Z_MSC_GDPS_AirTemp_AGL-2m_LatLon0.15_PT087H.grib2",  # date
                  "https://dd.weather.gc.ca/20261231/WXO-DD/model_rdps/10km/12/003/x.grib2",  # other model
                  "https://dd3.weather.gc.ca/20261231/WXO-DD/model_gdps/15km/12/087/20261231T12Z_MSC_GDPS_AirTemp_AGL-2m_LatLon0.15_PT087H.grib2"):
            self.assertEqual(refused(job(data=[u]))["decision"], "REFUSE", u)

    def test_gem_amqp_client_pins(self):
        pk = ["metpx-sr3==3.4.0", "amqp==5.4.2", "vine==5.1.0", "appdirs==1.4.4", "humanfriendly==10.1",
              "humanize==4.17.0", "jsonpickle==5.0.0", "psutil==7.2.2", "watchdog==7.1.1"]
        self.assertEqual(run(job("P", action="run", packages=pk))["decision"], "ALLOW")
        for p in ("metpx-sr3==3.5.0", "metpx-sr3"):
            self.assertEqual(refused(job(action="run", packages=[p]))["decision"], "REFUSE", p)

    def test_mrms_fields(self):
        for f in ("MergedReflectivityQCComposite", "MESH", "RotationTrack60min",
                  "RotationTrackML30min", "SeamlessHSR", "MergedAzShear_0-2kmAGL", "RadarOnly_QPE_01H"):
            self.assertEqual(run(job(data=[MRMS % (f, f)]))["decision"], "ALLOW", f)

    def test_mrms_reject_hold_unknown(self):
        r = refused(job(data=[MRMS % ("NLDN_CG_005min_AvgDensity", "x")]))
        self.assertEqual(r["items"][0]["verdict"], "REJECT")
        r = refused(job(data=[MRMS % ("LightningProbabilityNext30minGrid", "x")]))
        self.assertEqual(r["items"][0]["verdict"], "REJECT")
        r = refused(job(data=[MRMS % ("MultiSensor_QPE_01H_Pass2", "x")]))
        self.assertEqual(r["items"][0]["verdict"], "HOLD")
        r = refused(job(data=[MRMS % ("SomeNewField", "x")]))
        self.assertEqual(r["items"][0]["status"], "absent")

    def test_mrms_bucket_root_is_unresolved(self):
        r = refused(job(data=["s3://noaa-mrms-pds/"]))
        self.assertEqual(r["items"][0]["status"], "unresolved")

    def test_mrms_product_scope_allowed_with_credit(self):
        r = run(job("P", data=[MRMS % ("MESH", "MESH")]))
        self.assertTrue(any("Environment and Climate Change Canada" in o for o in r["obligations"]))

    def test_goes(self):
        self.assertEqual(run(job(data=["s3://noaa-goes16/ABI-L2-CMIPC/2021/150/18/OR_ABI-L2-CMIPC-M6C13_G16_x.nc"]))["decision"], "ALLOW")
        self.assertEqual(run(job(data=["s3://noaa-goes16/GLM-L2-LCFA/2021/150/18/OR_GLM-L2-LCFA_G16_x.nc"]))["decision"], "ALLOW")
        refused(job(data=["s3://noaa-goes16/SUVI-L1b-Fe093/2021/x.fits"]))

    def test_unknown_and_held_sources(self):
        refused(job(data=["https://example.com/data.csv"]))
        self.assertEqual(refused(job(data=["s3://sevir/data/vil/2019/x.h5"]))["items"][0]["verdict"], "HOLD")
        refused(job(data=["https://mesonet.agron.iastate.edu/cgi-bin/request/asos1min.py"]))
        refused(job(data=["s3://hrrrzarr/sfc/20240101/x.zarr"]))
        refused(job(data=["ftp://ftp.ncei.noaa.gov/pub/x"]))

    def test_igra_us_only(self):
        base = "https://www.ncei.noaa.gov/data/integrated-global-radiosonde-archive/access/data-por/%s-data.txt.zip"
        self.assertEqual(run(job(data=[base % "USM00072426"]))["decision"], "ALLOW")
        self.assertEqual(refused(job(data=[base % "GMM00010868"]))["items"][0]["verdict"], "HOLD")
        self.assertEqual(refused(job(data=["https://www.ncei.noaa.gov/data/integrated-global-radiosonde-archive/access/data-por/"]))["items"][0]["status"], "unresolved")

    def test_metar_each_station(self):
        ok = "https://aviationweather.gov/api/data/metar?ids=KCVG,KIND&format=json"
        self.assertEqual(run(job(data=[ok]))["decision"], "ALLOW")
        r = refused(job(data=["https://aviationweather.gov/api/data/metar?ids=KCVG,EGLL"]))
        self.assertEqual([i["decision"] for i in r["items"]], ["ALLOW", "REFUSE"])
        refused(job(data=["https://aviationweather.gov/api/data/metar?format=json"]))

    def test_isd_needs_country_table(self):
        u = "s3://noaa-isd-pds/data/2024/724210-93814-2024.gz"
        r = refused(job(data=[u]))
        self.assertEqual(r["items"][0]["status"], "unresolved")
        with tempfile.NamedTemporaryFile("w", suffix=".csv", delete=False) as f:
            f.write('"USAF","WBAN","STATION NAME","CTRY"\n"724210","93814","CINCINNATI","US"\n"037720","99999","HEATHROW","UK"\n')
            hist = f.name
        try:
            self.assertEqual(run(job(data=[u], isd_history=hist))["decision"], "ALLOW")
            gh = "s3://noaa-global-hourly-pds/2024/72421093814.csv"
            self.assertEqual(run(job(data=[gh], isd_history=hist))["decision"], "ALLOW")
            nc = "https://www.ncei.noaa.gov/data/global-hourly/access/2026/%s.csv"
            self.assertEqual(run(job(data=[nc % "72421093814"], isd_history=hist))["decision"], "ALLOW")
            self.assertEqual(refused(job(data=[nc % "03772099999"], isd_history=hist))["items"][0]["verdict"], "HOLD")
            for u2 in ("https://www.ncei.noaa.gov/data/global-hourly/access/2026/",           # listing: no station
                       "https://www.ncei.noaa.gov/data/global-hourly/archive/csv/2026.tar.gz",  # bulk archive
                       "https://www.ncei.noaa.gov/data/global-hourly/access/2026/72421093814.csv?x=1"):
                self.assertEqual(refused(job(data=[u2], isd_history=hist))["decision"], "REFUSE", u2)
            uk = "s3://noaa-isd-pds/data/2024/037720-99999-2024.gz"
            self.assertEqual(refused(job(data=[uk], isd_history=hist))["items"][0]["verdict"], "HOLD")
            unknown = "s3://noaa-isd-pds/data/2024/999999-11111-2024.gz"
            self.assertEqual(refused(job(data=[unknown], isd_history=hist))["items"][0]["status"], "unresolved")
        finally:
            os.unlink(hist)
        self.assertEqual(run(job(data=["s3://noaa-isd-pds/isd-history.csv"]))["decision"], "ALLOW")

    def test_storm_events_obligations_and_columns(self):
        u = "https://www.ncei.noaa.gov/pub/data/swdi/stormevents/csvfiles/StormEvents_details-ftp_v1.0_d2021_c20240716.csv.gz"
        r = run(job(data=[u]))
        self.assertTrue(any("SHA-256" in o for o in r["obligations"]))
        with self.assertRaises(pf.Refused):
            pf.check_columns("storm-events", ["EVENT_ID", "EVENT_NARRATIVE"], REG)
        self.assertTrue(pf.check_columns("storm-events", ["EVENT_ID", "BEGIN_DATE_TIME"], REG))

    def test_swdi_layers(self):
        self.assertEqual(run(job(data=["https://www.ncei.noaa.gov/swdiws/csv/nx3hail/20210501:20210502"]))["decision"], "ALLOW")
        self.assertEqual(refused(job(data=["https://www.ncei.noaa.gov/swdiws/csv/nldn/20210501:20210502"]))["items"][0]["verdict"], "REJECT")
        self.assertEqual(refused(job(data=["https://www.ncei.noaa.gov/swdiws/csv/plsr/20210501"]))["items"][0]["status"], "absent")

    def test_asos_spc_usgs(self):
        for u in ("https://www.ncei.noaa.gov/data/automated-surface-observing-system-five-minute/access/2021/05/asos-5min-KCVG-202105.dat",
                  "https://www.spc.noaa.gov/climo/reports/210501_rpts_filtered_hail.csv",
                  "https://api.waterdata.usgs.gov/ogcapi/v0/collections/continuous/items?monitoring_location_id=USGS-03255000"):
            self.assertEqual(run(job(data=[u]))["decision"], "ALLOW", u)
        refused(job(data=["https://www.spc.noaa.gov/wcm/data/1950-2023_actual_tornadoes.csv"]))


class Ws2Paths(unittest.TestCase):
    def test_ws2_sources(self):
        for u in ("https://noaa-mrms-pds.s3.amazonaws.com/CONUS/VIL_00.50/20210501/MRMS_VIL_00.50_20210501-180000.grib2.gz",
                  "https://unidata-nexrad-level2.s3.amazonaws.com/2021/05/01/KILN/KILN20210501_180000_V06",
                  "https://api.weather.gov/products/types/LSR",
                  "https://api.weather.gov/products?type=LSR"):
            self.assertEqual(run(job(data=[u]))["decision"], "ALLOW", u)

    def test_ws2_refusals(self):
        # The global METAR cache holds non-US stations (HOLD): refused.
        refused(job(data=["https://aviationweather.gov/data/cache/metars.cache.csv.gz"]))
        refused(job(data=["https://api.weather.gov/products?type=AFD"]))
        refused(job(data=["https://api.weather.gov/products/0e6b9a7c-1234"]))
        uid = "0e6b9a7c-1234-4bcd-8ef0-1234567890ab"
        pid = "https://api.weather.gov/products/" + uid
        lsr = "https://api.weather.gov/products/types/LSR"
        d = tempfile.mkdtemp()
        listing = os.path.join(d, "lsr.json")
        with open(listing, "w") as f:
            json.dump({"@graph": [{"@id": pid, "id": uid, "productCode": "LSR"}]}, f)
        other = os.path.join(d, "other.json")
        with open(other, "w") as f:
            json.dump({"@graph": [{"id": "11111111-2222-3333-4444-555555555555", "productCode": "LSR"}]}, f)
        afdlist = os.path.join(d, "afdlist.json")
        with open(afdlist, "w") as f:
            json.dump({"@graph": [{"id": uid, "productCode": "AFD"}]}, f)
        sha = pf.file_sha256(listing)
        refused(job(data=[pid]))
        refused(job(data=[{"url": pid, "parent": lsr}]))  # parent is only a claim without the listing file
        refused(job(data=[{"url": pid, "parent": lsr, "parent_file": other, "parent_sha256": pf.file_sha256(other)}]))  # id not in listing
        refused(job(data=[{"url": pid, "parent": lsr, "parent_file": os.path.join(d, "missing.json")}]))
        refused(job(data=[{"url": pid, "parent": "https://api.weather.gov/products/types/AFD", "parent_file": listing, "parent_sha256": sha}]))
        refused(job(data=[{"url": pid, "parent": lsr + "/../AFD", "parent_file": listing, "parent_sha256": sha}]))  # v2 item 7
        refused(job(data=[{"url": pid, "parent": {"url": lsr}, "parent_file": listing, "parent_sha256": sha}]))
        refused(job(data=[{"url": pid + "/x", "parent": lsr, "parent_file": listing, "parent_sha256": sha}]))
        dashes = "https://api.weather.gov/products/" + "-" * 36
        with open(listing.replace("lsr", "dash"), "w") as f:
            json.dump({"@graph": [{"id": "-" * 36, "productCode": "LSR"}]}, f)
        refused(job(data=[{"url": dashes, "parent": lsr, "parent_file": listing.replace("lsr", "dash"),
                           "parent_sha256": pf.file_sha256(listing.replace("lsr", "dash"))}]))
        # ws12 v4 follow-ups 1 and 2: listing entry must be LSR; listing bound to its sha256.
        refused(job(data=[{"url": pid, "parent": lsr, "parent_file": afdlist, "parent_sha256": pf.file_sha256(afdlist)}]))
        refused(job(data=[{"url": pid, "parent": lsr, "parent_file": listing}]))  # no sha
        refused(job(data=[{"url": pid, "parent": lsr, "parent_file": listing, "parent_sha256": "0" * 64}]))
        for weird in (12345, ["x"], {"a": 1}):  # ws12: non-string hash still refused, and audited
            r = refused(job(data=[{"url": pid, "parent": lsr, "parent_file": listing, "parent_sha256": weird}]))
            self.assertEqual(r["decision"], "REFUSE")
        self.assertEqual(run(job(data=[{"url": pid, "parent": lsr, "parent_file": listing, "parent_sha256": sha}]))["decision"], "ALLOW")

    def test_nws_product_post_fetch_check(self):
        d = tempfile.mkdtemp()
        audit = os.path.join(d, "a.jsonl")
        self.assertTrue(pf.check_nws_product({"id": "x", "productCode": "LSR"}, audit, "X"))
        bad = os.path.join(d, "afd.json")
        with open(bad, "w") as f:
            f.write("{}")
        with self.assertRaises(pf.Refused):
            pf.check_nws_product({"id": "y", "productCode": "AFD"}, audit, "y", file_path=bad)
        self.assertFalse(os.path.exists(bad))  # deleted on mismatch
        wrong = os.path.join(d, "wrong.json")
        with open(wrong, "w") as f:
            f.write("{}")
        with self.assertRaises(pf.Refused):  # LSR, but not the product requested (follow-up 3)
            pf.check_nws_product({"id": "other", "productCode": "LSR"}, audit, "y", file_path=wrong)
        self.assertFalse(os.path.exists(wrong))
        with open(audit) as f:
            recs = [json.loads(x) for x in f]
        self.assertEqual([r["decision"] for r in recs], ["ALLOW", "REFUSE", "REFUSE"])
        self.assertEqual(recs[1]["deleted"], "afd.json")
        self.assertEqual(recs[0]["register_revision"], REG["revision"])
        with self.assertRaises(pf.RegisterError):
            pf.check_nws_product({"productCode": "LSR"}, None, "x")
        with self.assertRaises(pf.RegisterError):
            pf.check_nws_product({"id": "x", "productCode": "LSR"}, audit, None)
        with self.assertRaises(OSError):
            pf.check_nws_product({"id": "x", "productCode": "LSR"}, os.path.join(d, "no", "a.jsonl"), "x")
        refused(job(data=["https://noaa-mrms-pds.s3.amazonaws.com/CONUS/NLDN_CG_005min_AvgDensity_00.00/20210501/x.grib2.gz"]))

    def test_check_returns_audit_id(self):
        d = tempfile.mkdtemp()
        aid = pf.check(job(data=["s3://noaa-rap-pds/x"]), audit_path=os.path.join(d, "a.jsonl"))
        self.assertTrue(aid.startswith(REG["revision"] + "/"))


class Ws12Review(unittest.TestCase):
    def test_path_traversal_refused(self):
        for u in ("https://www.ncei.noaa.gov/pub/data/swdi/stormevents/csvfiles/../../../../swdiws/csv/nldn/20210501",
                  "https://www.ncei.noaa.gov/pub/data/swdi/stormevents/csvfiles/../../../../data/integrated-global-radiosonde-archive/access/data-por/GMM00010868-data.txt.zip",
                  "https://mrms.ncep.noaa.gov/data/2D/MESH/../NLDN_CG_005min_AvgDensity/x.grib2.gz",
                  "s3://noaa-mrms-pds/CONUS/MESH_00.50/../NLDN_CG_005min_AvgDensity_00.00/x",
                  "https://noaa-mrms-pds.s3.amazonaws.com/CONUS/MESH_00.50/%2e%2e/NLDN_CG_005min_AvgDensity_00.00/x",
                  "https://api.weather.gov/products/types/LSR/../../0e6b9a7c-1234-4bcd-8ef0-1234567890ab",
                  "https://www.ncei.noaa.gov/pub/data/swdi/stormevents/csvfiles/%2E%2E/x",
                  "https://www.ncei.noaa.gov/pub/data/swdi/stormevents/csvfiles/a%2fb",
                  "https://www.ncei.noaa.gov/pub/data/swdi/stormevents/csvfiles/a\\b",
                  "https://www.ncei.noaa.gov/pub/data/swdi/stormevents/csvfiles//x",
                  "https://www.ncei.noaa.gov/pub/data/swdi/stormevents/csvfiles/./x",
                  "https://user@www.ncei.noaa.gov/pub/data/swdi/stormevents/csvfiles/x",
                  "https://www.ncei.noaa.gov:8443/pub/data/swdi/stormevents/csvfiles/x"):
            r = refused(job(data=[u]))
            self.assertNotEqual(r["items"][0].get("decision"), "ALLOW", u)

    def test_query_allow_list(self):
        refused(job(data=["https://aviationweather.gov/api/data/metar?ids=KCVG&bbox=40,-90,60,10"]))
        refused(job(data=["https://aviationweather.gov/api/data/metar?ids=KCVG&ids=EGLL"]))
        refused(job(data=["https://api.weather.gov/products/types/LSR?x=1"]))
        refused(job(data=["https://www.ncei.noaa.gov/pub/data/swdi/stormevents/csvfiles/x.csv.gz?a=b"]))
        self.assertEqual(run(job(data=["https://aviationweather.gov/api/data/metar?ids=KCVG&format=json&hours=2"]))["decision"], "ALLOW")

    def test_s3_list_requests(self):
        ok = "https://noaa-mrms-pds.s3.amazonaws.com/?list-type=2&prefix=CONUS/MESH_00.50/20210501/"
        self.assertEqual(run(job(data=[ok]))["decision"], "ALLOW")
        refused(job(data=["https://noaa-mrms-pds.s3.amazonaws.com/?list-type=2&prefix=CONUS/NLDN_CG_005min_AvgDensity_00.00/"]))
        refused(job(data=["https://noaa-mrms-pds.s3.amazonaws.com/?list-type=2&prefix=CONUS/MESH_00.50/../NLDN_CG_x_00.00/"]))
        refused(job(data=["https://noaa-mrms-pds.s3.amazonaws.com/?list-type=2"]))
        refused(job(data=["https://noaa-rap-pds.s3.amazonaws.com/x?versionId=1"]))
        refused(job(data=["https://noaa-mrms-pds.s3.amazonaws.com/CONUS/MESH_00.50/20210501/x.grib2.gz?list-type=2"]))

    def test_audit_mandatory(self):
        with self.assertRaises(pf.RegisterError):
            pf.check_manifest(job(data=["s3://noaa-rap-pds/x"]), REG, installed=[])
        d = tempfile.mkdtemp()
        with self.assertRaises(OSError):
            pf.check_manifest(job(data=["s3://noaa-rap-pds/x"]), REG, installed=[], audit_path=os.path.join(d, "no", "x.jsonl"))
        with self.assertRaises(pf.RegisterError):
            pf.check(job(data=["s3://noaa-rap-pds/x"]))

    def test_mesh_max_not_cleared(self):
        self.assertEqual(refused(job(data=[MRMS % ("MESH_Max_60min", "x")]))["items"][0]["status"], "absent")

    def test_columns_insensitive(self):
        for cols in (["event_narrative"], ["Event_Narrative "], ["EVENT_NARRATIVE_2"], ["episode narrative"]):
            with self.assertRaises(pf.Refused):
                pf.check_columns("storm-events", cols, REG)
        for cols in (["comments"], [" COMMENTS"], ["Comment"]):
            with self.assertRaises(pf.Refused):
                pf.check_columns("spc-reports", cols, REG)
        with self.assertRaises(pf.Refused):
            pf.check_columns("nws-lsr", ["Remarks"], REG)
        self.assertTrue(pf.check_columns("spc-reports", ["Time", "F_Scale", "Location", "County", "State", "Lat", "Lon"], REG))

    def test_booleans_rejected(self):
        with self.assertRaises(pf.RegisterError):
            run(job(data=["s3://noaa-rap-pds/x"], cost_estimate_usd=True))
        with self.assertRaises(pf.RegisterError):
            run(job(data=["s3://noaa-rap-pds/x"], cost_estimate_usd=float("nan")))
        bad = copy.deepcopy(REG)
        bad["rows"][0]["cost_ceiling_usd"] = False
        with self.assertRaises(pf.RegisterError):
            pf.validate_register(bad)

    def test_bucket_wide_row_binds_station_rows(self):
        reg = copy.deepcopy(REG)
        reg["rows"].append({"id": "isd-bucket-hold", "kind": "data", "sources": [{"s3": "noaa-global-hourly-pds"}],
                            "verdict": {"R": "HOLD", "P": "HOLD"}, "commercial_path": "unknown", "cost_ceiling_usd": 0})
        pf.validate_register(reg)
        with tempfile.NamedTemporaryFile("w", suffix=".csv", delete=False) as f:
            f.write('"USAF","WBAN","CTRY"\n"724210","93814","US"\n')
        try:
            r = refused(job(data=["s3://noaa-global-hourly-pds/2024/72421093814.csv"], isd_history=f.name), reg=reg)
            self.assertEqual(r["items"][0]["verdict"], "HOLD")
        finally:
            os.unlink(f.name)

    def test_multiple_pins_same_repo(self):
        reg = copy.deepcopy(REG)
        reg["rows"].append({"id": "tint-2", "kind": "software", "git": [{"repo": "openradar/TINT", "commit": "a" * 40}],
                            "verdict": {"R": "CLEAR", "P": "HOLD"}, "commercial_path": "conditional", "cost_ceiling_usd": 0})
        self.assertEqual(run(job(action="run", git=[{"repo": "openradar/TINT", "commit": "a" * 40}]), reg=reg)["decision"], "ALLOW")


class Software(unittest.TestCase):
    def test_pinned_packages(self):
        self.assertEqual(run(job(action="run", packages=["metpy==1.7.1", {"name": "cfgrib", "version": "0.9.15.1"}]))["decision"], "ALLOW")
        self.assertEqual(refused(job(action="run", packages=["metpy==1.6.0"]))["items"][0]["status"], "absent")
        refused(job(action="run", packages=["somepkg==1.0"]))
        refused(job(action="run", packages=["metpy"]))

    def test_scientific_stack(self):
        pk = ["numpy==2.6.0", "scipy==1.18.1", "xarray==2026.12.0", "pandas==3.1.2", "pint==0.26.2",
              "pooch==1.9.0", "pyproj==3.8.0", "matplotlib==3.11.2", "traitlets==5.16.1", "metpy==1.7.1"]
        self.assertEqual(run(job(action="run", packages=pk))["decision"], "ALLOW")
        self.assertEqual(run(job("P", action="run", packages=pk))["decision"], "ALLOW")
        refused(job(action="run", packages=["xarray==2025.1.0"]))
        r16 = ["netcdf4==1.7.6", "pillow==13.0.0", "certifi==2026.11.20", "eccodes==2.50.0", "eckitlib==2.5.1.38",
               "h5py==3.16.0", "numpy==2.3.5", "pytest==9.2.0", "rpds-py==2026.12.2", "typing_extensions==4.16.0"]
        self.assertEqual(run(job(action="run", packages=r16))["decision"], "ALLOW")
        r17 = ["dask==2026.11.0", "distributed==2026.11.0", "scikit-learn==1.10.0", "pyarrow==27.0.0",
               "healpix==2025.1", "attrs==26.2.0", "entrypoints==0.4.2", "open-radar-data==0.9.0", "zarr==3.5.0"]
        self.assertEqual(run(job(action="run", packages=r17))["decision"], "ALLOW")
        self.assertEqual(refused(job(action="run", packages=["arm-pyart==2.3.0"]))["items"][0]["status"], "absent")

    def test_packages_need_exact_versions(self):
        for bad in ("*", "", ">=1.0", "1.*", "1.0 ", "latest||1"):
            r = copy.deepcopy(REG)
            next(x for x in r["rows"] if x["id"] == "opencv")["packages"][0]["version"] = bad
            with self.assertRaises(pf.RegisterError, msg=repr(bad)):
                pf.validate_register(r)
        self.assertEqual(run(job(action="run", packages=["opencv-python==5.1.0.95"]))["decision"], "ALLOW")
        for p in ("healpy==1.17.3", "healpy"):  # a REJECT deny list may still name every version
            self.assertEqual(refused(job(action="run", packages=[p]))["decision"], "REFUSE", p)
        for p in ("opencv-python==5.0.0.0", "opencv-python"):
            self.assertEqual(refused(job(action="run", packages=[p]))["decision"], "REFUSE", p)

    def test_product_hosts_are_record_only(self):
        reg = REG
        P = {"CLEAR": "viable", "HOLD": "unknown"}
        for h in reg["product_hosts"]:
            self.assertIn(h["verdict"]["R"], ("CLEAR", "HOLD"), h["id"])
            if h["verdict"]["R"] == "HOLD":  # not even research-cleared: never product
                self.assertEqual(h["verdict"]["P"], "HOLD", h["id"])
            self.assertEqual(P[h["verdict"]["P"]], h["commercial_path"], h["id"])
            self.assertTrue(h.get("scope"), h["id"])
            for path in h.get("paths", []):
                self.assertIn(path.split("/")[0], h["hosts"], h["id"])
        # Hosts shared by entries with different verdicts must be told apart by path (no path in two entries),
        # or say what else tells them apart (split_by).
        by_host = {}
        for h in reg["product_hosts"]:
            for host in h["hosts"]:
                by_host.setdefault(host, []).append(h)
        for host, hs in by_host.items():
            if len({json.dumps(x["verdict"], sort_keys=True) for x in hs}) > 1:
                seen = set()
                for x in hs:
                    mine = [q for q in x.get("paths", []) if q.startswith(host + "/")]
                    if x.get("split_by"):  # told apart by station id or caller, not path
                        continue
                    self.assertTrue(mine, "%s on %s needs paths or split_by" % (x["id"], host))
                    for q in mine:  # no path may equal, contain or sit under another entry's path
                        clash = [o for o in seen if q.startswith(o) or o.startswith(q)]
                        self.assertFalse(clash, "%s: %s overlaps %s" % (x["id"], q, clash))
                    seen |= set(mine)
        # The maps split: index files and NOAA directories CLEAR, the ECMWF directory and the mixed trend archive HOLD.
        ids = {h["id"]: h for h in reg["product_hosts"]}
        self.assertNotIn("page-maps-r2", ids)
        for q in ids["page-maps-noaa"]["paths"]:
            self.assertNotIn("ecmwf", q)
            self.assertTrue(q.endswith("/") or q.endswith("/index.json"), q)
        self.assertEqual(ids["page-maps-ecmwf"]["verdict"]["P"], "HOLD")
        self.assertEqual(ids["page-maps-trends-cvg"]["verdict"]["P"], "HOLD")
        # Nominatim: personal profile only, and not product-cleared (OSMF policy; Brad's decision).
        self.assertEqual(ids["page-nominatim"]["verdict"]["P"], "HOLD")
        self.assertIn("never the commercial profile", ids["page-nominatim"]["scope"])
        # r25: a personal-only product host carries the boolean flag, and the flag and the wording stay in step.
        import re
        wording = re.compile(r"personal[- ]profile only|never the commercial profile", re.I)
        for h in reg["product_hosts"]:
            said = bool(wording.search(h.get("scope", "") + " " + h.get("split_by", "")))
            self.assertEqual(h.get("personal_only", False) is True, said, h["id"])
            if h.get("personal_only"):
                self.assertNotEqual(h["verdict"]["P"], "CLEAR", h["id"])
        self.assertIs(ids["page-nominatim"]["personal_only"], True)
        # r25: hosts are bare hostnames; anything narrower goes in paths.
        for h in reg["product_hosts"]:
            for host in h["hosts"]:
                self.assertNotIn("/", host, h["id"])
        self.assertEqual(ids["page-epa-airnow"]["paths"], ["services.arcgis.com/cJ9YHowT8TU7DUyn/"])
        # r25: SPC Comments are held for redistribution too, and stripped at our proxy.
        spc = " ".join(ids["page-spc-nwsmaps"]["conditions"])
        self.assertIn("display AND redistribution", spc)
        self.assertIn("functions/api/spc", spc)
        self.assertIn("Comments themselves stay excluded", spc)  # r26: reports and office usable, remarks never
        # r25: ECMWF stays P HOLD while the owner's outreach is in progress.
        self.assertEqual(ids["page-ecmwf-open-data"]["verdict"]["P"], "HOLD")
        self.assertIn("Owner outreach in progress", " ".join(ids["page-ecmwf-open-data"]["conditions"]))
        # r26: a product host CLEAR for one use "only" carries paths or split_by, so other uses of the host do not pass.
        for h in reg["product_hosts"]:
            if h["verdict"]["P"] == "CLEAR" and re.search(r"\bonly\b", h.get("scope", ""), re.I):
                self.assertTrue(h.get("paths") or h.get("split_by"), h["id"])
        # r26: a whole-host entry may share a host with a path-narrowed entry only if its scope says "whole host".
        narrowed = {q.split("/", 1)[0] for h in reg["product_hosts"] for q in h.get("paths", [])}
        for h in reg["product_hosts"]:
            if not h.get("paths") and not h.get("split_by") and narrowed & set(h["hosts"]):
                self.assertIn("whole host", h.get("scope", ""), h["id"])
        self.assertEqual(ids["page-google-apps-script-redirect"]["verdict"]["P"], "HOLD")
        # r25: review candidates are notes only: never a row or a product host, so the preflight cannot match them.
        names = {r["id"] for r in reg["rows"]} | set(ids)
        for c in reg.get("review_candidates", []):
            self.assertNotIn(c["id"], names)
            self.assertIn("not started", c["status"])
        # A CLEAR product host must not open research downloads beyond the rows.
        for url in ("https://api.weather.gov/points/39.0446,-84.6723", "https://nasstatus.faa.gov/api/airport-status-information",
                    "https://tiles.openfreemap.org/planet"):
            self.assertEqual(refused(job(data=[url]))["decision"], "REFUSE", url)

    def test_research_only_package_refused_for_product(self):
        self.assertEqual(run(job(action="run", packages=["pysteps==2.1.0"]))["items"][0]["note"],
                         "research only: must not become a product dependency")
        r = refused(job("P", action="run", packages=["pysteps==2.1.0"]))
        self.assertEqual(r["items"][0]["verdict"], "HOLD")

    def test_requires_rows_propagate(self):
        # TINT requires pyart and geos-stack: CLEAR for R, HOLD for P.
        g = {"repo": "openradar/TINT", "commit": "7b56075a67c2ef3b9938e7ef7207080d828b7f2f"}
        self.assertEqual(run(job(action="run", git=[g]))["decision"], "ALLOW")
        refused(job("P", action="run", git=[g]))

    def test_git_pins(self):
        refused(job(action="run", git=[{"repo": "openradar/TINT", "commit": "0000000000000000000000000000000000000000"}]))
        refused(job(action="run", git=[{"repo": "someone/else", "commit": "7b56075a67c2ef3b9938e7ef7207080d828b7f2f"}]))
        refused(job(action="build", git=[{"repo": "NCAR/lrose-titan", "commit": "d6afd6e9"}]))  # short SHA
        refused(job(action="build", git=[{"repo": "openradar/TINT", "commit": "7b56075"}]))
        refused(job(action="build", git=[{"repo": "NCAR/lrose-titan", "commit": "d6afd6e9" + "0" * 32}]))  # prefix only
        ok = {"repo": "NCAR/lrose-titan", "commit": "d6afd6e9c6f8e59b5adaf316a5cedd6df80566b3"}
        self.assertEqual(run(job(action="build", git=[ok]))["decision"], "ALLOW")

    def test_tarballs(self):
        url = "https://github.com/Unidata/netcdf-c/archive/refs/tags/v4.9.2.tar.gz"
        good = "bc104d101278c68b303359b3dc4192f81592ae8640f1aee486921138f7f88cb7"
        self.assertEqual(run(job(action="build", tarballs=[{"url": url, "sha256": good}]))["decision"], "ALLOW")
        refused(job(action="build", tarballs=[{"url": url, "sha256": "0" * 64}]))
        with tempfile.NamedTemporaryFile(delete=False) as f:
            f.write(b"not the tarball")
        try:
            refused(job(action="build", tarballs=[{"url": url, "sha256": good, "path": f.name}]))
        finally:
            os.unlink(f.name)

    def test_denied_installed_package(self):
        r = refused(job(action="run", packages=["metpy==1.7.1"]), installed=[("healpy", "1.20.1")])
        self.assertTrue(any("healpy" in i["item"] and i["verdict"] == "REJECT" for i in r["items"]))

    def test_strict_env(self):
        refused(job(action="run", packages=["metpy==1.7.1"]), installed=[("leftpad", "1.0")], strict_env=True)
        run(job(action="run", packages=["metpy==1.7.1"]), installed=[("MetPy", "1.7.1")], strict_env=True)


class FailClosed(unittest.TestCase):
    def test_cost(self):
        u = "s3://noaa-rap-pds/rap.20240101/x"
        r = refused(job(data=[u], cost_estimate_usd=5))
        self.assertFalse(r["cost_ok"])
        m = job(data=[u]); del m["cost_estimate_usd"]
        with self.assertRaises(pf.RegisterError):
            run(m)

    def test_bad_manifest(self):
        for m in (job(scope="X", data=["s3://noaa-rap-pds/x"]), job(action="steal", data=["s3://noaa-rap-pds/x"]), job()):
            with self.assertRaises(pf.RegisterError):
                run(m)

    def test_register_validation(self):
        bad = copy.deepcopy(REG)
        bad["rows"][0]["verdict"]["P"] = "HOLD"  # viable but P HOLD: inconsistent
        with self.assertRaises(pf.RegisterError):
            pf.validate_register(bad)
        bad = copy.deepcopy(REG)
        bad["rows"][1]["verdict"] = {"R": "CLEAR", "P": "MAYBE"}
        with self.assertRaises(pf.RegisterError):
            pf.validate_register(bad)
        for c in ("", "d6afd6e9", "Z" * 40):  # ws12 nit: an empty or short pin would match any SHA
            bad = copy.deepcopy(REG)
            next(r for r in bad["rows"] if r.get("git"))["git"][0]["commit"] = c
            with self.assertRaises(pf.RegisterError):
                pf.validate_register(bad)
        bad = copy.deepcopy(REG)
        next(r for r in bad["rows"] if r.get("sources_tar"))["sources_tar"][0]["sha256"] = ""
        with self.assertRaises(pf.RegisterError):
            pf.validate_register(bad)
        bad = copy.deepcopy(REG)
        bad["rows"].append(copy.deepcopy(bad["rows"][0]))
        with self.assertRaises(pf.RegisterError):
            pf.validate_register(bad)

    def test_cli_exit_codes_and_audit(self):
        d = tempfile.mkdtemp()
        audit = os.path.join(d, "audit.jsonl")
        mf = os.path.join(d, "m.json")
        with open(mf, "w") as f:
            json.dump(job(data=["s3://noaa-rap-pds/rap.20240101/x"]), f)
        self.assertEqual(pf.main(["check", "--manifest", mf, "--audit", audit]), 0)
        with open(mf, "w") as f:
            json.dump(job(data=["s3://sevir/x"]), f)
        self.assertEqual(pf.main(["check", "--manifest", mf, "--audit", audit]), 2)
        with open(mf, "w") as f:
            f.write("{not json")
        self.assertEqual(pf.main(["check", "--manifest", mf, "--audit", audit]), 3)
        self.assertEqual(pf.main(["--register", os.path.join(d, "missing.json"), "check", "--manifest", mf, "--audit", audit]), 3)
        with open(audit) as f:
            lines = [json.loads(x) for x in f]
        self.assertEqual([x["decision"] for x in lines], ["ALLOW", "REFUSE"])
        self.assertEqual(lines[0]["register_revision"], REG["revision"])
        # An unwritable audit path is a refusal, not a silent pass.
        with open(mf, "w") as f:
            json.dump(job(data=["s3://noaa-rap-pds/rap.20240101/x"]), f)
        self.assertEqual(pf.main(["check", "--manifest", mf, "--audit", os.path.join(d, "no", "such", "dir.jsonl")]), 3)


if __name__ == "__main__":
    unittest.main(verbosity=1)

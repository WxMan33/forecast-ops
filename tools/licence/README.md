# Licence preflight (fail-closed)

Brad's gate (#84): nothing is downloaded, replayed, benchmarked, trained or integrated unless it is **CLEAR** in the licence register. This tool enforces that by machine. Every job calls it **immediately before running**. It refuses anything that is:

- absent from the register;
- HOLD or REJECT in the requested scope;
- out of scope (a P job using an item with no viable commercial path);
- unresolvable (an MRMS field, station or pin it cannot determine);
- over its cost ceiling (every row's ceiling is $0).

Errors are refusals too.

- `register.json` is the machine-readable register. The human register is heads-up #84 comment 8257418735. The two must carry the same revision, and only ws11 edits them.
- `preflight.py` is standard-library Python with no network access.
- `test_preflight.py` holds the tests: run `python3 -I tools/licence/test_preflight.py`.

## Scopes

| Scope | Meaning |
|---|---|
| `R` | local research: download, test, train, benchmark, replay; no redistribution |
| `P` | product: commercial use, derived forecasts, API/SaaS. Needs P CLEAR **and** `commercial_path: viable`. Product use still needs Brad |

Each row's `commercial_path` is `viable`, `conditional`, `none` or `unknown`. R jobs that use a non-viable row are allowed, but each such item is marked "research only: must not become a product dependency".

## Job manifest

```json
{
  "job": "ws2-event-fetch-window2",
  "worker": "ws2",
  "action": "download",
  "scope": "R",
  "cost_estimate_usd": 0,
  "data": [
    "s3://noaa-mrms-pds/CONUS/MESH_00.50/20210501/",
    "s3://noaa-goes16/ABI-L2-CMIPC/2021/121/18/",
    "https://www.ncei.noaa.gov/data/integrated-global-radiosonde-archive/access/data-por/USM00072426-data.txt.zip",
    "s3://noaa-isd-pds/data/2021/724210-93814-2021.gz"
  ],
  "isd_history": "/path/to/isd-history.csv",
  "packages": ["metpy==1.7.1", "pysteps==2.1.0"],
  "git": [{"repo": "openradar/TINT", "commit": "7b56075a67c2ef3b9938e7ef7207080d828b7f2f"}],
  "tarballs": [{"url": "https://github.com/Unidata/netcdf-c/archive/refs/tags/v4.9.2.tar.gz", "sha256": "bc104d10…", "path": "optional/local/file"}]
}
```

`action` is one of `download`, `replay`, `benchmark`, `train`, `run` or `build`. Data locations can be `s3://bucket/key` or `https://` URLs; the S3-over-HTTPS forms are normalised to `s3://`. A prefix is accepted when it determines everything the register needs:

- **MRMS:** the field. `…/CONUS/MESH_00.50/…` works; the bucket root is refused.
- **IGRA and ISD:** the station. Name each station file; a whole-year ISD prefix is refused.
- **ISD:** also pass `isd_history`, the `isd-history.csv` from `s3://noaa-isd-pds/`, so the US-station rule can be checked.
- **aviationweather.gov METAR:** each `ids=` station is checked.

## Calling it

```sh
python3 -I tools/licence/preflight.py check --manifest job.json --audit runs/licence-audit.jsonl || exit 1
```

Exit `0` means allowed; `2` means refused; `3` means an error, which is also a refusal. `--audit` is required (there is no default, so the log never lands in the repo by accident; keep it outside the checkout or gitignored). Every decision, allowed or refused, is appended to the audit JSONL along with the register revision and the SHA-256 of both the register and the manifest. An audit file that can't be written is a refusal.

As a module, in the **job's own interpreter**, so the installed-package checks see the job's environment:

```python
import sys; sys.path.insert(0, "tools/licence")
from preflight import check_manifest, Refused, check_columns
result = check_manifest(manifest, audit_path="runs/licence-audit.jsonl")  # audit_path is mandatory; raises Refused
for o in result["obligations"]:
    print(o)   # credit lines and conditions the job must honour
```

Or call `check(manifest, audit_path=...)`, which returns an audit id (`revision/time/manifest-hash`) or raises.

**Not covered** (refused until ruled on): `aviationweather.gov/data/cache/metars.cache.csv.gz` holds non-US stations, which are HOLD. Use `/api/data/metar?ids=` with US stations instead. An individual `api.weather.gov/products/{id}` fetch is allowed only as `{"url": ".../products/<uuid>", "parent": "https://api.weather.gov/products/types/LSR..."}`, plus `"parent_file"` (the listing as downloaded) and `"parent_sha256"`; the id must be an entry with productCode `LSR` in that listing. After the fetch, `check_nws_product(json, audit_path, expected_id, file_path)` must confirm the id and that `productCode` is `LSR`; otherwise discard the product. Keep the event fields only: no remarks, no raw product text.

- **Denied packages** (healpy, easygems) installed in the running environment refuse every job.
- **`--strict-env`** (`strict_env=True`) also refuses any installed package that isn't in the register. **Use it for every job:** without it, only the packages a manifest names are checked, not what they pull in (for example pySTEPS pulls in numpy, scipy and xarray). Run jobs in a minimal virtual environment so strict mode passes.
- **After loading a table:** `check_columns("storm-events", df.columns)` refuses kept narrative columns. Likewise `spc-reports` (Comments) and `nws-lsr` (remarks).
- **After fetching reissued files (Storm Events):** `preflight.py record --row storm-events --file <path>` logs the name, size and SHA-256.

## Location rules (fail closed)

- Paths with empty, `.` or `..` segments, any percent-encoding, a backslash, a port, credentials or a fragment are refused, because a client could normalise them to a different file.
- An https source accepts only the query keys it lists (`query_keys`). Any other key, or a repeated key, is refused: for example, `bbox` on METAR.
- S3 requests accept only list-request keys. For a list request, `prefix=` is checked as the path.

## Human-register rows deliberately not encoded

These rows are refused by absence: MADIS (all four rows), GHRC gridded GLM, NASA SRTM, ProbSevere/ThunderCast, the MRMS reanalysis/NMQ archives, ROC/HOMR site tables, and VAD. VAD is derived by our own code from Level II, so check the Level II input and the code's own packages instead.

## Not a workaround

- The register says what is CLEAR. The manifest has to declare what the job really uses.
- Leaving an input out of the manifest is the "hidden-input workaround" Brad forbade.
- A refusal is answered by asking ws11 to rule on the item, never by editing `register.json` locally.

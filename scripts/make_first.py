"""Precompute the front page's query results: python scripts/make_first.py

The app draws the first starter dashboard from web/data/<version>/first.json while the query engine is still
downloading. The file maps each query's SQL to its result, and the app uses it only when it holds every query the page
needs, so a stale file costs speed and never shows another query's numbers. Not committed: built by `make first` and
by the deploy workflow.
"""
import datetime as dt
import decimal
import json
import subprocess
import sys
from pathlib import Path

import duckdb

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "web"
sys.path.insert(0, str(ROOT / "src"))
from dgca_stats.spec import compile_spec  # noqa: E402  (byte-identical to the SQL web/src/spec.js builds)

# the header line's query; web/src/app.js (META_SQL) must match it exactly, which tests/e2e checks
META_SQL = "SELECT count(*) AS n, min(period) AS a, max(period) AS b FROM fact_airline_monthly JOIN dim_period USING(period_key)"


def front_page_specs():
    js = "import('./web/src/starter.js').then(m => console.log(JSON.stringify(m.STARTERS[0].widgets.map(w => w.spec))))"
    return json.loads(subprocess.run(["node", "-e", js], cwd=ROOT, check=True, capture_output=True, text=True).stdout)


def plain(v):
    """A value as the browser's engine hands it to the app: dates are epoch milliseconds, decimals are numbers."""
    if isinstance(v, dt.date):
        return int(dt.datetime(v.year, v.month, v.day, tzinfo=dt.timezone.utc).timestamp() * 1000)
    return float(v) if isinstance(v, decimal.Decimal) else v


def main():
    version = json.loads((WEB / "data" / "latest.json").read_text())["version"]
    base = WEB / "data" / version
    catalog = json.loads((base / "catalog.json").read_text())
    con = duckdb.connect()
    con.execute("SET threads = 1")  # as in the browser, so sums of floats add up in the same order
    for f in base.glob("*.parquet"):
        con.execute(f"CREATE VIEW {f.stem} AS SELECT * FROM '{f}'")
    out = {}
    for sql in [META_SQL, *(compile_spec(catalog, s) for s in front_page_specs())]:
        cur = con.execute(sql)
        cols = [d[0] for d in cur.description]
        out[sql] = {"cols": cols, "rows": [{c: plain(v) for c, v in zip(cols, row)} for row in cur.fetchall()]}
    path = base / "first.json"
    path.write_text(json.dumps(out, separators=(",", ":"), ensure_ascii=False, allow_nan=False))
    print(f"{path.relative_to(ROOT)}: {len(out)} queries, {path.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()

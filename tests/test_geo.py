"""Every domestic place in the published data must have coordinates inside India (web/src/geo.js, used by the 3D route map)."""
import json
import re
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]


def test_every_domestic_place_and_city_is_on_the_map():
    js = (ROOT / "web/src/geo.js").read_text(encoding="utf-8")
    geo = {json.loads(k): json.loads(v) for k, v in re.findall(r'^  (".*?"): (\[[^\]]+\]),$', js, re.M)}
    d = ROOT / "web/data" / json.loads((ROOT / "web/data/latest.json").read_text())["version"]
    f = pd.read_parquet(d / "fact_route_monthly.parquet")
    p = pd.read_parquet(d / "dim_place.parquet")
    p = p[p.place_key.isin(set(f.origin_key) | set(f.dest_key))]
    missing = (set(p.place) | set(p.city)) - set(geo)
    assert not missing, f"add to AIRPORT in scripts/make_geo.py and re-run it: {sorted(missing)}"
    assert all(68 < lon < 98 and 6 < lat < 37.1 for lon, lat in geo.values())
    airports = {n: tuple(c) for n, c in geo.items()}
    shared = {c: sorted(n for n, x in airports.items() if x == c) for c in airports.values()}
    assert sorted(v for v in shared.values() if len(v) > 1) == [      # two labels on one spot is right only for these
        ["Ajmer", "Kishangarh"], ["Delhi NCR (Hindon)", "Hindon (Ghaziabad)"], ["Gangtok", "Pakyong"], ["Goa", "Goa (Dabolim)"], ["Malvan", "Sindhudurg"]]

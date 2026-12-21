"""Parse DGCA 'Details of Metro and Non Metro of Scheduled Domestic Operations <Month Year>' xlsx files.

Layout (Nov 2026): title row, header row (airline, route from, route to, passengers), then per airline up to three rows
(Metro-Metro, Metro-Non Metro, Non Metro-Non Metro) and an '<AIRLINE> Total' row; a 'Grand Total' row closes the table.
Every airline's rows must add up to its printed total, and the airlines to the grand total.
"""
import re

import pandas as pd

from .city_pair import period_from_text
from .monthly import LayoutError

CLASSES = {"METRO", "NON METRO"}


def _n(v):
    return float(str(v).replace(",", "")) if pd.notna(v) else 0.0


def read(path, filename: str = "") -> dict:
    raw = pd.read_excel(path, header=None).dropna(how="all").dropna(axis=1, how="all").reset_index(drop=True)
    head = next((i for i in range(min(6, len(raw))) if any("ROUTE FROM" in " ".join(str(v).upper().split()) for v in raw.iloc[i])), None)
    if head is None:
        raise LayoutError("no 'Route from' header row - not a metro/non-metro table")
    title = " ".join(str(v) for v in raw.iloc[:head].stack().dropna().astype(str))
    rows, totals, grand, airline = [], {}, None, None
    for i in range(head + 1, len(raw)):
        a, f, t, v = (raw.iloc[i, j] if j < raw.shape[1] else None for j in range(4))
        name = " ".join(str(a).split()) if pd.notna(a) else None
        if name and name.upper() == "GRAND TOTAL":
            grand = _n(v)
        elif name and name.upper().endswith(" TOTAL"):
            totals[name[:-6].strip()] = _n(v)
        elif pd.notna(f) and pd.notna(t):
            airline = name or airline
            if airline is None:
                raise LayoutError(f"row {i}: route without an airline")
            fc, tc = (" ".join(str(x).upper().split()) for x in (f, t))
            if fc not in CLASSES or tc not in CLASSES:
                raise LayoutError(f"row {i}: unknown city class {f!r}/{t!r}")
            rows.append({"airline": airline, "route_from": fc.title(), "route_to": tc.title(), "pax": _n(v)})
    if not rows:
        raise LayoutError("no data rows")
    notes = [" ".join(str(raw.iloc[i, 0]).split()) for i in range(head + 1, len(raw)) if str(raw.iloc[i, 0]).startswith("*")]
    return {"rows": pd.DataFrame(rows), "totals": totals, "grand": grand, "title": title,
            "title_period": period_from_text(title), "file_period": period_from_text(filename.replace("_", " ")), "notes": notes}


def validate(p: dict) -> list[str]:
    out, df = [], p["rows"]
    tp, fp = p["title_period"], p["file_period"]
    if tp is not None and fp is not None and tp != fp:
        out.append(f"title says {tp:%b %Y} but file name says {fp:%b %Y}")
    if tp is None and fp is None:
        out.append("cannot determine month")
    if df.duplicated(["airline", "route_from", "route_to"]).any():
        out.append("duplicate airline/route class rows")
    by = df.groupby("airline").pax.sum()
    for a, s in by.items():
        if a not in p["totals"]:
            out.append(f"{a}: no printed total")
        elif abs(s - p["totals"][a]) > 1:
            out.append(f"{a}: rows sum {s:.0f} != printed total {p['totals'][a]:.0f}")
    if p["grand"] is None:
        out.append("no Grand Total row")
    elif abs(df.pax.sum() - p["grand"]) > 1:
        out.append(f"airlines sum {df.pax.sum():.0f} != Grand Total {p['grand']:.0f}")
    if (df.pax < 0).any():
        out.append("negative values")
    for n in p["notes"]:
        out.append("warn: " + n[:120])
    return out


def tidy(p: dict) -> pd.DataFrame:
    period = p["title_period"] if p["title_period"] is not None else p["file_period"]
    d = p["rows"].copy()
    d.insert(0, "period", period)
    return d

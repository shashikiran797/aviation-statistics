"""Yearly airline business data: fleet by aircraft type, staff by category, financial results, and one combined row per airline and year."""
import re

import pandas as pd

from .. import config
from .names import AGGREGATES, canonical, slug

# Published names vary by airline and year ('AT7-72-600', 'B- 737 - 800', 'DE HAVILLAND/DHC-8-402'): first match wins.
TYPES = [
    (r"CRJ", "Bombardier CRJ"), (r"DHC-?8|DH8|Q-?400", "De Havilland Dash 8 / Q400"), (r"DH7", "De Havilland Dash 7"),
    (r"EMB\s?-?145", "Embraer ERJ-145"), (r"EMB|ERJ", "Embraer 170/190"), (r"ATR|^AT7", "ATR 42/72"),
    (r"DORNIER", "Dornier 228"), (r"CESSNA|CARAVAN", "Cessna Caravan"), (r"BEE?A?CHCRAFT", "Beechcraft"), (r"TWIN OTTER", "Twin Otter"), (r"TECNAM", "Tecnam P2006T"),
    (r"\bA?\s?-?\s?310\b", "Airbus A310"), (r"\bA?\s?-?\s?330\b", "Airbus A330"), (r"\bA?\s?-?\s?340\b", "Airbus A340"), (r"\bA?\s?-?\s?350\b", "Airbus A350"),
    (r"7[34]7|738 - 800", None), (r"757", "Boeing 757"), (r"767", "Boeing 767"), (r"777", "Boeing 777"), (r"787", "Boeing 787"),
    (r"A\s?-?\s?3(18|19|20|21)|AIRBUS\s+3(19|20|21)|^AIRBUS INDUSTR", "Airbus A320 family"),          # 'Airbus Industrie' is Vistara's A320s
]


def aircraft_type(raw: str) -> str:
    n = re.sub(r"\s+", " ", raw.upper()).strip()
    for rx, name in TYPES:
        if re.search(rx, n):
            return name or ("Boeing 747" if "747" in n else "Boeing 737")
    raise ValueError(f"aircraft type '{raw}' is not in publish/yearly.py TYPES")


SUSPENDED = {202004, 202005}                                                 # scheduled flights stopped; most airlines filed nothing for these months


def load(kind: str, ok: set[str]) -> pd.DataFrame | None:
    files = [f for f in sorted((config.INTERIM / f"airline_{kind}_yearly").glob("*.parquet")) if f.stem in ok]
    if not files:
        return None
    d = pd.concat([pd.read_parquet(f).astype({"file_sha256": object}) for f in files], ignore_index=True)
    d["airline_key"] = d.entity.map(lambda e: slug(canonical(e)))
    d["is_total"] = d.entity.map(canonical).isin(AGGREGATES)
    d["period_key"] = d.fy.str[:4].astype(int) * 100 + 4                     # a fiscal year is keyed by its first month
    d["source_sha"] = d.file_sha256.str[:12]
    return d


def newest(d: pd.DataFrame, key: list[str]) -> pd.DataFrame:
    """The same airline and year published more than once: keep the newest edition's file, whole."""
    first = d.sort_values(["edition", "file_sha256"], ascending=[False, True], kind="stable").drop_duplicates(key)[[*key, "file_sha256"]]
    return d.merge(first, on=[*key, "file_sha256"])


def traffic(fact_airline: pd.DataFrame) -> pd.DataFrame:
    """Airline traffic per fiscal year; blank when a month inside the airline's own active period is missing at the source."""
    f = fact_airline.copy()
    f["start"] = f.period_key // 100 - (f.period_key % 100 < 4)
    f["n"] = f.period_key // 100 * 12 + f.period_key % 100
    life = f.groupby("airline_key").n.agg(["min", "max"])
    g = f.groupby(["airline_key", "start"]).agg(pax=("pax", "sum"), pax_km_million=("pax_km_million", "sum"), ask_million=("ask_million", "sum"), months=("n", "nunique")).reset_index()
    lo = g.start * 12 + 4
    want = pd.concat([lo + 11, g.airline_key.map(life["max"])], axis=1).min(axis=1) - pd.concat([lo, g.airline_key.map(life["min"])], axis=1).max(axis=1) + 1
    for m in SUSPENDED:
        filed = set(f.airline_key[f.period_key == m])
        n = m // 100 * 12 + m % 100
        away = ~g.airline_key.isin(filed) & (g.start == m // 100) & (g.airline_key.map(life["min"]) <= n) & (g.airline_key.map(life["max"]) >= n)
        want -= away.astype(int)
    g.loc[g.months < want, ["pax", "pax_km_million", "ask_million"]] = float("nan")
    g["period_key"] = g.start * 100 + 4
    return g[["airline_key", "period_key", "pax", "pax_km_million", "ask_million"]]


def build(ok: set[str], periods: set[int], airlines: set[str], fact_airline: pd.DataFrame) -> dict | None:
    fleet, staff, money = (load(k, ok) for k in ("fleet", "staff", "finance"))
    if fleet is None or staff is None or money is None:
        return None
    key = ["airline_key", "period_key"]
    fleet, staff = newest(fleet, key), newest(staff, key)
    money = money[money.period_key.isin(periods)]                             # sheets reach back to 2012-13; the rest of the site starts in 2014-15
    restated = money.groupby([*key, "side", "item"]).amount.agg(["min", "max"])
    restated = restated[(restated["max"] - restated["min"]).abs() > (restated["max"].abs() * 0.01).clip(lower=10)]
    money = newest(money, key)
    totals = {"fleet": fleet[fleet.is_total], "staff": staff[staff.is_total], "finance": money[money.is_total]}
    fleet, staff, money = (d[~d.is_total] for d in (fleet, staff, money))
    unknown = (set(fleet.airline_key) | set(staff.airline_key) | set(money.airline_key)) - airlines
    if unknown:
        raise SystemExit(f"yearly business data for airlines that have no traffic rows: {sorted(unknown)}")

    raw = sorted(set(fleet.aircraft_raw))
    dim_aircraft = pd.DataFrame({"aircraft_key": range(1, len(raw) + 1), "aircraft_type": [aircraft_type(r) for r in raw], "aircraft_model": [re.sub(r"\s+", " ", r).strip() for r in raw]})
    fleet["aircraft_key"] = fleet.aircraft_raw.map(dict(zip(raw, dim_aircraft.aircraft_key)))
    num = ["aircraft_start", "acquired", "disposed", "aircraft", "departures", "hours"]
    fact_fleet = fleet.groupby([*key, "aircraft_key", "source_sha"], as_index=False)[num].sum(min_count=1)

    cats = ["Pilots", "Cabin crew", "Other flight crew", "Maintenance", "Ticketing & sales", "Other staff"]
    dim_staff = pd.DataFrame({"staff_key": range(1, len(cats) + 1), "staff_category": cats})
    fact_staff = staff.assign(staff_key=staff.category.map(dict(zip(cats, dim_staff.staff_key))))[[*key, "staff_key", "staff", "staff_cost", "staff_women", "source_sha"]]

    lines = money[money.side.isin(["revenue", "expense"])]
    items = lines[["side", "item"]].drop_duplicates().sort_values(["side", "item"], ascending=[False, True]).reset_index(drop=True)
    dim_item = pd.DataFrame({"item_key": range(1, len(items) + 1), "finance_side": items.side.map({"revenue": "Revenue", "expense": "Expenses"}), "finance_item": items["item"]})
    fact_money = lines.merge(items.assign(item_key=dim_item.item_key), on=["side", "item"])[[*key, "item_key", "side", "amount", "source_sha"]]
    # a sheet lists every year since 2012-13; years before an airline existed are rows of blanks and zeros
    live = fact_money.groupby(key).amount.transform(lambda s: s.abs().sum()) > 0
    fact_money = fact_money[live].assign(revenue_m=lambda d: d.amount.where(d.side == "revenue"), expense_m=lambda d: d.amount.where(d.side == "expense"))[[*key, "item_key", "revenue_m", "expense_m", "source_sha"]]

    res = money[money.side == "result"].pivot_table(index=key, columns="item", values="amount", aggfunc="first").reset_index()
    res = res.merge(fact_money[key].drop_duplicates(), on=key).rename(columns={"revenue": "revenue_m", "expense": "expense_m", "operating_result": "operating_m", "net_result": "net_m"})
    one = (fact_fleet.groupby(key, as_index=False).aircraft.sum(min_count=1)
           .merge(fact_staff.groupby(key, as_index=False)[["staff", "staff_cost"]].sum(min_count=1), on=key, how="outer")
           .merge(res[[*key, "revenue_m", "expense_m", "operating_m", "net_m"]], on=key, how="outer")
           .merge(traffic(fact_airline), on=key, how="left"))
    one = one[one.period_key.isin(periods)]

    tables = {"fact_airline_yearly": one, "fact_fleet_yearly": fact_fleet, "fact_staff_yearly": fact_staff, "fact_finance_yearly": fact_money}
    tables = {n: t.sort_values([c for c in t.columns if c.endswith("_key")]).reset_index(drop=True) for n, t in tables.items()}
    return {"tables": {**tables, "dim_aircraft": dim_aircraft, "dim_staff": dim_staff, "dim_finance_item": dim_item}, "totals": totals,
            "stats": {"airline_years": len(one), "fleet_rows": len(fact_fleet), "aircraft_names": len(raw), "restated_amounts": len(restated)}}

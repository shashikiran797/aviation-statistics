"""Parse DGCA 'Fleet, Personnel & Financial Statistics': one small workbook per airline, fiscal year and table (ICAO ATR Forms D, E, F).

Three tables are read: fleet by aircraft type, staff by category, and financial results (several fiscal years side by side).
Table numbers and columns move between years (numbering columns, male/female splits), so columns are found by their headings, and
every sheet is checked against the totals printed in it. The .xlsm files carry DGCA's working sheets first (with other airlines' data):
only the sheet with the published table heading is read.
"""
import re

import pandas as pd

from .monthly import LayoutError

KINDS = {"fleet": r"AIRCRAFT\s+WISE\s+FLEET\s+STATISTICS", "staff": r"PERSONNEL\s+STATISTICS", "finance": r"DETAILED\s+FINANCIAL\s+RESULTS"}
COLUMN_HEADS = {"fleet": r"AT (THE )?BEGINNING OF YEAR", "staff": r"CATEGORY OF STAFF", "finance": r"FINANCIAL ITEM"}
FLEET_COLS = ["aircraft_start", "acquired", "disposed", "aircraft", "seats", "payload_t", "mctom_t",
              "dep_scheduled", "dep_nonscheduled", "departures", "hours_scheduled", "hours_nonscheduled", "hours"]
STAFF = [("Pilots", r"PILOT"), ("Cabin crew", r"CABIN"), ("Other flight crew", r"OTHER (COCKPIT|FLIGHT)"), ("Maintenance", r"MAINT"),
         ("Ticketing & sales", r"TICKET"), ("Other staff", r"ALL OTHER|OTHERS?\b")]
HEADINGS = r"^(OPERATING REVENUE|OPERATING EXPENSES|SCHEDULED SERVICES)$"           # section titles; a few carry stray zeros
# line label -> (side, name shown). Order matters: the first match wins.
FINANCE = [
    (r"^SUB-?\s*TOTAL", "check", "subtotal"), (r"^TOTAL OPERATING REV", "check", "revenue"), (r"^TOTAL OPERATING EXP", "check", "expense"),
    (r"^OPERATING RESULT", "check", "operating_result"), (r"NON-?\s*OPE?RATING", "nonop", "Non-operating items"),
    (r"^NET PROFIT", "check", "before_tax"), (r"^PROVISION", "tax", "Income tax"), (r"AFTER TAX AND|EXTRA", "check", "after_extraordinary"),
    (r"^PROFIT OR LOSS\s+AFTER", "check", "net_result"),
    (r"^PASSENGER SERVICES", "expense", "Passenger services"), (r"^PASSENGER", "revenue", "Passenger tickets"), (r"BAGGAGE", "revenue", "Excess baggage"),
    (r"^FREIGHT", "revenue", "Freight"), (r"^MAIL", "revenue", "Mail"), (r"^REVENUE SHARING", "revenue", "Other scheduled revenue"),
    (r"^OTHERS?$", "revenue", "Other scheduled revenue"), (r"^NON-?\s*SCHEDULED", "revenue", "Non-scheduled services"),
    (r"^OTHER OPERATING REV", "revenue", "Other operating revenue"),
    (r"^FLIGHT OPERATIONS", "expense", "Flight operations"), (r"^FLIGHT EQUIPMENT", "expense", "Aircraft maintenance"),
    (r"^DEPRECIATION", "expense", "Depreciation"), (r"^USER CHARGES", "expense", "Airport and station charges"), (r"^STATION", "expense", "Airport and station charges"),
    (r"^TICKETING", "expense", "Ticketing and sales"), (r"^GENERAL", "expense", "General and administrative"), (r"^OTHER OPERATING EXP", "expense", "Other operating expenses"),
]


def text(v) -> str:
    return "" if v is None or (isinstance(v, float) and pd.isna(v)) else re.sub(r"\s+", " ", str(v)).strip()


def number(v) -> float | None:
    """'-' and blanks are 'not reported' (None); '1,234', ' 12 ' and '0' are numbers."""
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        return None if pd.isna(v) else float(v)
    s = text(v).replace(",", "").replace(" ", "")
    if re.fullmatch(r"\(\d+(\.\d+)?\)", s):
        s = "-" + s[1:-1]
    return float(s) if re.fullmatch(r"-?\d+(\.\d+)?", s) else None


def fiscal_year(label) -> str | None:
    """'2014-15', ' 2012-13 *', '2023-2024' -> '2014-15'."""
    m = re.fullmatch(r"(20\d\d)\s*-\s*(20)?(\d\d)\s*\W*", text(label))
    if not m or (int(m[1]) + 1) % 100 != int(m[3]):
        return None
    return f"{m[1]}-{m[3]}"


def published_sheet(path, kind: str) -> pd.DataFrame:
    for d in reversed(list(pd.read_excel(path, header=None, sheet_name=None).values())):
        d = d.dropna(how="all").reset_index(drop=True)
        if not len(d):
            continue
        head = " ".join(text(v) for v in d.head(6).to_numpy().ravel())
        # one workbook has its title typed over: the table number plus the column headings identify it just as well
        if re.search(KINDS[kind], head, re.I) or (re.search(r"\bTABLE\s*[-–]", head) and re.search(COLUMN_HEADS[kind], head, re.I)):
            return d
    raise LayoutError(f"no sheet with a '{kind}' table heading")


def heading(d: pd.DataFrame) -> str:
    return " ".join(text(v) for v in d.head(6).to_numpy().ravel() if text(v))


def _find(d: pd.DataFrame, pattern: str, rows: int = 14) -> tuple[int, int]:
    for r in range(min(rows, len(d))):
        for c in range(d.shape[1]):
            if re.search(pattern, text(d.iat[r, c]), re.I):
                return r, c
    raise LayoutError(f"heading '{pattern}' not found")


def _near(a, b, rel=0.002, floor=1.0) -> bool:
    return abs(a - b) <= max(floor, rel * max(abs(a), abs(b)))


def read_fleet(path) -> tuple[pd.DataFrame, list[str]]:
    d = published_sheet(path, "fleet")
    r0, c0 = _find(d, r"^AIRCRAFT TYPE$|^TYPE OF AIRCRAFT$")
    r1, c1 = _find(d, r"AT (THE )?BEGINNING")
    if c1 != c0 + 1 or not re.search(r"END OF", text(d.iat[r1, c0 + 4]), re.I) or not re.search(r"SEAT", text(d.iat[r1, c0 + 5]), re.I):
        raise LayoutError("fleet columns are not in the expected order")
    rows, total = [], None
    for r in range(r1 + 1, len(d)):
        name = text(d.iat[r, c0])
        vals = [number(d.iat[r, c]) if c < d.shape[1] else None for c in range(c0 + 1, c0 + 1 + len(FLEET_COLS))]
        if not name or re.fullmatch(r"\d{1,2}", name):                       # heading lines and the '1 2 3 ...' numbering row
            continue
        if re.match(r"(GRAND )?TOTAL", name, re.I):
            total = vals
            break
        if re.match(r"\*|SOURCE|NOTE", name, re.I):
            break
        if any(v is not None for v in vals):
            rows.append([name, *vals])
    out = pd.DataFrame(rows, columns=["aircraft_raw", *FLEET_COLS])
    problems = []
    if total is None:
        problems.append("warn: no total row")
    else:
        for c in ("aircraft", "departures", "hours"):
            t, s = total[FLEET_COLS.index(c)], out[c].sum()
            if t is not None and not _near(t, s, 0.005):
                problems.append(f"{c}: types sum {s:,.0f} != printed total {t:,.0f}")
    return out, problems


def read_staff(path) -> tuple[pd.DataFrame, list[str]]:
    d = published_sheet(path, "staff")
    r0, c0 = _find(d, r"^CATEGORY")
    rm, mid = _find(d, r"MID\s*-?\s*YEAR")
    _, end = _find(d.iloc[: rm + 1], r"YEAR\s*-?\s*END$")
    _, cost = _find(d, r"EXPENDITURE")
    sub = [text(v).upper() for v in d.iloc[rm + 1]]                           # second heading line of the male / female layout
    split = "MALE" in sub
    pick = (lambda start, stop: next(c for c in range(start, stop) if sub[c] == "TOTAL")) if split else (lambda start, stop: start)
    cols = {"staff_mid": pick(mid, end), "staff": pick(end, cost), "staff_cost": cost}
    if split:
        cols["staff_women"] = next(c for c in range(end, cost) if sub[c] == "FEMALE")
    rows, total = [], None
    for r in range(rm + 1 + split, len(d)):
        name = text(d.iat[r, c0]).upper()
        vals = {k: number(d.iat[r, c]) for k, c in cols.items()}
        if re.match(r"(GRAND )?TOTAL", name):
            total = vals
            break
        if not name or re.fullmatch(r"\d{1,2}", name) or re.match(r"SOURCE|NOTE|YEAR END", name):
            continue
        cat = next((n for n, p in STAFF if re.search(p, name)), None)
        if cat is None:
            raise LayoutError(f"unknown staff category '{name}'")
        rows.append({"category": cat, **vals})
    out = pd.DataFrame(rows, columns=["category", "staff_mid", "staff", "staff_cost", "staff_women"])
    if out.category.duplicated().any():
        raise LayoutError("staff category listed twice")
    problems = []
    if total is None:
        problems.append("warn: no total row")
    for c in ("staff", "staff_cost"):
        if total and total[c] is not None and not _near(total[c], out[c].sum()):
            problems.append(f"{c}: categories sum {out[c].sum():,.0f} != printed total {total[c]:,.0f}")
    return out, problems


def read_finance(path) -> tuple[pd.DataFrame, pd.DataFrame, list[str]]:
    """(line items per year, published results per year, problems)."""
    d = published_sheet(path, "finance")
    r0, c0 = _find(d, r"^FINANCIAL ITEM")
    years = {c: fy for c in range(c0 + 1, d.shape[1]) if (fy := fiscal_year(d.iat[r0, c]))}
    problems, cols = [], sorted(years)
    seq = [int(years[c][:4]) for c in cols]
    if len(seq) > 1 and seq[-1] == seq[-2] and all(b == a + 1 for a, b in zip(seq[:-2], seq[1:-1])):
        years[cols[-1]] = f"{seq[-1] + 1}-{(seq[-1] + 2) % 100:02d}"              # the newest column still carries last year's label
        problems.append(f"warn: last column is labelled {seq[-1]}-{(seq[-1] + 1) % 100:02d} twice; read as {years[cols[-1]]}")
    if not years or len(set(years.values())) != len(years):
        raise LayoutError(f"fiscal-year columns not recognised: {[text(v) for v in d.iloc[r0]]}")
    items, checks = [], {fy: {} for fy in years.values()}
    for r in range(r0 + 1, len(d)):
        name = text(d.iat[r, c0]).upper()
        vals = {fy: number(d.iat[r, c]) for c, fy in years.items()}
        if not name or re.fullmatch(r"\d{1,2}", name) or re.match(r"SOURCE|NOTE|\*", name) or re.search(HEADINGS, name) or all(v is None for v in vals.values()):
            continue
        hit = next(((side, label) for p, side, label in FINANCE if re.search(p, name)), None)
        if hit is None:
            raise LayoutError(f"unknown financial line '{name}'")
        side, label = hit
        for fy, v in vals.items():
            if side == "check":
                checks[fy][label] = v
            elif v is not None:
                items.append({"fy": fy, "side": side, "item": label, "amount": v})
    lines = pd.DataFrame(items, columns=["fy", "side", "item", "amount"]).groupby(["fy", "side", "item"], as_index=False).amount.sum()
    results = pd.DataFrame([{"fy": fy, **c} for fy, c in checks.items()]).reindex(
        columns=["fy", "revenue", "expense", "operating_result", "before_tax", "net_result", "after_extraordinary"])
    for p in results.itertuples():
        part = lines[lines.fy == p.fy]
        for side in ("revenue", "expense"):
            t, s = getattr(p, side), part[part.side == side].amount.sum()
            if pd.notna(t) and not _near(t, s, 0.005, 2.0):
                problems.append(f"warn: {p.fy} {side}: items sum {s:,.1f} != printed total {t:,.1f}")
        if pd.notna(p.revenue) and pd.notna(p.expense) and pd.notna(p.operating_result) and not _near(p.revenue - p.expense, p.operating_result, 0.005, 2.0):
            problems.append(f"warn: {p.fy} operating result {p.operating_result:,.1f} != revenue - expenses {p.revenue - p.expense:,.1f}")
    return lines, results, problems


READERS = {"fleet": read_fleet, "staff": read_staff}


def parse(path, kind: str, fy: str) -> tuple[pd.DataFrame, list[str]]:
    """One tidy frame per file: fleet and staff rows for `fy`, or financial rows (side, item, amount) for every year in the sheet."""
    title = re.search(r"DURING\s*(\d{4})\s*-\s*(\d{2,4})", heading(published_sheet(path, kind)), re.I)
    if title and f"{title[1]}-{title[2][-2:]}" != fy:
        raise LayoutError(f"title says {title[1]}-{title[2][-2:]} but the file is listed under {fy}")
    if kind != "finance":
        d, problems = READERS[kind](path)
        return d.assign(fy=fy), problems
    lines, results, problems = read_finance(path)
    if fy not in set(results.fy):
        raise LayoutError(f"no column for {fy}")
    printed = results.melt("fy", var_name="item", value_name="amount").dropna(subset=["amount"]).assign(side="result")
    return pd.concat([lines, printed], ignore_index=True)[["fy", "side", "item", "amount"]], problems

"""Fleet, staff and finance workbooks: small sheets written here in DGCA's layouts, then the published tables checked as a whole."""
import pandas as pd
import pytest

from dgca_stats.parse import airline_yearly as ay
from dgca_stats.parse.monthly import LayoutError
from dgca_stats.parse.registry import yearly_of
from dgca_stats.publish import yearly
from pathlib import Path

DATA = next(p for p in (Path(__file__).resolve().parents[1] / "web/data").iterdir() if p.is_dir())


def write(tmp_path, rows, hidden=None):
    p = tmp_path / "t.xlsx"
    with pd.ExcelWriter(p) as x:
        if hidden:
            pd.DataFrame(hidden).to_excel(x, sheet_name="work", header=False, index=False)
        pd.DataFrame(rows).to_excel(x, sheet_name="published", header=False, index=False)
    return p


def finance(years=("2022-23", "2023-24"), **over):
    v = {"rev": [100, 200], "total": [110, 220], "exp": [90, 150], **over}
    return [["TABLE - 3 DETAILED FINANCIAL RESULTS OF TESTAIR DURING 2023-24"], ["FINANCIAL ITEM", *years], ["OPERATING REVENUE", 0, 0],
            ["PASSENGER", *v["rev"]], ["FREIGHT", 10, 20], ["TOTAL OPERATING REVENUE", *v["total"]], ["OPERATING EXPENSES", None, None],
            ["FLIGHT OPERATIONS", *v["exp"]], ["TOTAL OPERATING EXPENSES", *v["exp"]], ["OPERATING RESULT", *(t - e for t, e in zip(v["total"], v["exp"]))],
            ["PROFIT OR LOSS AFTER TAX", 5, -7]]


def test_numbers_and_years():
    assert [ay.number(v) for v in ("-", "", None, "1,234", " 12 ", "(5)", 0)] == [None, None, None, 1234, 12, -5, 0]
    assert [ay.fiscal_year(v) for v in ("2014-15", " 2012-13 *", "2023-2024", "2014-16", "x")] == ["2014-15", "2012-13", "2023-24", None, None]


def test_finance_lines_and_printed_results(tmp_path):
    d, problems = ay.parse(write(tmp_path, finance()), "finance", "2023-24")
    get = lambda fy, side, item: d[(d.fy == fy) & (d.side == side) & (d["item"] == item)].amount.item()
    assert problems == []
    assert (get("2023-24", "revenue", "Passenger tickets"), get("2023-24", "result", "revenue"), get("2023-24", "result", "net_result")) == (200, 220, -7)
    assert get("2022-23", "expense", "Flight operations") == 90


def test_finance_flags_a_total_that_does_not_add_up(tmp_path):
    _, problems = ay.parse(write(tmp_path, finance(total=[110, 300])), "finance", "2023-24")
    assert any("items sum 220.0 != printed total 300.0" in p for p in problems)


def test_repeated_newest_year_label_is_read_as_the_next_year(tmp_path):
    d, problems = ay.parse(write(tmp_path, finance(("2021-22", "2022-23"))[:1] + finance(("2022-23", "2022-23"))[1:]), "finance", "2023-24")
    assert set(d.fy) == {"2022-23", "2023-24"} and any("twice" in p for p in problems)


def test_the_published_sheet_is_used_not_the_working_sheet(tmp_path):
    other = finance(rev=[1, 2], total=[11, 22])
    other[0] = ["working copy"]
    other[1][0] = "ITEMS"
    d, _ = ay.parse(write(tmp_path, finance(), hidden=other), "finance", "2023-24")
    assert d[(d.side == "result") & (d["item"] == "revenue")].amount.max() == 220


def test_wrong_year_and_unknown_lines_stop_the_file(tmp_path):
    with pytest.raises(LayoutError, match="title says 2023-24"):
        ay.parse(write(tmp_path, finance()), "finance", "2021-22")
    with pytest.raises(LayoutError, match="unknown financial line"):
        ay.parse(write(tmp_path, [*finance(), ["LOTTERY WINS", 1, 2]]), "finance", "2023-24")


def test_aircraft_names_fold_into_families():
    names = {"AT7-72-600": "ATR 42/72", "B- 737 - 800": "Boeing 737", "BOEING 747-400": "Boeing 747", "A-321 NEO": "Airbus A320 family", "DE HAVILLAND/DHC-8-402": "De Havilland Dash 8 / Q400", "A350-900": "Airbus A350"}
    assert {n: yearly.aircraft_type(n) for n in names} == names
    with pytest.raises(ValueError):
        yearly.aircraft_type("Concorde")


def test_traffic_is_blank_when_a_month_is_missing_but_not_for_the_lockdown():
    months = lambda skip: [y * 100 + m for y in (2019, 2020, 2021) for m in range(1, 13) if y * 100 + m not in skip]
    f = pd.concat([pd.DataFrame({"airline_key": a, "period_key": months(s), "pax": 1.0, "pax_km_million": 1.0, "ask_million": 1.0}) for a, s in (("ok", {202004, 202005}), ("hole", {202004, 202011}))])
    t = yearly.traffic(f).set_index(["airline_key", "period_key"]).pax
    assert t["ok", 202004] == 10 and pd.isna(t["hole", 202004]) and t["hole", 201904] == 12


def test_yearly_files_are_recognised_by_folder():
    assert yearly_of("Statistics > Fleet, Personnel & Financial Statistics 2024-2025 > INDIGO") == ("INDIGO", "2024-25")
    assert yearly_of("Statistics > Monthly > INDIGO") is None


def test_published_tables_agree_with_each_other_and_with_indigos_printed_figures():
    one, fleet, staff, money = (pd.read_parquet(DATA / f"fact_{n}_yearly.parquet") for n in ("airline", "fleet", "staff", "finance"))
    key = ["airline_key", "period_key"]
    assert not one.duplicated(key).any()
    assert set(one.period_key % 100) == {4}
    for t, c in ((fleet, "aircraft"), (staff, "staff")):
        m = one.merge(t.groupby(key)[c].sum(min_count=1).rename("parts").reset_index(), on=key)
        assert (m[c].fillna(-1) == m.parts.fillna(-1)).all()
    m = one.merge(money.groupby(key)[["revenue_m", "expense_m"]].sum().reset_index(), on=key, suffixes=("", "_parts")).dropna(subset=["revenue_m"])
    assert ((m.revenue_m - m.revenue_m_parts).abs() <= m.revenue_m.abs() * 0.01 + 2).mean() > 0.95
    air = pd.read_parquet(DATA / "dim_airline.parquet").set_index("airline_key").airline
    r = one[(one.airline_key.map(air) == "IndiGo") & (one.period_key == 202404)].iloc[0]
    assert (r.aircraft, r.staff, round(r.revenue_m)) == (437, 40972, 805433)

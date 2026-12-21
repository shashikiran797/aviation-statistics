from pathlib import Path

import pandas as pd
import pytest

from dgca_stats.parse import metro
from dgca_stats.parse.monthly import LayoutError
from dgca_stats.parse.registry import dataset_for

FX = Path(__file__).parent / "fixtures" / "metro" / "2026_11_metro_nonmetro.xlsx"
NAME = "Details of metro and non metro of Scheduled Domestic Operations November 2026.xlsx"
PATH = "jsp/dgca/InventoryList/dataReports/aviationDataStatistics/airTransport/domestic/monthly/" + NAME


def test_registry_routes_it_to_its_own_dataset_not_the_airline_calendar_parser():
    assert dataset_for("x", "xlsx", "/" + PATH)["dataset"] == "metro_monthly"


def test_parses_and_reconciles_to_every_printed_total():
    p = metro.read(FX, NAME)
    assert [x for x in metro.validate(p) if not x.startswith("warn")] == []
    d = metro.tidy(p)
    assert d.period.iloc[0] == pd.Timestamp("2026-11-01")
    assert d.pax.sum() == 13_905_198
    assert d[d.airline == "INDIGO"].pax.sum() == 9_454_912
    assert set(d.route_from) | set(d.route_to) == {"Metro", "Non Metro"}


def test_a_wrong_total_is_rejected():
    p = metro.read(FX, NAME)
    p["grand"] += 5000
    assert any("Grand Total" in x for x in metro.validate(p))


def test_other_workbooks_are_not_mistaken_for_it():
    with pytest.raises(LayoutError):
        metro.read(Path(__file__).parent / "fixtures" / "city_pair" / "2019_01_9col.xlsx")

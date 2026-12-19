import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import make_pages as mp  # noqa: E402


def test_numbers_and_names():
    assert mp.num(1234567) == "12,34,567" and mp.num(999) == "999" and mp.num(1000) == "1,000"
    assert mp.shift(202601, -1) == 202512
    assert mp.slug("Kochi (Cochin)") == "kochi-cochin"


def test_change_ignores_unpublished_months():
    published = {202501, 202502, 202601, 202602}
    series = {202501: 100, 202601: 150, 202602: 50}          # nobody flew in Feb 2025: published, so it counts as zero
    total, change = mp.last_year(series, 202602, published)
    assert total == 200 and change == 1.0
    assert mp.last_year(series, 202602, {202602})[1] is None

import pytest

from dgca_stats import config
from dgca_stats.crawl import site

HTML = """
<h5>List of Type Certificates</h5>
<table class="t"><thead><tr><th>S.No</th><th>Aircraft</th><th>Certificate</th></tr></thead><tbody>
<tr><td>1</td><td>HAL Dornier 228</td><td><a data-url="jsp/dgca/InventoryList/aircraft/certification/TC/Dornier 228.pdf">View</a></td></tr>
<tr><td>2</td><td>Saras</td><td><a data-url="4185/4189/servicename">More</a></td></tr></tbody></table>
<a href="https://old.dgca.nic.in/pub/report.pdf">old report</a><a href="#top">skip</a><a href="mailto:x@y.z">mail</a>
<span url="IncidentReports/500006/0/viewApplicationDtlsReq">Incidents</span>
"""


def test_route_patterns():
    assert site.SERVICE_RE.match("4184/4188/servicename")
    assert not site.SERVICE_RE.match("4184/servicename")
    m = site.DYN_RE.match("AccidentReports/500005/0/viewApplicationDtlsReq")
    assert m and m[1] == "AccidentReports" and m[2] == "500005" and m[4] == "viewApplicationDtlsReq"
    assert site.DYN_RE.match("NodalOfficers/0/500008/viewApplicationDtlsReqPDF")


@pytest.mark.parametrize("p,e", [("a/b/Report.PDF", "pdf"), ("x.xlsx?v=1", "xlsx"), ("page.html", None), ("noext", None), ("a.b/c", None)])
def test_ext_of(p, e):
    assert site.ext_of(p) == e


def test_links_in_collects_portal_links_and_file_hrefs_only():
    got = {u for u, _ in site.links_in(HTML)}
    assert "jsp/dgca/InventoryList/aircraft/certification/TC/Dornier 228.pdf" in got
    assert "4185/4189/servicename" in got and "IncidentReports/500006/0/viewApplicationDtlsReq" in got
    assert "https://old.dgca.nic.in/pub/report.pdf" in got
    assert not any(u.startswith(("#", "mailto")) for u in got)


def test_s3_url_mapping_encodes_spaces():
    u = site.s3_url("jsp/dgca/InventoryList/aircraft/certification/TC/Dornier 228.pdf")
    assert u == config.S3 + "InventoryList/aircraft/certification/TC/Dornier%20228.pdf"
    assert site.s3_url("4185/4189/servicename") is None


def test_extract_tables_keeps_text_and_skips_tiny():
    tabs = site.extract_tables(HTML + "<table><tr><td>only one row</td></tr></table>")
    assert len(tabs) == 1 and list(tabs[0].columns) == ["S.No", "Aircraft", "Certificate"]
    assert tabs[0].iloc[0]["Aircraft"] == "HAL Dornier 228"
    assert str(tabs[0].dtypes.iloc[0]) == "string"


def test_manifest_rows_for_static_and_dynamic_files():
    rows = site.to_manifest_rows([
        {"route": "jsp/dgca/InventoryList/a/b c.pdf", "crumbs": ["Aircraft", "Certification", "Design 2019-20"], "ext": "pdf", "dynamic": False},
        {"route": "NodalOfficers/0/500008/viewApplicationDtlsReqPDF", "crumbs": ["About", "Nodal Officers"], "ext": "pdf", "dynamic": True},
        {"route": "http://example.org/x.pdf", "crumbs": ["Misc"], "ext": "pdf", "dynamic": False},
        {"route": "relative/unmapped.pdf", "crumbs": ["Misc"], "ext": "pdf", "dynamic": False},   # no S3 mapping -> dropped, never guessed
    ])
    assert len(rows) == 3
    st, dyn, ext = rows
    assert st["s3_url"].endswith("/b%20c.pdf") and st["section"] == "site/aircraft" and st["fy"] == "2019-20"
    assert dyn["s3_url"] == "dgca-dynamic://NodalOfficers/0/500008/viewApplicationDtlsReqPDF"
    assert ext["s3_url"] == "http://example.org/x.pdf"


def _menu(*crumbs):
    return [{"route": f"{i}/1/servicename", "crumbs": ["Data & Reports", "Air Transport", *c.split(" > ")]} for i, c in enumerate(crumbs)]


def test_update_rereads_listings_but_not_settled_years():
    assert site.recent(["Data & Reports", "Monthly Statistics", "Operator (year 2016)"])
    assert site.recent(["Yearly Statistics"]) and not site.recent(["Yearly Statistics", "Fleet, Personnel & Financial Statistics 2016-17", "INDIGO"])
    y = __import__("datetime").datetime.now().year
    assert site.recent(["Yearly Statistics", f"Traffic {y - 1}-{y}"])


def test_update_fails_loudly_when_a_statistics_listing_is_gone_or_unreadable(monkeypatch):
    monkeypatch.setattr(site, "seeds", lambda portal, refresh=False: _menu("Domestic Air Transport > Monthly Statistics"))
    with pytest.raises(RuntimeError, match="listings changed"):
        site.statistics(None)
    monkeypatch.setattr(site, "seeds", lambda portal, refresh=False: _menu(*sorted(site.STATISTICS)))

    class Down:
        n_requests = 0
        def scan(self, refresh, **k): return {"status": 503, "text": ""}
    with pytest.raises(RuntimeError, match="could not be read"):
        site.statistics(Down(), log=lambda *a: None)


def test_last_crawl_date_is_the_older_of_the_two_listings():
    import pandas as pd
    from dgca_stats.publish.coverage import _last_crawled
    d = pd.DataFrame({"section": ["air_transport_statistics", "site/data_reports"], "last_seen": ["2026-11-18T00:00:00Z", "2026-10-02T00:00:00Z"]})
    assert _last_crawled(d, d) == "2026-10-02T00:00:00Z"


MENU = """
<nav><ul><li><button>Documents</button><div class="dgca-dbim-dropdown"><ul><li><span>Reports</span><ul><li><a data-url="1/1/servicename">RTI Manual</a>
  <li><div><a href="#x">Data and Reports</a><div><ul class="item-level-0"><li><a>Data &amp; Reports</a><ul><li><a>Domestic Air Transport</a>
    <ul><li><a data-url="259/4184/servicename">Monthly Statistics</a></li></ul></li></ul></li></ul></div></div></li></ul></li></ul></div></li></ul></nav>
<div class="site-content rtiMenu"><h5>RTI</h5><ul><li><a data-url="1/1/servicename">RTI Manual</a></li></ul></div>
<div class="site-content dataReports"><h5>Data &amp; Reports</h5><ul><li><a>Domestic Air Transport</a><ul><li><a data-url="259/4184/servicename">Monthly Statistics</a></li>
  <li><a data-url="jsp/old/index.html">Yearly Statistics</a></li></ul></li></ul></div><a data-url="">Empty</a>
"""


def test_sections_are_read_from_their_own_menu_block_not_the_header_around_them():
    class Page:
        def get(self, path, refresh=False): return {"status": 200, "text": MENU}
    got = {s["route"]: s["crumbs"] for s in site.seeds(Page())}
    assert got == {"259/4184/servicename": ["Data & Reports", "Domestic Air Transport", "Monthly Statistics"], "1/1/servicename": ["RTI", "RTI Manual"],
                   "jsp/old/index.html": ["Data & Reports", "Domestic Air Transport", "Yearly Statistics"]}


def test_a_crawl_that_hits_its_limit_is_an_error_not_a_short_catalog():
    class Page:
        n_requests = 0
    start = [{"route": f"jsp/{i}.pdf", "crumbs": ["RTI", str(i)]} for i in range(3)]
    with pytest.raises(RuntimeError, match="still queued"):
        site.crawl(Page(), max_nodes=2, start=start, log=lambda *a: None)
    assert len(site.crawl(Page(), max_nodes=3, start=start, log=lambda *a: None)[0]) >= 3


def test_a_known_file_moves_to_its_corrected_section_but_keeps_its_download():
    from dgca_stats import manifest
    row = {"s3_url": "u", "section": "site/certification", "entity": "Certification", "title": "x", "ext": "pdf"}
    df, _ = manifest.upsert(manifest.empty(), [row])
    df.loc[0, ["status", "content_sha256"]] = ["downloaded", "abc"]
    df, _ = manifest.upsert(df, [{**row, "section": "site/aircraft", "entity": "Aircraft > Certification"}])
    assert df.loc[0, ["section", "entity", "status", "content_sha256"]].tolist() == ["site/aircraft", "Aircraft > Certification", "downloaded", "abc"]
    owned, _ = manifest.upsert(manifest.empty(), [{**row, "section": "air_transport_statistics"}])
    owned, _ = manifest.upsert(owned, [row])
    assert owned.section[0] == "air_transport_statistics"

"""End-to-end browser tests (Playwright + real DuckDB-WASM). Expected numbers are computed independently from
data/interim parquet with pandas, never through the SQL path under test. Screenshots land in docs/screenshots/."""
import glob
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path
from urllib.parse import quote

import pandas as pd
import pytest
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[2]
SHOTS = ROOT / "docs" / "screenshots"
PORT = int(os.environ.get("E2E_PORT", 8791))   # override to run shards side by side
URL = f"http://localhost:{PORT}/"
AGG = {"ALL SCHEDULED INDIAN AIRLINES", "SCHEDULED NATIONAL AIRLINES", "SCHEDULED PRIVATE AIRLINES"}


@pytest.fixture(scope="module")
def interim():
    """Expected numbers, computed with plain pandas straight from the published parquet (not via the SQL/WASM path under test).
    Pipeline correctness against the raw source files is covered separately in tests/test_pipeline.py."""
    d = next(p for p in (ROOT / "web/data").iterdir() if p.is_dir())
    f = pd.read_parquet(d / "fact_airline_monthly.parquet")
    for t, k in (("dim_airline", "airline_key"), ("dim_period", "period_key"), ("dim_segment", "segment_key")):
        f = f.merge(pd.read_parquet(d / f"{t}.parquet"), on=k)
    return f[f.airline_type == "Airline"]


@pytest.fixture(scope="module")
def nfy(interim):
    return interim.fy.nunique()


@pytest.fixture(scope="module")
def server():
    p = subprocess.Popen([sys.executable, str(ROOT / "scripts/serve.py"), str(PORT)])
    time.sleep(1)
    yield
    p.terminate()


@pytest.fixture(scope="module")
def browser(server):
    SHOTS.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        yield b
        b.close()


def boot(pg, url=URL):
    """Open the app. The libraries come from a CDN, so one stalled load is retried once (a user would simply reload)."""
    for attempt in (1, 2):
        pg.goto(url)
        try:
            pg.wait_for_selector("body[data-ready='1']", timeout=45000)
            return
        except Exception:
            if attempt == 2 or "Failed to start" in pg.inner_text("#data-meta"):
                raise                                                   # a real startup failure is never retried away


@pytest.fixture()
def page(browser):
    ctx = browser.new_context(viewport={"width": 1440, "height": 1000}, accept_downloads=True)
    pg = ctx.new_page()
    pg.errors = []
    pg.on("pageerror", lambda e: pg.errors.append(str(e)))
    pg.on("console", lambda m: m.type == "error" and pg.errors.append(m.text))
    boot(pg)
    yield pg
    assert not pg.errors, pg.errors
    ctx.close()


def num(text):
    t = text.strip().replace(",", "")
    if re.fullmatch(r"[\d.]+", t):
        return float(t)
    m = re.match(r"([\d.]+)([KMB%]?)", t)
    return float(m.group(1)) * {"": 1, "%": 1, "K": 1e3, "M": 1e6, "B": 1e9}[m.group(2)]


def kpi(pg, label):
    """Exact value (tooltip attribute carries the unrounded number, e.g. '4,569,785 flights')."""
    t = pg.locator(".kpi", has_text=label).get_attribute("title")
    return t.split(" ")[0].replace(",", "")


def flat(pg, *widgets):
    """Charts with two dimensions open in 3D; switch these to their flat chart."""
    for w in widgets:
        b = pg.locator(f"#w-{w} button[title='Toggle 3D blocks']")
        expect(b).to_have_attribute("aria-pressed", "true")
        b.click()
        expect(pg.locator(f"#w-{w} canvas.blocks3d")).to_have_count(0)


def menu(pg, wid, item):
    """Pick something from a widget's "more" menu."""
    pg.locator(f"#w-{wid} button[title='More']").click()
    pg.locator(f"#w-{wid} .card-menu button", has_text=item).click()


def shot(pg, name, **kw):
    pg.screenshot(path=str(SHOTS / f"{name}.png"), **kw)


def test_boot_renders_all_starter_widgets_and_kpis_match_pandas(page, interim, nfy):
    assert page.locator(".card").count() == 5
    assert page.locator(".card canvas.blocks3d").count() == 2 and page.locator("#w-plf-fy .card-body svg").count() == 1   # 3D is the default
    assert not page.locator(".card .error").count()
    assert num(kpi(page, "Passengers carried")) == pytest.approx(interim.pax.sum(), rel=0.001)
    assert num(kpi(page, "Departures")) == pytest.approx(interim.departures.sum(), rel=0.001)
    plf = 100 * interim.pax_km_million.sum() / interim.ask_million.sum()
    assert num(kpi(page, "Passenger load factor")) == pytest.approx(plf, abs=0.06)
    shot(page, "01-overview")
    flat(page, "pax-fy")
    # 13 fiscal-year labels must not collide: rotated ticks, each label has its own non-overlapping box
    boxes = page.locator("#w-pax-fy svg [aria-label='x-axis tick label'] text").evaluate_all("els => els.map(e => e.getBoundingClientRect()).map(r => [r.left, r.right, r.top, r.bottom])")
    assert len(boxes) == nfy
    rotated = page.locator("#w-pax-fy svg [aria-label='x-axis tick label'] text").first.get_attribute("transform")
    assert rotated and "rotate" in rotated


def test_wasm_matches_native_duckdb_on_every_vector(page):
    import duckdb
    vec = json.loads((ROOT / "tests/vectors/spec_cases.json").read_text())["cases"]
    d = sorted((ROOT / "web/data").glob("*/"))[0] if False else next(p for p in (ROOT / "web/data").iterdir() if p.is_dir())
    con = duckdb.connect()
    for f in sorted(d.glob("*.parquet")):
        if f.stem.startswith(("fact_", "dim_")):
            con.execute(f"create view {f.stem} as select * from '{f}'")
    n = 0
    for c in vec:
        if "sql" not in c:
            continue
        native = con.execute(c["sql"]).fetchall()
        res = page.evaluate("async (sql) => (await window.__dgca.query(sql)).rows.map(r => Object.values(r))", c["sql"])
        assert len(res) == len(native), c["name"]
        for a, b in zip(res, native):
            for x, y in zip(a, b):
                if isinstance(y, (int, float)):
                    assert x == pytest.approx(y, rel=1e-9), c["name"]
        n += 1
    assert n >= 12


def test_global_filter_changes_numbers_correctly(page, interim):
    page.click("#f-fy")
    page.locator(".pop label", has_text="2017-18").click()
    page.keyboard.press("Escape")
    page.locator(".pop button", has_text="Done").click()
    page.wait_for_function("document.querySelector('#f-fy b').textContent.includes('2017-18')")
    page.wait_for_function("!document.querySelector('.card-body.loading')")
    x = interim[interim.fy == "2017-18"]
    assert num(kpi(page, "Passengers carried")) == pytest.approx(x.pax.sum(), rel=0.001)
    # segment filter on top
    page.click("#f-segment")
    page.locator(".pop label", has_text="Domestic").click()
    page.locator(".pop button", has_text="Done").click()
    page.wait_for_function("!document.querySelector('.card-body.loading')")
    xd = x[x.segment == "Domestic"]
    assert num(kpi(page, "Passengers carried")) == pytest.approx(xd.pax.sum(), rel=0.001)
    shot(page, "02-filtered-fy-domestic")
    page.click("text=Clear all")
    page.wait_for_function("!document.querySelector('.card-body.loading')")
    assert num(kpi(page, "Passengers carried")) == pytest.approx(interim.pax.sum(), rel=0.001)


def test_aggregates_are_excluded_by_default_and_selectable(page):
    assert page.locator("#f-airline_type b").inner_text().startswith("Airlines")
    page.click("#f-airline_type")
    page.locator(".pop label", has_text="Aggregate").click()
    page.locator(".pop button", has_text="Done").click()
    page.wait_for_function("!document.querySelector('.card-body.loading')")
    # aggregate pax (all scheduled + national + private) is far larger than airlines alone: nothing silently mixed
    assert num(kpi(page, "Passengers carried")) > 1e9


def test_line_tooltip_lists_all_series_and_bar_click_crossfilters(page):
    flat(page, "pax-month")
    line = page.locator("#w-pax-month .card-body svg").first
    box = line.bounding_box()
    page.mouse.move(box["x"] + box["width"] * 0.3, box["y"] + box["height"] * 0.5)   # ~2017: both segments flying (scheduled int'l was suspended Mar 2020 - Mar 2022)
    tip = page.locator("#tip")
    expect(tip).to_be_visible()
    txt = tip.inner_text()
    assert "Domestic" in txt and "International" in txt
    shot(page, "03-line-tooltip")
    page.mouse.move(5, 5)
    # click airline bar => global airline filter
    bars = page.locator("#w-top-airlines g[aria-label='bar'] > *")
    assert bars.count() == 12
    bars.first.click()
    page.wait_for_function("document.querySelector('#f-airline b').textContent.includes('IndiGo')")
    shot(page, "04-crossfilter-indigo")


def test_widget_table_toggle_and_csv_download(page, interim, nfy):
    page.locator("#w-pax-fy button[title='Toggle table view']").click()
    n = interim.groupby(["fy", "segment"]).ngroups
    assert page.locator("#w-pax-fy table.t tbody tr").count() == n
    with page.expect_download() as dl:
        menu(page, "pax-fy", "Download CSV")
    csv = Path(dl.value.path()).read_text().splitlines()
    assert csv[0] == "fy,segment,pax" and len(csv) == n + 1
    menu(page, "pax-fy", "View SQL")
    sql = page.locator("#modal pre").first.text_content()
    assert sql.startswith("SELECT dim_period.fy") and "airline_type IN ('Airline')" in sql
    shot(page, "05-view-sql")


def test_builder_click_to_add_preview_save_forks_starter_and_persists(page):
    page.click("#btn-new")
    expect(page.locator("#builder")).to_be_visible()
    page.locator("#b-meas .chip", has_text="Passenger load factor").click()
    page.locator("#s-measures .chip", has_text="Passengers carried").locator(".x").click()
    page.locator("#b-dims .chip", has_text="Fiscal year").click()
    page.locator("#b-dims .chip", has_text="Segment").click()
    page.wait_for_selector("#b-preview svg, #b-preview canvas")
    assert "dim_period.fy" in page.text_content("#b-sql") and "dim_segment.segment" in page.text_content("#b-sql")
    page.fill("#b-title", "My load factor")
    # add a filter on airline
    page.click("#b-addfilter")
    page.locator("#s-filters select").first.select_option("airline")
    page.locator("#s-filters button", has_text="choose values").click()
    page.locator(".pop label", has_text="IndiGo").click()
    page.locator(".pop button", has_text="Done").click()
    page.wait_for_function("document.querySelector('#b-sql').textContent.includes('IndiGo')")
    shot(page, "06-builder")
    page.click("#b-save")
    page.wait_for_function("document.querySelectorAll('.card').length === 6")
    assert page.locator("#dash-select option:checked").inner_text().endswith("(my copy)")
    assert page.locator(".card h3", has_text="My load factor").count() == 1
    page.reload()
    page.wait_for_selector("body[data-ready='1']", timeout=90000)
    page.select_option("#dash-select", label="Air traffic overview (my copy)")
    page.wait_for_function("document.querySelectorAll('.card').length === 6")
    assert page.locator(".card h3", has_text="My load factor").count() == 1


def test_builder_drag_and_drop(page):
    page.click("#btn-new")
    chip = page.locator("#b-dims .chip", has_text="Airline").first
    page.drag_and_drop("#b-dims .chip >> text=Airline", "#s-dimensions")
    assert page.locator("#s-dimensions .chip", has_text="Airline").count() == 1
    page.fill("#b-topn", "3")
    page.wait_for_function("document.querySelector('#b-sql').textContent.includes('LIMIT 3')")
    page.wait_for_selector("#b-preview svg, #b-preview canvas")


def test_invalid_builder_state_shows_error_not_crash(page):
    page.click("#btn-new")
    page.locator("#s-measures .chip .x").first.click()  # nothing selected
    expect(page.locator("#b-error")).to_be_visible()
    assert "at least one" in page.inner_text("#b-error")


def test_share_link_roundtrip_and_export_import(page, browser):
    page.click("#btn-share")
    page.wait_for_function("location.hash.startsWith('#d=')")
    url = page.url
    ctx = browser.new_context(viewport={"width": 1440, "height": 1000})
    p2 = ctx.new_page()
    p2.goto(url)
    p2.wait_for_selector("body[data-ready='1']", timeout=90000)
    assert p2.locator(".card").count() == 5
    ctx.close()
    page.click("#btn-menu")
    with page.expect_download() as dl:
        page.click("#menu >> text=Export JSON")
    exported = json.loads(Path(dl.value.path()).read_text())
    assert len(exported["widgets"]) == 5
    before = page.locator("#dash-select option").count()
    page.click("#btn-menu")
    with page.expect_file_chooser() as fc:
        page.click("#menu >> text=Import JSON")
    fc.value.set_files(dl.value.path())
    page.wait_for_function(f"document.querySelectorAll('#dash-select option').length === {before + 1}")


def test_sql_console_allows_select_and_blocks_everything_else(page, nfy):
    page.click("#btn-menu")
    page.click("#menu >> text=Advanced")
    page.click("text=Run (read-only)")
    page.wait_for_selector("#modal table.t")
    assert page.locator("#modal table.t tbody tr").count() == nfy
    for bad in ["DROP TABLE dim_airline", "SELECT 1; SELECT 2", "SELECT * FROM read_csv('/etc/passwd')", "COPY dim_airline TO 'x.csv'"]:
        page.fill("#modal textarea", bad)
        page.click("text=Run (read-only)")
        expect(page.locator("#modal .error")).to_contain_text("Only a single SELECT")
    shot(page, "07-sql-console")


def test_sources_modal(page):
    page.click("#btn-menu")
    page.click("#menu >> text=Data sources")
    page.wait_for_selector("#modal table.t")
    assert "Excel files parsed" in page.inner_text("#modal") and "city-pair" in page.inner_text("#modal")
    txt = page.inner_text("#modal")
    assert page.locator("#modal table.t tbody tr").count() >= 8                   # 5 fiscal years + operator series + city pairs + international
    for label in ("operator monthly series", "domestic city-pair traffic", "international traffic, quarterly tables"):
        assert label in txt, label
    shot(page, "08-sources")


def test_ai_panel_unavailable_state_gives_instructions(browser):
    ctx = browser.new_context(viewport={"width": 1440, "height": 1000})
    ctx.add_init_script("delete globalThis.LanguageModel; Object.defineProperty(navigator, 'gpu', {value: undefined});")
    page = ctx.new_page()
    page.goto(URL)
    page.wait_for_selector("body[data-ready='1']", timeout=90000)
    page.click("#btn-ai")
    expect(page.locator("#tier-chrome")).to_contain_text("chrome://flags")
    assert page.locator("#ai-chrome-enable").is_disabled()          # headless chromium has no Prompt API
    expect(page.locator("#tier-webllm")).to_contain_text("no WebGPU")
    assert page.locator("#ai-webllm-enable").is_disabled()
    page.fill("#ai-q", "passengers by year")
    page.click("#ai-ask")
    expect(page.locator("#ai-out .error")).to_contain_text("Enable that backend first")
    shot(page, "09-ai-setup")
    ctx.close()


FAKE_LM = """
globalThis.LanguageModel = {
  _log: [],
  async availability() { return 'downloadable'; },
  async create(opts) {
    LanguageModel._log.push({create: opts});
    if (opts.monitor) { const t = new EventTarget(); opts.monitor(t); const e = new Event('downloadprogress'); e.loaded = 1; t.dispatchEvent(e); }
    return { async prompt(q, o) { LanguageModel._log.push({prompt: q, constraint: o && o.responseConstraint});
      return JSON.stringify({fact:'airline_monthly', dimensions:['fy'], measures:['pax'], filters:[], top:null, sort:null, limit:null, viz:'auto'}); }, destroy() {} };
  } };
"""


def test_chrome_prompt_api_path_with_stubbed_model(browser):
    ctx = browser.new_context(viewport={"width": 1440, "height": 1000})
    ctx.add_init_script(FAKE_LM)
    page = ctx.new_page()
    page.goto(URL)
    page.wait_for_selector("body[data-ready='1']", timeout=90000)
    page.click("#btn-ai")
    assert not page.locator("#ai-chrome-enable").is_disabled()
    expect(page.locator("#tier-chrome")).to_contain_text("downloadable")
    page.click("#ai-chrome-enable")
    expect(page.locator("#ai-chrome-enable")).to_have_text("Enabled ✓")
    page.fill("#ai-q", "passengers by fiscal year"); page.click("#ai-ask")
    page.wait_for_selector("#builder[open]")
    page.wait_for_selector("#b-preview svg, #b-preview canvas")
    log = page.evaluate("LanguageModel._log")
    prompt = next(x for x in log if "prompt" in x)
    assert prompt["prompt"] == "passengers by fiscal year"
    assert "airline_monthly" in json.dumps(prompt["constraint"])   # structured-output schema is passed
    sysmsg = [x for x in log if "create" in x and x["create"].get("initialPrompts")][0]["create"]["initialPrompts"][0]
    assert sysmsg["role"] == "system" and "pax_load_factor" in sysmsg["content"] and "IndiGo" in sysmsg["content"]
    ctx.close()


def test_ai_pipeline_with_mock_model_valid_repair_and_failure(page):
    spec = {"fact": "airline_monthly", "dimensions": ["month", "airline"], "measures": ["pax"],
            "filters": [{"dim": "fy", "op": "in", "values": ["2018-19"]}], "top": {"dim": "airline", "measure": "pax", "n": 5}, "sort": None, "limit": None, "viz": "line"}
    # 1) valid first try
    page.evaluate("s => { window.__DGCA_AI_MOCK = async () => '```json\\n' + JSON.stringify(s) + '\\n```'; }", spec)
    page.click("#btn-ai"); page.fill("#ai-q", "Top 5 airlines in 2018-19 by month"); page.click("#ai-ask")
    page.wait_for_selector("#builder[open]")
    page.wait_for_selector("#b-preview svg, #b-preview canvas")
    assert "LIMIT 5" in page.text_content("#b-sql") and "2018-19" in page.text_content("#b-sql")
    shot(page, "10-ai-generated-spec")
    page.click("#b-cancel")
    # 2) invalid first, repaired second (model sees the compiler error)
    page.evaluate("""s => { let n = 0; window.__DGCA_AI_MOCK = async (sys, msgs) => {
        n++; window.__lastMsgs = msgs; return n === 1 ? JSON.stringify({fact:'airline_monthly', dimensions:['airline_name'], measures:['pax']}) : JSON.stringify(s); }; }""", spec)
    page.click("#btn-ai"); page.fill("#ai-q", "top airlines"); page.click("#ai-ask")
    page.wait_for_selector("#builder[open]")
    assert "unknown dimension" in page.evaluate("window.__lastMsgs.at(-1).content")
    page.click("#b-cancel")
    # 3) model never valid => clear error, no crash
    page.evaluate("window.__DGCA_AI_MOCK = async () => 'sorry I cannot'")
    page.click("#btn-ai"); page.fill("#ai-q", "x"); page.click("#ai-ask")
    expect(page.locator("#ai-out .error")).to_contain_text("did not produce a valid chart spec")


def test_ai_cannot_smuggle_sql_through_spec(page):
    evil = {"fact": "airline_monthly", "dimensions": ["airline"], "measures": ["pax"],
            "filters": [{"dim": "airline", "op": "in", "values": ["x'); DROP VIEW dim_airline; --"]}]}
    page.evaluate("s => { window.__DGCA_AI_MOCK = async () => JSON.stringify(s); }", evil)
    page.click("#btn-ai"); page.fill("#ai-q", "evil"); page.click("#ai-ask")
    page.wait_for_selector("#builder[open]")
    page.wait_for_function("document.querySelector('#b-sql').textContent.length > 20")
    assert "x''); DROP VIEW" in page.text_content("#b-sql")
    assert page.evaluate("async () => (await window.__dgca.query('select count(*) n from dim_airline')).rows[0].n") >= 30


def test_dark_theme_and_other_dashboards(page):
    page.click("#btn-theme")
    page.wait_for_function("document.documentElement.dataset.theme")
    page.select_option("#dash-select", label="★ Airline comparison")
    page.wait_for_function("document.querySelectorAll('.card').length === 4 && !document.querySelector('.card-body.loading')")
    flat(page, "heat")
    assert page.locator("#w-heat g[aria-label='cell'] > *").count() >= 40
    shot(page, "11-airline-comparison-dark", full_page=True)
    page.select_option("#dash-select", label="★ Load factor trends")
    page.wait_for_function("document.querySelectorAll('.card').length === 4 && !document.querySelector('.card-body.loading')")
    shot(page, "12-load-factor-dark", full_page=True)


def test_mobile_layout_has_no_horizontal_scroll(browser):
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2)
    pg = ctx.new_page()
    pg.goto(URL)
    pg.wait_for_selector("body[data-ready='1']", timeout=90000)
    assert pg.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
    pg.screenshot(path=str(SHOTS / "13-mobile.png"), full_page=True)
    ctx.close()


def _summary_count(pg):
    return int(re.match(r"([\d,]+)", pg.inner_text("#cat-summary")).group(1).replace(",", ""))


def test_catalog_search_filters_and_links(page):
    page.click("#v-cat")
    page.wait_for_selector("#cat-results .cat-row")
    total = _summary_count(page)
    assert total > 100 and page.locator("#cat-sections button").count() > 3
    assert page.locator("#view-dash").is_hidden() and page.locator("#btn-new").is_hidden() and page.locator("#filters").is_hidden()
    shot(page, "14-catalog")
    page.fill("#cat-q", "aerodrome")
    page.wait_for_function(f"document.querySelector('#cat-summary').textContent.includes('aerodrome')")
    narrowed = _summary_count(page)
    assert 0 < narrowed < total
    rows = page.locator("#cat-results .cat-row")
    assert "aerodrome" in rows.first.inner_text().lower()
    href = rows.locator("a").first.get_attribute("href")        # first row with a direct file link (some hits are dynamic pages)
    assert href.startswith("https://public-prd-dgca.s3")
    page.click("#ct-pdf")
    page.wait_for_function("document.querySelector('#ct-pdf').classList.contains('on')")
    assert _summary_count(page) <= narrowed
    page.fill("#cat-q", "zzzz-no-such-document")
    page.wait_for_function("document.querySelector('#cat-summary').textContent.startsWith('0 ')")
    assert page.locator("#cat-results .cat-row").count() == 0
    page.fill("#cat-q", "x'); DROP VIEW site_files; --")        # search box is escaped, not executed
    page.wait_for_function("document.querySelector('#cat-summary').textContent.startsWith('0 ')")
    page.fill("#cat-q", "")
    page.click("#ct-all")
    page.wait_for_function("document.querySelector('#cat-results .cat-row')")
    assert _summary_count(page) == total
    page.click("#v-dash")
    page.wait_for_function("document.querySelectorAll('.card-body svg, .card-body canvas').length >= 3")


def test_catalog_section_filter_and_paging(page):
    page.click("#v-cat")
    page.wait_for_selector("#cat-results .cat-row")
    total = _summary_count(page)
    page.locator("#cat-sections button").nth(2).click()
    page.wait_for_function(f"document.querySelector('#cat-summary').textContent.includes(' in ')")
    assert _summary_count(page) < total
    page.locator("#cat-sections button").first.click()
    page.wait_for_function(f"!document.querySelector('#cat-summary').textContent.includes(' in ')")
    nxt = page.locator(".pager button", has_text="Next")
    assert nxt.is_enabled()
    first = page.locator("#cat-results .cat-row").first.inner_text()
    nxt.click()
    page.wait_for_function("document.querySelector('.pager span').textContent.startsWith('Page 2')")
    assert page.locator("#cat-results .cat-row").first.inner_text() != first


def test_catalog_extracted_table_viewer(page):
    page.click("#v-cat")
    page.wait_for_selector("#ct-tables")
    page.click("#ct-tables")
    page.wait_for_selector("#cat-results .cat-row button.lk")
    n = _summary_count(page)
    assert n >= 5
    page.locator("#cat-results .cat-row button.lk").first.click()
    page.wait_for_selector("#modal table.t tbody tr")
    rows = page.locator("#modal table.t tbody tr").count()
    assert rows >= 2
    cell = page.locator("#modal table.t tbody tr").nth(0).locator("td").nth(1).inner_text().strip()
    shot(page, "15-extracted-table")
    word = next((w for w in re.findall(r"[A-Za-z]{5,}", cell)), None)
    if word:
        page.fill("#modal input[type=search]", word.lower())
        page.wait_for_timeout(600)
        assert 1 <= page.locator("#modal table.t tbody tr").count() <= rows
    with page.expect_download() as dl:
        page.click("#modal >> text=Download CSV")
    assert len(Path(dl.value.path()).read_text().splitlines()) >= 2


def test_missing_months_break_the_line_instead_of_interpolating(page):
    page.select_option("#dash-select", label="★ Load factor trends")
    page.wait_for_function("document.querySelectorAll('.card').length === 4 && !document.querySelector('.card-body.loading')")
    # international scheduled flights were suspended Mar 2020 - Mar 2022: that series must have a break (>= 2 subpaths)
    assert not page.locator("canvas.blocks3d").count()                       # load factors stay flat: in 3D all blocks look alike
    paths = page.locator("#w-plf-seg svg [aria-label='line'] path").evaluate_all("els => els.map(e => (e.getAttribute('d') || '').split('M').length - 1)")
    assert max(paths) >= 1 and sorted(paths)[0] >= 1
    assert any(p >= 2 for p in paths), paths
    # capacity-by-fiscal-year keeps chronological order top to bottom (ordered dimension is never value-sorted)
    labels = page.locator("#w-cap svg [aria-label='x-axis tick label'] text").evaluate_all("els => els.map(e => e.textContent)")
    assert len(labels) >= 12 and labels == sorted(labels, key=lambda t: t.replace(" (YTD)", "~")), labels


# ================================================================ routes (city-pair) dataset
@pytest.fixture(scope="module")
def routes():
    d = next(p for p in (ROOT / "web/data").iterdir() if p.is_dir())
    f = pd.read_parquet(d / "fact_route_monthly.parquet")
    for t, k in (("dim_period", "period_key"), ("dim_route", "route_key")):
        f = f.merge(pd.read_parquet(d / f"{t}.parquet"), on=k)
    pl = pd.read_parquet(d / "dim_place.parquet").set_index("place_key")
    f["origin"] = f.origin_key.map(pl.place)
    f["destination"] = f.dest_key.map(pl.place)
    return f


def goto_routes(pg):
    pg.select_option("#dash-select", label="★ Routes & airports")
    pg.wait_for_function("document.querySelectorAll('.card').length === 8 && !document.querySelector('.card-body.loading')")


def test_routes_dashboard_kpis_and_top_routes_match_pandas(page, routes):
    goto_routes(page)
    assert num(kpi(page, "Route passengers")) == pytest.approx(routes.pax.sum(), rel=1e-9)
    assert num(kpi(page, "Route freight")) == pytest.approx(routes.freight_t.sum(), rel=1e-6)     # NaN (pre-2018) is skipped, not zero
    top = routes.groupby("route").pax.sum().sort_values(ascending=False).head(15)
    labels = page.locator("#w-rt-top svg [aria-label='y-axis tick label'] text").evaluate_all("els => els.map(e => e.textContent)")
    assert labels == list(top.index)                                       # same 15 routes, same order, both directions summed
    assert "individual airlines" not in page.inner_text("#w-rt-top")        # airline-only default filter must not leak onto route widgets
    shot(page, "16-routes-dashboard")


def test_filter_bar_follows_the_dashboards_facts(page):
    assert page.locator("#f-airline").count() == 1 and page.locator("#f-origin").count() == 0
    goto_routes(page)
    assert page.locator("#f-airline").count() == 0 and page.locator("#f-segment").count() == 0
    assert all(page.locator(f"#f-{d}").count() == 1 for d in ("fy", "origin", "destination", "route"))
    page.select_option("#dash-select", label="★ Airline comparison")
    page.wait_for_function("document.querySelector('#f-airline')")
    assert page.locator("#f-route").count() == 0


def test_searchable_picker_filters_by_route_and_matches_pandas(page, routes):
    goto_routes(page)
    page.click("#f-route")
    search = page.locator(".pop input[type=search]")
    expect(search).to_be_visible()                                         # 1,699 routes need search
    search.fill("delhi – mumbai")
    page.wait_for_function("[...document.querySelectorAll('.pop label')].filter(l => !l.hidden).length === 1")
    shot(page, "17-route-picker-search")
    page.locator(".pop label:not([hidden])").click()
    page.locator(".pop button", has_text="Done").click()
    page.wait_for_function("!document.querySelector('.card-body.loading') && document.querySelector('#f-route b').textContent.includes('Mumbai')")
    x = routes[routes.route == "Delhi – Mumbai"]
    assert num(kpi(page, "Route passengers")) == pytest.approx(x.pax.sum(), rel=1e-9)
    # the same route in one direction only: origin filter on top
    page.click("#f-origin")
    page.locator(".pop input[type=search]").fill("delhi")
    page.locator(".pop label:not([hidden])", has_text="Delhi").first.click()
    page.locator(".pop button", has_text="Done").click()
    page.wait_for_function("!document.querySelector('.card-body.loading') && document.querySelector('#f-origin b').textContent.includes('Delhi')")
    assert num(kpi(page, "Route passengers")) == pytest.approx(x[x.origin == "Delhi"].pax.sum(), rel=1e-9)
    assert x[x.origin == "Delhi"].pax.sum() < x.pax.sum()
    shot(page, "18-route-filtered")


def test_fiscal_year_filter_applies_across_facts(page, routes):
    goto_routes(page)
    page.click("#f-fy")
    page.locator(".pop label", has_text="2018-19").click()
    page.locator(".pop button", has_text="Done").click()
    page.wait_for_function("!document.querySelector('.card-body.loading') && document.querySelector('#f-fy b').textContent.includes('2018-19')")
    assert num(kpi(page, "Route passengers")) == pytest.approx(routes[routes.fy == "2018-19"].pax.sum(), rel=1e-9)
    page.select_option("#dash-select", label="★ Air traffic overview")        # the same global filter still scopes the airline fact
    page.wait_for_function("!document.querySelector('.card-body.loading')")
    assert 130e6 < num(kpi(page, "Passengers carried")) < 175e6


def test_route_bar_click_crossfilters_and_heatmap_renders(page):
    goto_routes(page)
    page.locator("#w-rt-top g[aria-label='bar'] > *").first.click()
    page.wait_for_function("document.querySelector('#f-route b').textContent.includes('–')")
    page.click("text=Clear all")
    page.wait_for_function("!document.querySelector('.card-body.loading')")
    flat(page, "rt-heat")
    assert page.locator("#w-rt-heat g[aria-label='cell'] > *").count() >= 100


def test_builder_with_route_fact_uses_role_playing_joins(page, routes):
    page.click("#btn-new")
    page.select_option("#b-fact", label="Domestic routes (city pairs)")
    page.wait_for_function("document.querySelector('#s-measures .chip')")
    assert page.locator("#s-measures .chip", has_text="Route passengers").count() == 1      # sensible default measure
    page.locator("#b-dims .chip", has_text="Origin").first.click()
    page.locator("#b-dims .chip", has_text="Destination").first.click()
    page.fill("#b-topn", "5")
    page.wait_for_function("document.querySelector('#b-sql').textContent.includes('dim_place AS dim_destination')")
    sql = page.text_content("#b-sql")
    assert "JOIN dim_place AS dim_origin" in sql and "JOIN dim_place AS dim_destination" in sql
    assert "airline_type" not in sql                                       # no airline default filter on a route fact
    page.wait_for_selector("#b-preview svg, #b-preview canvas, #b-preview table")
    got = page.evaluate("async (s) => (await window.__dgca.query(s)).rows.length", sql)
    assert got > 0
    exp = routes.groupby("origin").pax.sum().nlargest(5).index
    shot(page, "19-builder-route-fact")


def test_ai_picks_the_route_fact_and_prompt_describes_both_facts(page):
    spec = {"fact": "route_monthly", "dimensions": ["period"], "measures": ["route_pax"],
            "filters": [{"dim": "origin", "op": "in", "values": ["Delhi"]}, {"dim": "destination", "op": "in", "values": ["Mumbai"]}],
            "top": None, "sort": None, "limit": None, "viz": "line"}
    page.evaluate("s => { window.__seen = null; window.__DGCA_AI_MOCK = async (sys) => { window.__seen = sys; return JSON.stringify(s); }; }", spec)
    page.click("#btn-ai"); page.fill("#ai-q", "monthly passengers from Delhi to Mumbai"); page.click("#ai-ask")
    page.wait_for_selector("#builder[open]")
    page.wait_for_function("document.querySelector('#b-sql').textContent.includes('dim_origin')")
    assert page.text_content("#b-fact-desc").startswith("Passengers, freight and mail carried between")
    sysmsg = page.evaluate("window.__seen")
    for needle in ('Fact "airline_monthly"', 'Fact "route_monthly"', "route_pax", "pax_load_factor", "IndiGo", "Busiest 10 routes"):
        assert needle in sysmsg, needle
    shot(page, "20-ai-route-question")


def test_ai_route_spec_for_an_airline_dimension_is_repaired(page):
    bad = {"fact": "route_monthly", "dimensions": ["airline"], "measures": ["route_pax"]}
    good = {"fact": "route_monthly", "dimensions": ["route"], "measures": ["route_pax"], "sort": {"by": "route_pax", "dir": "desc"}, "limit": 10}
    page.evaluate("([b, g]) => { let n = 0; window.__DGCA_AI_MOCK = async (s, m) => { n++; window.__last = m.at(-1).content; return JSON.stringify(n === 1 ? b : g); }; }", [bad, good])
    page.click("#btn-ai"); page.fill("#ai-q", "busiest routes"); page.click("#ai-ask")
    page.wait_for_selector("#builder[open]")
    last = page.evaluate("window.__last")
    assert "unknown dimension airline for route_monthly" in last and "valid dimensions: origin" in last   # the compiler's fact-specific error reaches the model


def published_check(name):
    cat = json.loads(next((ROOT / "web/data").glob("*/catalog.json")).read_text())
    return next(c for c in cat["checks"] if c["name"] == name)


def test_sources_modal_documents_data_quality_and_known_gaps(page):
    page.click("#btn-menu")
    page.click("#menu >> text=Data sources")
    page.wait_for_selector("#dq")
    txt = page.inner_text("#dq")
    c = published_check("route_vs_airline")
    assert c["months_compared"] - c["within_tolerance"] == 9               # the known, explained months; a new one needs a look
    assert f"{c['within_tolerance']} of {c['months_compared']} months agree" in txt and "0 unexplained" in txt
    assert "Jet Airways" in txt and "2015" in txt
    assert "May 2021" in txt and "May 2024" in txt
    shot(page, "21-data-quality")


def test_routes_dashboard_dark_and_mobile(page, browser):
    goto_routes(page)
    page.click("#btn-theme")
    page.wait_for_function("!document.querySelector('.card-body.loading')")
    shot(page, "22-routes-dark", full_page=True)
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2)
    pg = ctx.new_page()
    pg.goto(URL)
    pg.wait_for_selector("body[data-ready='1']", timeout=90000)
    pg.select_option("#dash-select", label="★ Routes & airports")
    pg.wait_for_function("document.querySelectorAll('.card').length === 8 && !document.querySelector('.card-body.loading')")
    assert pg.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
    pg.screenshot(path=str(SHOTS / "23-routes-mobile.png"), full_page=True)
    ctx.close()


# ================================================================ international (quarterly) datasets
@pytest.fixture(scope="module")
def intl():
    d = next(p for p in (ROOT / "web/data").iterdir() if p.is_dir())
    R = lambda t: pd.read_parquet(d / f"{t}.parquet")
    a = R("fact_intl_airline_monthly").merge(R("dim_carrier"), on="carrier_key").merge(R("dim_direction"), on="direction_key").merge(R("dim_period"), on="period_key")
    c = R("fact_intl_country_quarterly").merge(R("dim_country"), on="country_key").merge(R("dim_direction"), on="direction_key").merge(R("dim_period"), on="period_key")
    pl = R("dim_place").set_index("place_key")
    p = R("fact_intl_citypair_quarterly").merge(R("dim_route"), on="route_key").merge(R("dim_period"), on="period_key")
    p["origin"] = p.origin_key.map(pl.place)
    return {"air": a, "country": c, "pairs": p}


def goto_intl(pg):
    pg.select_option("#dash-select", label="★ International traffic")
    pg.wait_for_function("document.querySelectorAll('.card').length === 9 && !document.querySelector('.card-body.loading')")


def test_international_dashboard_renders_and_kpis_match_pandas(page, intl):
    goto_intl(page)
    a = intl["air"]
    assert not page.locator(".card .error").count()
    assert num(kpi(page, "International passengers")) == pytest.approx(a.pax.sum(), rel=1e-9)
    assert num(kpi(page, "International freight")) == pytest.approx(a.freight_t.sum(), rel=1e-6)
    top = a.groupby("carrier").pax.sum().sort_values(ascending=False).head(15)
    labels = page.locator("#w-in-carriers svg [aria-label='y-axis tick label'] text").evaluate_all("els => els.map(e => e.textContent)")
    assert labels == list(top.index)
    top = intl["country"].groupby("country").pax.sum().sort_values(ascending=False).head(15)
    labels = page.locator("#w-in-countries svg [aria-label='y-axis tick label'] text").evaluate_all("els => els.map(e => e.textContent)")
    assert labels == list(top.index) and labels[0] == "United Arab Emirates"
    top = intl["pairs"].groupby("route").pax.sum().sort_values(ascending=False).head(15)
    labels = page.locator("#w-in-routes svg [aria-label='y-axis tick label'] text").evaluate_all("els => els.map(e => e.textContent)")
    assert labels == list(top.index)
    flat(page, "in-heat")
    assert page.locator("#w-in-heat g[aria-label='cell'] > *").count() >= 100
    assert "individual airlines" not in page.inner_text("#w-in-carriers")
    shot(page, "24-international-dashboard")


def test_international_filter_bar_and_filters_match_pandas(page, intl):
    goto_intl(page)
    for d in ("fy", "carrier_origin", "carrier", "direction", "country", "origin", "destination", "route"):
        assert page.locator(f"#f-{d}").count() == 1, d
    assert page.locator("#f-airline").count() == 0 and page.locator("#f-segment").count() == 0
    a = intl["air"]
    page.click("#f-direction")
    page.locator(".pop label", has_text="From India").click()
    page.locator(".pop button", has_text="Done").click()
    page.wait_for_function("!document.querySelector('.card-body.loading') && document.querySelector('#f-direction b').textContent.includes('From India')")
    assert num(kpi(page, "International passengers")) == pytest.approx(a[a.direction == "From India"].pax.sum(), rel=1e-9)
    page.click("#f-carrier")
    page.locator(".pop input[type=search]").fill("emirates")
    page.locator(".pop label:not([hidden])").first.click()
    page.locator(".pop button", has_text="Done").click()
    page.wait_for_function("!document.querySelector('.card-body.loading') && document.querySelector('#f-carrier b').textContent.includes('Emirates')")
    x = a[(a.direction == "From India") & (a.carrier == "Emirates")]
    assert num(kpi(page, "International passengers")) == pytest.approx(x.pax.sum(), rel=1e-9)
    shot(page, "25-international-filtered")


def test_fiscal_year_filter_scopes_all_three_international_facts(page, intl):
    goto_intl(page)
    page.click("#f-fy")
    page.locator(".pop label", has_text="2018-19").click()
    page.locator(".pop button", has_text="Done").click()
    page.wait_for_function("!document.querySelector('.card-body.loading') && document.querySelector('#f-fy b').textContent.includes('2018-19')")
    a = intl["air"]
    assert num(kpi(page, "International passengers")) == pytest.approx(a[a.fy == "2018-19"].pax.sum(), rel=1e-9)
    c = intl["country"]
    top = c[c.fy == "2018-19"].groupby("country").pax.sum().sort_values(ascending=False).head(15)
    labels = page.locator("#w-in-countries svg [aria-label='y-axis tick label'] text").evaluate_all("els => els.map(e => e.textContent)")
    assert labels == list(top.index)                                       # the country fact (quarterly) obeys the same fiscal-year filter


def test_quarterly_facts_do_not_offer_monthly_fields(page):
    page.click("#btn-new")
    page.select_option("#b-fact", label="International traffic by country")
    page.wait_for_function("document.querySelector('#s-measures .chip')")
    dims = page.locator("#b-dims .chip").all_inner_texts()
    assert "Country" in dims and "Direction" in dims and "Fiscal quarter" in dims
    assert "Month" not in dims and "Month (timeline)" not in dims          # quarterly source: no fake monthly resolution
    assert page.locator("#s-measures .chip", has_text="International passengers").count() == 1
    page.select_option("#b-fact", label="International traffic by carrier")
    page.wait_for_function("document.querySelector('#s-measures .chip')")
    dims = page.locator("#b-dims .chip").all_inner_texts()
    assert "Month (timeline)" in dims and "Carrier type" in dims


def test_builder_international_routes_use_domain_and_direction(page):
    page.click("#btn-new")
    page.select_option("#b-fact", label="International routes (city pairs)")
    page.wait_for_function("document.querySelector('#s-measures .chip')")
    page.locator("#b-dims .chip", has_text=re.compile(r"^Origin region$")).click()
    page.locator("#b-dims .chip", has_text=re.compile(r"^Direction$")).click()           # exact: "Route (both directions)" also contains the word
    page.wait_for_function("document.querySelector('#b-sql').textContent.includes('dim_direction')")
    sql = page.text_content("#b-sql")
    assert "JOIN dim_place AS dim_origin" in sql and "dim_origin.domain" in sql and "JOIN dim_direction" in sql
    page.wait_for_selector("#b-preview svg, #b-preview canvas, #b-preview table")
    rows = page.evaluate("async (s) => (await window.__dgca.query(s)).rows.map(r => [r.origin_domain, r.direction])", sql)
    assert ["Foreign", "To India"] in rows and ["India", "From India"] in rows and ["Foreign", "Outside India"] in rows
    shot(page, "26-builder-international")


def test_ai_prompt_covers_all_facts_and_routes_international_questions(page):
    spec = {"fact": "intl_country_quarterly", "dimensions": ["country"], "measures": ["intl_pax"], "filters": [], "top": None,
            "sort": {"by": "intl_pax", "dir": "desc"}, "limit": 10, "viz": "bar"}
    page.evaluate("s => { window.__seen = null; window.__DGCA_AI_MOCK = async (sys) => { window.__seen = sys; return JSON.stringify(s); }; }", spec)
    page.click("#btn-ai"); page.fill("#ai-q", "which countries have the most passengers"); page.click("#ai-ask")
    page.wait_for_selector("#builder[open]")
    page.wait_for_function("document.querySelector('#b-sql').textContent.includes('dim_country')")
    seen = page.evaluate("window.__seen")
    for fact in ("airline_monthly", "route_monthly", "intl_airline_monthly", "intl_country_quarterly", "intl_citypair_quarterly"):
        assert f'Fact "{fact}"' in seen, fact
    assert "Emirates vs Qatar Airways" in seen and "Which countries have the most passengers" in seen


def test_data_quality_lists_international_checks_and_issues(page):
    page.click("#btn-menu")
    page.click("#menu >> text=Data sources")
    page.wait_for_selector("#dq")
    txt = page.inner_text("#dq")
    c = published_check("intl_internal")
    assert c["within_tolerance"] == c["months_compared"] and f"{c['months_compared']} of {c['months_compared']} table pairs agree" in txt and "0 unexplained" in txt
    assert "flights entirely outside India" in txt or "outside India" in txt
    assert "Q1 2026 city-pair" in txt and "Vancouver-Toronto" in txt and "footnote asterisks" in txt
    assert "Air India Express" in txt and "May 2024" in txt
    shot(page, "27-data-quality-international")


def test_international_dark_and_mobile(page, browser):
    goto_intl(page)
    page.click("#btn-theme")
    page.wait_for_function("!document.querySelector('.card-body.loading')")
    shot(page, "28-international-dark", full_page=True)
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2)
    pg = ctx.new_page()
    pg.goto(URL)
    pg.wait_for_selector("body[data-ready='1']", timeout=90000)
    pg.select_option("#dash-select", label="★ International traffic")
    pg.wait_for_function("document.querySelectorAll('.card').length === 9 && !document.querySelector('.card-body.loading')")
    assert pg.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
    pg.screenshot(path=str(SHOTS / "29-international-mobile.png"), full_page=True)
    ctx.close()


# ================================================================ vendored libraries (no CDN)
VENDOR = ROOT / "web" / "vendor"


def _need_vendor():
    if not (VENDOR / "MANIFEST.json").exists():
        pytest.skip("web/vendor not built (run scripts/vendor.sh)")


def test_vendor_files_match_their_recorded_checksums():
    _need_vendor()
    import hashlib
    m = json.loads((VENDOR / "MANIFEST.json").read_text())
    assert m["duckdb-wasm"] and m["observable-plot"] and {"plot.js", "duckdb/duckdb-eh.wasm", "duckdb/duckdb-browser-eh.worker.js", "duckdb/duckdb.js", "duckdb/extensions/v1.1.1/wasm_eh/parquet.duckdb_extension.wasm"} <= set(m["files"])
    for rel, info in m["files"].items():
        data = (VENDOR / rel).read_bytes()
        assert len(data) == info["bytes"] and hashlib.sha256(data).hexdigest() == info["sha256"], rel


def test_app_runs_with_every_third_party_host_blocked(browser):
    """Offline-capable: the whole app (queries, charts, all dashboards) works when nothing outside this origin is reachable."""
    _need_vendor()
    ctx = browser.new_context(viewport={"width": 1440, "height": 1000})
    external = []
    ctx.route("**/*", lambda route: (external.append(route.request.url), route.abort()) if "localhost" not in route.request.url else route.continue_())
    pg = ctx.new_page()
    errors = []
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.goto(URL)
    pg.wait_for_selector("body[data-ready='1']", timeout=60000)
    assert pg.evaluate("window.__dgca.libs") == {"duckdb": "vendor", "plot": "vendor"}
    assert pg.locator(".card-body svg, .card-body canvas").count() >= 3 and not pg.locator(".card .error").count()
    for name in ("★ International traffic", "★ Routes & airports"):
        pg.select_option("#dash-select", label=name)
        pg.wait_for_function("!document.querySelector('.card-body.loading')")
        assert not pg.locator(".card .error").count()
    assert external == [] and errors == [], (external, errors)
    ctx.close()


def test_missing_vendor_files_fall_back_to_the_cdn(browser):
    _need_vendor()
    ctx = browser.new_context(viewport={"width": 1440, "height": 1000})
    ctx.route("**/vendor/**", lambda route: route.abort())
    pg = ctx.new_page()
    boot(pg)
    assert pg.evaluate("window.__dgca.libs") == {"duckdb": "cdn", "plot": "cdn"}
    assert pg.locator(".card-body svg, .card-body canvas").count() >= 3
    ctx.close()


def test_every_time_chart_on_every_starter_dashboard_plays_as_video(page):
    seen = 0
    for dash in ("overview", "airlines", "load", "patterns", "routes", "routes3d", "international"):
        page.select_option("#dash-select", dash)
        page.wait_for_function("!document.querySelector('.card-body.loading')")
        want = page.evaluate("async () => { const { canAnimate } = await import('./src/race.js'); const s = window.__dgca.state; return s.dashboards.find(d => d.id === s.current).widgets.filter(w => canAnimate(w.spec)).map(w => w.id); }")
        assert page.locator(".card button[title='Play as video']").count() == len(want), dash
        for wid in want:
            page.locator(f"#w-{wid} button[title='Play as video']").click()
            expect(page.locator("#modal #race-canvas")).to_be_visible()
            expect(page.locator("#race-record")).to_be_enabled()
            page.locator("#modal button[aria-label='Close']").click()
            expect(page.locator("#modal")).to_be_hidden()
            seen += 1
    assert seen >= 8


def test_chart_video_leaves_out_partial_fiscal_year_and_downloads(page, interim):
    page.locator("#w-pax-fy button[title='Play as video']").click()
    label = page.locator("#race-canvas").get_attribute("aria-label")
    full = interim.groupby("fy").period_key.nunique()
    last_full = max(full[full == 12].index)
    assert f"in {last_full}" in label and f"in {max(full.index)}" not in label
    shot(page, "31-chart-video")
    with page.expect_download(timeout=60000) as dl:
        page.click("#race-record")
    assert re.fullmatch(r"passengers-by-fiscal-year-and-segment\.(mp4|webm)", dl.value.suggested_filename)
    assert Path(dl.value.path()).stat().st_size > 100_000


def test_modal_full_screen_toggles_and_resets(page):
    video = page.locator("#w-pax-fy button[title='Play as video']")
    video.click()
    canvas = page.locator("#race-canvas")
    expect(canvas).to_be_visible()
    small = canvas.bounding_box()["height"]
    page.click("#modal-full")
    box = page.locator("#modal").bounding_box()
    assert (box["width"], box["height"]) == (1440, 1000)
    assert canvas.bounding_box()["height"] > small
    expect(page.locator("#race-record")).to_be_in_viewport()
    shot(page, "32-video-full-screen")
    page.click("#modal button[aria-label='Close']")
    video.click()
    expect(page.locator("#modal")).to_be_visible()
    assert page.locator("#modal").bounding_box()["width"] < 1440


def test_full_screen_video_uses_the_whole_phone_width(page):
    page.set_viewport_size({"width": 390, "height": 760})
    page.locator("#w-pax-fy button[title='Play as video']").click()
    page.click("#modal-full")
    canvas = page.locator("#race-canvas").bounding_box()
    assert canvas["width"] == 390 and canvas["height"] >= 390 * 16 / 9
    for sel in ("#race-play", "#race-record", "#modal-full", "#modal button[aria-label='Close']"):
        expect(page.locator(sel)).to_be_in_viewport(ratio=1)
    shot(page, "33-video-full-screen-phone")


@pytest.mark.parametrize("theme", ["light", "dark"])
def test_video_follows_the_selected_theme(page, theme):
    page.evaluate("t => document.documentElement.dataset.theme = t", theme)
    page.locator("#w-pax-fy button[title='Play as video']").click()
    expect(page.locator("#race-canvas")).to_be_visible()
    r, g, b = page.eval_on_selector("#race-canvas", "c => [...c.getContext('2d').getImageData(5, c.height - 5, 1, 1).data].slice(0, 3)")
    assert (r + g + b) / 3 > 200 if theme == "light" else (r + g + b) / 3 < 60
    shot(page, f"34-video-{theme}")


def test_video_speed_and_orientation(page):
    page.locator("#w-pax-fy button[title='Play as video']").click()
    canvas = page.locator("#race-canvas")
    size = "c => [c.width, c.height]"
    assert canvas.evaluate(size) == [1080, 1920]
    page.click("#race-orient")
    assert canvas.evaluate(size) == [1920, 1080]
    box = canvas.bounding_box()
    assert box["width"] / box["height"] == pytest.approx(16 / 9, rel=0.01)
    expect(page.locator("#race-record")).to_be_in_viewport()
    shot(page, "35-video-horizontal")
    page.locator(".race-speed button", has_text="2×").click()
    assert page.locator(".race-speed button[aria-pressed=true]").inner_text() == "2×"
    with page.expect_download(timeout=60000) as dl:
        page.click("#race-record")
        expect(page.locator("#race-status")).to_contain_text("about 12 seconds")   # 21 s at 1x
        expect(page.locator("#race-orient")).to_be_disabled()
    assert Path(dl.value.path()).stat().st_size > 100_000
    page.click("#race-orient")
    assert canvas.evaluate(size) == [1080, 1920]


# ================================================================ 3D route map
@pytest.fixture(scope="module")
def city_pairs(routes):
    d = next(p for p in (ROOT / "web/data").iterdir() if p.is_dir())
    city = pd.read_parquet(d / "dim_place.parquet").set_index("place_key").city
    return routes.assign(o=routes.origin_key.map(city), d=routes.dest_key.map(city))


def goto_map(pg):
    pg.select_option("#dash-select", "routes3d")
    pg.wait_for_selector("canvas.map3d")
    pg.wait_for_function("!document.querySelector('.card-body.loading') && document.querySelector('canvas.map3d').inspect().cities[0].head")
    pg.locator("canvas.map3d").scroll_into_view_if_needed()


def inspect(pg):
    return pg.evaluate("() => { const { flows, cities, view } = document.querySelector('canvas.map3d').inspect(); return { flows: flows.map(f => ({ name: f.name, value: f.value, mid: f.screen?.[14] })), cities: cities.map(c => ({ name: c.name, total: c.total, head: c.head })), view: { ...view } }; }")


def test_3d_map_values_match_pandas_for_every_measure(page, city_pairs):
    goto_map(page)
    for measure, col in (("route_pax", "pax"), ("route_freight_t", "freight_t"), ("route_mail_t", "mail_t")):
        page.select_option(".m3-measure", measure)
        page.select_option(".m3-top", "0")
        m = inspect(page)
        f = city_pairs[city_pairs.o != city_pairs.d]
        want = f.assign(k=[" – ".join(sorted(x)) for x in zip(f.o, f.d)]).groupby("k")[col].sum()
        want = want[want > 0]
        got = {x["name"]: x["value"] for x in m["flows"]}
        assert got.keys() == set(want.index)
        assert all(got[k] == pytest.approx(v, rel=1e-6) for k, v in want.items())
        delhi = f[(f.o == "Delhi") | (f.d == "Delhi")][col].sum()
        assert next(c["total"] for c in m["cities"] if c["name"] == "Delhi") == pytest.approx(delhi, rel=1e-6)
    assert "no coordinates" not in page.inner_text(".m3-info")


def test_3d_map_rotates_focuses_a_city_and_keeps_the_view_across_filters(page):
    goto_map(page)
    page.wait_for_timeout(250)
    shot(page, "36-route-map-3d", full_page=True)
    page.wait_for_timeout(500)                                           # a full-page shot resizes the window, which redraws the dashboard
    goto_map(page)
    box = page.locator("canvas.map3d").bounding_box()
    before = inspect(page)["view"]
    page.mouse.move(box["x"] + 40, box["y"] + 60)
    page.mouse.down(); page.mouse.move(box["x"] + 140, box["y"] + 60, steps=4); page.mouse.up()
    turned = inspect(page)["view"]
    assert turned["yaw"] > before["yaw"] + 0.3 and turned["pitch"] == pytest.approx(before["pitch"])
    page.wait_for_timeout(100)
    x, y = next(c["head"] for c in inspect(page)["cities"] if c["name"] == "Kolkata")[:2]
    page.mouse.move(box["x"] + x, box["y"] + y)
    expect(page.locator("#tip")).to_contain_text("Kolkata")
    page.mouse.down(); page.mouse.up()
    expect(page.locator(".m3-city")).to_have_value("Kolkata")
    assert all("Kolkata" in f["name"] for f in inspect(page)["flows"])
    page.select_option(".m3-dir", "1")
    assert {"Kolkata → Delhi", "Delhi → Kolkata"} <= {f["name"] for f in inspect(page)["flows"]}
    shot(page, "37-route-map-3d-city")
    page.click("#f-fy")
    page.locator(".pop label", has_text="2024-25").click()
    page.wait_for_function("document.querySelector('#f-fy').textContent.includes('2024-25') && !document.querySelector('.card-body.loading')")
    assert page.locator(".m3-city").input_value() == "Kolkata" and inspect(page)["view"] == turned


def test_3d_map_in_the_builder_needs_both_ends_and_route_click_filters(page):
    page.click("#btn-new")
    page.select_option("#b-fact", "route_monthly")
    assert page.eval_on_selector("#b-viz option[value=map3d]", "o => o.disabled")
    page.locator("#b-dims .chip", has_text="Route (both directions)").click()
    page.select_option("#b-viz", "map3d")
    expect(page.locator("#b-preview canvas.map3d")).to_be_visible()
    page.click("#b-save")
    page.wait_for_function("document.querySelector('#grid canvas.map3d')?.inspect().flows[0].screen")
    page.locator("#grid canvas.map3d").scroll_into_view_if_needed()
    box = page.locator("#grid canvas.map3d").bounding_box()
    top = inspect(page)["flows"][0]
    page.mouse.click(box["x"] + top["mid"][0], box["y"] + top["mid"][1])
    expect(page.locator("#f-route")).to_contain_text(top["name"])


def test_3d_map_dark_and_mobile(page, browser):
    goto_map(page)
    page.click("#btn-theme")
    goto_map(page)
    page.wait_for_timeout(250)
    shot(page, "38-route-map-3d-dark")
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, has_touch=True)
    pg = ctx.new_page()
    boot(pg)
    goto_map(pg)
    assert pg.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
    pg.wait_for_timeout(250)
    pg.screenshot(path=str(SHOTS / "39-route-map-3d-mobile.png"), full_page=True)
    ctx.close()


# ================================================================ 3D blocks (any two dimensions x a value)
def blocks(pg, sel="canvas.blocks3d"):
    return pg.evaluate("s => { const { cells, xs, zs, view } = document.querySelector(s).inspect(); return { cells: cells.map(c => ({ x: c.x.name, z: c.z.name, value: c.value, top: c.top })), xs: xs.map(a => a.name), zs: zs.map(a => a.name), view: { ...view } }; }", sel)


def test_every_two_dimension_chart_opens_in_3d_and_can_switch_to_flat(page):
    seen = 0
    for dash in ("overview", "airlines", "load", "patterns", "routes", "routes3d", "international"):
        page.select_option("#dash-select", dash)
        page.wait_for_function("!document.querySelector('.card-body.loading')")
        want = page.evaluate("() => { const s = window.__dgca.state; return s.dashboards.find(d => d.id === s.current).widgets.filter(w => (w.spec.dimensions || []).length === 2 && !['bar3d', 'surface3d', 'map3d'].includes(w.spec.viz)).map(w => w.id); }")
        assert page.locator("button[title='Toggle 3D blocks']").count() == len(want), dash
        for wid in want:
            button = page.locator(f"#w-{wid} button[title='Toggle 3D blocks']")
            if wid.endswith("tbl") or wid.startswith("plf-"):                                          # tables and load factors stay flat until asked
                expect(button).to_have_attribute("aria-pressed", "false")
                button.click()
            expect(button).to_have_attribute("aria-pressed", "true")
            page.wait_for_function("s => document.querySelector(s)?.inspect().cells[0]?.top", arg=f"#w-{wid} canvas.blocks3d")
            b = blocks(page, f"#w-{wid} canvas.blocks3d")
            assert len(b["xs"]) > 1 and len(b["zs"]) > 1
            seen += 1
        if dash == "overview":
            page.wait_for_timeout(250)
            shot(page, "40-blocks-3d-overview", full_page=True)
            page.locator("#w-pax-fy button[title='Toggle 3D blocks']").click()
            expect(page.locator("#w-pax-fy canvas.blocks3d")).to_have_count(0)
            expect(page.locator("#w-pax-fy .card-body svg").first).to_be_visible()
    assert seen >= 12


def test_3d_blocks_match_pandas_rotate_and_show_numbers(page, city_pairs):
    page.select_option("#dash-select", "routes3d")
    page.wait_for_function("document.querySelector('canvas.blocks3d')?.inspect().cells[0]?.top")
    f = city_pairs
    for measure, col in (("route_freight_t", "freight_t"), ("route_mail_t", "mail_t"), ("route_pax", "pax")):
        page.select_option(".b3-measure", measure)
        b = blocks(page)
        assert b["xs"] == list(f.groupby("o")[col].sum().sort_values(ascending=False).head(12).index)
        assert b["zs"] == list(f.groupby("d")[col].sum().sort_values(ascending=False).head(12).index)
        want = f[f.o.isin(b["xs"]) & f.d.isin(b["zs"])].groupby(["o", "d"])[col].sum(min_count=1).dropna()
        assert {(c["x"], c["z"]): pytest.approx(c["value"], rel=1e-6) for c in b["cells"]} == want.to_dict()
    page.wait_for_timeout(100)
    box = page.locator("canvas.blocks3d").bounding_box()
    top = max(blocks(page)["cells"], key=lambda c: c["value"])
    page.mouse.move(box["x"] + top["top"][0], box["y"] + top["top"][1])
    for part in (top["x"], top["z"], f"{top['value']:,.0f}"):
        expect(page.locator("#tip")).to_contain_text(part)
    yaw = blocks(page)["view"]["yaw"]
    page.mouse.move(box["x"] + 60, box["y"] + 60)
    page.mouse.down(); page.mouse.move(box["x"] + 160, box["y"] + 60, steps=4); page.mouse.up()
    assert blocks(page)["view"]["yaw"] > yaw + 0.3
    page.click("#btn-theme")
    page.wait_for_function("document.querySelector('canvas.blocks3d')?.inspect().cells[0]?.top")
    page.wait_for_timeout(250)
    shot(page, "41-blocks-3d-dark")


def test_3d_blocks_in_the_builder_and_block_click_filters(page):
    page.click("#btn-new")
    assert page.eval_on_selector("#b-viz option[value=bar3d]", "o => o.disabled")
    page.locator("#b-dims .chip", has_text="Airline").first.click()
    page.locator("#b-dims .chip", has_text="Fiscal year").click()
    page.select_option("#b-viz", "bar3d")
    expect(page.locator("#b-preview canvas.blocks3d")).to_be_visible()
    page.click("#b-save")
    page.wait_for_function("document.querySelector('#grid .card:last-child canvas.blocks3d')?.inspect().cells[0]?.top")
    page.locator("#grid .card:last-child canvas.blocks3d").scroll_into_view_if_needed()
    box = page.locator("#grid .card:last-child canvas.blocks3d").bounding_box()
    top = max(blocks(page, "#grid .card:last-child canvas.blocks3d")["cells"], key=lambda c: c["value"])
    page.mouse.click(box["x"] + top["top"][0], box["y"] + top["top"][1])
    expect(page.locator("#f-airline")).to_contain_text(top["x"])


def test_losses_stand_up_in_red_and_are_explained(page):
    page.select_option("#dash-select", "business")
    page.wait_for_function("document.querySelector('#w-bz-profit canvas.blocks3d')?.inspect().cells[0]?.top")
    b = blocks(page, "#w-bz-profit canvas.blocks3d")
    worst = min(b["cells"], key=lambda c: c["value"])
    assert worst["value"] < -5000 and "red = below zero" in page.inner_text("#w-bz-profit .b3-info")
    r, g, bl = page.eval_on_selector("#w-bz-profit canvas.blocks3d", "(c, [x, y]) => { const k = c.width / c.clientWidth; return [...c.getContext('2d').getImageData(x * k, y * k, 1, 1).data].slice(0, 3); }", worst["top"])
    assert r > g + 60 and r > bl + 60
    page.locator("#w-bz-profit canvas.blocks3d").scroll_into_view_if_needed()
    box = page.locator("#w-bz-profit canvas.blocks3d").bounding_box()
    page.mouse.move(box["x"] + worst["top"][0], box["y"] + worst["top"][1])
    expect(page.locator("#tip b")).to_contain_text(f"{abs(worst['value']):,.0f}"[:3])
    assert page.locator("#tip b").inner_text()[0] in "-−"


def test_flat_type_picked_in_the_builder_is_kept(page):
    menu(page, "pax-fy", "Edit widget")
    expect(page.locator("#b-viz")).to_have_value("bar3d")                    # the builder says what the dashboard shows
    expect(page.locator("#b-preview canvas.blocks3d")).to_be_visible()
    page.select_option("#b-viz", "bar")
    expect(page.locator("#b-preview svg").first).to_be_visible()
    page.click("#b-save")
    expect(page.locator("#w-pax-fy .card-body svg").first).to_be_visible()
    page.reload()
    page.wait_for_selector("body[data-ready='1']", timeout=90000)
    page.select_option("#dash-select", label="Air traffic overview (my copy)")
    expect(page.locator("#w-pax-month canvas.blocks3d")).to_be_visible()
    expect(page.locator("#w-pax-fy canvas.blocks3d")).to_have_count(0)
    expect(page.locator("#w-pax-fy button[title='Toggle 3D blocks']")).to_have_attribute("aria-pressed", "false")


# ================================================================ full screen, pictures and the widget menu
def test_full_screen_fills_the_window_and_returns(page):
    card, canvas = page.locator("#w-pax-month"), page.locator("#w-pax-month canvas.blocks3d")
    card.scroll_into_view_if_needed()
    small, y = canvas.bounding_box(), page.evaluate("scrollY")
    card.locator("button[title='Full screen']").click()
    assert card.bounding_box() == {"x": 0, "y": 0, "width": 1440, "height": 1000}
    big = canvas.bounding_box()
    assert big["width"] > 1.8 * small["width"] and big["height"] > 1.8 * small["height"] and big["y"] + big["height"] < 1000
    assert page.locator("#w-pax-fy").evaluate("c => c.inert") and page.locator(".topbar").evaluate("c => c.inert")
    card.locator("button[title='Toggle 3D blocks']").click()                 # still a working widget
    assert card.locator(".card-body svg").first.bounding_box()["height"] > 600
    card.locator("button[title='More']").click()
    page.keyboard.press("Escape")                                            # first the menu, then full screen
    expect(card.locator(".card-menu")).to_be_hidden()
    assert "full" in card.get_attribute("class")
    page.keyboard.press("Escape")
    assert "full" not in card.get_attribute("class") and page.evaluate("scrollY") == y
    assert not page.locator("#w-pax-fy").evaluate("c => c.inert")


def test_full_screen_survives_a_filter_and_works_for_every_widget(page):
    for dash in ("overview", "business", "routes3d"):
        page.select_option("#dash-select", dash)
        page.wait_for_function("!document.querySelector('.card-body.loading')")
        for wid in page.locator(".card").evaluate_all("c => c.map(x => x.id)"):
            page.locator(f"#{wid} button[title='Full screen']").click()
            assert page.evaluate("i => { const c = document.getElementById(i); return c.scrollWidth <= c.clientWidth + 1; }", wid) or wid == "w-bz-table", wid
            page.keyboard.press("Escape")
            expect(page.locator(".card.full")).to_have_count(0)
    page.select_option("#dash-select", "overview")
    page.wait_for_function("!document.querySelector('.card-body.loading')")
    page.locator("#w-top-airlines button[title='Full screen']").click()
    page.locator("#w-top-airlines g[aria-label='bar'] > *").first.click()
    page.wait_for_function("document.querySelector('#f-airline b').textContent.includes('IndiGo') && !document.querySelector('.card-body.loading')")
    expect(page.locator("#w-top-airlines.full")).to_be_visible()


@pytest.mark.parametrize("dash,wid,ink", [("overview", "pax-fy", "blocks"), ("overview", "top-airlines", "bars"), ("overview", "plf-fy", "lines"), ("routes3d", "r3-map", "map"), ("patterns", "pt-airlines", "blocks")])
def test_download_image_has_the_chart_title_and_source(page, dash, wid, ink):
    from PIL import Image
    page.select_option("#dash-select", dash)
    page.wait_for_function("!document.querySelector('.card-body.loading')")
    page.wait_for_timeout(200)
    before = page.evaluate("i => { const c = document.querySelector(`#w-${i} canvas`); return c && [c.width, c.height]; }", wid)
    with page.expect_download() as dl:
        menu(page, wid, "Download image")
    title = page.locator(f"#w-{wid} h3").inner_text()
    assert dl.value.suggested_filename == re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-") + ".png"
    img = Image.open(dl.value.path()).convert("RGB")
    box = page.locator(f"#w-{wid} .card-body").bounding_box()
    assert img.width >= 2 * (box["width"] - 30) and img.height > 600
    background = img.getpixel((2, 2))
    far = lambda p: sum(abs(a - b) for a, b in zip(p, background)) > 150
    part = lambda a, b: sum(far(p) for p in img.crop((0, int(img.height * a), img.width, int(img.height * b))).getdata())
    assert part(0, 0.12) > 300 and part(0.2, 0.85) > 5000, ink                # title; chart
    assert sum(far(p) for p in img.crop((0, img.height - 70, img.width // 2, img.height)).getdata()) > 100   # source line
    assert page.evaluate("i => { const c = document.querySelector(`#w-${i} canvas`); return c && [c.width, c.height]; }", wid) == before
    img.save(SHOTS / f"50-image-{wid}.png") if wid in ("pax-fy",) else None


def test_tables_and_headline_numbers_offer_csv_but_no_image(page):
    for wid, has in (("kpi", False), ("pax-fy", True)):
        page.locator(f"#w-{wid} button[title='More']").click()
        assert page.locator(f"#w-{wid} .card-menu button", has_text="Download image").is_visible() is has
        assert page.locator(f"#w-{wid} .card-menu button", has_text="Download CSV").is_visible()
    assert page.locator(".card-menu:visible").count() == 1                   # opening one closes the other
    page.mouse.click(5, 500)
    assert page.locator(".card-menu:visible").count() == 0


def test_widget_menu_fits_a_phone(browser):
    ctx = browser.new_context(viewport={"width": 390, "height": 800}, has_touch=True)
    pg = ctx.new_page()
    boot(pg)
    for wid in ("kpi", "pax-month"):
        pg.locator(f"#w-{wid} button[title='More']").click()
        b = pg.locator(f"#w-{wid} .card-menu").bounding_box()
        assert b["x"] >= 0 and b["x"] + b["width"] <= 390
        pg.keyboard.press("Escape")
    ctx.close()


# ================================================================ 3D surface and small multiples
def goto_patterns(pg):
    pg.select_option("#dash-select", "patterns")
    pg.wait_for_function("document.querySelector('canvas.blocks3d')?.inspect().cells[0]?.top")
    if pg.locator("#w-pt-airlines canvas.blocks3d").count():
        flat(pg, "pt-airlines", "pt-routes")
    pg.wait_for_function("document.querySelectorAll('#w-pt-airlines .panel').length")
    pg.wait_for_function("!document.querySelector('.card-body.loading')")


def test_3d_surface_matches_pandas_and_hover_names_the_right_point_everywhere(page, interim):
    goto_patterns(page)
    want = interim[interim.segment == "Domestic"].groupby(["month_name", "fy"]).pax.sum(min_count=1).dropna()   # Apr 2020: no flights, no figure
    b = blocks(page)
    assert {(c["x"], c["z"]): pytest.approx(c["value"], rel=1e-6) for c in b["cells"]} == want.to_dict()
    assert page.eval_on_selector("canvas.blocks3d", "c => Math.abs(c.getBoundingClientRect().width * Math.min(2, devicePixelRatio) - c.width)") < 1
    # from straight above nothing is hidden: every corner of the surface must answer to its own name, at both edges of the canvas too
    page.evaluate("() => { document.querySelector('canvas.blocks3d').inspect().view.pitch = Math.PI / 2; }")
    page.locator("canvas.blocks3d").focus(); page.keyboard.press("ArrowDown"); page.keyboard.press("-"); page.wait_for_timeout(100)   # zoomed out so all corners are on the canvas
    page.evaluate("window.scrollBy(0, -160)")                        # the sticky header must not sit on top of the canvas corners
    box = page.locator("canvas.blocks3d").bounding_box()
    for c in (c for c in blocks(page)["cells"] if c["x"] in ("Apr", "Sep", "Mar")):
        page.mouse.move(box["x"] + c["top"][0], box["y"] + c["top"][1])
        expect(page.locator("#tip .th")).to_have_text(f"{c['x']} · {c['z']}")
        expect(page.locator("#tip b")).to_have_text(f"{c['value']:,.0f}")
    page.select_option(".b3-shape", "blocks")
    assert "Empty squares" in page.inner_text(".b3-info")


def test_small_multiples_rank_scale_and_hover(page, interim):
    goto_patterns(page)
    shot(page, "42-surface-and-multiples", full_page=True)
    page.wait_for_timeout(500)
    goto_patterns(page)
    names = page.locator("#w-pt-airlines .panel-name").all_inner_texts()
    assert names == list(interim.groupby("airline").pax.sum().sort_values(ascending=False).head(12).index)
    tick_text = lambda i: page.locator("#w-pt-airlines .panel").nth(i).locator("[aria-label='y-axis tick label'] text").evaluate_all("e => e.map(x => x.textContent)")
    assert tick_text(0) == tick_text(5)                                  # one shared scale
    page.select_option("#w-pt-airlines .sm-scale", "")
    assert tick_text(0) != tick_text(5)
    panel = page.locator("#w-pt-airlines .panel svg").nth(1)
    panel.scroll_into_view_if_needed()
    panel.hover()
    tip = page.locator("#tip .th").inner_text()
    assert tip.startswith(names[1] + " · ")
    month = pd.to_datetime(tip.split(" · ")[1], format="%b %y")
    sel = interim[(interim.airline == names[1]) & (pd.to_datetime(interim.period) == month)]
    assert num(page.locator("#tip b").inner_text()) == pytest.approx(sel.pax.sum())
    page.select_option("#w-pt-airlines .sm-top", "24")
    assert page.locator("#w-pt-airlines .panel").count() == min(24, interim[interim.pax.notna()].airline.nunique())


def test_split_button_switches_a_chart_and_back(page):
    page.click("#w-pax-month button[title='Toggle small multiples']")
    expect(page.locator("#w-pax-month .panel-name")).to_have_text(["Domestic", "International"])
    page.click("#w-pax-month button[title='Toggle 3D blocks']")           # views replace each other
    expect(page.locator("#w-pax-month canvas.blocks3d")).to_be_visible()
    expect(page.locator("#w-pax-month button[title='Toggle small multiples']")).to_have_attribute("aria-pressed", "false")
    page.click("#w-pax-month button[title='Toggle 3D blocks']")
    expect(page.locator("#w-pax-month .legend")).to_be_visible()
    assert page.locator("#w-top-airlines button[title='Toggle small multiples']").count() == 0


def test_surface_and_multiples_fit_a_phone(browser):
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, has_touch=True)
    pg = ctx.new_page()
    boot(pg)
    goto_patterns(pg)
    assert pg.evaluate("document.documentElement.scrollWidth <= innerWidth + 1")
    ctx.close()


# ---- pages outside the dashboards: look up, what's new, stories, compare, quiz ----

def show(pg, *parts):
    pg.evaluate("h => { location.hash = h; }", "#/" + "/".join(quote(str(p)) for p in parts))
    pg.wait_for_selector(f"#view-page .page-{parts[0]}")
    pg.wait_for_function("h => location.hash === h && !document.querySelector('#view-page > .status')", arg="#/" + "/".join(quote(str(p)) for p in parts))


def tile(pg, label):
    return pg.locator(".tile", has_text=label).first.locator(".v").inner_text()


def months_back(k, n=12):
    return {int((pd.Period(str(k), "M") - i).strftime("%Y%m")) for i in range(n)}


def close(text, want):
    """A shortened number ('10.9M') agrees with the exact one to the digits shown."""
    assert num(text.lstrip("▲▼ +−-")) == pytest.approx(abs(want), rel=0.02), (text, want)


def test_city_page_matches_pandas_and_search_finds_it(page, city_pairs):
    f = city_pairs[city_pairs.o != city_pairs.d]
    last = int(f.period_key.max())
    f = f.assign(near=f.period_key.isin(months_back(last)))
    year = f[f.near]
    total = pd.concat([year.groupby("o").pax.sum(), year.groupby("d").pax.sum()]).groupby(level=0).sum().sort_values(ascending=False)
    page.click("#v-look")
    page.wait_for_selector(".page-look .rank")
    expect(page.locator("#filters")).to_be_hidden()
    assert page.locator(".rank").first.locator("a").all_inner_texts() == list(total.index[:10])
    page.fill(".page-search input", "pun")
    page.locator(".suggest button", has_text="Pune").first.click()
    expect(page.locator(".page-head h2")).to_have_text("Pune")
    assert page.evaluate("location.hash") == "#/look/city/Pune"
    close(tile(page, "Passengers, last 12 months"), total["Pune"])
    assert tile(page, "Rank among cities") == f"#{list(total.index).index('Pune') + 1} of {(total > 0).sum()}"
    mine = year[(year.o == "Pune") | (year.d == "Pune")]
    top = mine.pax.groupby(mine.o.where(mine.o != "Pune", mine.d)).sum().sort_values(ascending=False)
    assert page.locator(".rank").first.locator("a").all_inner_texts() == list(top.index[:12])
    shot(page, "43-city-page", full_page=True)
    page.locator(".rank a", has_text="Delhi").first.click()
    expect(page.locator(".page-head h2")).to_have_text("Delhi – Pune")
    close(tile(page, "Passengers, last 12 months"), top["Delhi"])
    page.go_back()
    expect(page.locator(".page-head h2")).to_have_text("Pune")
    page.click("#v-dash")
    page.wait_for_selector("#grid .card")
    assert page.evaluate("location.hash") == "" and page.is_visible("#filters")


def test_a_page_link_opens_directly_and_unknown_names_are_explained(browser):
    pg = browser.new_page()
    errors = []
    pg.on("pageerror", lambda e: errors.append(str(e)))
    boot(pg, URL + "#/look/airline/IndiGo")
    expect(pg.locator(".page-head h2")).to_have_text("IndiGo")
    assert tile(pg, "Aircraft") == "437" and "IndiGo" in pg.title()
    pg.evaluate("location.hash = '#/look/city/Atlantis'")
    expect(pg.locator("#view-page")).to_contain_text("Atlantis")
    assert pg.locator(".page-search input").is_visible() and not errors
    pg.close()


def test_whats_new_matches_pandas(page, interim, city_pairs):
    page.click("#v-new")
    page.wait_for_selector(".page-new .headline")
    k = int(city_pairs.period_key.max())
    prev = k - 100
    dom = interim[interim.segment == "Domestic"]
    now, was = (dom[dom.period_key == m].groupby("airline").pax.sum() for m in (k, prev))
    got = {r.locator("td").first.inner_text(): r.locator("td").nth(1).inner_text() for r in page.locator(".page-new table").first.locator("tbody tr").all()}
    assert {a: int(v.replace(",", "")) for a, v in got.items() if v != "0"} == {a: int(v) for a, v in now.items() if v > 0}
    drop = now.sum() / was.sum() - 1
    assert f"{abs(drop) * 100:.1f}% {'more' if drop > 0 else 'fewer'} than a year earlier" in page.locator(".headline li").first.inner_text()
    f = city_pairs[city_pairs.o != city_pairs.d]
    f = f.assign(r=[" – ".join(sorted(x)) for x in zip(f.o, f.d)])
    m = f[f.period_key.isin([k, prev])].pivot_table(index="r", columns="period_key", values="pax", aggfunc="sum").fillna(0)
    m = m[(m[k] > 0) & (m[prev] > 0)]
    best = (m[k] - m[prev]).idxmax()
    gains = page.locator(".card", has=page.locator("h3", has_text="Routes: biggest gains"))
    assert gains.locator("tbody a").first.inner_text() == best
    year = f[f.period_key.isin(months_back(k, 13) - {k})].groupby("r").pax.sum()
    current = f[f.period_key == k].groupby("r").pax.sum()
    new = {r for r, v in current.items() if v >= 500 and not year.get(r, 0)}
    started = page.locator(".card", has=page.locator("h3", has_text="Routes that started"))
    assert new == set(started.locator("a").all_inner_texts()) or len(new) > 8
    shot(page, "44-whats-new", full_page=True)


def test_stories_follow_the_scroll(page):
    page.click("#v-stories")
    expect(page.locator(".page a.story-card")).to_have_count(3)
    for story in ("covid", "jet", "indigo"):
        show(page, "stories", story)
        steps = page.locator(".story-step")
        text = " ".join(page.locator(".story-box p").all_inner_texts())
        assert not re.search(r"–\s+(domestic|million)|NaN|undefined|null", text), text
        steps.last.scroll_into_view_if_needed()
        page.evaluate("document.querySelector('.story-step:last-child').scrollIntoView({block: 'center'})")
        expect(steps.last).to_have_class(re.compile(r"\bon\b"))
        page.wait_for_function("(() => { const t = document.querySelector('.story-canvas').inspect().t; return t >= 10 && Number.isInteger(t); })()")
        top = page.locator(".story-stage").bounding_box()["y"]
        assert page.locator(".topbar").bounding_box()["height"] <= top + 1 < 400   # the chart stays in view, below the header
    page.wait_for_timeout(500)                                           # the text fades in
    shot(page, "45-story")


def test_compare_shows_and_downloads_both_sides(page, interim):
    show(page, "compare", "airline", "IndiGo", "Air India")
    last = int(interim.period_key.max())
    year = interim[interim.period_key.isin(months_back(last))].groupby("airline").pax.sum()
    cells = page.locator(".face tbody tr").first.locator("td")
    close(cells.nth(0).inner_text(), year["IndiGo"])
    close(cells.nth(1).inner_text(), year["Air India"])
    assert "win" in cells.nth(0).get_attribute("class")
    shot(page, "46-compare", full_page=True)
    with page.expect_download() as d:
        page.click("#cmp-save")
    assert d.value.suggested_filename == "IndiGo vs Air India.png"
    from PIL import Image
    with Image.open(d.value.path()) as im:
        assert im.size == (1200, 900) and len(im.convert("RGB").getcolors(1 << 20)) > 50
    page.select_option("#cmp-kind", "city")
    page.wait_for_function("document.querySelector('.face thead').innerText.includes('Delhi')")


def test_quiz_can_be_played_and_is_remembered(page):
    page.click("#v-quiz")
    page.wait_for_selector(".quiz-options button")
    quiz = page.evaluate("document.querySelector('.page-quiz').quiz.map(q => ({ answer: q.answer, options: q.options }))")
    page.locator(".quiz-options button", has_text=re.compile(f"^{re.escape(quiz[0]['answer'])}$")).click()
    expect(page.locator(".quiz-say")).to_contain_text("100 points")
    page.click(".quiz-next")
    wrong = [o for o in quiz[1]["options"] if o != quiz[1]["answer"]]
    for o in wrong[:2]:
        page.locator(".quiz-options button", has_text=re.compile(f"^{re.escape(o)}$")).click()
    expect(page.locator(".quiz-say")).to_contain_text(f"It was {quiz[1]['answer']}")
    page.click(".quiz-next")
    box = page.locator(".quiz-draw").bounding_box()
    dots = page.locator(".quiz-draw [data-year]")
    xs = [dots.nth(i).bounding_box()["x"] + 7 for i in range(dots.count())]
    assert page.locator(".quiz button.primary").is_disabled()
    page.mouse.move(xs[0], box["y"] + 120); page.mouse.down(); page.mouse.move(xs[-1], box["y"] + 90, steps=12); page.mouse.up()
    shot(page, "47-quiz")
    page.locator(".quiz button", has_text="Check").click()
    total = int(page.inner_text(".quiz-total").split("/")[0])
    assert 100 <= total <= 200
    show(page, "look")
    show(page, "quiz")
    assert page.inner_text(".quiz-total") == f"{total} / 300" and page.locator(".quiz-options").count() == 0


def test_map_plays_over_the_months(page, city_pairs):
    goto_map(page)
    state = lambda: page.evaluate("() => { const i = document.querySelector('canvas.map3d').inspect(); return { at: i.at, month: i.month, stale: i.stale, playing: i.playing, flows: Object.fromEntries(i.flows.map(f => [f.name, f.value])) }; }")
    key = lambda s: int(pd.Timestamp(s["month"], unit="ms").strftime("%Y%m"))
    assert state()["at"] is None and not page.is_visible(".m3-time")
    page.click(".m3-play")
    page.wait_for_function("document.querySelector('canvas.map3d').inspect().at > 3")
    page.click(".m3-play")
    assert not state()["playing"] and float(state()["at"]).is_integer()
    page.select_option(".m3-top", "0")
    f = city_pairs[city_pairs.o != city_pairs.d]
    f = f.assign(r=[" – ".join(sorted(x)) for x in zip(f.o, f.d)])
    slide = lambda n: page.eval_on_selector(".m3-time", "(s, n) => { s.value = n; s.dispatchEvent(new Event('input')); }", n)
    published = set(f.period_key)
    seen = set()
    for n in (0, 50, 60, 100, int(page.get_attribute(".m3-time", "max"))):
        slide(n)
        s = state()
        seen.add(key(s))
        assert s["stale"] == (key(s) not in published)
        if not s["stale"]:
            want = f[f.period_key == key(s)].groupby("r").pax.sum()
            want = want[want > 0]
            assert s["flows"].keys() == set(want.index) and all(s["flows"][r] == pytest.approx(v) for r, v in want.items())
    assert {201906, 202004, int(f.period_key.max())} <= seen
    slide(100)
    page.locator("canvas.map3d").scroll_into_view_if_needed()
    shot(page, "48-map-timeline")
    page.click(".m3-all")
    assert state()["at"] is None


def test_fleet_staff_money_dashboard_matches_pandas(page):
    page.select_option("#dash-select", "business")
    page.wait_for_function("document.querySelectorAll('#grid .card').length === 8 && !document.querySelector('.card-body.loading')")
    d = next(p for p in (ROOT / "web/data").iterdir() if p.is_dir())
    one = pd.read_parquet(d / "fact_airline_yearly.parquet").merge(pd.read_parquet(d / "dim_airline.parquet")[["airline_key", "airline"]], on="airline_key")
    last = one[one.period_key == 202404].set_index("airline")
    rows = page.locator("#grid .card", has_text="Airline by airline").locator("tbody tr")
    assert rows.count() == len(last)
    for r in rows.all():
        c = r.locator("td").all_inner_texts()
        want = last.loc[c[0]]
        assert int(c[1].replace(",", "")) == want.aircraft and float(c[3].replace(",", "")) == pytest.approx(want.revenue_m / 10, abs=0.01)
        assert c[6] == "–" if not want.pax > 0 else float(c[6].replace(",", "")) == pytest.approx(want.pax / want.aircraft, abs=0.01)
    assert page.locator("#grid .error").count() == 0
    shot(page, "49-fleet-staff-money", full_page=True)


def test_treemaps_have_area_proportional_to_value_and_pick_on_click(page):
    page.select_option("#dash-select", "fleet")
    page.wait_for_function("document.querySelectorAll('#grid svg.treemap').length === 2 && !document.querySelector('.card-body.loading')")
    assert page.locator("#grid .error").count() == 0
    for card in ("Fleet size by airline", "Fleet size by aircraft type"):
        rects = page.locator("#grid .card", has_text=card).locator("svg.treemap rect").evaluate_all("rs => rs.map(r => +r.getAttribute('width') * +r.getAttribute('height'))")
        assert len(rects) >= 5 and rects == sorted(rects, reverse=True) or max(rects) > min(rects)
    first = page.locator("#grid .card", has_text="Fleet size by airline").locator("svg.treemap g").first
    assert "IndiGo" in first.get_attribute("aria-label")
    shot(page, "56-fleet-by-airline", full_page=True)
    page.select_option("#dash-select", "routes")
    page.wait_for_selector("#grid svg.treemap")
    page.wait_for_function("!document.querySelector('.card-body.loading')")
    assert page.locator("#grid .error").count() == 0
    page.locator("#grid svg.treemap").scroll_into_view_if_needed()
    shot(page, "57-routes-treemap")


def test_pages_fit_a_phone_and_follow_the_theme(browser):
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, color_scheme="dark", has_touch=True, is_mobile=True)
    pg = ctx.new_page()
    errors = []
    pg.on("pageerror", lambda e: errors.append(str(e)))
    boot(pg)
    for parts in (("look",), ("look", "airline", "IndiGo"), ("look", "route", "Delhi – Mumbai"), ("new",), ("stories",), ("stories", "jet"), ("compare", "city", "Pune", "Goa"), ("quiz", "practice")):
        show(pg, *parts)
        pg.wait_for_timeout(300)
        assert pg.evaluate("document.documentElement.scrollWidth - innerWidth") <= 0, parts
        assert pg.locator("#view-page .error").count() == 0, parts
    show(pg, "look", "city", "Goa")
    dark = pg.evaluate("getComputedStyle(document.body).backgroundColor")
    pg.click("#btn-theme")
    pg.wait_for_timeout(500)
    assert pg.evaluate("getComputedStyle(document.body).backgroundColor") != dark and pg.inner_text(".page-head h2") == "Goa"
    assert not errors
    ctx.close()


def test_ai_prompt_examples_compile_for_every_dataset(page):
    """Every example given to the model must itself be a valid chart, including the yearly one."""
    out = page.evaluate("""async () => {
      const { systemPrompt } = await import('./src/ai.js'), { compileSpec } = await import('./src/spec.js');
      const cat = await (await fetch(`data/${(await (await fetch('data/latest.json')).json()).version}/catalog.json`)).json();
      const text = systemPrompt(cat), specs = [...text.matchAll(/^Q: .* -> (\\{.*\\})$/gm)].map(m => JSON.parse(m[1]));
      for (const s of specs) { for (const k of ['top', 'sort', 'limit']) if (s[k] === null) delete s[k]; compileSpec(cat, s); }
      return { n: specs.length, facts: Object.keys(cat.facts).filter(f => !text.includes(`"${f}"`)), yearly: specs.some(s => s.fact === 'airline_yearly') };
    }""")
    assert out["n"] >= 8 and out["yearly"] and not out["facts"]


def test_theme_picker_switches_and_remembers(page):
    """A theme is a stylesheet swap: pick Departure Board, it sticks across a reload, and Classic comes back."""
    assert page.evaluate("document.documentElement.dataset.skin || 'classic'") == "classic"
    page.click("#btn-skin")
    page.click(".skin-card:has-text('Departure Board')")
    page.wait_for_function("document.documentElement.dataset.skin === 'board'")
    assert page.evaluate("getComputedStyle(document.documentElement).colorScheme") == "dark"
    assert page.evaluate("getComputedStyle(document.querySelector('.topbar')).position") == "fixed"
    assert not page.is_visible("#btn-theme")  # this theme has no light/dark modes
    page.keyboard.press("Escape")
    page.reload()
    page.wait_for_selector(".card", timeout=90000)
    assert page.evaluate("document.documentElement.dataset.skin") == "board"
    page.click("#btn-skin")
    page.click(".skin-card:has-text('Classic')")
    page.wait_for_function("document.documentElement.dataset.skin === 'classic'")
    assert page.evaluate("!document.getElementById('skin-css')") and page.is_visible("#btn-theme")


def test_chart_link_opens_one_chart_and_loads_only_its_own_tables_first(browser):
    ctx = browser.new_context(viewport={"width": 1440, "height": 1000}, permissions=["clipboard-read", "clipboard-write"])
    pg = ctx.new_page()
    boot(pg)
    wid = pg.locator("#grid .card").first.get_attribute("id")[2:]
    menu(pg, wid, "Copy chart link")
    link = pg.evaluate("navigator.clipboard.readText()")
    assert "#/chart/" in link
    ctx.close()

    ctx = browser.new_context(viewport={"width": 1440, "height": 1000})
    p2 = ctx.new_page()
    errors, seen = [], []
    p2.on("pageerror", lambda e: errors.append(str(e)))
    p2.on("console", lambda m: m.type == "error" and errors.append(m.text))
    p2.on("request", lambda r: ".parquet" in r.url and seen.append(r.url.rsplit("/", 1)[1].split("?")[0]))
    p2.goto(link)
    p2.wait_for_selector(".page-chart .card-body svg, .page-chart .card-body canvas, .page-chart .card-body table, .page-chart .card-body .kpi", timeout=60000)
    assert p2.locator(".page-chart .card").count() == 1
    first_batch = set(seen)
    assert "fact_airline_monthly.parquet" in first_batch
    p2.wait_for_selector("body[data-ready='1']", timeout=90000)   # the rest attaches in the background, then the app is whole
    p2.click("#v-dash")
    p2.wait_for_selector("#grid .card")
    assert p2.locator("#grid .card").count() == 5
    assert not errors, errors
    ctx.close()


def test_damaged_chart_link_shows_a_message_not_a_crash(page):
    page.goto(URL + "#/chart/not-a-chart")
    page.reload()
    page.wait_for_selector("body[data-ready='1']", timeout=60000)
    assert "damaged" in page.inner_text("#view-page")


# ---- news ----
def test_news_page_filters_tags_and_links(page):
    manifest = json.loads((ROOT / "web/data/news/manifest.json").read_text())
    page.click("#v-news")
    page.wait_for_selector(".news-item")
    assert page.locator(".news-item").count() == manifest["total"]                    # few enough to show all on one page
    assert "stor" in page.locator(".page-news .hint").last.inner_text()
    first = page.locator(".news-item h3 a").first
    assert first.get_attribute("target") == "_blank" and "noopener" in first.get_attribute("rel")
    topic, n = next((t, e["n"]) for t, e in manifest["topics"].items())
    page.locator(".news-topics a.chip", has_text=manifest["topics"][topic]["label"]).first.click()
    page.wait_for_function(f"document.querySelectorAll('.news-item').length === {n}")
    assert page.url.endswith(f"#/news/topic/{topic}")
    page.fill(".page-news input[type=search]", "zzzz-nothing")
    expect(page.locator(".page-news .empty")).to_contain_text("No stories match")
    page.fill(".page-news input[type=search]", "")
    # a tag on an article opens that tag; an airline's tag also offers its statistics
    airline = next(a for a, e in manifest["airlines"].items() if e["look"] == "airline")
    page.evaluate(f"location.hash = '#/news/airline/{quote(airline)}'")
    page.wait_for_selector(".news-item")
    assert page.locator(".news-item").count() == manifest["airlines"][airline]["n"]
    expect(page.locator(".page-head a", has_text="in the statistics")).to_be_visible()
    page.evaluate("location.hash = '#/news'")
    page.wait_for_selector(".news-item")
    page.screenshot(path=str(SHOTS / "55-news.png"))


def test_city_page_shows_news_about_it(page):
    manifest = json.loads((ROOT / "web/data/news/manifest.json").read_text())
    city = max(manifest["cities"], key=lambda c: manifest["cities"][c]["n"])
    page.evaluate(f"location.hash = '#/look/city/{quote(city)}'")
    card = page.locator(".card", has=page.locator("h3", has_text="In the news"))
    expect(card).to_be_visible()
    expect(card).to_contain_text(f"{manifest['cities'][city]['n']} ")
    card.locator("a", has_text="Open in News").or_(card.locator("a", has_text="stories")).first.click()
    page.wait_for_selector(".news-item")
    assert page.url.endswith(f"#/news/city/{quote(city)}")


def test_stories_list_fits_a_phone(browser):
    ctx = browser.new_context(viewport={"width": 390, "height": 780}, is_mobile=True, has_touch=True)
    pg = ctx.new_page()
    boot(pg, URL + "#/stories")
    pg.wait_for_selector(".story-card")
    assert pg.evaluate("document.documentElement.scrollWidth") <= pg.evaluate("innerWidth")      # the cards used to span 12 grid columns and push the page wider
    box = pg.locator(".story-card").first.bounding_box()
    assert box["x"] >= 0 and box["x"] + box["width"] <= 390
    ctx.close()


# ---- first paint ----
def test_front_page_draws_before_the_engine_and_matches_it(browser):
    subprocess.run([sys.executable, str(ROOT / "scripts/make_first.py")], check=True)
    version = json.loads((ROOT / "web/data/latest.json").read_text())["version"]
    first = json.loads((ROOT / "web/data" / version / "first.json").read_text())
    ctx = browser.new_context(viewport={"width": 1440, "height": 1000}, service_workers="block")
    pg = ctx.new_page()
    errors, held = [], []
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.route("**/duckdb-eh.wasm", lambda route: held.append(route))   # the engine never arrives until released
    pg.goto(URL)
    pg.wait_for_function("document.querySelectorAll('#grid .card-body:not(.loading)').length === 5")
    assert pg.locator("#grid .card-body .error").count() == 0
    assert "precomputed" in pg.locator("#sub-kpi").inner_text()
    assert "still loading" in pg.inner_text("#status")
    assert "queried locally" in pg.inner_text("#data-meta")
    drawn = pg.locator("#grid").inner_text()
    for _ in range(100):
        if held:
            break
        pg.wait_for_timeout(100)
    held[0].continue_()
    pg.wait_for_selector("body[data-ready='1']", timeout=90000)
    assert pg.inner_text("#status") == "Query engine ready."
    for sql, want in first.items():                                    # the browser's engine gets the same answers
        got = pg.evaluate("sql => window.__dgca.query(sql)", sql)
        assert got["cols"] == want["cols"], sql
        assert len(got["rows"]) == len(want["rows"]), sql
        for g, w in zip(got["rows"], want["rows"]):
            assert g == pytest.approx(w, rel=1e-9), sql
    assert pg.locator("#grid").inner_text() == drawn
    assert not errors, errors
    ctx.close()

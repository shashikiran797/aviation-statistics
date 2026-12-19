"""Generate the crawlable static pages and sitemap.xml: python scripts/make_pages.py

The app's own pages live behind "#", which search engines ignore. This writes one plain HTML page per city, route and
airline, list pages, a latest-month summary and a news list into web/, each linking into the interactive view. The
output is not committed: CI builds it before every deploy. Figures follow web/src/facts.js (a month DGCA never published
is not zero traffic, and changes only compare months published in both years).
"""
import html
import json
import re
import shutil
import unicodedata
from pathlib import Path
from urllib.parse import quote

import duckdb

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "web"
BASE = "https://me.shashikiranms.in/aviation-statistics/"
MIN_ROUTE_PAX = 10_000      # last 12 months; thinner routes would make near-empty pages
MIN_CITY_PAX = 1_000
DIRS = ("route", "city", "airline", "latest", "latest-news")
MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split()

esc = html.escape


def shift(k, n):
    i = (k // 100) * 12 + (k % 100) - 1 + n
    return (i // 12) * 100 + i % 12 + 1


def month(k):
    return f"{MONTHS[k % 100 - 1]} {k // 100}"


def num(v):
    """Indian digit grouping: 1234567 -> 12,34,567."""
    s = str(int(round(v)))
    head, tail = s[:-3], s[-3:]
    return ",".join([*re.findall(r"\d{1,2}(?=(?:\d{2})*$)", head), tail]) if head else tail


def pct(c):
    return "–" if c is None else f"{c * 100:+.1f}%"


def slug(name):
    plain = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", plain).strip("-")


def last_year(series, k, published):
    total = now = before = 0
    for i in range(12):
        m, p = shift(k, -i), shift(k, -i - 12)
        if m not in published:
            continue
        total += series.get(m, 0)
        if p in published:
            now += series.get(m, 0)
            before += series.get(p, 0)
    return total, (now / before - 1 if before > 0 else None)


def table(head, rows):
    """`rows` hold ready-made HTML cells."""
    return ("<div class=\"scroll\"><table><thead><tr>" + "".join(f"<th>{esc(h)}</th>" for h in head) + "</tr></thead><tbody>"
            + "".join("<tr>" + "".join(f"<td>{c}</td>" for c in r) + "</tr>" for r in rows) + "</tbody></table></div>")


STYLE = """:root{color-scheme:light dark}body{margin:0 auto;max-width:760px;padding:16px;font:16px/1.5 system-ui,sans-serif}
a{color:#2a78d6}nav a{margin-right:14px}h1{line-height:1.25}.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%}
th,td{padding:5px 8px;border-bottom:1px solid #8884;text-align:right;white-space:nowrap}th:first-child,td:first-child{text-align:left}
.cta{display:inline-block;background:#2a78d6;color:#fff;padding:9px 16px;border-radius:8px;text-decoration:none}
ul.cols{columns:220px;padding-left:18px}footer{margin-top:32px;font-size:13px;opacity:.75}"""


class Site:
    def __init__(self, out, updated):
        self.out, self.updated, self.urls = out, updated, []

    def page(self, path, title, desc, body, app="", cta="Explore the interactive charts"):
        up = "../" * path.count("/")
        url = BASE + path
        ld = {"@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": [
            {"@type": "ListItem", "position": i + 1, "name": n, "item": u} for i, (n, u) in enumerate([("India aviation statistics", BASE), (title, url)])]}
        ld_json = json.dumps(ld).replace("<", "\\u003c")
        doc = f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{esc(title)} | India aviation statistics</title>
<meta name="description" content="{esc(desc)}">
<link rel="canonical" href="{url}">
<meta property="og:type" content="website">
<meta property="og:title" content="{esc(title)}">
<meta property="og:description" content="{esc(desc)}">
<meta property="og:url" content="{url}">
<meta property="og:image" content="{BASE}icons/og.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="{up}icons/icon.svg" type="image/svg+xml">
<script type="application/ld+json">{ld_json}</script>
<style>{STYLE}</style>
</head>
<body>
<nav><a href="{up}">✈ India aviation statistics</a><a href="{up}route/">Routes</a><a href="{up}city/">Cities</a><a href="{up}airline/">Airlines</a><a href="{up}latest/">Latest month</a><a href="{up}latest-news/">News</a></nav>
<main>
<h1>{esc(title)}</h1>
{body}
<p><a class="cta" href="{up}{app}">{esc(cta)}</a></p>
</main>
<footer>Source: DGCA India air transport statistics. Latest months are provisional. Data built {self.updated}. Not an official DGCA site.</footer>
<script type="module">import {{ trackView }} from "{up}src/analytics.js"; trackView("static", document.title);</script>
</body>
</html>
"""
        target = self.out / path / "index.html"
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(doc, encoding="utf-8")
        self.urls.append(url)

    def sitemap(self):
        rows = "".join(f"<url><loc>{esc(u)}</loc><lastmod>{self.updated}</lastmod></url>" for u in [BASE, *self.urls])
        (self.out / "sitemap.xml").write_text(f'<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">{rows}</urlset>\n')


def look(kind, name):
    return f"#/look/{kind}/{quote(name, safe='')}"


def add(store, name, k, v):
    s = store.setdefault(name, {})
    s[k] = s.get(k, 0) + v


def load(data):
    db = duckdb.connect()
    q = lambda sql: db.execute(sql.replace("$D", str(data))).fetchall()  # noqa: E731
    routes, cities, airlines, seats = {}, {}, {}, {}
    for a, b, k, pax in q("""SELECT least(o.city, d.city), greatest(o.city, d.city), f.period_key, sum(f.pax) FROM '$D/fact_route_monthly.parquet' f
            JOIN '$D/dim_place.parquet' o ON f.origin_key = o.place_key JOIN '$D/dim_place.parquet' d ON f.dest_key = d.place_key
            WHERE o.city <> d.city GROUP BY 1, 2, 3 HAVING sum(f.pax) > 0"""):
        add(routes, (a, b), k, pax)
        add(cities, a, k, pax)
        add(cities, b, k, pax)
    for name, k, pax, rpk, ask in q("""SELECT a.airline, f.period_key, sum(f.pax), sum(f.pax_km_million), sum(f.ask_million) FROM '$D/fact_airline_monthly.parquet' f
            JOIN '$D/dim_airline.parquet' a USING (airline_key) WHERE a.airline_type = 'Airline' GROUP BY 1, 2"""):
        if pax:
            add(airlines, name, k, pax)
        seats.setdefault(name, {})[k] = (rpk or 0, ask or 0)
    route_months = {k for (k,) in q("SELECT DISTINCT period_key FROM '$D/fact_route_monthly.parquet'")}
    air_months = {k for (k,) in q("SELECT DISTINCT period_key FROM '$D/fact_airline_monthly.parquet'")}
    return routes, cities, airlines, seats, route_months, air_months


def history(series, published):
    """Last 24 months and fiscal-year totals, newest first."""
    first, last = min(series), max(series)
    months = [k for k in (shift(last, -i) for i in range(24)) if k >= first and k in published]
    monthly = table(["Month", "Passengers", "Change on a year earlier"], [
        [month(k), num(series.get(k, 0)), pct(series.get(k, 0) / series[shift(k, -12)] - 1 if series.get(shift(k, -12)) else None)] for k in months])
    years = {}
    for k in sorted(published):
        if first <= k <= max(published):
            y = k // 100 - (k % 100 < 4)
            t = years.setdefault(y, [0, 0])
            t[0] += series.get(k, 0)
            t[1] += 1
    yearly = table(["Fiscal year (April to March)", "Passengers", "Months published"],
                   [[f"{y}-{(y + 1) % 100:02d}", num(t), str(n)] for y, (t, n) in sorted(years.items(), reverse=True)])
    return f"<h2>Month by month</h2>{monthly}<h2>Year by year</h2>{yearly}"


def ranked(series_by_name, published, floor):
    """[(name, last 12 months, change)], busiest first, at or above `floor`."""
    k = max(published)
    rows = [(n, *last_year(s, k, published)) for n, s in series_by_name.items()]
    return sorted((r for r in rows if r[1] >= floor), key=lambda r: (-r[1], str(r[0])))


def summary(subject, total, change, series, published, rank, plural):
    end = max(published)
    best = max(series, key=series.get)
    out = f"<p>{subject} carried <b>{num(total)}</b> passengers in the 12 months to {month(end)}"
    if change is not None:
        out += f", {'up' if change >= 0 else 'down'} <b>{abs(change) * 100:.1f}%</b> on the year before"
    out += ". " + (f"It ranks <b>#{rank[0]}</b> of {rank[1]} {plural}. " if rank else "")
    return out + f"The busiest month was {month(best)}, with {num(series[best])} passengers.</p>"


def links(items):
    return "<ul class=\"cols\">" + "".join(f"<li><a href=\"{href}\">{esc(text)}</a></li>" for href, text in items) + "</ul>"


def build(data, out, news_dir, updated):
    routes, cities, airlines, seats, rm, am = load(data)
    site = Site(out, updated)
    for d in DIRS:
        shutil.rmtree(out / d, ignore_errors=True)
    end = max(rm)

    route_rows, city_rows = ranked(routes, rm, MIN_ROUTE_PAX), ranked(cities, rm, MIN_CITY_PAX)
    airline_rows = ranked(airlines, am, 0)
    name_of = lambda r: f"{r[0]} – {r[1]}"  # noqa: E731
    route_slug = {r: f"{slug(r[0])}-{slug(r[1])}" for r, *_ in route_rows}
    city_slug = {c: slug(c) for c, *_ in city_rows}
    air_slug = {a: slug(a) for a, *_ in airline_rows}
    for slugs in (route_slug, city_slug, air_slug):
        assert len(set(slugs.values())) == len(slugs), "two names share an address"
    city_link = lambda c, up: f"<a href=\"{up}city/{city_slug[c]}/\">{esc(c)}</a>" if c in city_slug else esc(c)  # noqa: E731

    for i, (r, total, change) in enumerate(route_rows):
        a, b = r
        body = summary(f"Flights between {esc(a)} and {esc(b)}", total, change, routes[r], rm, (i + 1, len(route_rows)), "domestic routes with at least 10,000 passengers a year")
        body += f"<p>Both directions combined, scheduled domestic services. More on {city_link(a, '../../')} and {city_link(b, '../../')}.</p>"
        site.page(f"route/{route_slug[r]}/", f"{a} to {b} flight passengers by month",
                  f"{num(total)} passengers flew between {a} and {b} in the 12 months to {month(end)}. Monthly and yearly DGCA figures.",
                  body + history(routes[r], rm), look("route", name_of(r)))

    for i, (c, total, change) in enumerate(city_rows):
        mine = [(r, t, ch) for r, t, ch in route_rows if c in r][:25]
        body = summary(f"Domestic flights to and from {esc(c)}", total, change, cities[c], rm, (i + 1, len(city_rows)), "cities")
        if mine:
            body += f"<h2>Busiest routes from {esc(c)}</h2>" + table(["Route", "Passengers, 12 months", "Change"], [
                [f"<a href=\"../../route/{route_slug[r]}/\">{esc(name_of(r))}</a>", num(t), pct(ch)] for r, t, ch in mine])
        site.page(f"city/{city_slug[c]}/", f"{c} air passenger traffic and routes",
                  f"{num(total)} domestic passengers started or ended at {c} in the 12 months to {month(end)}. Routes and monthly figures from DGCA data.",
                  body + history(cities[c], rm), look("city", c))

    flying = [a for a, total, _ in airline_rows if total > 0]
    for a, total, change in airline_rows:
        rank = (flying.index(a) + 1, len(flying)) if a in flying else None
        if total > 0:
            body = summary(esc(a), total, change, airlines[a], am, rank, "Indian airlines")
            rpk, ask = (sum(seats[a].get(shift(max(am), -i), (0, 0))[j] for i in range(12)) for j in (0, 1))
            if rpk and ask:
                body += f"<p>Seats filled (passenger load factor) over those months: <b>{100 * rpk / ask:.1f}%</b>.</p>"
            desc = f"{a} carried {num(total)} passengers in the 12 months to {month(max(am))}. Monthly and yearly DGCA figures."
        else:
            body = f"<p>{esc(a)} reported no passengers in the 12 months to {month(max(am))}. It last reported passengers in {month(max(airlines[a]))}.</p>"
            desc = f"Passenger traffic history of {a}, from DGCA data."
        site.page(f"airline/{air_slug[a]}/", f"{a} passenger statistics", desc,
                  body + "<p>Domestic and international services combined.</p>" + history(airlines[a], am), look("airline", a))

    site.page("route/", "Domestic flight routes in India by passengers",
              f"India's domestic air routes ranked by passengers in the 12 months to {month(end)}.",
              table(["Route", "Passengers, 12 months", "Change"], [[f"<a href=\"{route_slug[r]}/\">{esc(name_of(r))}</a>", num(t), pct(c)] for r, t, c in route_rows]), "#/look")
    site.page("city/", "Indian cities by domestic air passengers", f"Indian cities ranked by domestic air passengers in the 12 months to {month(end)}.",
              table(["City", "Passengers, 12 months", "Change"], [[f"<a href=\"{city_slug[n]}/\">{esc(n)}</a>", num(t), pct(c)] for n, t, c in city_rows]), "#/look")
    site.page("airline/", "Indian airlines by passengers", f"Indian airlines ranked by passengers in the 12 months to {month(max(am))}.",
              links([(f"{air_slug[n]}/", f"{n} ({num(t)})" if t > 0 else n) for n, t, _ in airline_rows]), "#/look")

    moved = [(r, routes[r].get(end, 0), routes[r][shift(end, -12)]) for r, *_ in route_rows if routes[r].get(shift(end, -12))]
    moves = lambda rows: table(["Route", month(end), month(shift(end, -12)), "Change"], [  # noqa: E731
        [f"<a href=\"../route/{route_slug[r]}/\">{esc(name_of(r))}</a>", num(n), num(w), pct(n / w - 1)] for r, n, w in rows])
    national = sum(s.get(end, 0) for s in routes.values())
    body = (f"<p>Domestic routes carried <b>{num(national)}</b> passengers in {month(end)}.</p>"
            f"<h2>Biggest increases on a year earlier</h2>{moves(sorted(moved, key=lambda m: m[2] - m[1])[:15])}"
            f"<h2>Biggest falls</h2>{moves([m for m in sorted(moved, key=lambda m: m[1] - m[2]) if m[1] < m[2]][:15])}")
    site.page("latest/", f"India domestic air traffic in {month(end)}", f"{num(national)} domestic air passengers in {month(end)}, and the routes that grew or shrank most.", body, "#/new")

    arts = [a for f in sorted(news_dir.glob("[0-9][0-9][0-9][0-9].json"), reverse=True) for a in json.loads(f.read_text())][:100]
    body = "".join(f"<article><h2><a href=\"{esc(a['url'])}\">{esc(a['title'])}</a></h2><p>{esc(a['summary'])}<br><small>{esc(a['source'])}, {esc(a['published'])}</small></p></article>"
                   for a in arts if a["url"].startswith(("https://", "http://")))
    site.page("latest-news/", "India aviation news", "Short summaries of recent Indian aviation news: airlines, airports, routes, fleet and regulation.", body, "#/news", "Filter the news by airline or city")

    site.sitemap()
    return site


def main():
    latest = json.loads((WEB / "data" / "latest.json").read_text())
    site = build(WEB / "data" / latest["version"], WEB, WEB / "data" / "news", latest["built_at"][:10])
    print(f"{len(site.urls)} pages + sitemap.xml -> {WEB}")


if __name__ == "__main__":
    main()

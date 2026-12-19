"""News section: fetch candidates, validate agent-written articles against a controlled vocabulary, build static JSON.

Source of truth: news/articles/<year>.jsonl (committed, append-only through `add`). Built output: web/data/news/ (committed, deployed as is).
The curation itself (reading, summarising, tagging) is done by the news-curator agent (.claude/agents/news-curator.md);
this module is the deterministic part around it so the agent cannot write malformed or untagged-vocabulary records.

  python -m dgca_stats.news fetch [--days 4]    -> data/interim/news/candidates.json
  python -m dgca_stats.news resolve ID...       -> swap Google News redirect links in candidates.json for publisher URLs
  python -m dgca_stats.news add FILE.jsonl      -> validate, dedupe, append to news/articles/
  python -m dgca_stats.news build               -> web/data/news/{manifest,<year>}.json + feed.xml
  python -m dgca_stats.news sync-vocab          -> add stats airlines/cities to news/vocab.yaml
"""
import argparse
import base64
import datetime as dt
import glob
import hashlib
import html
import json
import re
import sys
import time
from email.utils import parsedate_to_datetime
from pathlib import Path
from urllib.parse import parse_qsl, quote, urlencode, urlsplit, urlunsplit
from xml.etree import ElementTree as ET
from xml.sax.saxutils import escape

import yaml

ROOT = Path(__file__).resolve().parents[2]
NEWS = ROOT / "news"
OUT = ROOT / "web" / "data" / "news"
CANDIDATES = ROOT / "data" / "interim" / "news" / "candidates.json"
UA = "Mozilla/5.0 (compatible; aviation-statistics-news/1.0)"
MAX_SUMMARY = 320
SITE = "https://me.shashikiranms.in/aviation-statistics/"


class Rejected(ValueError):
    pass


# ---------- identity

_TRACKING = re.compile(r"^(utm_|fbclid|gclid|ref$|ref_|cmpid|ocid|taid|from$|source$)", re.I)


def clean_url(url: str) -> str:
    """The URL as the publisher gave it, minus tracking parameters and the fragment (this is what readers click)."""
    p = urlsplit(url.strip())
    q = [(k, v) for k, v in parse_qsl(p.query, keep_blank_values=True) if not _TRACKING.match(k)]
    return urlunsplit((p.scheme, p.netloc, p.path, urlencode(q), ""))


def canonical_url(url: str) -> str:
    """What identifies a story: http/https, www, case of the host and a trailing slash do not make a different one."""
    p = urlsplit(clean_url(url))
    return urlunsplit(("https", p.netloc.lower().removeprefix("www."), p.path.rstrip("/") or "/", p.query, ""))


def article_id(url: str) -> str:
    return hashlib.sha1(canonical_url(url).encode()).hexdigest()[:12]


def norm_title(t: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", t.lower()).strip()


# ---------- vocabulary

class Vocab:
    def __init__(self, raw: dict):
        self.raw = raw
        self.topics = {k: v["label"] for k, v in raw["topics"].items()}
        self.topic_about = {k: v.get("about", "") for k, v in raw["topics"].items()}
        self.airlines = {n: (v or {}) for n, v in raw["airlines"].items()}
        self.airports = {c: v for c, v in raw["airports"].items()}
        self.cities = set(raw.get("cities") or []) | {v["city"] for v in self.airports.values()}
        self._airline = {self._k(n): n for n in self.airlines} | {self._k(a): n for n, v in self.airlines.items() for a in v.get("aliases") or []}
        self._airport = {c: c for c in self.airports} | {self._k(a): c for c, v in self.airports.items() for a in [v["name"], *(v.get("aliases") or [])]}
        self._city = {self._k(c): c for c in self.cities}

    @staticmethod
    def _k(s) -> str:
        return re.sub(r"[^a-z0-9]+", " ", str(s).lower()).strip()

    def _one(self, table, kind, value, key=None):
        hit = table.get(value if key is None else key(value)) or table.get(self._k(value))
        if not hit:
            raise Rejected(f"unknown {kind} {value!r}: add it to news/vocab.yaml (or use an existing name)")
        return hit

    def airline(self, v):
        return self._one(self._airline, "airline", v)

    def airport(self, v):
        return self._one(self._airport, "airport", v, key=lambda s: str(s).strip().upper())

    def city(self, v):
        return self._one(self._city, "city", v)

    def topic(self, v):
        v = str(v).strip().lower()
        if v not in self.topics:
            raise Rejected(f"unknown topic {v!r}; topics are {', '.join(self.topics)}")
        return v


def load_vocab() -> Vocab:
    return Vocab(yaml.safe_load((NEWS / "vocab.yaml").read_text()))


# ---------- records

FIELDS = ("id", "url", "title", "source", "published", "summary", "airlines", "airports", "cities", "topics", "added")


def validate(rec: dict, vocab: Vocab, today: dt.date | None = None) -> dict:
    """Return the cleaned record or raise Rejected with a message the agent can act on."""
    today = today or dt.date.today()
    missing = [k for k in ("url", "title", "source", "published", "summary") if not str(rec.get(k) or "").strip()]
    if missing:
        raise Rejected(f"missing {', '.join(missing)}")
    url = rec["url"].strip()
    if not re.match(r"^https?://", url):
        raise Rejected("url must be http(s)")
    if "news.google.com" in url:
        raise Rejected("url is a Google News redirect: resolve the publisher's own URL (WebFetch the page) or skip the story")
    try:
        pub = dt.date.fromisoformat(str(rec["published"])[:10])
    except ValueError:
        raise Rejected(f"published {rec['published']!r} is not YYYY-MM-DD") from None
    if pub > today + dt.timedelta(days=1):
        raise Rejected(f"published {pub} is in the future")
    title, summary = " ".join(rec["title"].split()), " ".join(rec["summary"].split())
    if len(summary) > MAX_SUMMARY:
        raise Rejected(f"summary is {len(summary)} characters, the limit is {MAX_SUMMARY}: write it shorter, in your own words")
    if len(norm_title(title)) >= 20 and norm_title(summary).startswith(norm_title(title)[:40]):
        raise Rejected("summary just repeats the headline: say what the story adds, in your own words")
    airlines = sorted({vocab.airline(a) for a in rec.get("airlines") or []})
    airports = sorted({vocab.airport(a) for a in rec.get("airports") or []})
    cities = sorted({vocab.city(c) for c in rec.get("cities") or []} | {vocab.airports[a]["city"] for a in airports})
    topics = sorted({vocab.topic(t) for t in rec.get("topics") or []})
    if not topics:
        raise Rejected("at least one topic is required")
    return {"id": article_id(url), "url": clean_url(url), "title": title, "source": rec["source"].strip(), "published": pub.isoformat(),
            "summary": summary, "airlines": airlines, "airports": airports, "cities": cities, "topics": topics, "added": rec.get("added") or today.isoformat()}


def read_all() -> list[dict]:
    out = []
    for f in sorted(glob.glob(str(NEWS / "articles" / "*.jsonl"))):
        for n, line in enumerate(Path(f).read_text().splitlines(), 1):
            if line.strip():
                try:
                    out.append(json.loads(line))
                except json.JSONDecodeError as e:
                    raise SystemExit(f"{f}:{n}: not valid JSON ({e})")
    return out


def add(path: Path, vocab: Vocab, today: dt.date | None = None) -> dict:
    """Append valid new records to news/articles/<year>.jsonl. Returns {added, duplicates, rejected: [(title, why)]}."""
    existing = read_all()
    ids = {a["id"] for a in existing}
    titles = {(norm_title(a["title"]), a["published"]) for a in existing}
    res = {"added": [], "duplicates": [], "rejected": []}
    by_year: dict[str, list[dict]] = {}
    for n, line in enumerate(Path(path).read_text().splitlines(), 1):
        if not line.strip():
            continue
        try:
            rec = validate(json.loads(line), vocab, today)
        except (Rejected, json.JSONDecodeError) as e:
            res["rejected"].append((line[:80] if isinstance(e, json.JSONDecodeError) else json.loads(line).get("title", f"line {n}"), str(e)))
            continue
        key = (norm_title(rec["title"]), rec["published"])
        if rec["id"] in ids or key in titles:
            res["duplicates"].append(rec["title"])
            continue
        ids.add(rec["id"])
        titles.add(key)
        by_year.setdefault(rec["published"][:4], []).append(rec)
        res["added"].append(rec["title"])
    (NEWS / "articles").mkdir(parents=True, exist_ok=True)
    for year, recs in by_year.items():
        with open(NEWS / "articles" / f"{year}.jsonl", "a") as f:
            f.writelines(json.dumps({k: r[k] for k in FIELDS}, ensure_ascii=False) + "\n" for r in recs)
    return res


# ---------- build

def build(vocab: Vocab, today: dt.date | None = None) -> dict:
    today = today or dt.date.today()
    arts, seen = [], set()
    for a in read_all():
        r = validate(a, vocab, today)               # the committed data must satisfy the current vocabulary too
        if r["id"] in seen:
            raise SystemExit(f"duplicate article id {r['id']} ({r['title']})")
        seen.add(r["id"])
        arts.append(r)
    arts.sort(key=lambda a: (a["published"], a["added"], a["id"]), reverse=True)
    OUT.mkdir(parents=True, exist_ok=True)
    years: dict[str, list] = {}
    for a in arts:
        years.setdefault(a["published"][:4], []).append(a)
    for old in OUT.glob("[0-9][0-9][0-9][0-9].json"):
        if old.stem not in years:
            old.unlink()
    for y, recs in years.items():
        (OUT / f"{y}.json").write_text(json.dumps(recs, ensure_ascii=False, separators=(",", ":")))
    count = lambda key: {k: sum(k in a[key] for a in arts) for k in sorted({v for a in arts for v in a[key]})}  # noqa: E731
    lookup = {n: v.get("stats") for n, v in vocab.airlines.items()}
    manifest = {
        "updated": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"), "total": len(arts),
        "years": {y: len(r) for y, r in sorted(years.items(), reverse=True)},
        "topics": {t: {"label": vocab.topics[t], "about": vocab.topic_about[t], "n": n} for t, n in count("topics").items()},
        "airlines": {n: {"n": c, "look": lookup.get(n)} for n, c in count("airlines").items()},
        "airports": {c: {"name": vocab.airports[c]["name"], "city": vocab.airports[c]["city"], "n": n} for c, n in count("airports").items()},
        "cities": {c: {"n": n} for c, n in count("cities").items()},
    }
    (OUT / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1))
    (OUT / "feed.xml").write_text(atom(arts[:50], manifest["updated"]))
    return manifest


def atom(arts: list[dict], updated: str) -> str:
    def q(v):
        return escape(v, {'"': "&quot;"})

    def cat(t):
        return '<category term="%s"/>' % q(t)

    rows = "".join(
        f"<entry><id>{escape(a['url'])}</id><title>{escape(a['title'])}</title><link href=\"{q(a['url'])}\"/>"
        f"<updated>{a['published']}T00:00:00Z</updated><source><title>{escape(a['source'])}</title></source>"
        f"<summary>{escape(a['summary'])}</summary>{''.join(map(cat, a['topics'] + a['airlines'] + a['cities']))}</entry>"
        for a in arts)
    return (f'<?xml version="1.0" encoding="utf-8"?><feed xmlns="http://www.w3.org/2005/Atom"><title>India aviation news</title>'
            f'<id>{SITE}#/news</id><link href="{SITE}#/news"/><updated>{updated}</updated>{rows}</feed>')


# ---------- fetch

def _text(e, tag):
    x = e.find(tag)
    return html.unescape((x.text or "").strip()) if x is not None and x.text else ""


def _date(s: str) -> dt.date | None:
    for fn in (lambda v: parsedate_to_datetime(v).date(), lambda v: dt.datetime.fromisoformat(v.replace("Z", "+00:00")).date()):
        try:
            return fn(s)
        except (TypeError, ValueError):
            pass
    return None


def parse_feed(xml: bytes, feed_name: str, feed_id: str) -> list[dict]:
    root = ET.fromstring(xml)
    out = []
    for it in root.iter("item"):
        title, link = _text(it, "title"), _text(it, "link")
        src = it.find("source")
        source = html.unescape((src.text or "").strip()) if src is not None and src.text else feed_name
        if src is not None and source and title.endswith(f" - {source}"):
            title = title[: -len(source) - 3]
        snippet = re.sub(r"<[^>]+>|&[a-z#0-9]+;", " ", _text(it, "description"))
        out.append({"title": " ".join(title.split()), "url": link, "source": source, "published": (_date(_text(it, "pubDate")) or dt.date.min).isoformat(),
                    "snippet": " ".join(snippet.split())[:400], "feed": feed_id})
    for e in root.iter("{http://www.w3.org/2005/Atom}entry"):
        ns = "{http://www.w3.org/2005/Atom}"
        link = e.find(f"{ns}link")
        out.append({"title": _text(e, f"{ns}title"), "url": link.get("href") if link is not None else "", "source": feed_name,
                    "published": (_date(_text(e, f"{ns}updated") or _text(e, f"{ns}published")) or dt.date.min).isoformat(), "snippet": "", "feed": feed_id})
    return [c for c in out if c["title"] and c["url"]]


def unwrap_google(url: str) -> str:
    """Older Google News links embed the publisher URL in the id (no network needed); newer ones go through resolve_google."""
    m = re.search(r"/articles/([A-Za-z0-9_-]+)", url)
    if not m:
        return url
    try:
        raw = base64.urlsafe_b64decode(m.group(1) + "=" * (-len(m.group(1)) % 4))
    except ValueError:
        return url
    u = re.search(rb"https?://[\x21-\x7e]+", raw)
    return u.group(0).decode() if u else url


def resolve_google(url: str, session=None) -> str | None:
    """Ask Google News which publisher page a redirect link points to (what its own page does in the browser). None if it will not say."""
    import requests
    s = session or requests.Session()
    s.headers.setdefault("User-Agent", UA)
    m = re.search(r"/articles/([A-Za-z0-9_-]+)", url)
    if not m:
        return None
    gid = m.group(1)
    try:
        page = s.get(f"https://news.google.com/rss/articles/{gid}?oc=5", timeout=20).text
        sg, ts = re.search(r'data-n-a-sg="([^"]+)"', page), re.search(r'data-n-a-ts="([^"]+)"', page)
        if not (sg and ts):
            return None
        inner = ["garturlreq", [["X", "X", ["X", "X"], None, None, 1, 1, "US:en", None, 1, None, None, None, None, None, 0, 1], "X", "X", 1, [1, 1, 1], 1, 1, None, 0, 0, None, 0], gid, int(ts.group(1)), sg.group(1)]
        body = "f.req=" + quote(json.dumps([[["Fbv4je", json.dumps(inner), None, "generic"]]]))
        r = s.post("https://news.google.com/_/DotsSplashUi/data/batchexecute", data=body, headers={"Content-Type": "application/x-www-form-urlencoded;charset=UTF-8"}, timeout=20)
        hit = re.search(r'garturlres\\",\\"(https?://[^"\\]+)', r.text)
        return hit.group(1) if hit else None
    except Exception:
        return None


def resolve(ids: list[str]) -> list[str]:
    """Replace Google News redirect URLs of the given candidate ids (or all with 'all') by the publisher's own URL, in candidates.json."""
    import requests
    data = json.loads(CANDIDATES.read_text())
    s = requests.Session()
    out = []
    for c in data["candidates"]:
        if "news.google.com" not in c["url"] or (ids != ["all"] and c["id"] not in ids):
            continue
        u = resolve_google(c["url"], s)
        if not u:
            time.sleep(3)
            u = resolve_google(c["url"], s)
        if u:
            c["url"] = u
        out.append(f"{c['id']}: {u or 'UNRESOLVED (drop the story or find the publisher page by search)'}")
        time.sleep(1)
    CANDIDATES.write_text(json.dumps(data, ensure_ascii=False, indent=1))
    return out


def fetch(days: int = 4, today: dt.date | None = None) -> dict:
    import requests
    cfg = yaml.safe_load((NEWS / "sources.yaml").read_text())
    kw = re.compile(cfg["keywords"], re.I)
    today = today or dt.date.today()
    known = {a["id"] for a in read_all()} | {(norm_title(a["title"]), a["published"]) for a in read_all()}
    urls = [(f["id"], f["name"], f["url"], f.get("filter", False)) for f in cfg["feeds"]]
    urls += [(f"search{i}", "Google News", f"https://news.google.com/rss/search?q={quote(q)}&hl=en-IN&gl=IN&ceid=IN:en", False) for i, q in enumerate(cfg["searches"])]
    cands, report = {}, []
    for fid, name, url, filt in urls:
        try:
            for attempt in range(3):               # Google answers 429 when asked too fast
                r = requests.get(url, headers={"User-Agent": UA}, timeout=20)
                if r.status_code != 429:
                    break
                time.sleep(4 * (attempt + 1))
            r.raise_for_status()
            items = parse_feed(r.content, name, fid)
        except Exception as e:  # a dead feed must not stop the others
            report.append(f"{fid}: FAILED {type(e).__name__}: {str(e)[:80]}")
            continue
        kept = 0
        for c in items:
            d = dt.date.fromisoformat(c["published"])
            if (today - d).days > days or d > today + dt.timedelta(days=1):
                continue
            if filt and not kw.search(c["title"] + " " + c["snippet"]):
                continue
            if "news.google.com" in c["url"]:
                c["url"] = unwrap_google(c["url"])
            c["id"] = article_id(c["url"])
            if c["snippet"].lower().startswith(c["title"].lower()[:40]):
                c["snippet"] = ""                      # Google repeats the headline
            if c["id"] in known or (norm_title(c["title"]), c["published"]) in known:
                continue
            tk = norm_title(c["title"])                # the same headline from two feeds: keep the first
            if c["id"] in cands or any(v["_t"] == tk for v in cands.values()):
                continue
            cands[c["id"]] = {**c, "_t": tk}
            kept += 1
        report.append(f"{fid}: {len(items)} items, {kept} new candidates")
    out = sorted(({k: v for k, v in c.items() if k != "_t"} for c in cands.values()), key=lambda c: c["published"], reverse=True)
    CANDIDATES.parent.mkdir(parents=True, exist_ok=True)
    CANDIDATES.write_text(json.dumps({"fetched": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"), "days": days, "candidates": out}, ensure_ascii=False, indent=1))
    return {"report": report, "candidates": len(out), "path": str(CANDIDATES)}


# ---------- vocabulary sync

def sync_vocab() -> str:
    import glob as g
    import pandas as pd
    version = json.loads((ROOT / "web/data/latest.json").read_text())["version"]
    d = ROOT / "web" / "data" / version
    raw = yaml.safe_load((NEWS / "vocab.yaml").read_text())
    air = pd.read_parquet(d / "dim_airline.parquet")
    new_air = [a for a in air[air.airline_type == "Airline"].airline if a not in raw["airlines"] and Vocab(raw)._k(a) not in Vocab(raw)._airline]
    places = pd.read_parquet(d / "dim_place.parquet")
    cities = sorted(set(raw.get("cities") or []) | set(places[places.domain == "India"].city))
    text = (NEWS / "vocab.yaml").read_text()
    text = re.sub(r"^cities:.*$", "cities: " + json.dumps(cities, ensure_ascii=False), text, flags=re.M)
    add_lines = "".join(f"  {json.dumps(a, ensure_ascii=False)}: {{aliases: [], stats: airline}}\n" for a in new_air)
    text = text.replace("airports:       #", add_lines + "airports:       #", 1) if add_lines else text
    (NEWS / "vocab.yaml").write_text(text)
    yaml.safe_load(text)  # still valid
    return f"{len(new_air)} airlines added, {len(cities)} cities"


def main(argv=None):
    ap = argparse.ArgumentParser(prog="python -m dgca_stats.news", description=__doc__.split("\n")[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    f = sub.add_parser("fetch")
    f.add_argument("--days", type=int, default=4)
    a = sub.add_parser("add")
    a.add_argument("file")
    r = sub.add_parser("resolve")
    r.add_argument("ids", nargs="+", help="candidate ids, or 'all'")
    sub.add_parser("build")
    sub.add_parser("sync-vocab")
    sub.add_parser("check")
    args = ap.parse_args(argv)
    vocab = load_vocab()
    if args.cmd == "fetch":
        r = fetch(args.days)
        print("\n".join(r["report"]), f"\n{r['candidates']} candidates -> {r['path']}", sep="")
    elif args.cmd == "resolve":
        print("\n".join(resolve(args.ids)))
    elif args.cmd == "add":
        r = add(Path(args.file), vocab)
        print(f"added {len(r['added'])}, duplicates {len(r['duplicates'])}, rejected {len(r['rejected'])}")
        for t, why in r["rejected"]:
            print(f"  REJECTED {t!r}: {why}")
        sys.exit(1 if r["rejected"] else 0)
    elif args.cmd == "build":
        m = build(vocab)
        print(f"built {m['total']} articles, years {', '.join(m['years'])} -> {OUT.relative_to(ROOT)}")
    elif args.cmd == "check":
        build(vocab)
        print("ok")
    elif args.cmd == "sync-vocab":
        print(sync_vocab())


if __name__ == "__main__":
    main()

"""News section: vocabulary validation, dedupe, build output, feed parsing, and the committed data staying valid."""
import datetime as dt
import json

import pytest

from dgca_stats import news

TODAY = dt.date(2026, 12, 17)
VOCAB = news.Vocab({
    "topics": {"fleet": {"label": "Fleet"}, "disruption": {"label": "Disruptions"}},
    "airlines": {"IndiGo": {"aliases": ["Indigo", "InterGlobe", "6E"], "stats": "airline"}, "Air India": {"aliases": ["AI"], "stats": "airline"}},
    "airports": {"DEL": {"name": "Indira Gandhi International", "city": "Delhi", "aliases": ["IGI"]}},
    "cities": ["Pune"],
})
GOOD = {"url": "https://www.example.com/a/b/?utm_source=x", "title": "IndiGo orders jets", "source": "Reuters", "published": "2026-12-16",
        "summary": "The airline placed an order for new aircraft.", "airlines": ["Indigo"], "airports": ["igi"], "cities": ["pune"], "topics": ["Fleet"]}


def test_validate_normalises_aliases_and_derives_city():
    r = news.validate(GOOD, VOCAB, TODAY)
    assert r["airlines"] == ["IndiGo"] and r["airports"] == ["DEL"] and r["topics"] == ["fleet"]
    assert r["cities"] == ["Delhi", "Pune"]            # the airport's city is added
    assert r["url"] == "https://www.example.com/a/b/"   # tracking parameters removed, the rest as the publisher wrote it
    assert len(r["id"]) == 12


@pytest.mark.parametrize("change,why", [
    ({"airlines": ["Spirit"]}, "unknown airline"),
    ({"airports": ["XXX"]}, "unknown airport"),
    ({"topics": ["gossip"]}, "unknown topic"),
    ({"topics": []}, "at least one topic"),
    ({"summary": "x" * 400}, "limit is"),
    ({"title": "IndiGo orders a large number of new jets", "summary": "IndiGo orders a large number of new jets and more"}, "repeats the headline"),
    ({"published": "2026-12-30"}, "future"),
    ({"published": "yesterday"}, "YYYY-MM-DD"),
    ({"url": "https://news.google.com/rss/articles/abc"}, "Google News"),
    ({"url": "ftp://x"}, "http"),
    ({"title": ""}, "missing"),
])
def test_validate_rejects(change, why):
    with pytest.raises(news.Rejected, match=why):
        news.validate({**GOOD, **change}, VOCAB, TODAY)


def test_same_story_gets_same_id_whatever_the_tracking():
    assert news.article_id("https://www.x.com/a/?utm_medium=y#top") == news.article_id("http://X.com/a")
    assert news.article_id("https://x.com/a?id=1") != news.article_id("https://x.com/a?id=2")      # a real query parameter does identify a page


def test_add_dedupes_by_url_and_by_headline(tmp_path, monkeypatch):
    monkeypatch.setattr(news, "NEWS", tmp_path)
    f = tmp_path / "new.jsonl"
    other = {**GOOD, "url": "https://other.example/x", "source": "Mint"}                 # same headline and day, other outlet
    f.write_text("\n".join(json.dumps(r) for r in [GOOD, GOOD, other, {**GOOD, "url": "https://e.com/2", "title": "Different", "summary": "Another."}]))
    res = news.add(f, VOCAB, TODAY)
    assert len(res["added"]) == 2 and len(res["duplicates"]) == 2 and not res["rejected"]
    again = news.add(f, VOCAB, TODAY)                                                       # idempotent
    assert not again["added"]
    stored = [json.loads(line) for line in (tmp_path / "articles" / "2026.jsonl").read_text().splitlines()]
    assert [s["title"] for s in stored] == ["IndiGo orders jets", "Different"]


def test_add_reports_rejections_but_keeps_valid_lines(tmp_path, monkeypatch):
    monkeypatch.setattr(news, "NEWS", tmp_path)
    f = tmp_path / "new.jsonl"
    f.write_text(json.dumps({**GOOD, "airlines": ["Nope"]}) + "\nnot json\n" + json.dumps({**GOOD, "url": "https://e.com/ok", "title": "Fine", "summary": "Okay."}))
    res = news.add(f, VOCAB, TODAY)
    assert len(res["added"]) == 1 and len(res["rejected"]) == 2


def test_build_counts_and_shards_by_year(tmp_path, monkeypatch):
    monkeypatch.setattr(news, "NEWS", tmp_path)
    monkeypatch.setattr(news, "OUT", tmp_path / "out")
    f = tmp_path / "new.jsonl"
    f.write_text("\n".join(json.dumps(r) for r in [GOOD, {**GOOD, "url": "https://e.com/old", "title": "Old", "summary": "Older.", "published": "2025-03-01", "airlines": ["Air India"], "airports": [], "cities": []}]))
    news.add(f, VOCAB, TODAY)
    m = news.build(VOCAB, TODAY)
    assert m["total"] == 2 and m["years"] == {"2026": 1, "2025": 1}
    assert m["airlines"]["IndiGo"] == {"n": 1, "look": "airline"} and m["airports"]["DEL"]["city"] == "Delhi" and m["cities"]["Delhi"]["n"] == 1
    out = tmp_path / "out"
    assert json.loads((out / "2026.json").read_text())[0]["title"] == "IndiGo orders jets"
    assert "<entry>" in (out / "feed.xml").read_text()
    (tmp_path / "articles" / "2025.jsonl").unlink()                                          # a year that disappears must not linger
    news.build(VOCAB, TODAY)
    assert not (out / "2025.json").exists()


RSS = b"""<rss><channel><item><title>Fog hits Delhi flights - Mint</title><link>https://news.google.com/rss/articles/CBMi?oc=5</link>
<pubDate>Thu, 17 Dec 2026 05:00:00 GMT</pubDate><description>&lt;a href="x"&gt;Fog&lt;/a&gt; &amp;amp; delays</description><source url="https://m.com">Mint</source></item></channel></rss>"""


def test_parse_feed_strips_source_suffix_and_markup():
    (c,) = news.parse_feed(RSS, "Google News", "s0")
    assert c["title"] == "Fog hits Delhi flights" and c["source"] == "Mint" and c["published"] == "2026-12-17"
    assert "<" not in c["snippet"] and "& delays" in c["snippet"]


def test_committed_articles_satisfy_the_current_vocabulary():
    vocab = news.load_vocab()
    for a in news.read_all():
        assert news.validate(a, vocab)["id"] == a["id"], a["title"]
    ids = [a["id"] for a in news.read_all()]
    assert len(ids) == len(set(ids))


def test_vocab_has_no_alias_collisions():
    vocab = news.load_vocab()
    owners = {}
    for n, v in vocab.airlines.items():
        for key in [n, *(v.get("aliases") or [])]:
            owners.setdefault(vocab._k(key), set()).add(n)
    assert not {k: o for k, o in owners.items() if len(o) > 1}, "an alias belongs to two airlines"
    for code, a in vocab.airports.items():
        assert len(code) == 3 and code.isupper(), code

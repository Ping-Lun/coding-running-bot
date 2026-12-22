from pathlib import Path

import pytest

from app import db, ai, config
from app.sources import news

FX = Path(__file__).parent / "fixtures"


class R:
    def __init__(self, t):
        self.text = t
        self.content = t.encode("utf-8")


@pytest.fixture
def feeds(monkeypatch):
    pages = {news.FEEDS[0][1]: (FX / "news_yahoo.xml").read_text(encoding="utf-8"),
             news.FEEDS[1][1]: (FX / "news_cnyes.xml").read_text(encoding="utf-8")}
    monkeypatch.setattr(news.requests, "get", lambda url, **k: R(pages[url]))


def test_parse_feed(feeds):
    items = news.fetch()
    assert len(items) == 16
    assert all(i["title"] and i["url"].startswith("http") and i["published"] for i in items)
    assert items == sorted(items, key=lambda i: i["published"], reverse=True)
    assert {i["source"] for i in items} == {"Yahoo股市", "鉅亨網"}


def test_dedupe(feeds, monkeypatch):
    one = news.FEEDS[0]
    monkeypatch.setattr(news, "FEEDS", [one, one])
    assert len(news.fetch()) == 8


def test_refresh_skips_summary_without_ai(feeds, tmp_path):
    conn = db.connect(tmp_path / "t.db")
    s = config.Settings("pw", None, 5.0, tmp_path, "x" * 64)
    assert news.refresh(conn, s) == 16
    assert conn.execute("select count(*) from news_summary").fetchone()[0] == 0
    assert news.refresh(conn, s) == 0


def test_refresh_writes_summary(feeds, tmp_path, monkeypatch):
    conn = db.connect(tmp_path / "t.db")
    s = config.Settings("pw", "k", 5.0, tmp_path, "x" * 64)
    monkeypatch.setattr(ai, "summarize_news", lambda c, st, titles: f"{len(titles)} 則重點")
    news.refresh(conn, s)
    assert conn.execute("select text from news_summary").fetchone()[0] == "16 則重點"


def test_rejects_non_http_links():
    xml = "<rss><channel><item><title>x</title><link>javascript:alert(1)</link></item>" \
          "<item><title>y</title><link>https://ok.example/a</link></item></channel></rss>"
    assert [i["url"] for i in news._parse("s", xml)] == ["https://ok.example/a"]

"""台股新聞 RSS（Yahoo 股市台股動態、鉅亨網台股新聞）。"""
import datetime as dt
import logging
import html
import re
from email.utils import parsedate_to_datetime

import requests

from .common import H

log = logging.getLogger(__name__)
FEEDS = [("Yahoo股市", "https://tw.stock.yahoo.com/rss?category=tw-market"),
         ("鉅亨網", "https://news.cnyes.com/rss/v1/news/category/tw_stock")]
TZ = dt.timezone(dt.timedelta(hours=8))


def _tag(block, name):
    m = re.search(rf"<{name}[^>]*>(.*?)</{name}>", block, re.S)
    if not m:
        return ""
    v = m.group(1).strip()
    if v.startswith("<![CDATA["):
        v = v[9:-3]
    return html.unescape(v).strip()


def _parse(source, xml_text):
    """寬鬆解析：真實 RSS 常有未跳脫的 &，標準 XML 解析器會失敗。"""
    out = []
    for block in re.findall(r"<item>(.*?)</item>", xml_text, re.S):
        title, url, pub = _tag(block, "title"), _tag(block, "link"), _tag(block, "pubDate")
        try:
            when = parsedate_to_datetime(pub).astimezone(TZ).isoformat(timespec="minutes")
        except Exception:
            when = dt.datetime.now(TZ).isoformat(timespec="minutes")
        if title and url.startswith(("http://", "https://")):
            out.append({"url": url, "published": when, "title": title, "source": source})
    return out


def fetch() -> list[dict]:
    seen, items = set(), []
    for source, url in FEEDS:
        try:
            for i in _parse(source, requests.get(url, headers=H, timeout=20).text):
                if i["url"] not in seen:
                    seen.add(i["url"])
                    items.append(i)
        except Exception:
            log.exception("新聞來源 %s 抓取失敗", source)
    return sorted(items, key=lambda i: i["published"], reverse=True)


def refresh(conn, settings) -> int:
    from .. import ai
    before = conn.execute("select count(*) from news").fetchone()[0]
    conn.executemany("insert or ignore into news values(:url,:published,:title,:source)", fetch())
    conn.commit()
    added = conn.execute("select count(*) from news").fetchone()[0] - before
    today = dt.date.today().isoformat()
    has = conn.execute("select 1 from news_summary where date=?", (today,)).fetchone()
    if added and (not has or added >= 5):
        titles = [r[0] for r in conn.execute("select title from news order by published desc limit 30")]
        try:
            text = ai.summarize_news(conn, settings, titles)
            conn.execute("insert or replace into news_summary values(?,?)", (today, text))
            conn.commit()
        except ai.AIUnavailable as e:
            log.info("略過新聞摘要：%s", e)
    return added

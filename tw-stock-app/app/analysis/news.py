"""Tavily 新聞搜尋（中文查詢：股名＋代號）與簡單、透明的中英文關鍵字情緒分數。

金鑰只從環境變數 TAVILY_API_KEY 讀取。情緒分數只是標題與摘要的關鍵字計數，
不是股價預測。
"""
from __future__ import annotations

import os
import re
from dataclasses import dataclass, field
from datetime import datetime
from email.utils import parsedate_to_datetime
from urllib.parse import urlparse

import requests

TAVILY_URL = "https://api.tavily.com/search"

POSITIVE_WORDS = {
    "beat", "beats", "surge", "surges", "soar", "soars", "rally", "rallies", "record",
    "upgrade", "upgraded", "outperform", "strong", "growth", "gain", "gains", "jump",
    "jumps", "raises", "raised", "bullish", "profit", "expands", "partnership", "approval",
    "buyback", "dividend", "tops", "exceeds", "rebound", "climbs", "wins",
}
NEGATIVE_WORDS = {
    "miss", "misses", "plunge", "plunges", "fall", "falls", "drop", "drops", "slump",
    "downgrade", "downgraded", "underperform", "weak", "lawsuit", "probe", "investigation",
    "antitrust", "fine", "fined", "recall", "cut", "cuts", "layoffs", "bearish", "loss",
    "losses", "decline", "declines", "warning", "warns", "tariff", "tariffs", "ban",
    "sinks", "tumbles", "slides", "risk", "concern", "concerns", "delay", "delays",
}

# 中文正負面詞（以子字串計數，只收兩字以上的詞；長詞先算並遮掉，避免重疊詞重複計算）
POSITIVE_ZH = [
    "上漲", "大漲", "漲停", "攻頂", "新高", "創高", "看好", "看多", "買超", "加碼", "調升", "上修",
    "成長", "增長", "獲利", "優於預期", "超乎預期", "營收創", "強勁", "樂觀", "利多", "回升", "反彈",
    "訂單", "擴產", "受惠", "配息", "股利", "旺季", "突破",
]
NEGATIVE_ZH = [
    "下跌", "大跌", "重挫", "跌停", "崩跌", "暴跌", "新低", "看淡", "看空", "賣超", "減碼", "調降",
    "下修", "衰退", "虧損", "不如預期", "低於預期", "疲弱", "悲觀", "利空", "砍單", "裁員", "罰款",
    "調查", "訴訟", "關稅", "制裁", "警訊", "風險", "淡季", "失守", "跌破",
]


@dataclass
class NewsItem:
    title: str
    url: str
    source: str
    published: str  # YYYY-MM-DD 或「未提供」
    snippet: str
    sentiment: float  # -1 ~ 1


@dataclass
class NewsResult:
    ticker: str
    items: list[NewsItem] = field(default_factory=list)
    error: str | None = None
    has_key: bool = True

    @property
    def avg_sentiment(self) -> float | None:
        if not self.items:
            return None
        return sum(i.sentiment for i in self.items) / len(self.items)


def get_api_key() -> str | None:
    key = os.environ.get("TAVILY_API_KEY", "").strip()
    return key or None


def keyword_counts(text: str) -> tuple[int, int]:
    text = text or ""
    words = re.findall(r"[a-z]+", text.lower())
    pos = sum(w in POSITIVE_WORDS for w in words)
    neg = sum(w in NEGATIVE_WORDS for w in words)
    # 正負詞一起依長度遮罩，避免互相包含的詞重複計算
    masked = text
    for w in sorted(POSITIVE_ZH + NEGATIVE_ZH, key=len, reverse=True):
        n = masked.count(w)
        if n:
            if w in POSITIVE_ZH:
                pos += n
            else:
                neg += n
            masked = masked.replace(w, "　" * len(w))
    return pos, neg


def keyword_sentiment(text: str) -> float:
    """(正面詞數 − 負面詞數) ÷ (正面詞數 + 負面詞數)，沒有關鍵字則為 0。中英文都算。"""
    pos, neg = keyword_counts(text)
    return 0.0 if pos + neg == 0 else (pos - neg) / (pos + neg)


def _format_date(raw: str | None) -> str:
    if not raw:
        return "未提供"
    for parser in (lambda s: parsedate_to_datetime(s), lambda s: datetime.fromisoformat(s.replace("Z", "+00:00"))):
        try:
            return parser(raw).strftime("%Y-%m-%d")
        except Exception:
            continue
    return raw[:10]


def _source(url: str) -> str:
    host = urlparse(url).netloc.lower()
    return host[4:] if host.startswith("www.") else host or "未知來源"


def parse_results(ticker: str, payload: dict) -> NewsResult:
    items = []
    for r in payload.get("results", []) or []:
        url = r.get("url", "")
        title = (r.get("title") or "").strip() or "(無標題)"
        snippet = (r.get("content") or "").strip()
        items.append(
            NewsItem(
                title=title,
                url=url,
                source=_source(url),
                published=_format_date(r.get("published_date")),
                snippet=snippet[:300],
                sentiment=keyword_sentiment(f"{title} {snippet}"),
            )
        )
    # 有日期的依新到舊，沒有日期的放最後
    items.sort(key=lambda i: (i.published[:1].isdigit(), i.published), reverse=True)
    return NewsResult(ticker, items)


def search_news(ticker: str, company: str | None = None, days: int = 14, max_results: int = 6,
                api_key: str | None = None, timeout: int = 20) -> NewsResult:
    key = api_key or get_api_key()
    if not key:
        return NewsResult(ticker, error="未設定環境變數 TAVILY_API_KEY，新聞功能停用", has_key=False)
    query = f"{company or ''} {ticker} 股票 新聞".strip()
    try:
        resp = requests.post(
            TAVILY_URL,
            json={"query": query, "topic": "news", "days": days, "max_results": max_results,
                  "search_depth": "basic"},
            headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
            timeout=timeout,
        )
        if resp.status_code != 200:
            return NewsResult(ticker, error=f"Tavily 回應錯誤（HTTP {resp.status_code}）")
        return parse_results(ticker, resp.json())
    except Exception as exc:
        return NewsResult(ticker, error=f"Tavily 連線失敗：{type(exc).__name__}")

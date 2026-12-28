"""「分析」頁的整合：抓一年真實股價（yfinance，有快取）→ 指標 → 新聞訊號 → 可調權重評分 → 回測。

新聞訊號用持股助理自己抓的新聞標題（Yahoo、鉅亨），標題提到股名或代號才算。
抓不到價格就明白回報，絕不產生模擬資料。評分是相對排序參考，不是股價預測，也不保證獲利。
"""
from __future__ import annotations

import datetime as dt
import threading
import time
from concurrent.futures import ThreadPoolExecutor

from . import charts
from .backtest import run_backtest, tw_costs
from .data import PriceResult, fetch_history
from .indicators import compute_snapshot, with_indicators
from .news import keyword_sentiment
from .scoring import (COMPONENT_LABELS, COMPONENT_RULES, DEFAULT_WEIGHTS, explain_row, rank_stocks,
                      risk_notes, summary_text)
from .tw_symbols import DEFAULT_CODES, TwSymbol, parse_inputs, resolve

MAX_STOCKS = 8
NEWS_DAYS = 14


class PriceCache:
    """以代號快取 yfinance 結果；只快取成功的，失敗下次重抓。"""

    def __init__(self, ttl_sec: int = 6 * 3600, fetch=None):
        self.ttl, self._fetch = ttl_sec, fetch
        self._d: dict[str, tuple[float, PriceResult]] = {}
        self._lock = threading.Lock()

    def get(self, sym: TwSymbol) -> PriceResult:
        with self._lock:
            hit = self._d.get(sym.code)
            if hit and time.time() - hit[0] < self.ttl:
                return hit[1]
        res = (self._fetch or fetch_history)(sym, "1y")
        if res.ok:
            with self._lock:
                self._d[sym.code] = (time.time(), res)
        return res


def parse_weights(form) -> dict:
    w = {}
    for k, default in DEFAULT_WEIGHTS.items():
        try:
            v = int(float(form.get(f"w_{k}", default)))
        except (TypeError, ValueError):
            v = default
        w[k] = max(0, min(100, v))
    return w


def news_for(conn, sym: TwSymbol, days: int = NEWS_DAYS, now: dt.datetime | None = None) -> list[dict]:
    now = now or dt.datetime.now()
    since = (now - dt.timedelta(days=days)).isoformat()
    keys = [sym.code] + ([sym.name] if sym.name != sym.code else [])
    out, seen = [], set()
    for r in conn.execute("select url, published, title, source from news where published >= ? order by published desc",
                          (since,)):
        title = (r["title"] or "").strip()
        if title in seen:  # 同一則新聞被兩個來源轉載，只算一次
            continue
        if any(k in title for k in keys):
            seen.add(title)
            out.append({"url": r["url"], "published": (r["published"] or "")[:16].replace("T", " "),
                        "title": r["title"], "source": r["source"], "sentiment": keyword_sentiment(r["title"])})
    return out


def avg_sentiment(items: list[dict]) -> float | None:
    return sum(i["sentiment"] for i in items) / len(items) if items else None


def analyze(conn, codes_text: str, weights: dict, cache: PriceCache, now: dt.datetime | None = None) -> dict:
    syms, unknown = parse_inputs(codes_text) if codes_text.strip() else ([resolve(c) for c in DEFAULT_CODES], [])
    syms = syms[:MAX_STOCKS]
    rows, failed, meta = [], [], {}
    with ThreadPoolExecutor(max_workers=MAX_STOCKS) as ex:  # 同時抓，不要一檔等一檔
        prices = list(ex.map(cache.get, syms))
    for s, pr in zip(syms, prices):
        if not pr.ok:
            failed.append({"code": s.code, "label": s.label, "error": pr.error})
            continue
        news = news_for(conn, s, now=now)
        meta[s.code] = {"sym": s, "price": pr, "news": news}
        rows.append({"ticker": s.code, "snapshot": compute_snapshot(pr.df), "news_sentiment": avg_sentiment(news)})

    ranked = []
    df = rank_stocks(rows, weights)
    for rec in (df.to_dict("records") if not df.empty else []):
        m = meta[rec["ticker"]]
        rec = {k: (None if isinstance(v, float) and v != v else v) for k, v in rec.items()}  # NaN → None
        rec.update(name=m["sym"].name, label=m["sym"].label, news=m["news"][:6], news_count=len(m["news"]),
                   fetched_at=m["price"].fetched_at, warn=m["price"].error)
        rec["explain"] = explain_row(rec, weights)
        rec["risks"] = risk_notes(rec, bool(m["news"]))
        rec["summary"] = summary_text(rec)
        ind = with_indicators(m["price"].df)
        rec["chart"] = charts.line_chart([("收盤", ind["Close"], "#1e3a8a"), ("20 日均線", ind["SMA20"], "#f59e0b"),
                                          ("50 日均線", ind["SMA50"], "#10b981")])
        ranked.append(rec)
    return {"ranked": ranked, "failed": failed, "unknown": unknown, "symbols": syms,
            "labels": COMPONENT_LABELS, "rules": COMPONENT_RULES, "weights": weights}


def backtest(cache: PriceCache, sym: TwSymbol, fast: int = 20, slow: int = 50, fee_discount: float = 1.0) -> dict:
    buy_cost, sell_cost = tw_costs(sym.is_etf, fee_discount)
    out = {"sym": sym, "fast": fast, "slow": slow, "fee_discount": fee_discount, "buy_cost": buy_cost,
           "sell_cost": sell_cost, "error": None}
    if not (2 <= fast < slow <= 200):
        out["error"] = "短天期均線要小於長天期均線（範圍 2～200 天）"
        return out
    pr = cache.get(sym)
    if not pr.ok:
        out["error"] = pr.error
        return out
    try:
        res = run_backtest(pr.df["Adj Close"], fast, slow, buy_cost, sell_cost)
    except ValueError as e:
        out["error"] = str(e)
        return out
    f = res.frame
    out.update(strategy=res.strategy, buy_hold=res.buy_hold, start=res.start, end=res.end,
               chart=charts.line_chart([("均線策略", f["strat_equity"], "#1e3a8a"), ("買入持有", f["bh_equity"], "#94a3b8")],
                                       pct=True))
    return out

"""分析頁的整合邏輯：新聞比對、權重解析、快取、排名、回測、SVG 圖。

價格一律由測試注入（合成資料只存在測試裡），不連網。
"""
import datetime as dt

import numpy as np
import pandas as pd
import pytest

from app import db
from app.analysis import charts, service
from app.analysis.data import PriceResult
from app.analysis.tw_symbols import TwSymbol


def _frame(n=260, drift=0.001, seed=1):
    rng = np.random.default_rng(seed)
    idx = pd.bdate_range("2025-12-01", periods=n)
    close = 100 * np.exp(np.cumsum(rng.normal(drift, 0.015, n)))
    return pd.DataFrame({"Open": close, "High": close * 1.01, "Low": close * 0.99, "Close": close,
                         "Adj Close": close, "Volume": 1000}, index=idx)


@pytest.fixture
def conn(tmp_path):
    c = db.connect(tmp_path / "t.db")
    now = dt.datetime(2026, 12, 28, 10)
    rows = [
        ("u1", (now - dt.timedelta(days=1)).isoformat(), "台積電營收創新高 法人看好", "鉅亨"),
        ("u2", (now - dt.timedelta(days=2)).isoformat(), "2330 外資買超", "Yahoo"),
        ("u3", (now - dt.timedelta(days=3)).isoformat(), "鴻海遭調查 股價重挫", "鉅亨"),
        ("u4", (now - dt.timedelta(days=40)).isoformat(), "台積電大跌", "鉅亨"),  # 太舊，不算
        ("u5", (now - dt.timedelta(days=1)).isoformat(), "大盤今日整理", "Yahoo"),
    ]
    c.executemany("insert into news values(?,?,?,?)", rows)
    c.commit()
    return c


NOW = dt.datetime(2026, 12, 28, 12)


def test_news_matches_name_or_code_within_window(conn):
    items = service.news_for(conn, TwSymbol("2330", "台積電", "上市", "股票"), days=14, now=NOW)
    assert [i["url"] for i in items] == ["u1", "u2"]
    assert all(i["sentiment"] > 0 for i in items)


def test_news_sentiment_average_and_none_when_no_news(conn):
    hon = service.news_for(conn, TwSymbol("2317", "鴻海", "上市", "股票"), days=14, now=NOW)
    assert service.avg_sentiment(hon) < 0
    none = service.news_for(conn, TwSymbol("2454", "聯發科", "上市", "股票"), days=14, now=NOW)
    assert none == [] and service.avg_sentiment(none) is None


def test_parse_weights_defaults_and_clamps():
    w = service.parse_weights({"w_momentum": "40", "w_news": "-5", "w_rsi": "abc", "w_trend": "999"})
    assert w["momentum"] == 40 and w["news"] == 0 and w["rsi"] == 15 and w["trend"] == 100


def _fetcher(calls, bad=()):
    def fetch(sym, period="1y"):
        calls.append(sym.code)
        if sym.code in bad:
            return PriceResult(sym.code, None, "yfinance 查無價格資料")
        return PriceResult(sym.code, _frame(seed=int(sym.code[:4])), yf_symbol=sym.code + ".TW")
    return fetch


def test_prices_are_cached(monkeypatch):
    calls = []
    cache = service.PriceCache(ttl_sec=3600, fetch=_fetcher(calls))
    s = TwSymbol("2330", "台積電", "上市", "股票")
    cache.get(s)
    cache.get(s)
    assert calls == ["2330"]


def test_failed_fetch_is_not_cached():
    calls = []
    cache = service.PriceCache(ttl_sec=3600, fetch=_fetcher(calls, bad={"9999"}))
    s = TwSymbol("9999", "9999", "未知", "未知")
    assert not cache.get(s).ok
    cache.get(s)
    assert calls == ["9999", "9999"]


def test_analyze_ranks_and_reports_missing(conn):
    cache = service.PriceCache(ttl_sec=3600, fetch=_fetcher([], bad={"9999"}))
    res = service.analyze(conn, "2330, 2317, 9999, 亂打一通", service.parse_weights({}), cache, now=NOW)
    assert [r["ticker"] for r in res["ranked"]] and len(res["ranked"]) == 2
    assert res["ranked"][0]["rank"] == 1
    assert {f["code"] for f in res["failed"]} == {"9999"}
    assert res["unknown"] == ["亂打一通"]
    r = next(r for r in res["ranked"] if r["ticker"] == "2330")
    assert r["name"] == "台積電" and r["explain"] and r["risks"] and r["summary"].startswith("2330 台積電")
    assert r["news_count"] == 2


def test_analyze_empty_input_uses_defaults(conn):
    cache = service.PriceCache(ttl_sec=3600, fetch=_fetcher([]))
    res = service.analyze(conn, "", service.parse_weights({}), cache, now=NOW)
    assert [r["ticker"] for r in sorted(res["ranked"], key=lambda r: r["ticker"])] == sorted(service.DEFAULT_CODES)


def test_backtest_for_one_stock():
    cache = service.PriceCache(ttl_sec=3600, fetch=_fetcher([]))
    bt = service.backtest(cache, TwSymbol("2330", "台積電", "上市", "股票"), fast=20, slow=50, fee_discount=0.6)
    assert bt["error"] is None
    assert set(bt["strategy"]) >= {"total_return", "max_drawdown", "trades"}
    assert bt["buy_cost"] == pytest.approx(0.001425 * 0.6)
    assert bt["sell_cost"] == pytest.approx(0.001425 * 0.6 + 0.003)
    assert "<svg" in bt["chart"]


def test_backtest_rejects_bad_windows():
    cache = service.PriceCache(ttl_sec=3600, fetch=_fetcher([]))
    bt = service.backtest(cache, TwSymbol("2330", "台積電", "上市", "股票"), fast=50, slow=20, fee_discount=1)
    assert bt["error"] and "短天期" in bt["error"]


def test_line_chart_svg_skips_nan_and_has_legend():
    idx = pd.bdate_range("2026-01-01", periods=5)
    s1 = pd.Series([1, 2, 3, 4, 5], index=idx, dtype=float)
    s2 = pd.Series([np.nan, np.nan, 2, 3, 4], index=idx)
    svg = charts.line_chart([("收盤", s1, "#111"), ("均線", s2, "#222")])
    assert svg.startswith("<svg") and "收盤" in svg and "均線" in svg
    assert "nan" not in svg.lower()


def test_line_chart_empty():
    assert "沒有資料" in charts.line_chart([])


def test_news_same_title_from_two_sources_counted_once(conn):
    conn.execute("insert into news values(?,?,?,?)", ("u6", dt.datetime(2026, 12, 27, 9).isoformat(), "台積電營收創新高 法人看好", "Yahoo"))
    items = service.news_for(conn, TwSymbol("2330", "台積電", "上市", "股票"), days=14, now=NOW)
    assert [i["title"] for i in items].count("台積電營收創新高 法人看好") == 1


def test_analyze_fetches_stocks_in_parallel(conn):
    import time as _t
    base = _fetcher([])

    def slow(sym, period="1y"):
        _t.sleep(0.4)
        return base(sym, period)

    cache = service.PriceCache(ttl_sec=3600, fetch=slow)
    t0 = _t.time()
    res = service.analyze(conn, "", service.parse_weights({}), cache, now=NOW)
    assert len(res["ranked"]) == 5
    assert _t.time() - t0 < 1.2  # 五檔逐一抓要 2 秒，並行約 0.4 秒

import math

import numpy as np
import pandas as pd
import pytest

from app.analysis import news, scoring
from app.analysis.data import clean_history, fetch_history
from app.analysis.tw_symbols import TwSymbol
from app.analysis.indicators import compute_snapshot, max_drawdown, return_over_days, rsi, sma


# ---------- 指標 ----------
def test_sma_basic():
    s = pd.Series([1, 2, 3, 4, 5], dtype=float)
    out = sma(s, 3)
    assert out.isna().sum() == 2
    assert out.iloc[-1] == pytest.approx(4.0)


def test_rsi_bounds_and_extremes():
    up = pd.Series(np.arange(1, 40, dtype=float))
    assert rsi(up).iloc[-1] == pytest.approx(100.0)
    down = pd.Series(np.arange(40, 1, -1, dtype=float))
    assert rsi(down).iloc[-1] == pytest.approx(0.0)


def test_rsi_in_range(close_series):
    r = rsi(close_series).dropna()
    assert ((r >= 0) & (r <= 100)).all()


def test_rsi_no_lookahead(close_series):
    base = rsi(close_series)
    alt = close_series.copy()
    alt.iloc[200:] *= 2
    pd.testing.assert_series_equal(base.iloc[:200], rsi(alt).iloc[:200])


def test_return_over_30_calendar_days():
    idx = pd.date_range("2025-01-01", periods=61, freq="D")
    s = pd.Series(np.linspace(100, 160, 61), index=idx)
    # 最後一天 160；30 天前（1/31）價格 130
    assert return_over_days(s, 30) == pytest.approx(160 / 130 - 1)


def test_return_insufficient_history():
    idx = pd.date_range("2025-01-01", periods=10, freq="D")
    assert math.isnan(return_over_days(pd.Series(range(10), index=idx, dtype=float), 30))


def test_max_drawdown():
    assert max_drawdown(pd.Series([100, 120, 60, 130])) == pytest.approx(-0.5)


def test_snapshot_keys(close_series):
    snap = compute_snapshot(pd.DataFrame({"Close": close_series}))
    for k in ["last_close", "return_30d", "sma20", "sma50", "rsi14", "volatility_20d"]:
        assert not math.isnan(snap[k])


# ---------- 資料整理 ----------
def test_clean_history_strips_tz_and_nan():
    idx = pd.date_range("2025-01-01", periods=3, freq="D", tz="America/New_York")
    raw = pd.DataFrame({"Open": [1, 2, 3], "High": [1, 2, 3], "Low": [1, 2, 3],
                        "Close": [1.0, np.nan, 3.0], "Volume": [1, 1, 1]}, index=idx)
    out = clean_history(raw)
    assert out.index.tz is None
    assert len(out) == 2


def test_clean_history_empty_stays_empty():
    assert clean_history(pd.DataFrame()).empty


def test_clean_history_keeps_adj_close_and_drops_zero_volume():
    idx = pd.date_range("2025-01-01", periods=3, freq="D")
    raw = pd.DataFrame({"Open": [1, 2, 3], "High": [1, 2, 3], "Low": [1, 2, 3], "Close": [10.0, 11.0, 12.0],
                        "Adj Close": [9.0, 10.0, 11.0], "Volume": [5, 0, 5]}, index=idx)
    out = clean_history(raw)
    assert list(out["Close"]) == [10.0, 12.0] and list(out["Adj Close"]) == [9.0, 11.0]


def _fake_frame():
    idx = pd.date_range("2025-01-01", periods=80, freq="B")
    return pd.DataFrame({"Open": 1.0, "High": 1.0, "Low": 1.0, "Close": 1.0, "Adj Close": 1.0, "Volume": 10}, index=idx)


def test_fetch_falls_back_from_tw_to_two():
    calls = []

    def dl(symbol, period):
        calls.append(symbol)
        return _fake_frame() if symbol.endswith(".TWO") else pd.DataFrame()

    res = fetch_history(TwSymbol("9999", "9999", "未知", "未知"), downloader=dl)
    assert calls == ["9999.TW", "9999.TWO"] and res.ok and res.yf_symbol == "9999.TWO"


def test_fetch_known_otc_uses_two_only():
    calls = []
    res = fetch_history(TwSymbol("6488", "環球晶", "上櫃", "股票"),
                        downloader=lambda s, p: calls.append(s) or _fake_frame())
    assert calls == ["6488.TWO"] and res.ok


def test_fetch_failure_reports_error_without_fake_data():
    res = fetch_history(TwSymbol("0000", "0000", "未知", "未知"), downloader=lambda s, p: pd.DataFrame())
    assert not res.ok and res.df is None and "查無" in res.error


# ---------- 評分 ----------
def _snap(**kw):
    base = dict(last_close=110.0, sma20=105.0, sma50=100.0, return_30d=0.04, rsi14=55.0,
                volatility_20d=0.25, max_drawdown_1y=-0.1, last_date="2026-12-24")
    base.update(kw)
    return base


def test_component_scores_rules():
    c = scoring.component_scores(_snap(), 0.0)
    assert c["momentum"] == pytest.approx(60.0)
    assert c["trend"] == pytest.approx(100.0)
    assert c["rsi"] == pytest.approx(100.0)
    assert c["volatility"] == pytest.approx(80.0)
    assert c["news"] == pytest.approx(50.0)


def test_scores_are_clipped():
    c = scoring.component_scores(_snap(return_30d=0.9, rsi14=99, volatility_20d=2.0), 1.0)
    assert c["momentum"] == 100 and c["rsi"] == 0 and c["volatility"] == 0 and c["news"] == 100


def test_missing_news_is_neutral():
    assert scoring.component_scores(_snap(), None)["news"] == 50.0


def test_weights_change_ranking():
    rows = [
        {"ticker": "MOMO", "snapshot": _snap(return_30d=0.2, volatility_20d=0.6), "news_sentiment": None},
        {"ticker": "CALM", "snapshot": _snap(return_30d=-0.05, volatility_20d=0.15), "news_sentiment": None},
    ]
    w_mom = {"momentum": 100, "trend": 0, "rsi": 0, "volatility": 0, "news": 0}
    w_vol = {"momentum": 0, "trend": 0, "rsi": 0, "volatility": 100, "news": 0}
    assert scoring.rank_stocks(rows, w_mom).iloc[0]["ticker"] == "MOMO"
    assert scoring.rank_stocks(rows, w_vol).iloc[0]["ticker"] == "CALM"


def test_total_score_skips_missing_component():
    comps = {"momentum": 80.0, "trend": None, "rsi": 40.0, "volatility": None, "news": 50.0}
    w = {"momentum": 1, "trend": 1, "rsi": 1, "volatility": 1, "news": 0}
    assert scoring.total_score(comps, w) == pytest.approx(60.0)


def test_total_score_zero_weights_nan():
    assert math.isnan(scoring.total_score({"momentum": 50.0}, {"momentum": 0}))


def test_explain_mentions_all_components():
    row = scoring.rank_stocks([{"ticker": "X", "snapshot": _snap(), "news_sentiment": 0.2}],
                              scoring.DEFAULT_WEIGHTS).iloc[0].to_dict()
    lines = scoring.explain_row(row, scoring.DEFAULT_WEIGHTS)
    assert len(lines) == 5


def test_risk_notes_flags_overbought_and_no_news():
    row = dict(_snap(rsi14=80, volatility_20d=0.5), news_sentiment=None, ticker="X")
    notes = " ".join(scoring.risk_notes(row, news_available=False))
    assert "過熱" in notes and "波動" in notes and "沒有新聞" in notes


# ---------- 新聞 ----------
def test_keyword_sentiment():
    assert news.keyword_sentiment("Apple shares surge after earnings beat") == 1.0
    assert news.keyword_sentiment("Stock plunges on antitrust probe") == -1.0
    assert news.keyword_sentiment("Company holds annual meeting") == 0.0


def test_chinese_keyword_sentiment():
    assert news.keyword_sentiment("台積電營收創新高，股價大漲") == 1.0
    assert news.keyword_sentiment("鴻海重挫跌破季線") == -1.0
    assert news.keyword_sentiment("聯發科召開法說會") == 0.0
    # 「大跌」只算一次，不會再被「下跌」之類重複計
    assert news.keyword_counts("股價大跌") == (0, 1)


def test_news_query_is_chinese(monkeypatch):
    seen = {}

    class Resp:
        status_code = 200

        def json(self):
            return {"results": []}

    def fake_post(url, json=None, headers=None, timeout=None):
        seen.update(json)
        return Resp()

    monkeypatch.setattr(news.requests, "post", fake_post)
    news.search_news("2330", "台積電", api_key="dummy")
    assert seen["query"].startswith("台積電 2330")


def test_no_api_key_returns_clear_message(monkeypatch):
    monkeypatch.delenv("TAVILY_API_KEY", raising=False)
    res = news.search_news("AAPL")
    assert res.has_key is False and res.items == [] and "TAVILY_API_KEY" in res.error


def test_parse_results_extracts_date_source_link():
    payload = {"results": [
        {"title": "NVDA beats estimates", "url": "https://www.reuters.com/a",
         "content": "strong growth", "published_date": "Tue, 22 Dec 2026 14:00:00 GMT"},
        {"title": "Old item", "url": "https://cnbc.com/b", "content": "", "published_date": None},
    ]}
    res = news.parse_results("NVDA", payload)
    first = res.items[0]
    assert first.source == "reuters.com"
    assert first.published == "2026-12-22"
    assert first.url == "https://www.reuters.com/a"
    assert res.items[1].published == "未提供"
    assert res.avg_sentiment is not None


def test_search_news_http_error(monkeypatch):
    class Resp:
        status_code = 401

    monkeypatch.setattr(news.requests, "post", lambda *a, **k: Resp())
    res = news.search_news("AAPL", api_key="dummy")
    assert res.items == [] and "401" in res.error

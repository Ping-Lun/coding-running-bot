import datetime as dt
import json

import pytest
from fastapi.testclient import TestClient

from app import ai, config, db, web
from tests.factory import make


@pytest.fixture
def env(tmp_path, monkeypatch):
    conn = db.connect(tmp_path / "t.db")
    d0 = dt.date(2026, 11, 1)
    for code, name in (("2330", "台積電"), ("2317", "鴻海")):
        for i, r in enumerate(make(25, close=60.0)):
            conn.execute("insert into daily_bar values(?,?,?,?,?,?,?,?,?,?)",
                         ((d0 + dt.timedelta(days=i)).isoformat(), code, name, "tse", r.open, r.high, r.low, r.close,
                          r.volume, r.value))
    conn.commit()
    s = config.Settings("secret-pw", None, 5.0, tmp_path, "k" * 64)
    app = web.create_app(s, conn, quote_fn=lambda codes, m: {})
    return TestClient(app), conn, s


def login(c):
    r = c.post("/login", data={"password": "secret-pw"}, follow_redirects=False)
    assert r.status_code == 303
    return c


def test_redirects_when_logged_out(env):
    c, *_ = env
    r = c.get("/", follow_redirects=False)
    assert r.status_code in (302, 303) and r.headers["location"].startswith("/login")


def test_login_wrong_password(env):
    c, *_ = env
    r = c.post("/login", data={"password": "nope"}, follow_redirects=False)
    assert r.status_code == 200 and "密碼錯誤" in r.text


def test_login_lockout_after_5(env):
    c, *_ = env
    for _ in range(5):
        c.post("/login", data={"password": "nope"})
    r = c.post("/login", data={"password": "secret-pw"}, follow_redirects=False)
    assert r.status_code == 200 and "稍後" in r.text


def test_holdings_page_shows_signal_label(env):
    c, conn, _ = env
    login(c)
    c.post("/holdings", data={"code": "2330", "shares": "100", "cost": "50", "stop": ""})
    r = c.get("/")
    assert "台積電" in r.text and "續抱" in r.text and "+1,000" in r.text


def test_import_preview_does_not_write(env, monkeypatch):
    c, conn, _ = env
    login(c)
    monkeypatch.setattr(ai, "parse_screenshot", lambda *a: [{"code": "2330", "name": "台積電", "shares": 1000,
                                                              "cost": 55.0, "uncertain": False}])
    r = c.post("/holdings/import/preview", files={"image": ("a.png", b"x", "image/png")})
    assert r.status_code == 200 and 'value="2330"' in r.text
    assert conn.execute("select count(*) from holdings").fetchone()[0] == 0


def test_import_confirm_merge(env):
    c, conn, _ = env
    login(c)
    c.post("/holdings", data={"code": "2317", "shares": "10", "cost": "5", "stop": ""})
    c.post("/holdings/import/confirm", data={"mode": "merge", "code": ["2330"], "name": ["台積電"],
                                             "shares": ["1000"], "cost": ["55"]})
    codes = sorted(r[0] for r in conn.execute("select code from holdings"))
    assert codes == ["2317", "2330"]


def test_import_confirm_replace(env):
    c, conn, _ = env
    login(c)
    c.post("/holdings", data={"code": "2317", "shares": "10", "cost": "5", "stop": ""})
    c.post("/holdings/import/confirm", data={"mode": "replace", "code": ["2330"], "name": ["台積電"],
                                             "shares": ["1000"], "cost": ["55"]})
    assert [r[0] for r in conn.execute("select code from holdings")] == ["2330"]


def test_chat_ai_unavailable_message(env):
    c, *_ = env
    login(c)
    r = c.post("/chat", data={"message": "hi"})
    assert r.status_code == 200 and "尚未設定 AI 金鑰" in r.json()["reply"]


def test_search_by_name(env):
    c, *_ = env
    login(c)
    r = c.get("/search", params={"q": "鴻"})
    assert "/stock/2317" in r.text and "/stock/2330" not in r.text


def test_stock_page(env):
    c, *_ = env
    login(c)
    r = c.get("/stock/2330")
    assert r.status_code == 200 and "<svg" in r.text and "台積電" in r.text


def test_top5_accumulating(env):
    c, conn, _ = env
    login(c)
    conn.execute("delete from daily_bar where date > '2026-11-10'")
    conn.commit()
    assert "資料累積中（已有 10 天" in c.get("/top5").text


def test_disclaimer_on_every_page(env):
    c, *_ = env
    login(c)
    for p in ("/", "/top5", "/news", "/search", "/chat", "/stock/2330"):
        assert config.DISCLAIMER in c.get(p).text, p
    assert config.DISCLAIMER in c.get("/login").text


def test_import_preview_api_error_is_friendly(env, monkeypatch):
    c, *_ = env
    login(c)

    def boom(*a):
        raise RuntimeError("401")
    monkeypatch.setattr(ai, "parse_screenshot", boom)
    r = c.post("/holdings/import/preview", files={"image": ("a.png", b"x", "image/png")})
    assert r.status_code == 200 and "辨識失敗" in r.text


def test_import_defaults_to_merge(env, monkeypatch):
    c, *_ = env
    login(c)
    monkeypatch.setattr(ai, "parse_screenshot", lambda *a: [{"code": "2330", "name": "台積電", "shares": 1,
                                                              "cost": 1.0, "uncertain": False}])
    r = c.post("/holdings/import/preview", files={"image": ("a.png", b"x", "image/png")})
    assert 'value="merge" checked' in r.text


def test_password_change_invalidates_session(env):
    c, conn, s = env
    login(c)
    s.app_password = "new-pw"
    assert c.get("/", follow_redirects=False).status_code == 303


def test_top5_shows_today_change(env):
    c, conn, _ = env
    login(c)
    p = {"code": "2330", "name": "台積電", "total": 90.0, "inst_score": 1, "vol_score": 1, "margin_score": 1,
         "raw": {"close": 105.0, "prev_close": 100.0, "chg_pct": 0.05, "vol_mult5": 2.0, "vol_mult20": 2.0,
                 "foreign_net": 1000.0, "trust_net": 0.0, "dealer_net": 0.0, "buy_streak": 1, "inst_ratio": 0.1,
                 "margin_chg_pct": None, "ma5": 100.0, "ma20": 100.0}, "conflicts": [], "reasons": ["x"]}
    conn.execute("insert into top5 values('2026-11-25','pick',1,'2330',?)", (json.dumps(p),))
    conn.commit()
    t = c.get("/top5").text
    assert "105.0" in t and "+5.00" in t and "+5.00%" in t


def test_icons_served_without_login(env):
    c, _, _ = env
    r = c.get("/favicon.ico", follow_redirects=False)
    assert r.status_code == 200 and r.content[:4] == b"\x00\x00\x01\x00"
    assert 'rel="apple-touch-icon"' in c.get("/login").text


def test_analysis_page_with_injected_prices(env, monkeypatch):
    import numpy as np
    import pandas as pd
    from app.analysis import service
    from app.analysis.data import PriceResult

    def fake_fetch(sym, period="1y"):
        if sym.code == "9999":
            return PriceResult(sym.code, None, "yfinance 查無價格資料")
        idx = pd.bdate_range("2025-12-01", periods=260)
        close = 100 * np.exp(np.cumsum(np.random.default_rng(int(sym.code)).normal(0.001, 0.015, 260)))
        df = pd.DataFrame({"Open": close, "High": close, "Low": close, "Close": close, "Adj Close": close,
                           "Volume": 1000}, index=idx)
        return PriceResult(sym.code, df, yf_symbol=sym.code + ".TW")

    monkeypatch.setattr(service, "fetch_history", fake_fetch)
    c, *_ = env
    login(c)
    r = c.get("/analysis", params={"codes": "2330 2317 9999", "w_news": "0", "fast": "10", "slow": "30"})
    assert r.status_code == 200
    body = r.text
    assert "前三名" in body and "2330" in body and "台積電" in body
    assert "不是股價預測" in body and "不保證獲利" in body
    assert "抓不到價格資料" in body and "9999" in body
    assert "歷史回測" in body and "買入持有" in body and "<svg" in body
    assert 'name="w_news" min="0" max="100" step="5" value="0"' in body


def test_stock_page_links_to_analysis(env):
    c, *_ = env
    login(c)
    assert "/analysis?codes=2330" in c.get("/stock/2330").text


def test_bullets_filter_renders_list_and_escapes():
    out = str(web._bullets("前言\n* 台股**大漲** <b>\n- 第二點\n結語"))
    assert "<ul" in out and out.count("<li>") == 2
    assert "<b>大漲</b>" in out and "&lt;b&gt;" in out
    assert "前言" in out and "結語" in out and "*" not in out

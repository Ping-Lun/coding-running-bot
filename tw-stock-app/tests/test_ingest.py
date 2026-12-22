import datetime as dt

import pytest

from app import db, ingest
from app.sources import twse, tpex, calendar

D1, D2, D3 = dt.date(2026, 12, 18), dt.date(2026, 12, 21), dt.date(2026, 12, 22)


def bar(c):
    return {"name": "X", "open": c, "high": c + 1, "low": c - 1, "close": c, "volume": 1000.0, "value": 1000.0 * c}


@pytest.fixture
def fake(monkeypatch):
    state = {"tpex_daily": True, "margin_missing": set()}
    monkeypatch.setattr(twse, "daily", lambda d: {"2330": bar(100 + d.day)})
    monkeypatch.setattr(tpex, "daily", lambda d: {"5483": bar(50)} if state["tpex_daily"] else None)
    for m in (twse, tpex):
        monkeypatch.setattr(m, "institutional", lambda d: {"2330": {"foreign_net": 10.0, "trust_net": 1.0, "dealer_net": 0.0}})
        monkeypatch.setattr(m, "excluded", lambda d: set())
    monkeypatch.setattr(twse, "margin", lambda d: None if d in state["margin_missing"] else {"2330": {"margin_bal": 5.0, "short_bal": 1.0}})
    monkeypatch.setattr(tpex, "margin", lambda d: {})
    monkeypatch.setattr(calendar, "is_trading_day", lambda d: d.weekday() < 5)
    return state


@pytest.fixture
def conn(tmp_path):
    return db.connect(tmp_path / "t.db")


NOSLEEP = dict(sleep=lambda s: None)


def test_fetch_day_writes_rows(fake, conn):
    assert ingest.fetch_day(conn, D3, **NOSLEEP) == "ok"
    for t in ("daily_bar", "inst", "margin"):
        assert conn.execute(f"select count(*) from {t}").fetchone()[0] > 0
    assert conn.execute("select market from daily_bar where code='5483'").fetchone()[0] == "otc"


def test_fetch_day_not_ready_writes_nothing(fake, conn):
    fake["tpex_daily"] = False
    assert ingest.fetch_day(conn, D3, **NOSLEEP) == "not_ready"
    assert conn.execute("select count(*) from daily_bar").fetchone()[0] == 0


def test_fetch_day_holiday(fake, conn):
    assert ingest.fetch_day(conn, dt.date(2026, 12, 26), **NOSLEEP) == "holiday"


def test_backfill_skips_existing(fake, conn):
    ingest.fetch_day(conn, D3, **NOSLEEP)
    assert ingest.backfill(conn, days=3, today=D3, **NOSLEEP) == 2
    assert ingest.latest_date(conn) == D3


def test_history_order_and_join(fake, conn):
    fake["margin_missing"] = {D2}
    for d in (D1, D2, D3):
        ingest.fetch_day(conn, d, **NOSLEEP)
    h = ingest.history(conn, "2330", 2)
    assert [r.date for r in h] == ["2026-12-21", "2026-12-22"]
    assert h[1].foreign_net == 10.0 and h[1].close == 122
    assert h[0].margin_bal is None


def test_all_codes(fake, conn):
    ingest.fetch_day(conn, D3, **NOSLEEP)
    assert ingest.all_codes(conn)["5483"]["market"] == "otc"


def test_has_margin_requires_both_markets(fake, conn):
    ingest.fetch_day(conn, D3, **NOSLEEP)  # 上櫃 margin 回 {}（沒有資料）
    assert ingest.has_margin(conn, D3) is False
    conn.execute("insert into margin values(?,?,?,?)", (D3.isoformat(), "5483", 1.0, 1.0))
    assert ingest.has_margin(conn, D3) is True

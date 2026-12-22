import datetime as dt

import pytest

from app import db, holdings
from tests.factory import make


@pytest.fixture
def conn(tmp_path):
    c = db.connect(tmp_path / "t.db")
    d0 = dt.date(2026, 11, 1)
    for i, r in enumerate(make(25, close=60.0)):
        c.execute("insert into daily_bar values(?,?,?,?,?,?,?,?,?,?)",
                  ((d0 + dt.timedelta(days=i)).isoformat(), "2330", "台積電", "tse", r.open, r.high, r.low, r.close,
                   r.volume, r.value))
    c.commit()
    return c


def test_upsert_and_list(conn):
    holdings.upsert(conn, "2330", 100, 50.0)
    rows = holdings.list_all(conn)
    assert rows[0]["code"] == "2330" and rows[0]["name"] == "台積電" and rows[0]["shares"] == 100


def test_merge_overrides_same_code(conn):
    holdings.upsert(conn, "2330", 100, 50.0)
    holdings.merge(conn, [{"code": "2330", "shares": 200, "cost": 55.0}, {"code": "2317", "shares": 1, "cost": 1.0}])
    rows = {r["code"]: r for r in holdings.list_all(conn)}
    assert rows["2330"]["shares"] == 200 and "2317" in rows


def test_replace_all(conn):
    holdings.upsert(conn, "2330", 100, 50.0)
    holdings.replace_all(conn, [{"code": "2317", "shares": 1, "cost": 1.0}])
    assert [r["code"] for r in holdings.list_all(conn)] == ["2317"]


def test_summary_pnl(conn):
    holdings.upsert(conn, "2330", 100, 50.0)
    s = holdings.summary(conn, quote_fn=lambda codes, m: {"2330": {"last": 60.0}})
    r = s["rows"][0]
    assert r["pnl"] == 1000 and r["pnl_pct"] == pytest.approx(0.2)
    assert r["price_source"] == "即時" and r["signal"].label
    assert s["pnl"] == 1000


def test_summary_missing_code(conn):
    holdings.upsert(conn, "2330", 100, 50.0)
    holdings.upsert(conn, "9999", 100, 10.0)
    s = holdings.summary(conn, quote_fn=lambda codes, m: {"2330": {"last": 60.0}})
    assert s["missing"] == ["9999"]
    assert s["total_cost"] == 5000


def test_summary_falls_back_to_close(conn):
    holdings.upsert(conn, "2330", 100, 50.0)

    def boom(*a):
        raise RuntimeError("blocked")
    r = holdings.summary(conn, quote_fn=boom)["rows"][0]
    assert r["price"] == 60.0 and r["price_source"].startswith("收盤")

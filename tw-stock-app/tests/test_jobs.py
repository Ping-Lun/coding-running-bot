import datetime as dt

import pytest

from app import config, db, ingest, jobs, scoring
from app.sources import calendar
from tests.factory import make

TODAY = dt.date(2026, 12, 22)


@pytest.fixture
def conn(tmp_path, monkeypatch):
    c = db.connect(tmp_path / "t.db")
    monkeypatch.setattr(calendar, "is_trading_day", lambda d: d.weekday() < 5)
    return c


def seed(conn, n=30, with_margin=True):
    d, days = TODAY, []
    while len(days) < n:
        if d.weekday() < 5:
            days.append(d)
        d -= dt.timedelta(days=1)
    days.reverse()
    for i, r in enumerate(make(n, vol=900000.0, last={"volume": 2700000.0, "foreign_net": 9e5, "trust_net": 1.0})):
        ds = days[i].isoformat()
        conn.execute("insert into daily_bar values(?,?,?,?,?,?,?,?,?,?)",
                     (ds, "2330", "台積電", "tse", r.open, r.high, r.low, r.close, r.volume, r.volume * r.close))
        conn.execute("insert into inst values(?,?,?,?,?)", (ds, "2330", r.foreign_net, r.trust_net, r.dealer_net))
        if with_margin or ds != TODAY.isoformat():
            conn.execute("insert into margin values(?,?,?,?)", (ds, "2330", 100.0, 1.0))
    conn.commit()


S = config.Settings("pw", None, 5.0, None, "k" * 64)


def test_catch_up_scores_missing_day(conn, monkeypatch):
    seed(conn)
    monkeypatch.setattr(ingest, "backfill", lambda *a, **k: 0)
    monkeypatch.setattr(jobs.news, "refresh", lambda *a: 0)
    jobs.catch_up(conn, S, now=dt.datetime(2026, 12, 22, 22, 0))
    assert conn.execute("select count(*) from top5 where date='2026-12-22'").fetchone()[0] == 1


def test_daily_close_skips_holiday(conn, monkeypatch):
    called = []
    monkeypatch.setattr(ingest, "fetch_day", lambda *a, **k: called.append(1) or "ok")
    jobs.daily_close(conn, dt.date(2026, 12, 26))
    assert called == []


def test_daily_score_waits_for_margin(conn, monkeypatch):
    seed(conn, with_margin=False)
    monkeypatch.setattr(ingest, "fetch_extras", lambda *a, **k: False)
    jobs.daily_score(conn, TODAY)
    assert conn.execute("select count(*) from top5").fetchone()[0] == 0
    assert conn.execute("select status from job_runs where job='score'").fetchone()[0] == "not_ready"


def test_daily_score_runs_when_margin_present(conn):
    seed(conn)
    jobs.daily_score(conn, TODAY)
    assert conn.execute("select status from job_runs where job='score'").fetchone()[0] == "ok"

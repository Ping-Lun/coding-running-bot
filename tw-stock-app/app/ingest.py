"""抓資料存進 SQLite、回補歷史、讀取歷史。"""
import datetime as dt
import logging
import time

from . import config
from .models import DayRecord
from .sources import twse, tpex, calendar

log = logging.getLogger(__name__)
MARKETS = (("tse", twse), ("otc", tpex))


def _now():
    return dt.datetime.now().isoformat(timespec="seconds")


def _mark(conn, job, d, status):
    conn.execute("insert or replace into job_runs values(?,?,?,?)", (job, d.isoformat(), status, _now()))
    conn.commit()


def fetch_extras(conn, d, *, sleep=time.sleep) -> bool:
    """抓法人與融資融券（較晚公布）。兩市場的融資都拿到才回 True。"""
    ds = d.isoformat()
    ok = True
    for market, src in MARKETS:
        inst = src.institutional(d)
        sleep(config.REQUEST_GAP_SEC)
        if inst:
            conn.executemany("insert or replace into inst values(?,?,?,?,?)",
                             [(ds, c, v["foreign_net"], v["trust_net"], v["dealer_net"]) for c, v in inst.items()])
        mg = src.margin(d)
        sleep(config.REQUEST_GAP_SEC)
        if mg:
            conn.executemany("insert or replace into margin values(?,?,?,?)",
                             [(ds, c, v["margin_bal"], v["short_bal"]) for c, v in mg.items()])
        if mg is None or inst is None:
            ok = False
    conn.commit()
    return ok


def has_margin(conn, d) -> bool:
    """上市與上櫃（當天有收盤資料的市場）都要有融資融券資料才算齊。"""
    ds = d.isoformat()
    markets = [r[0] for r in conn.execute("select distinct market from daily_bar where date=?", (ds,))]
    if not markets:
        return False
    return all(conn.execute("""select 1 from margin m join daily_bar b on b.date=m.date and b.code=m.code
                               where m.date=? and b.market=? limit 1""", (ds, mk)).fetchone() for mk in markets)


def fetch_day(conn, d, *, sleep=time.sleep) -> str:
    if not calendar.is_trading_day(d):
        return "holiday"
    try:
        bars = {}
        for market, src in MARKETS:
            rows = src.daily(d)
            sleep(config.REQUEST_GAP_SEC)
            if rows is None:
                _mark(conn, "ingest", d, "not_ready")
                return "not_ready"
            bars[market] = rows
        ds = d.isoformat()
        for market, rows in bars.items():
            conn.executemany("insert or replace into daily_bar values(?,?,?,?,?,?,?,?,?,?)",
                             [(ds, c, v["name"], market, v["open"], v["high"], v["low"], v["close"], v["volume"], v["value"])
                              for c, v in rows.items() if v["close"] is not None])
        ex = set()
        for _, src in MARKETS:
            ex |= src.excluded(d)
        conn.executemany("insert or replace into excluded values(?,?)", [(ds, c) for c in ex])
        conn.commit()
        fetch_extras(conn, d, sleep=sleep)
        _mark(conn, "ingest", d, "ok")
        return "ok"
    except Exception:
        log.exception("fetch_day %s 失敗", d)
        _mark(conn, "ingest", d, "error")
        return "error"


def _have(conn, d):
    return conn.execute("select 1 from daily_bar where date=? limit 1", (d.isoformat(),)).fetchone() is not None


def backfill(conn, days: int = 30, *, today=None, sleep=time.sleep) -> int:
    d = today or dt.date.today()
    found = added = 0
    tries = 0
    while found < days and tries < days * 2 + 10:
        tries += 1
        if calendar.is_trading_day(d):
            if _have(conn, d):
                found += 1
            elif fetch_day(conn, d, sleep=sleep) == "ok":
                found += 1
                added += 1
        d -= dt.timedelta(days=1)
    return added


def history(conn, code, n: int) -> list[DayRecord]:
    rows = conn.execute(
        """select b.date, b.open, b.high, b.low, b.close, b.volume, b.value,
                  i.foreign_net, i.trust_net, i.dealer_net, m.margin_bal, m.short_bal
           from daily_bar b left join inst i on i.date=b.date and i.code=b.code
           left join margin m on m.date=b.date and m.code=b.code
           where b.code=? order by b.date desc limit ?""", (code, n)).fetchall()
    return [DayRecord(*r) for r in reversed(rows)]


def latest_date(conn):
    r = conn.execute("select max(date) from daily_bar").fetchone()[0]
    return dt.date.fromisoformat(r) if r else None


def trading_days_count(conn) -> int:
    return conn.execute("select count(distinct date) from daily_bar").fetchone()[0]


def all_codes(conn, d=None) -> dict:
    d = d or latest_date(conn)
    if not d:
        return {}
    return {r["code"]: {"name": r["name"], "market": r["market"]}
            for r in conn.execute("select code, name, market from daily_bar where date=?", (d.isoformat(),))}

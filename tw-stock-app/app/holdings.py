"""持股 CRUD 與損益彙總（未計手續費與證交稅）。"""
import datetime as dt
import logging

from . import ingest, signals
from .sources import quotes

log = logging.getLogger(__name__)


def list_all(conn) -> list[dict]:
    return [dict(r) for r in conn.execute("select * from holdings order by code")]


def upsert(conn, code, shares, cost, stop=None, name=None):
    code = str(code).strip()
    if not name:
        name = ingest.all_codes(conn).get(code, {}).get("name", "")
    conn.execute("insert or replace into holdings values(?,?,?,?,?,?)",
                 (code, name, int(shares), float(cost), float(stop) if stop else None,
                  dt.datetime.now().isoformat(timespec="seconds")))
    conn.commit()


def delete(conn, code):
    conn.execute("delete from holdings where code=?", (code,))
    conn.commit()


def merge(conn, rows):
    for r in rows:
        upsert(conn, r["code"], r["shares"], r["cost"], r.get("stop"), r.get("name"))


def replace_all(conn, rows):
    conn.execute("delete from holdings")
    conn.commit()
    merge(conn, rows)


def summary(conn, *, quote_fn=quotes.realtime) -> dict:
    hs = list_all(conn)
    codes = ingest.all_codes(conn)
    live = {}
    if hs:
        try:
            live = quote_fn([h["code"] for h in hs], {c: v["market"] for c, v in codes.items()})
        except Exception:
            log.warning("即時價抓取失敗，改用收盤價")
    rows, missing = [], []
    tc = tv = 0.0
    for h in hs:
        recs = ingest.history(conn, h["code"], 25)
        price = (live.get(h["code"]) or {}).get("last")
        src = "即時"
        if not price and recs:
            price, src = recs[-1].close, f"收盤 {recs[-1].date[5:].replace('-', '/')}"
        name = h["name"] or codes.get(h["code"], {}).get("name", "")
        if not price:
            missing.append(h["code"])
            rows.append({**h, "name": name, "price": None, "price_source": "查無行情", "value": None, "pnl": None,
                         "pnl_pct": None, "signal": None})
            continue
        cost = h["cost"] * h["shares"]
        value = price * h["shares"]
        tc += cost
        tv += value
        rows.append({**h, "name": name, "price": price, "price_source": src, "value": value,
                     "pnl": round(value - cost), "pnl_pct": (value - cost) / cost if cost else 0.0,
                     "signal": signals.evaluate(recs, h["cost"], h["stop"], price if src == "即時" else None)})
    latest = ingest.latest_date(conn)
    return {"as_of": latest.isoformat() if latest else None, "rows": rows, "total_cost": tc, "total_value": tv,
            "pnl": round(tv - tc), "pnl_pct": (tv - tc) / tc if tc else 0.0, "missing": missing}

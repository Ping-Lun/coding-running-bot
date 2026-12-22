"""排程工作與啟動補跑。"""
import datetime as dt
import logging

from . import ingest, scoring
from .sources import calendar, news

log = logging.getLogger(__name__)


def _mark(conn, job, d, status):
    conn.execute("insert or replace into job_runs values(?,?,?,?)",
                 (job, d.isoformat(), status, dt.datetime.now().isoformat(timespec="seconds")))
    conn.commit()


def daily_close(conn, today: dt.date):
    if not calendar.is_trading_day(today):
        return "holiday"
    status = ingest.fetch_day(conn, today)
    log.info("收盤資料 %s：%s", today, status)
    return status


def daily_score(conn, today: dt.date):
    if not conn.execute("select 1 from daily_bar where date=? limit 1", (today.isoformat(),)).fetchone():
        if daily_close(conn, today) != "ok":
            _mark(conn, "score", today, "not_ready")
            return "not_ready"
    if not ingest.has_margin(conn, today):
        ingest.fetch_extras(conn, today)
        if not ingest.has_margin(conn, today):
            _mark(conn, "score", today, "not_ready")
            log.info("融資融券 %s 尚未公布，稍後再算", today)
            return "not_ready"
    scoring.run_for_date(conn, today)
    _mark(conn, "score", today, "ok")
    log.info("Top 5 %s 已算出", today)
    return "ok"


def refresh_news(conn, settings):
    try:
        news.refresh(conn, settings)
    except Exception:
        log.exception("新聞更新失敗")


def catch_up(conn, settings, now: dt.datetime | None = None):
    now = now or dt.datetime.now()
    try:
        added = ingest.backfill(conn, days=30, today=now.date() if now.hour >= 15 else now.date() - dt.timedelta(days=1))
        log.info("回補完成，新增 %s 天", added)
        last = ingest.latest_date(conn)
        if last and not conn.execute("select 1 from top5 where date=? limit 1", (last.isoformat(),)).fetchone():
            daily_score(conn, last)
        newest = conn.execute("select max(published) from news").fetchone()[0]
        if not newest or newest[:13] < (now - dt.timedelta(hours=2)).isoformat()[:13]:
            refresh_news(conn, settings)
        log.info("catch_up 完成")
    except Exception:
        log.exception("catch_up 失敗")

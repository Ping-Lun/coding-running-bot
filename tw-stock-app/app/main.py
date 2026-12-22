"""uvicorn app.main:app — 建立設定、資料庫、網站與排程。"""
import datetime as dt
import logging
import threading
from contextlib import asynccontextmanager

from apscheduler.schedulers.background import BackgroundScheduler

from . import config, db, jobs, web

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
settings = config.load_settings()
conn = db.connect(settings.db_path)
app = web.create_app(settings, conn)
sched = BackgroundScheduler(timezone="Asia/Taipei")
sched.add_job(lambda: jobs.daily_close(conn, dt.date.today()), "cron", day_of_week="mon-fri", hour=15, minute=30)
sched.add_job(lambda: jobs.daily_score(conn, dt.date.today()), "cron", day_of_week="mon-fri", hour=21, minute=30)
sched.add_job(lambda: jobs.daily_score(conn, dt.date.today()), "cron", day_of_week="mon-fri", hour=23, minute=0)
sched.add_job(lambda: jobs.refresh_news(conn, settings), "interval", hours=2)


@asynccontextmanager
async def lifespan(_):
    sched.start()
    threading.Thread(target=jobs.catch_up, args=(conn, settings), daemon=True).start()
    yield
    sched.shutdown(wait=False)


app.router.lifespan_context = lifespan

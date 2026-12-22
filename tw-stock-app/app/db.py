"""SQLite 連線與 schema。"""
import sqlite3
from pathlib import Path

SCHEMA = """
create table if not exists daily_bar(date text, code text, name text, market text, open real, high real,
  low real, close real, volume real, value real, primary key(date, code));
create table if not exists inst(date text, code text, foreign_net real, trust_net real, dealer_net real,
  primary key(date, code));
create table if not exists margin(date text, code text, margin_bal real, short_bal real, primary key(date, code));
create table if not exists excluded(date text, code text, primary key(date, code));
create table if not exists holdings(code text primary key, name text, shares integer, cost real, stop real,
  updated_at text);
create table if not exists top5(date text, kind text, rank integer, code text, payload text);
create table if not exists news(url text primary key, published text, title text, source text);
create table if not exists news_summary(date text primary key, text text);
create table if not exists ai_usage(ts text, model text, input_tokens integer, output_tokens integer, usd real);
create table if not exists chat(id integer primary key autoincrement, ts text, role text, content text);
create table if not exists job_runs(job text, date text, status text, ts text, primary key(job, date));
"""


def connect(path: Path) -> sqlite3.Connection:
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path), check_same_thread=False, timeout=30)
    conn.row_factory = sqlite3.Row
    conn.execute("pragma journal_mode=wal")
    conn.executescript(SCHEMA)
    return conn

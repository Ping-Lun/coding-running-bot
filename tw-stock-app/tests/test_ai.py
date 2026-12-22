import datetime as dt
import json
from types import SimpleNamespace as NS

import pytest

from app import ai, db, config, holdings


class FakeClient:
    def __init__(self, text):
        self.text = text
        self.calls = []
        self.messages = self

    def create(self, **kw):
        self.calls.append(kw)
        return NS(content=[NS(type="text", text=self.text)], stop_reason="end_turn",
                  usage=NS(input_tokens=1000, output_tokens=200), model=kw["model"])


@pytest.fixture
def env(tmp_path, monkeypatch):
    conn = db.connect(tmp_path / "t.db")
    conn.execute("insert into daily_bar values('2026-12-22','2330','台積電','tse',1,1,1,1,1,1)")
    conn.commit()
    s = config.Settings("pw", "sk-test", 5.0, tmp_path, "x" * 64)
    fake = FakeClient("{}")
    monkeypatch.setattr(ai, "_client", lambda settings: fake)
    return conn, s, fake


def test_no_key_raises(env):
    conn, s, _ = env
    s.anthropic_api_key = None
    with pytest.raises(ai.AIUnavailable, match="尚未設定"):
        ai.summarize_news(conn, s, ["a"])


def test_budget_exceeded_raises(env):
    conn, s, _ = env
    conn.execute("insert into ai_usage values(?,?,?,?,?)", (dt.datetime.now().isoformat(), "m", 1, 1, 5.0))
    with pytest.raises(ai.AIUnavailable, match="上限"):
        ai.summarize_news(conn, s, ["a"])


def test_parse_screenshot_flags_unknown_code(env):
    conn, s, fake = env
    fake.text = json.dumps({"is_holdings": True, "rows": [
        {"code": "2330", "name": "台積電", "shares": 1000, "cost": 1500.5},
        {"code": "2339", "name": "?", "shares": 10, "cost": 1.0}]})
    rows = ai.parse_screenshot(conn, s, b"img", "image/png")
    assert rows[0] == {"code": "2330", "name": "台積電", "shares": 1000, "cost": 1500.5, "uncertain": False}
    assert rows[1]["uncertain"] is True
    assert fake.calls[0]["model"] == "claude-sonnet-5-5"


def test_parse_screenshot_empty_when_not_holdings(env):
    conn, s, fake = env
    fake.text = json.dumps({"is_holdings": False, "rows": []})
    assert ai.parse_screenshot(conn, s, b"img", "image/png") == []


def test_usage_recorded(env):
    conn, s, fake = env
    fake.text = "重點"
    ai.summarize_news(conn, s, ["a"])
    assert fake.calls[0]["model"] == "claude-haiku-5-5"
    usd = ai.month_spend(conn)
    assert usd == pytest.approx(1000 * 0.10 / 1e6 + 200 * 0.50 / 1e6)


def test_chat_context_includes_holdings(env):
    conn, s, fake = env
    holdings.upsert(conn, "2330", 100, 50.0)
    fake.text = "回答"
    out = ai.chat(conn, s, "我的持股怎樣", quote_fn=lambda c, m: {"2330": {"last": 60.0}})
    assert out == "回答"
    system = fake.calls[0]["system"]
    assert "2330" in system and "非投資建議" in system
    assert [r["role"] for r in conn.execute("select role from chat order by id")] == ["user", "assistant"]


def test_low_credit_becomes_clear_message(env, monkeypatch):
    conn, s, fake = env

    def boom(**kw):
        raise RuntimeError("Error code: 400 - Your credit balance is too low to access the Anthropic API.")
    fake.create = boom
    with pytest.raises(ai.AIUnavailable, match="額度不足"):
        ai.summarize_news(conn, s, ["a"])

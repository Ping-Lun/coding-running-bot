import json
from types import SimpleNamespace as NS

import pytest

from app import ai, config, db


class FakeGemini:
    def __init__(self, text):
        self.text, self.calls = text, []
        self.models = self

    def generate_content(self, **kw):
        self.calls.append(kw)
        return NS(text=self.text, usage_metadata=NS(prompt_token_count=100, candidates_token_count=20))


@pytest.fixture
def env(tmp_path, monkeypatch):
    conn = db.connect(tmp_path / "t.db")
    conn.execute("insert into daily_bar values('2026-12-22','2330','台積電','tse',1,1,1,1,1,1)")
    conn.commit()
    s = config.Settings("pw", None, 5.0, tmp_path, "x" * 64, gemini_api_key="g-key", gemini_model="gemini-test")
    fake = FakeGemini("{}")
    monkeypatch.setattr(ai, "_gemini_client", lambda settings: fake)
    monkeypatch.setattr(ai, "_client", lambda settings: pytest.fail("不該呼叫 Claude"))
    return conn, s, fake


def test_gemini_used_when_key_present(env):
    conn, s, fake = env
    fake.text = "重點一"
    assert ai.summarize_news(conn, s, ["標題"]) == "重點一"
    assert fake.calls[0]["model"] == "gemini-test"
    assert conn.execute("select model, usd from ai_usage").fetchone()[:] == ("gemini-test", 0.0)


def test_gemini_screenshot_json(env):
    conn, s, fake = env
    fake.text = json.dumps({"is_holdings": True, "rows": [{"code": "2330", "name": "台積電", "shares": 1000, "cost": 1900}]})
    rows = ai.parse_screenshot(conn, s, b"img", "image/png")
    assert rows == [{"code": "2330", "name": "台積電", "shares": 1000, "cost": 1900.0, "uncertain": False}]
    cfg = fake.calls[0]["config"]
    assert cfg.response_mime_type == "application/json"


def test_gemini_quota_message(env):
    conn, s, fake = env

    def boom(**kw):
        raise RuntimeError("429 RESOURCE_EXHAUSTED quota")
    fake.generate_content = boom
    with pytest.raises(ai.AIUnavailable, match="免費額度"):
        ai.summarize_news(conn, s, ["a"])


def test_no_key_at_all(env):
    conn, s, _ = env
    s.gemini_api_key = None
    with pytest.raises(ai.AIUnavailable, match="尚未設定"):
        ai.summarize_news(conn, s, ["a"])


def test_gemini_client_is_kept_and_reused(monkeypatch, tmp_path):
    from google import genai
    import importlib
    made = []
    monkeypatch.setattr(genai, "Client", lambda api_key, **kw: made.append(api_key) or NS(key=api_key))
    real = importlib.reload(ai)
    s = config.Settings("pw", None, 5.0, tmp_path, "x" * 64, gemini_api_key="k1")
    a, b = real._gemini_client(s), real._gemini_client(s)
    assert a is b and made == ["k1"]


def test_gemini_busy_falls_back_to_lite(env):
    conn, s, fake = env
    seen = []

    def gen(**kw):
        seen.append(kw["model"])
        if len(seen) == 1:
            raise RuntimeError("503 UNAVAILABLE high demand")
        return NS(text="ok", usage_metadata=NS(prompt_token_count=1, candidates_token_count=1))
    fake.generate_content = gen
    assert ai.summarize_news(conn, s, ["a"]) == "ok"
    assert seen == ["gemini-test", "gemini-flash-lite-latest"]


def test_gemini_gets_room_for_thinking(env):
    conn, s, fake = env
    fake.text = "x"
    ai.summarize_news(conn, s, ["a"])
    assert fake.calls[0]["config"].max_output_tokens >= 8000


def test_gemini_client_has_short_timeout_and_no_retry_storm(monkeypatch, tmp_path):
    from google import genai
    seen = {}
    monkeypatch.setattr(genai, "Client", lambda api_key, http_options=None: seen.update(o=http_options) or NS())
    ai._gemini_clients.clear()
    ai._gemini_client(config.Settings("pw", None, 5.0, tmp_path, "x" * 64, gemini_api_key="k-timeout"))
    o = seen["o"]
    assert o is not None and o.timeout <= 30_000
    assert o.retry_options.attempts == 1


def test_gemini_timeout_gives_busy_message(env):
    conn, s, fake = env

    def slow(**kw):
        raise RuntimeError("ReadTimeout: The read operation timed out")
    fake.generate_content = slow
    with pytest.raises(ai.AIUnavailable, match="太多"):
        ai.summarize_news(conn, s, ["a"])


def test_gemini_deadline_504_falls_back_to_lite(env):
    conn, s, fake = env
    seen = []

    def gen(**kw):
        seen.append(kw["model"])
        if len(seen) == 1:
            raise RuntimeError("504 DEADLINE_EXCEEDED Deadline expired")
        return NS(text="ok", usage_metadata=NS(prompt_token_count=1, candidates_token_count=1))
    fake.generate_content = gen
    assert ai.summarize_news(conn, s, ["a"]) == "ok"
    assert seen[1] == "gemini-flash-lite-latest"

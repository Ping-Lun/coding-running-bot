from app import db, config

TABLES = {"daily_bar", "inst", "margin", "excluded", "holdings", "top5", "news",
          "news_summary", "ai_usage", "chat", "job_runs"}


def test_schema_created(tmp_path):
    conn = db.connect(tmp_path / "t.db")
    names = {r[0] for r in conn.execute("select name from sqlite_master where type='table'")}
    assert TABLES <= names


def test_settings_defaults(tmp_path, monkeypatch):
    for k in ("ANTHROPIC_API_KEY", "AI_MONTHLY_BUDGET_USD", "SECRET_KEY"):
        monkeypatch.delenv(k, raising=False)
    monkeypatch.setenv("APP_PASSWORD", "pw")
    s = config.load_settings(data_dir=tmp_path, env_file=None)
    assert s.ai_monthly_budget_usd == 5.0
    assert s.anthropic_api_key is None
    assert len(s.secret_key) >= 32
    assert config.load_settings(data_dir=tmp_path, env_file=None).secret_key == s.secret_key


def test_data_dir_env_points_to_other_folder(tmp_path, monkeypatch):
    from app import config
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "t"))
    s = config.load_settings(env_file=None)
    assert s.db_path == tmp_path / "t" / "app.db"

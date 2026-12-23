"""設定與規則門檻。祕密只從 .env 讀取。"""
import os
import secrets
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parents[1]

# 證交所／櫃買請求間隔（秒）
REQUEST_GAP_SEC = 3.0
# 評分與燈號門檻
VETO_VOL_MULT = 1.5        # 放大倍數低於此值且三大法人同步賣超 → 剔除
MARGIN_SURGE_PCT = 0.05    # 融資餘額單日增幅超過 5% 視為暴增／急增
MARGIN_SLIGHT_PCT = 0.01   # 融資增幅 1% 以內視為微增
BURST_VOL_MULT = 2.0       # 爆量：量為 5 日均量 2 倍以上
MIN_AVG_VALUE = 50_000_000  # 20 日均成交值下限（元）
MIN_HISTORY_DAYS = 21
LOSS_WATCH_PCT = -0.10

DISCLAIMER = "規則運算結果，僅供參考，非投資建議"


@dataclass
class Settings:
    app_password: str
    anthropic_api_key: str | None
    ai_monthly_budget_usd: float
    data_dir: Path
    secret_key: str
    gemini_api_key: str | None = None
    gemini_model: str = "gemini-flash-latest"

    @property
    def db_path(self) -> Path:
        return self.data_dir / "app.db"


def load_settings(data_dir: Path | None = None, env_file: Path | None = ROOT / ".env") -> Settings:
    if env_file is not None and Path(env_file).exists():
        load_dotenv(env_file)
    data_dir = Path(data_dir or os.getenv("DATA_DIR") or ROOT / "data")  # 測試時可指到另一份資料庫
    data_dir.mkdir(parents=True, exist_ok=True)
    key = os.getenv("SECRET_KEY")
    if not key:
        f = data_dir / "secret.key"
        if not f.exists():
            f.write_text(secrets.token_hex(32), encoding="utf-8")
        key = f.read_text(encoding="utf-8").strip()
    return Settings(
        app_password=os.getenv("APP_PASSWORD", ""),
        anthropic_api_key=os.getenv("ANTHROPIC_API_KEY") or None,
        ai_monthly_budget_usd=float(os.getenv("AI_MONTHLY_BUDGET_USD") or 5.0),
        data_dir=data_dir,
        secret_key=key,
        gemini_api_key=os.getenv("GEMINI_API_KEY") or None,
        gemini_model=os.getenv("GEMINI_MODEL") or "gemini-flash-latest",
    )

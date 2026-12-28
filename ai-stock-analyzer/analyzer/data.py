"""真實市場資料抓取（yfinance）。抓不到就回報錯誤，絕不產生模擬資料。"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone

import pandas as pd

DEFAULT_TICKERS = ["AAPL", "NVDA", "MSFT", "GOOGL", "AMZN"]


@dataclass
class PriceResult:
    ticker: str
    df: pd.DataFrame | None  # 欄位：Open High Low Close Volume，index 為日期（無時區）
    error: str | None = None
    fetched_at: str = field(
        default_factory=lambda: datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    )

    @property
    def ok(self) -> bool:
        return self.df is not None and not self.df.empty

    @property
    def last_date(self) -> str | None:
        return self.df.index[-1].strftime("%Y-%m-%d") if self.ok else None


def normalize_ticker(raw: str) -> str:
    return raw.strip().upper().replace(" ", "")


def clean_history(df: pd.DataFrame) -> pd.DataFrame:
    """統一欄位、移除時區與空值。只整理真實資料，不補值、不造資料。"""
    if df is None or df.empty:
        return pd.DataFrame()
    if isinstance(df.columns, pd.MultiIndex):
        df = df.droplevel(-1, axis=1)
    cols = [c for c in ["Open", "High", "Low", "Close", "Volume"] if c in df.columns]
    out = df[cols].copy()
    idx = pd.to_datetime(out.index)
    if idx.tz is not None:
        idx = idx.tz_localize(None)
    out.index = idx.normalize()
    out = out[~out.index.duplicated(keep="last")].sort_index()
    return out.dropna(subset=["Close"])


def fetch_history(ticker: str, period: str = "1y") -> PriceResult:
    ticker = normalize_ticker(ticker)
    try:
        import yfinance as yf

        raw = yf.Ticker(ticker).history(period=period, auto_adjust=True)
        df = clean_history(raw)
        if df.empty:
            return PriceResult(ticker, None, "yfinance 沒有回傳任何價格資料（代號可能錯誤或暫時抓不到）")
        if len(df) < 60:
            return PriceResult(ticker, df, f"資料只有 {len(df)} 個交易日，部分指標可能無法計算")
        return PriceResult(ticker, df)
    except Exception as exc:  # 網路、限流或代號錯誤
        return PriceResult(ticker, None, f"抓取失敗：{type(exc).__name__}: {exc}")

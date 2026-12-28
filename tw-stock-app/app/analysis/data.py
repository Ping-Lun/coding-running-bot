"""真實台股資料抓取（yfinance）。抓不到就回報錯誤，絕不產生模擬資料。

Close 是證交所／櫃買中心公布的實際收盤價（未還原），用來顯示與計算技術指標；
Adj Close 是還原除權息價格，只用在回測（股息算進報酬）。
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone

import pandas as pd

from .tw_symbols import TwSymbol

TW_TZ = timezone(timedelta(hours=8))


@dataclass
class PriceResult:
    ticker: str            # 顯示用代號，例如 2330
    df: pd.DataFrame | None
    error: str | None = None
    yf_symbol: str | None = None  # 實際抓到的 yfinance 代號，例如 2330.TW
    fetched_at: str = field(
        default_factory=lambda: datetime.now(TW_TZ).strftime("%Y-%m-%d %H:%M（台灣時間）")
    )

    @property
    def ok(self) -> bool:
        return self.df is not None and not self.df.empty

    @property
    def last_date(self) -> str | None:
        return self.df.index[-1].strftime("%Y-%m-%d") if self.ok else None


def clean_history(df: pd.DataFrame) -> pd.DataFrame:
    """統一欄位、移除時區與空值。只整理真實資料，不補值、不造資料。"""
    if df is None or df.empty:
        return pd.DataFrame()
    if isinstance(df.columns, pd.MultiIndex):
        df = df.droplevel(-1, axis=1)
    cols = [c for c in ["Open", "High", "Low", "Close", "Adj Close", "Volume"] if c in df.columns]
    out = df[cols].copy()
    if "Adj Close" not in out.columns:
        out["Adj Close"] = out["Close"]
    idx = pd.to_datetime(out.index)
    if idx.tz is not None:
        idx = idx.tz_localize(None)
    out.index = idx.normalize()
    out = out[~out.index.duplicated(keep="last")].sort_index()
    out = out.dropna(subset=["Close"])
    # yfinance 偶爾回傳成交量 0 且價格不動的假日列，移除
    if "Volume" in out.columns:
        out = out[out["Volume"].fillna(0) > 0]
    return out


def _download(symbol: str, period: str) -> pd.DataFrame:
    import yfinance as yf

    return yf.Ticker(symbol).history(period=period, auto_adjust=False, timeout=10)


def fetch_history(sym: TwSymbol, period: str = "1y", downloader=_download) -> PriceResult:
    errors = []
    for cand in sym.yf_candidates:
        try:
            df = clean_history(downloader(cand, period))
        except Exception as exc:
            errors.append(f"{cand}: {type(exc).__name__}")
            continue
        if df.empty:
            errors.append(f"{cand}: 無資料")
            continue
        warn = f"資料只有 {len(df)} 個交易日，部分指標可能無法計算" if len(df) < 60 else None
        return PriceResult(sym.code, df, warn, yf_symbol=cand)
    return PriceResult(sym.code, None,
                       "yfinance 查無價格資料（" + "；".join(errors) + "），代號可能錯誤、已下市或暫時抓不到")

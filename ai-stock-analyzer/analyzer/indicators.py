"""技術指標。每個指標在日期 t 只使用 t 當天及以前的資料。"""
from __future__ import annotations

import math

import numpy as np
import pandas as pd

TRADING_DAYS = 252


def sma(close: pd.Series, window: int) -> pd.Series:
    return close.rolling(window, min_periods=window).mean()


def rsi(close: pd.Series, window: int = 14) -> pd.Series:
    """Wilder RSI（指數平滑，只往回看）。"""
    delta = close.diff()
    gain = delta.clip(lower=0)
    loss = -delta.clip(upper=0)
    avg_gain = gain.ewm(alpha=1 / window, min_periods=window, adjust=False).mean()
    avg_loss = loss.ewm(alpha=1 / window, min_periods=window, adjust=False).mean()
    rs = avg_gain / avg_loss
    out = 100 - 100 / (1 + rs)
    out[(avg_loss == 0) & avg_gain.notna()] = 100.0
    return out


def rolling_volatility(close: pd.Series, window: int = 20) -> pd.Series:
    """年化波動率（日報酬標準差 × √252）。"""
    return close.pct_change().rolling(window, min_periods=window).std() * math.sqrt(TRADING_DAYS)


def return_over_days(close: pd.Series, days: int = 30) -> float:
    """過去 N 個日曆天的報酬率：最後收盤價 ÷ (最後日期 − N 天當天或之前最近的收盤價) − 1。"""
    close = close.dropna()
    if close.empty:
        return float("nan")
    cutoff = close.index[-1] - pd.Timedelta(days=days)
    base = close[close.index <= cutoff]
    if base.empty:
        return float("nan")
    return float(close.iloc[-1] / base.iloc[-1] - 1)


def max_drawdown(series: pd.Series) -> float:
    """最大回撤（負數，例如 -0.25 代表從高點跌 25%）。"""
    s = series.dropna()
    if s.empty:
        return float("nan")
    return float((s / s.cummax() - 1).min())


def compute_snapshot(df: pd.DataFrame) -> dict:
    """最新一天的指標摘要。"""
    close = df["Close"]
    s20, s50 = sma(close, 20), sma(close, 50)
    r = rsi(close)
    vol = rolling_volatility(close, 20)
    last = lambda s: float(s.iloc[-1]) if len(s) and pd.notna(s.iloc[-1]) else float("nan")
    return {
        "last_close": last(close),
        "last_date": close.index[-1].strftime("%Y-%m-%d"),
        "return_30d": return_over_days(close, 30),
        "sma20": last(s20),
        "sma50": last(s50),
        "rsi14": last(r),
        "volatility_20d": last(vol),
        "max_drawdown_1y": max_drawdown(close),
        "return_1y": float(close.iloc[-1] / close.iloc[0] - 1) if len(close) > 1 else float("nan"),
    }


def with_indicators(df: pd.DataFrame) -> pd.DataFrame:
    out = df.copy()
    out["SMA20"] = sma(out["Close"], 20)
    out["SMA50"] = sma(out["Close"], 50)
    out["RSI14"] = rsi(out["Close"])
    out["Vol20"] = rolling_volatility(out["Close"], 20)
    return out


def is_nan(x) -> bool:
    return x is None or (isinstance(x, float) and np.isnan(x))

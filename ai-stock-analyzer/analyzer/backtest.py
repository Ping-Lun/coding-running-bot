"""歷史回測：均線交叉策略 vs 買入持有。

避免前視偏誤的規則：
1. 訊號在第 t 天收盤後，只用第 t 天及以前的收盤價計算。
2. 部位在第 t+1 天才生效（position = signal.shift(1)），所以第 t 天的報酬
   永遠由「前一天已知的訊號」決定。
3. 每次部位改變都扣交易成本（單邊，費率 × 部位變動量）。
"""
from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np
import pandas as pd

from .indicators import TRADING_DAYS, max_drawdown, rsi, sma


@dataclass
class BacktestResult:
    frame: pd.DataFrame  # signal, position, ret, strat_ret, bh_ret, strat_equity, bh_equity
    strategy: dict
    buy_hold: dict
    start: str
    end: str


def make_signal(close: pd.Series, fast: int = 20, slow: int = 50, rsi_max: float | None = None) -> pd.Series:
    """第 t 天的訊號（1 = 想持有，0 = 空手），只用到第 t 天以前的資料。"""
    f, s = sma(close, fast), sma(close, slow)
    sig = (f > s).astype(float)
    if rsi_max is not None:
        sig = sig * (rsi(close) < rsi_max).astype(float)
    sig[s.isna()] = np.nan  # 慢均線還沒算出來的暖機期
    return sig


def _metrics(daily_ret: pd.Series, equity: pd.Series, position: pd.Series | None = None) -> dict:
    n = len(daily_ret)
    total = float(equity.iloc[-1] - 1) if n else float("nan")
    years = n / TRADING_DAYS
    cagr = float((1 + total) ** (1 / years) - 1) if years > 0 and total > -1 else float("nan")
    vol = float(daily_ret.std() * math.sqrt(TRADING_DAYS)) if n > 1 else float("nan")
    sharpe = float(daily_ret.mean() / daily_ret.std() * math.sqrt(TRADING_DAYS)) if n > 1 and daily_ret.std() > 0 else float("nan")
    out = {
        "total_return": total,
        "cagr": cagr,
        "volatility": vol,
        "sharpe": sharpe,
        "max_drawdown": max_drawdown(equity),
    }
    if position is not None:
        changes = position.diff().abs()
        changes.iloc[0] = abs(position.iloc[0])
        out["trades"] = int((changes > 0).sum())
        out["exposure"] = float(position.mean())
    return out


def run_backtest(close: pd.Series, fast: int = 20, slow: int = 50, cost_bps: float = 10.0,
                 rsi_max: float | None = None) -> BacktestResult:
    close = close.dropna().astype(float)
    if len(close) < slow + 5:
        raise ValueError(f"資料只有 {len(close)} 天，不足以做 {slow} 日均線回測")
    cost = cost_bps / 10_000

    signal = make_signal(close, fast, slow, rsi_max)
    start_idx = signal.first_valid_index()
    ret = close.pct_change()

    df = pd.DataFrame({"close": close, "signal": signal, "ret": ret}).loc[start_idx:]
    # 第一天（訊號剛算出來那天）還沒有可用的「前一天訊號」→ 空手
    df["position"] = df["signal"].shift(1).fillna(0.0)
    df["ret"] = df["ret"].where(df.index != start_idx, 0.0)  # 起始日不計報酬

    turnover = df["position"].diff().abs().fillna(df["position"].abs())
    df["strat_ret"] = df["position"] * df["ret"] - turnover * cost

    bh_pos = pd.Series(1.0, index=df.index)
    bh_pos.iloc[0] = 0.0  # 起始日收盤買進
    bh_turnover = pd.Series(0.0, index=df.index)
    bh_turnover.iloc[0] = 1.0
    df["bh_ret"] = bh_pos * df["ret"] - bh_turnover * cost

    df["strat_equity"] = (1 + df["strat_ret"]).cumprod()
    df["bh_equity"] = (1 + df["bh_ret"]).cumprod()

    return BacktestResult(
        frame=df,
        strategy=_metrics(df["strat_ret"], df["strat_equity"], df["position"]),
        buy_hold=_metrics(df["bh_ret"], df["bh_equity"]),
        start=df.index[0].strftime("%Y-%m-%d"),
        end=df.index[-1].strftime("%Y-%m-%d"),
    )

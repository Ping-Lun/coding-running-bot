import numpy as np
import pandas as pd
import pytest

from analyzer.backtest import make_signal, run_backtest


def test_signal_has_no_lookahead(close_series):
    """改動第 k 天之後的價格，第 k 天以前（含）的訊號完全不變。"""
    k = 180
    base = make_signal(close_series)
    altered = close_series.copy()
    altered.iloc[k + 1:] *= 3.0
    changed = make_signal(altered)
    pd.testing.assert_series_equal(base.iloc[: k + 1], changed.iloc[: k + 1])


@pytest.mark.parametrize("k", [80, 150, 250])
def test_backtest_equity_unaffected_by_future_prices(close_series, k):
    """未來價格暴漲或崩跌，都不會改變第 k 天以前的部位、報酬與淨值。"""
    base = run_backtest(close_series, cost_bps=10).frame
    for factor in (0.2, 5.0):
        altered = close_series.copy()
        altered.iloc[k + 1:] *= factor
        fr = run_backtest(altered, cost_bps=10).frame
        cut = close_series.index[k]
        for col in ["signal", "position", "strat_ret", "strat_equity", "bh_equity"]:
            pd.testing.assert_series_equal(base.loc[:cut, col], fr.loc[:cut, col])


def test_position_uses_previous_day_signal(close_series):
    fr = run_backtest(close_series).frame
    expected = fr["signal"].shift(1).fillna(0.0)
    pd.testing.assert_series_equal(fr["position"], expected, check_names=False)


def test_same_day_jump_not_captured():
    """價格在某天大漲，訊號當天才翻多 → 策略不能吃到這天的漲幅。"""
    idx = pd.bdate_range("2025-01-01", periods=120)
    prices = np.r_[np.linspace(100, 90, 100), [200.0], np.full(19, 200.0)]
    close = pd.Series(prices, index=idx)
    res = run_backtest(close, fast=5, slow=20, cost_bps=0)
    jump_day = idx[100]
    assert res.frame.loc[jump_day, "signal"] == 1.0  # 大漲當天收盤後訊號翻多
    assert res.frame.loc[jump_day, "position"] == 0.0  # 但當天還沒持有
    assert res.frame.loc[jump_day, "strat_ret"] == 0.0
    assert res.strategy["total_return"] == pytest.approx(0.0)  # 之後價格不動
    assert res.buy_hold["total_return"] > 0.5


def test_transaction_costs_reduce_return(close_series):
    free = run_backtest(close_series, cost_bps=0)
    costly = run_backtest(close_series, cost_bps=50)
    assert costly.strategy["trades"] > 0
    assert costly.strategy["total_return"] < free.strategy["total_return"]
    assert costly.buy_hold["total_return"] < free.buy_hold["total_return"]


def test_cost_charged_per_trade_exactly():
    idx = pd.bdate_range("2025-01-01", periods=80)
    close = pd.Series(np.r_[np.full(40, 100.0), np.linspace(100, 140, 40)], index=idx)
    res = run_backtest(close, fast=5, slow=20, cost_bps=100)
    fr = res.frame
    turnover = fr["position"].diff().abs().fillna(fr["position"].abs())
    np.testing.assert_allclose(fr["strat_ret"], fr["position"] * fr["ret"] - turnover * 0.01)


def test_buy_hold_matches_price_change_minus_cost(close_series):
    res = run_backtest(close_series, cost_bps=10)
    fr = res.frame
    expected = fr["close"].iloc[-1] / fr["close"].iloc[0] * (1 - 0.001) - 1
    assert res.buy_hold["total_return"] == pytest.approx(expected)


def test_max_drawdown_is_non_positive(close_series):
    res = run_backtest(close_series)
    assert res.strategy["max_drawdown"] <= 0
    assert res.buy_hold["max_drawdown"] <= 0


def test_too_short_raises():
    idx = pd.bdate_range("2025-01-01", periods=30)
    with pytest.raises(ValueError):
        run_backtest(pd.Series(np.linspace(1, 2, 30), index=idx))

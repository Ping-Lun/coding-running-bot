import numpy as np
import pandas as pd
import pytest

from app.analysis.backtest import TW_FEE_RATE, make_signal, run_backtest, tw_costs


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
    base = run_backtest(close_series).frame
    for factor in (0.2, 5.0):
        altered = close_series.copy()
        altered.iloc[k + 1:] *= factor
        fr = run_backtest(altered).frame
        cut = close_series.index[k]
        for col in ["signal", "position", "cost", "strat_ret", "strat_equity", "bh_equity"]:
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
    res = run_backtest(close, fast=5, slow=20, buy_cost=0, sell_cost=0)
    jump_day = idx[100]
    assert res.frame.loc[jump_day, "signal"] == 1.0  # 大漲當天收盤後訊號翻多
    assert res.frame.loc[jump_day, "position"] == 0.0  # 但當天還沒持有
    assert res.frame.loc[jump_day, "strat_ret"] == 0.0
    assert res.strategy["total_return"] == pytest.approx(0.0)  # 之後價格不動
    assert res.buy_hold["total_return"] > 0.5


def test_transaction_costs_reduce_return(close_series):
    free = run_backtest(close_series, buy_cost=0, sell_cost=0)
    costly = run_backtest(close_series)
    assert costly.strategy["trades"] > 0
    assert costly.strategy["total_return"] < free.strategy["total_return"]
    assert costly.buy_hold["total_return"] < free.buy_hold["total_return"]


def test_tw_cost_rates():
    buy, sell = tw_costs(is_etf=False)
    assert buy == pytest.approx(0.001425)
    assert sell == pytest.approx(0.001425 + 0.003)
    _, etf_sell = tw_costs(is_etf=True)
    assert etf_sell == pytest.approx(0.001425 + 0.001)
    assert tw_costs(fee_discount=0.6)[0] == pytest.approx(TW_FEE_RATE * 0.6)


def test_buy_and_sell_costs_charged_correctly():
    """加碼扣買進成本、減碼扣賣出成本（含證交稅），期末仍持有則平倉扣賣出成本。"""
    idx = pd.bdate_range("2025-01-01", periods=120)
    up = np.linspace(100, 140, 40)
    close = pd.Series(np.r_[np.full(30, 100.0), up, np.linspace(140, 90, 50)], index=idx)
    res = run_backtest(close, fast=5, slow=20, buy_cost=0.01, sell_cost=0.03)
    fr = res.frame
    d = fr["position"].diff()
    d.iloc[0] = fr["position"].iloc[0]
    expected = d.clip(lower=0) * 0.01 + (-d).clip(lower=0) * 0.03
    expected.iloc[-1] += fr["position"].iloc[-1] * 0.03
    np.testing.assert_allclose(fr["cost"], expected)
    np.testing.assert_allclose(fr["strat_ret"], fr["position"] * fr["ret"] - fr["cost"])
    assert (d > 0).any() and (d < 0).any()  # 確實有買也有賣


def test_buy_hold_matches_price_change_minus_costs(close_series):
    buy, sell = tw_costs()
    res = run_backtest(close_series, buy_cost=buy, sell_cost=sell)
    c = res.frame["close"]
    last_ret = c.iloc[-1] / c.iloc[-2] - 1
    expected = (1 - buy) * (c.iloc[-2] / c.iloc[0]) * (1 + last_ret - sell) - 1
    assert res.buy_hold["total_return"] == pytest.approx(expected)


def test_max_drawdown_is_non_positive(close_series):
    res = run_backtest(close_series)
    assert res.strategy["max_drawdown"] <= 0
    assert res.buy_hold["max_drawdown"] <= 0


def test_too_short_raises():
    idx = pd.bdate_range("2025-01-01", periods=30)
    with pytest.raises(ValueError):
        run_backtest(pd.Series(np.linspace(1, 2, 30), index=idx))

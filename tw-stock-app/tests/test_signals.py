from app import signals
from tests.factory import make


def test_sell_below_ma20_with_inst_selling():
    recs = make(inst=(-100.0, 0.0, 0.0), last={"close": 90.0, "open": 90.0, "high": 90.0, "low": 90.0})
    assert signals.evaluate(recs, cost=80.0, stop=None).level == "sell"


def test_sell_stop_hit():
    s = signals.evaluate(make(inst=(10.0, 0, 0)), cost=90.0, stop=100.0)
    assert s.level == "sell" and any("停損" in r for r in s.reasons)


def test_watch_loss_over_10pct():
    s = signals.evaluate(make(inst=(10.0, 0, 0)), cost=115.0, stop=None)
    assert s.level == "watch" and s.label == "留意"


def test_watch_below_ma5():
    recs = make(inst=(10.0, 0, 0), last={"close": 99.0, "open": 99.0, "high": 99.0, "low": 99.0})
    # 收盤 < ma5，但法人仍買超 → 只是留意
    assert signals.evaluate(recs, cost=90.0, stop=None).level == "watch"


def test_hold_default():
    s = signals.evaluate(make(inst=(10.0, 0, 0)), cost=90.0, stop=None)
    assert s.level == "hold" and s.label == "續抱" and s.reasons


def test_insufficient_history():
    s = signals.evaluate(make(10), cost=90.0, stop=None)
    assert s.level == "insufficient" and s.label == "資料不足"


def test_live_price_overrides_close():
    recs = make(inst=(-100.0, 0.0, 0.0))
    assert signals.evaluate(recs, cost=80.0, stop=None).level != "sell"
    assert signals.evaluate(recs, cost=80.0, stop=None, live_price=90.0).level == "sell"

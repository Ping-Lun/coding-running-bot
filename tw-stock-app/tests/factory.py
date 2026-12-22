from app.models import DayRecord


def make(n=25, close=100.0, vol=1000.0, last=None, inst=(0.0, 0.0, 0.0), margin=1000.0, short=10.0):
    """n 天平盤歷史；last 覆寫最後一天欄位。"""
    rows = []
    for i in range(n):
        rows.append(dict(date=f"2026-11-{i + 1:02d}" if i < 30 else f"2026-12-{i - 29:02d}", open=close, high=close,
                         low=close, close=close, volume=vol, value=vol * close * 1000,
                         foreign_net=inst[0], trust_net=inst[1], dealer_net=inst[2], margin_bal=margin, short_bal=short))
    if last:
        rows[-1].update(last)
    return [DayRecord(**r) for r in rows]

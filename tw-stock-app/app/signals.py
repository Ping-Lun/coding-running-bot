"""持股燈號：續抱／留意／考慮賣出／資料不足。純規則。"""
from . import config as C
from .models import DayRecord, Signal
from .scoring import features, conflicts

LABELS = {"hold": "續抱", "watch": "留意", "sell": "考慮賣出", "insufficient": "資料不足"}


def evaluate(records: list[DayRecord], cost: float, stop: float | None, live_price: float | None = None) -> Signal:
    f = features(records)
    if f is None:
        return Signal("insufficient", LABELS["insufficient"], [f"歷史資料不足 {C.MIN_HISTORY_DAYS} 個交易日"])
    price = live_price if live_price else f["close"]
    sell, watch, good = [], [], []
    if price < f["ma20"] and f["inst_3d"] < 0:
        sell.append(f"跌破 20 日線（{f['ma20']:.2f}）且法人近 3 日合計賣超 {abs(f['inst_3d']) / 1000:,.0f} 張")
    if stop and price <= stop:
        sell.append(f"觸及停損價 {stop:g}")
    if price < f["ma5"]:
        watch.append(f"跌破 5 日線（{f['ma5']:.2f}）")
    if f["inst_total"] < 0 and f["prev_inst_total"] > 0:
        watch.append("法人由買超轉為賣超")
    watch += conflicts(f)
    pnl = (price - cost) / cost if cost else 0.0
    if pnl <= C.LOSS_WATCH_PCT:
        watch.append(f"帳面虧損 {pnl:.1%}")
    if price >= f["ma20"]:
        good.append("站上 20 日線")
    if f["inst_total"] > 0:
        good.append("法人今日買超")
    if sell:
        return Signal("sell", LABELS["sell"], sell + watch)
    if watch:
        return Signal("watch", LABELS["watch"], watch)
    return Signal("hold", LABELS["hold"], good or ["未觸發任何警示條件"])

"""透明、可調權重的評分模型。

每個分項都換算成 0~100 分，總分 = Σ(分項 × 權重) ÷ Σ權重。
這是「相對排序參考」，不是股價預測，也不保證獲利。
"""
from __future__ import annotations

import math

import pandas as pd

DEFAULT_WEIGHTS = {
    "momentum": 25,
    "trend": 25,
    "rsi": 15,
    "volatility": 15,
    "news": 20,
}

COMPONENT_LABELS = {
    "momentum": "30 天動能",
    "trend": "均線趨勢",
    "rsi": "RSI 位置",
    "volatility": "波動風險",
    "news": "新聞訊號",
}

COMPONENT_RULES = {
    "momentum": "50 + 30 天報酬率 × 250，限制在 0~100（+20% 得 100 分、−20% 得 0 分）",
    "trend": "收盤價 > SMA20 得 35 分；收盤價 > SMA50 得 35 分；SMA20 > SMA50 得 30 分",
    "rsi": "100 − |RSI − 55| × 2.5，限制在 0~100（RSI 55 最高；過熱 >70 或過冷 <30 都扣分）",
    "volatility": "100 − (年化波動率% − 15) × 2，限制在 0~100（15% 以下滿分、65% 以上 0 分）",
    "news": "50 + 新聞平均關鍵字情緒 × 50（情緒 −1~1）；沒有新聞或沒有金鑰時給中性 50 分",
}


def _clip(x: float) -> float:
    return max(0.0, min(100.0, x))


def _nan(x) -> bool:
    return x is None or (isinstance(x, float) and math.isnan(x))


def component_scores(snapshot: dict, news_sentiment: float | None) -> dict:
    """回傳各分項分數（0~100）；無法計算的分項為 None。"""
    s = {}
    r30 = snapshot.get("return_30d")
    s["momentum"] = None if _nan(r30) else _clip(50 + r30 * 250)

    close, s20, s50 = snapshot.get("last_close"), snapshot.get("sma20"), snapshot.get("sma50")
    if any(_nan(v) for v in (close, s20, s50)):
        s["trend"] = None
    else:
        s["trend"] = 35.0 * (close > s20) + 35.0 * (close > s50) + 30.0 * (s20 > s50)

    rsi = snapshot.get("rsi14")
    s["rsi"] = None if _nan(rsi) else _clip(100 - abs(rsi - 55) * 2.5)

    vol = snapshot.get("volatility_20d")
    s["volatility"] = None if _nan(vol) else _clip(100 - (vol * 100 - 15) * 2)

    s["news"] = 50.0 if news_sentiment is None else _clip(50 + news_sentiment * 50)
    return s


def total_score(components: dict, weights: dict) -> float:
    """加權平均；無法計算的分項不列入（權重也一起排除）。"""
    num = den = 0.0
    for k, w in weights.items():
        v = components.get(k)
        if v is None or w <= 0:
            continue
        num += v * w
        den += w
    return float("nan") if den == 0 else num / den


def rank_stocks(rows: list[dict], weights: dict) -> pd.DataFrame:
    """rows: [{ticker, snapshot, news_sentiment}] → 依總分排序的 DataFrame。"""
    records = []
    for r in rows:
        comps = component_scores(r["snapshot"], r.get("news_sentiment"))
        rec = {"ticker": r["ticker"], "score": total_score(comps, weights)}
        rec.update({f"s_{k}": v for k, v in comps.items()})
        rec.update(r["snapshot"])
        rec["news_sentiment"] = r.get("news_sentiment")
        records.append(rec)
    df = pd.DataFrame(records)
    if df.empty:
        return df
    df = df.sort_values("score", ascending=False, na_position="last").reset_index(drop=True)
    df.insert(0, "rank", range(1, len(df) + 1))
    return df


def explain_row(row: dict, weights: dict) -> list[str]:
    total_w = sum(w for k, w in weights.items() if row.get(f"s_{k}") is not None and w > 0)
    lines = []
    for k, w in weights.items():
        v = row.get(f"s_{k}")
        if v is None:
            lines.append(f"{COMPONENT_LABELS[k]}：資料不足，未計入")
        elif w > 0 and total_w > 0:
            lines.append(f"{COMPONENT_LABELS[k]}：{v:.0f} 分 × 權重 {w / total_w:.0%} = {v * w / total_w:.1f}")
    return lines


def risk_notes(row: dict, news_available: bool) -> list[str]:
    notes = []
    vol = row.get("volatility_20d")
    if not _nan(vol) and vol > 0.40:
        notes.append(f"近 20 日年化波動率 {vol:.0%}，價格起伏大")
    rsi = row.get("rsi14")
    if not _nan(rsi) and rsi > 70:
        notes.append(f"RSI {rsi:.0f} 偏高（過熱），短線可能回檔")
    if not _nan(rsi) and rsi < 30:
        notes.append(f"RSI {rsi:.0f} 偏低，賣壓仍重")
    close, s50 = row.get("last_close"), row.get("sma50")
    if not _nan(close) and not _nan(s50) and close < s50:
        notes.append("收盤價低於 50 日均線，中期趨勢偏弱")
    mdd = row.get("max_drawdown_1y")
    if not _nan(mdd) and mdd < -0.25:
        notes.append(f"過去一年最大回撤 {mdd:.0%}")
    ns = row.get("news_sentiment")
    if ns is not None and ns < -0.2:
        notes.append("近期新聞關鍵字偏負面")
    if not news_available:
        notes.append("沒有新聞資料，新聞訊號以中性計算")
    notes.append("評分只反映過去價格與新聞用詞，無法預測財報、總經或突發事件")
    return notes


def summary_text(row: dict) -> str:
    name = row.get("label") or row["ticker"]
    parts = [f"{name} 最新收盤 NT${row['last_close']:,.2f}（{row['last_date']}）"]
    r30 = row.get("return_30d")
    if not _nan(r30):
        parts.append(f"30 天報酬 {r30:+.1%}")
    s20, s50, c = row.get("sma20"), row.get("sma50"), row.get("last_close")
    if not any(_nan(v) for v in (s20, s50, c)):
        trend = "多頭排列" if c > s20 > s50 else ("空頭排列" if c < s20 < s50 else "糾結")
        parts.append(f"均線{trend}")
    rsi = row.get("rsi14")
    if not _nan(rsi):
        parts.append(f"RSI {rsi:.0f}")
    vol = row.get("volatility_20d")
    if not _nan(vol):
        parts.append(f"年化波動 {vol:.0%}")
    return "，".join(parts) + "。"

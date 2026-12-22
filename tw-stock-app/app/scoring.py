"""主力股評分：法人 40%、量能 35%、融資融券 25%，加否決條件。純規則，不經過 AI。"""
import json
from dataclasses import asdict
from statistics import mean

from . import config as C
from .models import DayRecord, ScoreRow


def _nz(x):
    return x or 0.0


def features(records: list[DayRecord]) -> dict | None:
    if len(records) < C.MIN_HISTORY_DAYS:
        return None
    t, p = records[-1], records[-2]
    prev5 = [r.volume for r in records[-6:-1]]
    prev20 = [r.volume for r in records[-21:-1]]
    closes = [r.close for r in records]
    inst_total = _nz(t.foreign_net) + _nz(t.trust_net) + _nz(t.dealer_net)
    streak = 0
    for r in reversed(records):
        if _nz(r.foreign_net) + _nz(r.trust_net) + _nz(r.dealer_net) > 0:
            streak += 1
        else:
            break
    body = abs(t.close - t.open) or 0.01 * t.close
    upper = t.high - max(t.open, t.close)
    mchg = None
    if t.margin_bal is not None and p.margin_bal:
        mchg = (t.margin_bal - p.margin_bal) / p.margin_bal
    inst3 = sum(_nz(r.foreign_net) + _nz(r.trust_net) + _nz(r.dealer_net) for r in records[-3:])
    prev_inst = _nz(p.foreign_net) + _nz(p.trust_net) + _nz(p.dealer_net)
    return {
        "close": t.close, "prev_close": p.close,
        "vol_mult5": t.volume / mean(prev5) if mean(prev5) else 0.0,
        "vol_mult20": t.volume / mean(prev20) if mean(prev20) else 0.0,
        "ma5": mean(closes[-5:]), "ma20": mean(closes[-20:]),
        "avg_value20": mean(r.value for r in records[-20:]),
        "foreign_net": _nz(t.foreign_net), "trust_net": _nz(t.trust_net), "dealer_net": _nz(t.dealer_net),
        "inst_total": inst_total, "inst_ratio": inst_total / t.volume if t.volume else 0.0,
        "inst_3d": inst3, "prev_inst_total": prev_inst,
        "buy_streak": streak,
        "same_dir": _nz(t.foreign_net) > 0 and _nz(t.trust_net) > 0,
        "all_sell": _nz(t.foreign_net) < 0 and _nz(t.trust_net) < 0 and _nz(t.dealer_net) < 0,
        "margin_chg_pct": mchg,
        "short_up": t.short_bal is not None and p.short_bal is not None and t.short_bal > p.short_bal,
        "price_up": t.close > p.close,
        "chg_pct": (t.close - p.close) / p.close if p.close else 0.0,
        "long_upper": upper > body * 2,
        "black": t.close < t.open,
    }


def conflicts(f: dict) -> list[str]:
    out = []
    m = f.get("margin_chg_pct")
    if f["inst_total"] > 0 and m is not None and m > C.MARGIN_SURGE_PCT:
        out.append("法人買超但融資暴增")
    if f["vol_mult5"] >= C.VETO_VOL_MULT and f["long_upper"]:
        out.append("放量但留長上影線")
    if f["inst_total"] < 0 and f["vol_mult5"] >= C.BURST_VOL_MULT:
        out.append("爆量但法人賣超")
    return out


def combine(inst_score, vol_score, margin_score) -> float:
    return 0.40 * inst_score + 0.35 * vol_score + 0.25 * margin_score


def _pct(values: dict) -> dict:
    """百分位 0–100，平手取平均名次。"""
    items = sorted(values.items(), key=lambda kv: kv[1])
    n = len(items)
    out, i = {}, 0
    while i < n:
        j = i
        while j + 1 < n and items[j + 1][1] == items[i][1]:
            j += 1
        p = 100.0 * ((i + j) / 2) / (n - 1) if n > 1 else 50.0
        for k in range(i, j + 1):
            out[items[k][0]] = p
        i = j + 1
    return out


def _clamp(x):
    return max(0.0, min(100.0, x))


def _margin_score(f):
    m = f["margin_chg_pct"]
    if m is None or not f["price_up"]:
        s = 50.0
    else:
        s = 80.0 if m <= C.MARGIN_SLIGHT_PCT else 40.0
        if f["short_up"]:
            s += 20
    if m is not None and f["vol_mult5"] >= C.BURST_VOL_MULT and f["chg_pct"] >= 0.04 and m > C.MARGIN_SURGE_PCT:
        s -= 40
    return _clamp(s)


def _lots(shares):
    return f"{shares / 1000:,.0f} 張"


def _reasons(f, inst_s, vol_s, mar_s):
    parts = []
    inst = []
    if f["same_dir"]:
        inst.append("外資投信同步買超")
    elif f["inst_total"] > 0:
        inst.append(f"三大法人合計買超 {_lots(f['inst_total'])}")
    else:
        inst.append(f"三大法人合計賣超 {_lots(-f['inst_total'])}")
    if f["buy_streak"]:
        inst.append(f"連買 {f['buy_streak']} 天")
    inst.append(f"買超占量 {f['inst_ratio']:.0%}")
    vol = [f"量為 5 日均量 {f['vol_mult5']:.1f} 倍、20 日均量 {f['vol_mult20']:.1f} 倍"]
    if f["close"] >= f["ma5"] and f["close"] >= f["ma20"]:
        vol.append("站上 5 日與 20 日線")
    m = f["margin_chg_pct"]
    mar = ["融資資料未公布"] if m is None else [f"融資{'增' if m >= 0 else '減'} {abs(m):.1%}"]
    if f["short_up"]:
        mar.append("融券增加")
    dims = sorted([(inst_s, "，".join(inst)), (vol_s, "，".join(vol)), (mar_s, "，".join(mar))], reverse=True)
    return [d[1] for d in dims[:2]]


def rank(feats: dict, names: dict) -> tuple[list[ScoreRow], list[ScoreRow]]:
    feats = {c: f for c, f in feats.items() if f}
    if not feats:
        return [], []
    p_ratio = _pct({c: f["inst_ratio"] for c, f in feats.items()})
    p_streak = _pct({c: f["buy_streak"] for c, f in feats.items()})
    p_v5 = _pct({c: f["vol_mult5"] for c, f in feats.items()})
    p_v20 = _pct({c: f["vol_mult20"] for c, f in feats.items()})
    picks, risks = [], []
    for c, f in feats.items():
        if f["vol_mult5"] < C.VETO_VOL_MULT and f["all_sell"]:
            continue
        inst_s = _clamp(0.5 * p_ratio[c] + 0.5 * p_streak[c] + (10 if f["same_dir"] else 0))
        vol_s = 0.5 * p_v5[c] + 0.5 * p_v20[c]
        if f["close"] >= f["ma5"] and f["close"] >= f["ma20"]:
            vol_s += 10
        if f["long_upper"] and f["vol_mult5"] >= C.VETO_VOL_MULT:
            vol_s -= 20
        vol_s = _clamp(vol_s)
        mar_s = _margin_score(f)
        row = ScoreRow(code=c, name=names.get(c, c), total=round(combine(inst_s, vol_s, mar_s), 1),
                       inst_score=round(inst_s, 1), vol_score=round(vol_s, 1), margin_score=round(mar_s, 1),
                       raw={k: (round(v, 4) if isinstance(v, float) else v) for k, v in f.items()},
                       conflicts=conflicts(f), reasons=_reasons(f, inst_s, vol_s, mar_s))
        m = f["margin_chg_pct"]
        if m is not None and m > C.MARGIN_SURGE_PCT and f["vol_mult5"] >= C.BURST_VOL_MULT and f["black"]:
            risks.append(row)
        else:
            picks.append(row)
    picks.sort(key=lambda r: r.total, reverse=True)
    risks.sort(key=lambda r: r.total, reverse=True)
    return picks[:5], risks


def _eligible(code):
    return len(code) == 4 and code.isdigit() and not code.startswith("00")


def run_for_date(conn, d) -> None:
    from . import ingest
    ds = d.isoformat()
    ex = {r[0] for r in conn.execute("select code from excluded where date=?", (ds,))}
    names, feats = {}, {}
    for r in conn.execute("select code, name from daily_bar where date=?", (ds,)):
        if not _eligible(r["code"]) or r["code"] in ex:
            continue
        f = features(ingest.history(conn, r["code"], 25))
        if f and f["avg_value20"] >= C.MIN_AVG_VALUE:
            feats[r["code"]] = f
            names[r["code"]] = r["name"]
    top, risk = rank(feats, names)
    conn.execute("delete from top5 where date=?", (ds,))
    for kind, rows in (("pick", top), ("risk", risk[:10])):
        conn.executemany("insert into top5 values(?,?,?,?,?)",
                         [(ds, kind, i + 1, r.code, json.dumps(asdict(r), ensure_ascii=False)) for i, r in enumerate(rows)])
    conn.commit()

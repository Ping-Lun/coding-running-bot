"""伺服器端產生的簡單 SVG 折線圖（不用額外套件、不用 JavaScript）。"""
from __future__ import annotations

import math
from html import escape

import pandas as pd


def _fmt(v: float) -> str:
    a = abs(v)
    if a >= 1000:
        return f"{v:,.0f}"
    if a >= 10:
        return f"{v:,.1f}"
    return f"{v:,.2f}"


def line_chart(series: list[tuple[str, pd.Series, str]], w: int = 720, h: int = 260,
               pct: bool = False) -> str:
    """series: [(名稱, 以日期為索引的數列, 顏色)]。NaN 會斷線、不畫。pct=True 時 y 軸以 % 顯示（1.0 = 0%）。"""
    pts = [(n, s.dropna().astype(float), c) for n, s, c in series if s is not None and s.dropna().size]
    if not pts:
        return f'<svg class="chart" viewBox="0 0 {w} {h}" role="img"><text x="{w/2}" y="{h/2}" text-anchor="middle" fill="#8a94a6">沒有資料</text></svg>'

    idx = sorted(set().union(*[set(s.index) for _, s, _ in pts]))
    pos = {d: i for i, d in enumerate(idx)}
    lo = min(float(s.min()) for _, s, _ in pts)
    hi = max(float(s.max()) for _, s, _ in pts)
    if math.isclose(lo, hi):
        lo, hi = lo - 1, hi + 1
    pad_l, pad_r, pad_t, pad_b = 56, 10, 26, 24
    iw, ih = w - pad_l - pad_r, h - pad_t - pad_b
    n = max(len(idx) - 1, 1)

    def x(d):
        return pad_l + pos[d] / n * iw

    def y(v):
        return pad_t + (hi - v) / (hi - lo) * ih

    out = [f'<svg class="chart" viewBox="0 0 {w} {h}" role="img" preserveAspectRatio="none">']
    for k in range(5):  # 橫向格線與 y 軸數字
        v = lo + (hi - lo) * k / 4
        yy = y(v)
        label = f"{(v - 1) * 100:+.0f}%" if pct else _fmt(v)
        out.append(f'<line x1="{pad_l}" x2="{w - pad_r}" y1="{yy:.1f}" y2="{yy:.1f}" stroke="#e3e8f0"/>'
                   f'<text x="{pad_l - 6}" y="{yy + 4:.1f}" text-anchor="end" font-size="11" fill="#8a94a6">{label}</text>')
    for d in (idx[0], idx[len(idx) // 2], idx[-1]):  # x 軸日期
        anchor = "start" if d == idx[0] else ("end" if d == idx[-1] else "middle")
        out.append(f'<text x="{x(d):.1f}" y="{h - 6}" text-anchor="{anchor}" font-size="11" fill="#8a94a6">'
                   f'{pd.Timestamp(d).strftime("%Y-%m-%d")}</text>')
    lx = pad_l
    for name, s, color in pts:
        path = " ".join(f"{'M' if i == 0 else 'L'}{x(d):.1f},{y(v):.1f}" for i, (d, v) in enumerate(s.items()))
        out.append(f'<path d="{path}" fill="none" stroke="{color}" stroke-width="1.8" stroke-linejoin="round"/>')
        out.append(f'<rect x="{lx}" y="8" width="12" height="3" fill="{color}"/>'
                   f'<text x="{lx + 16}" y="13" font-size="12" fill="#334155">{escape(name)}</text>')
        lx += 22 + 13 * len(name)
    out.append("</svg>")
    return "".join(out)

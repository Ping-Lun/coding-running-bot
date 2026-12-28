"""AI Stock Analyzer（台股版）— Streamlit 儀表板。

執行：streamlit run app.py
"""
from __future__ import annotations

import math
from datetime import datetime

import pandas as pd
import plotly.graph_objects as go
import streamlit as st
from plotly.subplots import make_subplots

from analyzer import news as news_mod
from analyzer.backtest import TW_FEE_RATE, TW_TAX_ETF, TW_TAX_STOCK, run_backtest, tw_costs
from analyzer.data import fetch_history
from analyzer.indicators import compute_snapshot, with_indicators
from analyzer.scoring import (COMPONENT_LABELS, COMPONENT_RULES, DEFAULT_WEIGHTS, explain_row,
                              rank_stocks, risk_notes, summary_text)
from analyzer.tw_symbols import DEFAULT_CODES, parse_inputs

# 台股習慣：紅漲綠跌
UP, DOWN = "#F05252", "#22C55E"
PALETTE = ["#4F8CFF", "#F59E0B", "#E879F9", "#38BDF8", "#A78BFA", "#FB923C", "#2DD4BF", "#FACC15"]

st.set_page_config(page_title="AI Stock Analyzer 台股", page_icon="📈", layout="wide")

st.markdown(
    f"""
<style>
.block-container {{padding-top: 1.6rem; max-width: 1400px;}}
h1, h2, h3 {{letter-spacing: -0.01em;}}
.card {{background: linear-gradient(145deg, #161B26 0%, #1B2232 100%); border: 1px solid #2A3245;
       border-radius: 14px; padding: 18px 20px; height: 100%;}}
.card .rank {{font-size: 0.8rem; color: #8B93A7; letter-spacing: .06em;}}
.card .tk {{font-size: 1.6rem; font-weight: 700; margin: 2px 0 4px 0;}}
.card .tk small {{font-size: 1rem; color: #A9B1C4; font-weight: 500; margin-left: 6px;}}
.card .score {{font-size: 2.4rem; font-weight: 800; color: #4F8CFF; line-height: 1.1;}}
.card .sub {{color: #A9B1C4; font-size: 0.9rem; margin-top: 6px;}}
.up {{color: {UP}; font-weight: 600;}} .down {{color: {DOWN}; font-weight: 600;}}
.banner {{background: #131A28; border: 1px solid #2A3245; border-radius: 10px; padding: 10px 14px;
         color: #A9B1C4; font-size: 0.88rem;}}
.news-item {{border-left: 3px solid #4F8CFF; padding: 6px 12px; margin: 8px 0; background: #131A28;
            border-radius: 0 8px 8px 0;}}
.news-meta {{color: #8B93A7; font-size: 0.82rem;}}
.cost-box {{background: #131A28; border: 1px solid #2A3245; border-radius: 10px; padding: 10px 14px;
           font-size: 0.9rem; color: #C9D1E3;}}
</style>
""",
    unsafe_allow_html=True,
)


# ---------------- 資料（快取 1 小時） ----------------
@st.cache_data(ttl=3600, show_spinner=False)
def load_prices(_sym, code: str, period: str):
    return fetch_history(_sym, period)


@st.cache_data(ttl=3600, show_spinner=False)
def load_news(code: str, name: str, days: int, key_present: bool):
    # key_present 只用來讓「設定金鑰後」重新抓取；金鑰本身不進快取
    return news_mod.search_news(code, name if name != code else None, days=days)


def is_nan(x):
    return x is None or (isinstance(x, float) and math.isnan(x))


def pct(x, signed=True):
    if is_nan(x):
        return "—"
    return f"{x:+.1%}" if signed else f"{x:.1%}"


def colored_pct(x):
    if is_nan(x):
        return "—"
    return f"<span class='{'up' if x > 0 else ('down' if x < 0 else '')}'>{x:+.1%}</span>"


def num(x, fmt="{:,.2f}"):
    return "—" if is_nan(x) else fmt.format(x)


def twd(x):
    return "—" if is_nan(x) else f"NT${x:,.2f}"


def dark_layout(fig, height=420):
    fig.update_layout(template="plotly_dark", height=height, paper_bgcolor="rgba(0,0,0,0)",
                      plot_bgcolor="rgba(0,0,0,0)", margin=dict(l=10, r=10, t=90, b=10),
                      title_y=0.98, title_yanchor="top",
                      legend=dict(orientation="h", yanchor="bottom", y=1.01, x=0), hovermode="x unified")
    fig.update_xaxes(gridcolor="#222A3A")
    fig.update_yaxes(gridcolor="#222A3A")
    return fig


# ---------------- 側邊欄 ----------------
with st.sidebar:
    st.markdown("## ⚙️ 設定")
    raw = st.text_area("分析股票（代號或中文名稱，逗號分隔）", ", ".join(DEFAULT_CODES), height=70)
    extra = st.text_input("🔎 查詢其他台股", placeholder="例如 2603、長榮、0050")
    st.caption("可輸入 4 碼代號或中文名稱（例如 2330、台積），上市／上櫃會自動判斷。")
    syms, unknown = parse_inputs(raw + "," + extra)
    extra_syms, _ = parse_inputs(extra)

    st.markdown("### 評分權重")
    st.caption("拉桿數值會自動換算成百分比，總和不必等於 100。")
    weights = {k: st.slider(COMPONENT_LABELS[k], 0, 100, v, 5, key=f"w_{k}")
               for k, v in DEFAULT_WEIGHTS.items()}

    st.markdown("### 新聞")
    news_days = st.slider("搜尋最近幾天的新聞", 3, 30, 14)

    st.markdown("### 回測設定")
    bt_period = st.selectbox("回測資料期間", ["1y", "2y", "5y"], index=1,
                             format_func=lambda p: {"1y": "1 年", "2y": "2 年", "5y": "5 年"}[p])
    fast = st.number_input("快線（日）", 5, 100, 20, 5)
    slow = st.number_input("慢線（日）", 10, 250, 50, 5)
    fee_discount = st.number_input("手續費折數（1 = 不打折，0.6 = 六折）", 0.1, 1.0, 1.0, 0.05)
    use_rsi = st.checkbox("加上 RSI 過熱過濾（RSI ≥ 70 時不持有）", False)

    if st.button("🔄 重新抓取資料", use_container_width=True):
        st.cache_data.clear()
        st.rerun()

for u in unknown:
    st.error(f"找不到「{u}」這檔台股（代號或名稱都對不上），已略過。")
if not syms:
    st.warning("請至少輸入一個台股代號或名稱。")
    st.stop()

sym_of = {s.code: s for s in syms}

# ---------------- 抓資料 ----------------
with st.spinner("正在從 yfinance 抓取最近一年的真實台股價格…"):
    prices = {s.code: load_prices(s, s.code, "1y") for s in syms}

key_present = news_mod.get_api_key() is not None
with st.spinner("正在用 Tavily 搜尋中文新聞…" if key_present else "檢查新聞設定…"):
    news_res = {s.code: load_news(s.code, s.name, news_days, key_present) for s in syms}

ok = {c: r for c, r in prices.items() if r.ok}
failed = {c: r for c, r in prices.items() if not r.ok}
label = {c: sym_of[c].label for c in sym_of}

# ---------------- 標題 ----------------
st.markdown("# 📈 AI Stock Analyzer · 台股")
st.markdown(
    "<div class='banner'>以 yfinance 真實台股歷史價格（新台幣）與 Tavily 新聞計算的<b>透明評分</b>，用來比較與整理資訊。"
    "<b>這不是股價預測，也不保證獲利</b>；投資前請自行判斷並承擔風險。顏色依台股習慣：<span class='up'>紅漲</span>"
    "<span class='down'>綠跌</span>。</div>",
    unsafe_allow_html=True,
)

last_dates = sorted({r.last_date for r in ok.values()})
fetched = next(iter(prices.values())).fetched_at if prices else "—"
info = [("📅 最新交易日資料", last_dates[-1] if last_dates else "抓不到"),
        ("⏱️ 資料抓取時間", fetched),
        ("📰 新聞來源", "Tavily（已啟用）" if key_present else "未設定金鑰")]
st.markdown(
    "<div style='display:flex;flex-wrap:wrap;gap:10px;margin:12px 0'>"
    + "".join(f"<div class='card' style='flex:1 1 180px;padding:10px 14px'><div class='rank'>{k}</div>"
              f"<div style='font-size:1.15rem;font-weight:600'>{v}</div></div>" for k, v in info)
    + "</div>",
    unsafe_allow_html=True,
)
if len(last_dates) > 1:
    st.caption(f"⚠️ 各股票最新資料日期不一致：{', '.join(last_dates)}")

for c, r in failed.items():
    st.error(f"**{label[c]}**：{r.error}。此股票不列入分析，也不會用模擬資料代替。")
for c, r in ok.items():
    if r.error:
        st.warning(f"**{label[c]}**：{r.error}")
if not key_present:
    st.warning("📰 未偵測到環境變數 `TAVILY_API_KEY`，新聞區塊停用，新聞分數一律以中性 50 分計算；"
               "其他功能照常。設定方式見 README。")

if not ok:
    st.error("所有股票都抓不到價格資料，請檢查網路或代號後按「重新抓取資料」。")
    st.stop()

# ---------------- 計算 ----------------
snapshots = {c: compute_snapshot(r.df) for c, r in ok.items()}
rows = [{"ticker": c, "snapshot": snapshots[c], "news_sentiment": news_res[c].avg_sentiment} for c in ok]
ranked = rank_stocks(rows, weights)
ranked["label"] = ranked["ticker"].map(label)
ranked["name"] = ranked["ticker"].map(lambda c: sym_of[c].name)
color_of = {c: PALETTE[i % len(PALETTE)] for i, c in enumerate(ok)}

tab_overview, tab_stock, tab_news, tab_bt, tab_method = st.tabs(
    ["🏆 總覽排名", "🔍 個股查詢", "📰 新聞", "🧪 歷史回測", "📐 計分方式"])

# ================= 總覽 =================
with tab_overview:
    st.subheader("前三名")
    top = ranked.head(3)
    cols = st.columns(3)
    medals = ["🥇 第 1 名", "🥈 第 2 名", "🥉 第 3 名"]
    for col, (_, row), medal in zip(cols, top.iterrows(), medals):
        col.markdown(
            f"<div class='card'><div class='rank'>{medal}</div>"
            f"<div class='tk'>{row['ticker']}<small>{row['name']}</small></div>"
            f"<div class='score'>{num(row['score'], '{:.1f}')}</div>"
            f"<div class='sub'>收盤 {twd(row['last_close'])}（{row['last_date']}）<br>"
            f"30 天報酬 {colored_pct(row['return_30d'])} · RSI {num(row['rsi14'], '{:.0f}')}</div></div>",
            unsafe_allow_html=True,
        )

    st.markdown("#### 分析摘要")
    for _, row in top.iterrows():
        st.markdown(f"- {summary_text(row.to_dict())}")

    st.markdown("#### 完整排名")
    table = pd.DataFrame({
        "排名": ranked["rank"],
        "代號": ranked["ticker"],
        "股名": ranked["name"],
        "總分": ranked["score"].round(1),
        "收盤價(NT$)": ranked["last_close"].round(2),
        "30天報酬": ranked["return_30d"],
        "SMA20": ranked["sma20"].round(2),
        "SMA50": ranked["sma50"].round(2),
        "RSI14": ranked["rsi14"].round(1),
        "年化波動(20日)": ranked["volatility_20d"].map(lambda v: pct(v, False)),
        "資料日期": ranked["last_date"],
    })

    def _color_ret(v):
        if is_nan(v):
            return ""
        return f"color: {UP}" if v > 0 else (f"color: {DOWN}" if v < 0 else "")

    styled = table.style.map(_color_ret, subset=["30天報酬"]).format({"30天報酬": lambda v: pct(v)})
    st.dataframe(
        styled, hide_index=True, use_container_width=True,
        column_config={"總分": st.column_config.ProgressColumn("總分", min_value=0, max_value=100, format="%.1f")},
    )

    g1, g2 = st.columns([3, 2])
    with g1:
        fig = go.Figure()
        for c, r in ok.items():
            s = r.df["Close"]
            fig.add_trace(go.Scatter(x=s.index, y=s / s.iloc[0] * 100, name=label[c],
                                     line=dict(color=color_of[c], width=2)))
        fig.update_layout(title="近一年走勢（起點 = 100）")
        st.plotly_chart(dark_layout(fig), use_container_width=True)
    with g2:
        fig = go.Figure()
        total_w = sum(weights.values()) or 1
        for i, k in enumerate(DEFAULT_WEIGHTS):
            fig.add_trace(go.Bar(
                y=ranked["label"], x=ranked[f"s_{k}"].fillna(0) * weights[k] / total_w,
                name=COMPONENT_LABELS[k], orientation="h", marker_color=PALETTE[i]))
        fig.update_layout(barmode="stack", title="總分組成（各分項 × 權重）")
        fig.update_yaxes(autorange="reversed")
        dark_layout(fig)
        fig.update_layout(legend=dict(orientation="h", y=-0.12, x=0), hovermode="y unified")
        st.plotly_chart(fig, use_container_width=True)

    st.markdown("#### 主要風險")
    for _, row in top.iterrows():
        with st.expander(f"⚠️ {row['label']} 的風險提醒", expanded=False):
            for n in risk_notes(row.to_dict(), bool(news_res[row["ticker"]].items)):
                st.markdown(f"- {n}")

# ================= 個股 =================
with tab_stock:
    codes = list(ok)
    extra_ok = [s.code for s in extra_syms if s.code in ok]
    default_pick = extra_ok[0] if extra_ok else ranked.iloc[0]["ticker"]
    pick = st.selectbox("選擇股票", codes, index=codes.index(default_pick), format_func=lambda c: label[c])
    df = with_indicators(ok[pick].df)
    row = ranked[ranked["ticker"] == pick].iloc[0].to_dict()
    sym = sym_of[pick]

    m = st.columns(3) + st.columns(3)
    m[0].metric("總分", num(row["score"], "{:.1f}"), f"第 {row['rank']} 名", delta_color="off")
    m[1].metric("收盤價", twd(row["last_close"]))
    m[2].metric("30 天報酬", pct(row["return_30d"]), pct(row["return_30d"]), delta_color="inverse")
    m[3].metric("RSI14", num(row["rsi14"], "{:.1f}"))
    m[4].metric("年化波動", pct(row["volatility_20d"], False))
    m[5].metric("一年最大回撤", pct(row["max_drawdown_1y"]))
    st.caption(f"{sym.market} · {sym.kind} · yfinance 代號 {ok[pick].yf_symbol} · 資料最新交易日 {row['last_date']}"
               "（K 線與指標用實際收盤價，回測用還原除權息價格）")

    fig = make_subplots(rows=2, cols=1, shared_xaxes=True, row_heights=[0.72, 0.28], vertical_spacing=0.04)
    fig.add_trace(go.Candlestick(x=df.index, open=df["Open"], high=df["High"], low=df["Low"],
                                 close=df["Close"], name="K 線", increasing_line_color=UP,
                                 increasing_fillcolor=UP, decreasing_line_color=DOWN,
                                 decreasing_fillcolor=DOWN), row=1, col=1)
    fig.add_trace(go.Scatter(x=df.index, y=df["SMA20"], name="SMA20", line=dict(color="#F59E0B", width=1.6)), row=1, col=1)
    fig.add_trace(go.Scatter(x=df.index, y=df["SMA50"], name="SMA50", line=dict(color="#4F8CFF", width=1.6)), row=1, col=1)
    fig.add_trace(go.Scatter(x=df.index, y=df["RSI14"], name="RSI14", line=dict(color="#E879F9", width=1.4)), row=2, col=1)
    fig.add_hline(y=70, line_dash="dot", line_color=UP, row=2, col=1)
    fig.add_hline(y=30, line_dash="dot", line_color=DOWN, row=2, col=1)
    fig.update_layout(title=f"{label[pick]} 價格（NT$）、均線與 RSI", xaxis_rangeslider_visible=False)
    st.plotly_chart(dark_layout(fig, 560), use_container_width=True)

    a, b = st.columns(2)
    with a:
        st.markdown("#### 分析摘要")
        st.write(summary_text(row))
        st.markdown("#### 計分明細")
        for line in explain_row(row, weights):
            st.markdown(f"- {line}")
        st.markdown(f"**總分 = {num(row['score'], '{:.1f}')}**")
    with b:
        st.markdown("#### 主要風險")
        for n in risk_notes(row, bool(news_res[pick].items)):
            st.markdown(f"- {n}")

# ================= 新聞 =================
with tab_news:
    st.caption(f"Tavily 以「股名＋代號」中文查詢最近 {news_days} 天的新聞。情緒分數只是標題與摘要中的中英文"
               "正負面關鍵字計數，可能誤判，僅供參考，不代表股價會漲跌。")
    if not key_present:
        st.info("🔑 尚未設定 `TAVILY_API_KEY`，無法搜尋新聞。設定環境變數後重新啟動程式即可啟用。")
    else:
        for i, s in enumerate(syms):
            res = news_res[s.code]
            avg = res.avg_sentiment
            title = f"{s.label} — {len(res.items)} 則" + (f"，平均情緒 {avg:+.2f}" if avg is not None else "")
            with st.expander(title, expanded=(i == 0)):
                if res.error:
                    st.error(res.error)
                elif not res.items:
                    st.info("這段期間沒有搜尋到新聞。")
                for it in res.items:
                    tag = "🔴 偏正面" if it.sentiment > 0.2 else ("🟢 偏負面" if it.sentiment < -0.2 else "⚪ 中性")
                    st.markdown(
                        f"<div class='news-item'><a href='{it.url}' target='_blank'>{it.title}</a>"
                        f"<div class='news-meta'>📅 {it.published} · 🏷️ {it.source} · {tag}（{it.sentiment:+.2f}）</div>"
                        f"<div class='news-meta'>{it.snippet}</div></div>",
                        unsafe_allow_html=True,
                    )

# ================= 回測 =================
with tab_bt:
    bt_pick = st.selectbox("回測股票", list(ok), key="bt_pick", format_func=lambda c: label[c])
    bsym = sym_of[bt_pick]
    buy_cost, sell_cost = tw_costs(bsym.is_etf, fee_discount)
    tax = TW_TAX_ETF if bsym.is_etf else TW_TAX_STOCK
    st.markdown(
        f"**策略**：SMA{fast} 在 SMA{slow} 之上時持有，否則空手"
        + ("，且 RSI ≥ 70 時不持有" if use_rsi else "")
        + "。比較對象為同期間「買入持有」。"
    )
    st.markdown(
        f"<div class='cost-box'>💰 <b>台股交易成本</b>：手續費買、賣各 {TW_FEE_RATE:.4%}"
        + (f" × {fee_discount:g} 折 = {TW_FEE_RATE * fee_discount:.4%}" if fee_discount < 1 else "")
        + f"；賣出另收證交稅 {tax:.1%}（{'ETF' if bsym.is_etf else '股票'}，"
        f"股票 {TW_TAX_STOCK:.1%}／ETF {TW_TAX_ETF:.1%}）。<br>"
        f"買進成本 {buy_cost:.4%}、賣出成本 {sell_cost:.4%}，一次完整買賣約 {buy_cost + sell_cost:.3%}。"
        "回測最後一天仍持有的部位視為賣出，策略與買入持有都扣同樣的成本。</div>",
        unsafe_allow_html=True,
    )
    st.caption("無前視偏誤：第 t 天收盤後才算訊號，第 t+1 天的報酬才套用該訊號；未來資料絕不影響過去的部位（有自動測試驗證）。"
               "回測使用還原除權息價格，股息視為再投入。")
    if fast >= slow:
        st.error("快線天數必須小於慢線天數。")
    else:
        bt_prices = load_prices(bsym, bsym.code, bt_period)
        if not bt_prices.ok:
            st.error(f"抓不到 {label[bt_pick]} 的 {bt_period} 資料：{bt_prices.error}")
        else:
            try:
                res = run_backtest(bt_prices.df["Adj Close"], int(fast), int(slow), buy_cost, sell_cost,
                                   70.0 if use_rsi else None)
            except ValueError as e:
                st.error(str(e))
                res = None
            if res:
                st.caption(f"回測期間：{res.start} ～ {res.end}（前 {slow} 天為均線暖機期，不計入）")
                s, h = res.strategy, res.buy_hold
                k = st.columns(2) + st.columns(2)
                k[0].metric("策略總報酬", pct(s["total_return"]),
                            pct(s["total_return"] - h["total_return"]) + " vs 買入持有", delta_color="inverse")
                k[1].metric("買入持有總報酬", pct(h["total_return"]))
                k[2].metric("策略最大回撤", pct(s["max_drawdown"]),
                            pct(s["max_drawdown"] - h["max_drawdown"]) + " vs 買入持有", delta_color="inverse")
                k[3].metric("交易次數", f"{s['trades']}", f"持有時間 {s['exposure']:.0%}", delta_color="off")

                fr = res.frame
                fig = make_subplots(rows=2, cols=1, shared_xaxes=True, row_heights=[0.7, 0.3], vertical_spacing=0.05)
                fig.add_trace(go.Scatter(x=fr.index, y=fr["strat_equity"], name="均線策略", line=dict(color="#4F8CFF", width=2.2)), row=1, col=1)
                fig.add_trace(go.Scatter(x=fr.index, y=fr["bh_equity"], name="買入持有", line=dict(color="#A9B1C4", width=1.6, dash="dot")), row=1, col=1)
                for col, name, color in [("strat_equity", "策略回撤", "#4F8CFF"), ("bh_equity", "買入持有回撤", "#A9B1C4")]:
                    dd = fr[col] / fr[col].cummax() - 1
                    fig.add_trace(go.Scatter(x=fr.index, y=dd, name=name, line=dict(color=color, width=1), fill="tozeroy", showlegend=False), row=2, col=1)
                fig.update_yaxes(tickformat=".0%", row=2, col=1)
                fig.update_layout(title=f"{label[bt_pick]} 淨值曲線（起始 = 1）與回撤")
                st.plotly_chart(dark_layout(fig, 520), use_container_width=True)

                comp = pd.DataFrame({
                    "指標": ["總報酬", "年化報酬", "年化波動", "夏普值（無風險利率 0）", "最大回撤", "累計交易成本"],
                    "均線策略": [pct(s["total_return"]), pct(s["cagr"]), pct(s["volatility"], False), num(s["sharpe"]),
                             pct(s["max_drawdown"]), pct(fr["cost"].sum(), False)],
                    "買入持有": [pct(h["total_return"]), pct(h["cagr"]), pct(h["volatility"], False), num(h["sharpe"]),
                             pct(h["max_drawdown"]), pct(buy_cost + sell_cost, False)],
                })
                st.dataframe(comp, hide_index=True, use_container_width=True)
                st.caption("過去績效不代表未來結果。回測未計入滑價、零股與漲跌停無法成交等實際狀況。")

# ================= 計分方式 =================
with tab_method:
    st.markdown("### 計分方式（完全透明）")
    st.write("每個分項換算成 0～100 分，總分 = Σ（分項分數 × 權重）÷ Σ 權重。資料不足的分項不計入，權重也一併排除。"
             "可在左側調整權重，排名會即時更新。")
    total_w = sum(weights.values()) or 1
    st.dataframe(pd.DataFrame({
        "分項": [COMPONENT_LABELS[k] for k in DEFAULT_WEIGHTS],
        "目前權重": [f"{weights[k] / total_w:.0%}" for k in DEFAULT_WEIGHTS],
        "計分規則": [COMPONENT_RULES[k] for k in DEFAULT_WEIGHTS],
    }), hide_index=True, use_container_width=True)
    st.markdown("""
**指標定義**
- **30 天報酬率**：最新收盤價 ÷ 30 個日曆天前（或之前最近一個交易日）收盤價 − 1
- **SMA20／SMA50**：20／50 個交易日收盤價簡單平均（實際收盤價，與看盤軟體一致）
- **RSI14**：Wilder 14 日相對強弱指標
- **波動率**：最近 20 個交易日日報酬標準差 × √252（年化）
- **新聞情緒**：標題與摘要中正面詞與負面詞（中英文）數量差 ÷ 總數，介於 −1～1

**重要聲明**：分數是根據過去價格與新聞用詞的規則化整理，**不是股價預測**，無法預知財報、政策或突發事件，**不保證獲利**。
""")

st.markdown("---")
st.caption(f"AI Stock Analyzer 台股版 · 價格：yfinance（上市 .TW／上櫃 .TWO）· 股名對照：twstock 證交所／櫃買清單 · "
           f"新聞：Tavily · 頁面產生時間 {datetime.now():%Y-%m-%d %H:%M}（本機時間）")

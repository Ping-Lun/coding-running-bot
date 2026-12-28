"""AI Stock Analyzer — Streamlit 儀表板。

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
from analyzer.backtest import run_backtest
from analyzer.data import DEFAULT_TICKERS, fetch_history, normalize_ticker
from analyzer.indicators import compute_snapshot, with_indicators
from analyzer.scoring import (COMPONENT_LABELS, COMPONENT_RULES, DEFAULT_WEIGHTS, explain_row,
                              rank_stocks, risk_notes, summary_text)

COMPANY = {"AAPL": "Apple", "NVDA": "Nvidia", "MSFT": "Microsoft", "GOOGL": "Alphabet Google",
           "AMZN": "Amazon", "META": "Meta", "TSLA": "Tesla"}
PALETTE = ["#4F8CFF", "#22C55E", "#F59E0B", "#E879F9", "#38BDF8", "#F87171", "#A3E635", "#FB923C"]

st.set_page_config(page_title="AI Stock Analyzer", page_icon="📈", layout="wide")

st.markdown(
    """
<style>
.block-container {padding-top: 1.6rem; max-width: 1400px;}
h1, h2, h3 {letter-spacing: -0.01em;}
.card {background: linear-gradient(145deg, #161B26 0%, #1B2232 100%); border: 1px solid #2A3245;
       border-radius: 14px; padding: 18px 20px; height: 100%;}
.card .rank {font-size: 0.8rem; color: #8B93A7; text-transform: uppercase; letter-spacing: .08em;}
.card .tk {font-size: 1.8rem; font-weight: 700; margin: 2px 0 4px 0;}
.card .score {font-size: 2.4rem; font-weight: 800; color: #4F8CFF; line-height: 1.1;}
.card .sub {color: #A9B1C4; font-size: 0.9rem; margin-top: 6px;}
.pos {color: #22C55E;} .neg {color: #F87171;}
.banner {background: #131A28; border: 1px solid #2A3245; border-radius: 10px; padding: 10px 14px;
         color: #A9B1C4; font-size: 0.88rem;}
.news-item {border-left: 3px solid #4F8CFF; padding: 6px 12px; margin: 8px 0; background: #131A28;
            border-radius: 0 8px 8px 0;}
.news-meta {color: #8B93A7; font-size: 0.82rem;}
</style>
""",
    unsafe_allow_html=True,
)


# ---------------- 資料（快取 1 小時） ----------------
@st.cache_data(ttl=3600, show_spinner=False)
def load_prices(ticker: str, period: str):
    return fetch_history(ticker, period)


@st.cache_data(ttl=3600, show_spinner=False)
def load_news(ticker: str, days: int, key_present: bool):
    # key_present 只用來讓「設定金鑰後」重新抓取；金鑰本身不進快取
    return news_mod.search_news(ticker, COMPANY.get(ticker), days=days)


def pct(x, signed=True):
    if x is None or (isinstance(x, float) and math.isnan(x)):
        return "—"
    return f"{x:+.1%}" if signed else f"{x:.1%}"


def num(x, fmt="{:.2f}"):
    if x is None or (isinstance(x, float) and math.isnan(x)):
        return "—"
    return fmt.format(x)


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
    raw = st.text_area("分析股票（逗號分隔）", ", ".join(DEFAULT_TICKERS), height=70)
    extra = st.text_input("🔎 查詢其他股票代號", placeholder="例如 TSLA 或 META")
    tickers = []
    for t in (raw + "," + extra).split(","):
        t = normalize_ticker(t)
        if t and t not in tickers:
            tickers.append(t)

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
    cost_bps = st.number_input("單邊交易成本（基點，10 = 0.10%）", 0.0, 200.0, 10.0, 5.0)
    use_rsi = st.checkbox("加上 RSI 過熱過濾（RSI ≥ 70 時不持有）", False)

    if st.button("🔄 重新抓取資料", use_container_width=True):
        st.cache_data.clear()
        st.rerun()

if not tickers:
    st.warning("請至少輸入一個股票代號。")
    st.stop()

# ---------------- 抓資料 ----------------
with st.spinner("正在從 yfinance 抓取最近一年的真實價格…"):
    prices = {t: load_prices(t, "1y") for t in tickers}

key_present = news_mod.get_api_key() is not None
with st.spinner("正在用 Tavily 搜尋新聞…" if key_present else "檢查新聞設定…"):
    news_res = {t: load_news(t, news_days, key_present) for t in tickers}

ok = {t: r for t, r in prices.items() if r.ok}
failed = {t: r for t, r in prices.items() if not r.ok}

# ---------------- 標題 ----------------
st.markdown("# 📈 AI Stock Analyzer")
st.markdown(
    "<div class='banner'>以 yfinance 真實歷史價格與 Tavily 新聞計算的<b>透明評分</b>，用來比較與整理資訊。"
    "<b>這不是股價預測，也不保證獲利</b>；投資前請自行判斷並承擔風險。</div>",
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

for t, r in failed.items():
    st.error(f"**{t}**：{r.error}。此股票不列入分析，也不會用模擬資料代替。")
for t, r in ok.items():
    if r.error:
        st.warning(f"**{t}**：{r.error}")
if not key_present:
    st.warning("📰 未偵測到環境變數 `TAVILY_API_KEY`，新聞區塊停用，新聞分數一律以中性 50 分計算；"
               "其他功能照常。設定方式見 README。")

if not ok:
    st.error("所有股票都抓不到價格資料，請檢查網路或代號後按「重新抓取資料」。")
    st.stop()

# ---------------- 計算 ----------------
snapshots = {t: compute_snapshot(r.df) for t, r in ok.items()}
rows = [{"ticker": t, "snapshot": snapshots[t], "news_sentiment": news_res[t].avg_sentiment}
        for t in ok]
ranked = rank_stocks(rows, weights)
color_of = {t: PALETTE[i % len(PALETTE)] for i, t in enumerate(ok)}

tab_overview, tab_stock, tab_news, tab_bt, tab_method = st.tabs(
    ["🏆 總覽排名", "🔍 個股查詢", "📰 新聞", "🧪 歷史回測", "📐 計分方式"])

# ================= 總覽 =================
with tab_overview:
    st.subheader("前三名")
    top = ranked.head(3)
    cols = st.columns(3)
    medals = ["🥇 第 1 名", "🥈 第 2 名", "🥉 第 3 名"]
    for col, (_, row), medal in zip(cols, top.iterrows(), medals):
        r30 = row["return_30d"]
        cls = "pos" if isinstance(r30, float) and r30 >= 0 else "neg"
        col.markdown(
            f"<div class='card'><div class='rank'>{medal}</div><div class='tk'>{row['ticker']}</div>"
            f"<div class='score'>{num(row['score'], '{:.1f}')}</div>"
            f"<div class='sub'>收盤 {num(row['last_close'])}（{row['last_date']}）<br>"
            f"30 天報酬 <span class='{cls}'>{pct(r30)}</span> · RSI {num(row['rsi14'], '{:.0f}')}</div></div>",
            unsafe_allow_html=True,
        )

    st.markdown("#### 分析摘要")
    for _, row in top.iterrows():
        st.markdown(f"- {summary_text(row.to_dict())}")

    st.markdown("#### 完整排名")
    table = pd.DataFrame({
        "排名": ranked["rank"],
        "代號": ranked["ticker"],
        "總分": ranked["score"].round(1),
        "收盤價": ranked["last_close"].round(2),
        "30天報酬": ranked["return_30d"].map(pct),
        "SMA20": ranked["sma20"].round(2),
        "SMA50": ranked["sma50"].round(2),
        "RSI14": ranked["rsi14"].round(1),
        "年化波動(20日)": ranked["volatility_20d"].map(lambda v: pct(v, False)),
        "資料日期": ranked["last_date"],
    })
    st.dataframe(
        table, hide_index=True, use_container_width=True,
        column_config={"總分": st.column_config.ProgressColumn("總分", min_value=0, max_value=100, format="%.1f")},
    )

    g1, g2 = st.columns([3, 2])
    with g1:
        fig = go.Figure()
        for t, r in ok.items():
            c = r.df["Close"]
            fig.add_trace(go.Scatter(x=c.index, y=c / c.iloc[0] * 100, name=t,
                                     line=dict(color=color_of[t], width=2)))
        fig.update_layout(title="近一年走勢（起點 = 100）")
        st.plotly_chart(dark_layout(fig), use_container_width=True)
    with g2:
        fig = go.Figure()
        total_w = sum(weights.values()) or 1
        for i, k in enumerate(DEFAULT_WEIGHTS):
            fig.add_trace(go.Bar(
                y=ranked["ticker"], x=ranked[f"s_{k}"].fillna(0) * weights[k] / total_w,
                name=COMPONENT_LABELS[k], orientation="h", marker_color=PALETTE[i]))
        fig.update_layout(barmode="stack", title="總分組成（各分項 × 權重）")
        fig.update_yaxes(autorange="reversed")
        dark_layout(fig)
        fig.update_layout(legend=dict(orientation="h", y=-0.12, x=0), hovermode="y unified")
        st.plotly_chart(fig, use_container_width=True)

    st.markdown("#### 主要風險")
    for _, row in top.iterrows():
        with st.expander(f"⚠️ {row['ticker']} 的風險提醒", expanded=False):
            for n in risk_notes(row.to_dict(), bool(news_res[row["ticker"]].items)):
                st.markdown(f"- {n}")

# ================= 個股 =================
with tab_stock:
    extra_ok = [normalize_ticker(t) for t in extra.split(",") if normalize_ticker(t) in ok]
    default_pick = extra_ok[0] if extra_ok else ranked.iloc[0]["ticker"]
    pick = st.selectbox("選擇股票", list(ok), index=list(ok).index(default_pick))
    df = with_indicators(ok[pick].df)
    row = ranked[ranked["ticker"] == pick].iloc[0].to_dict()

    m = st.columns(3) + st.columns(3)
    m[0].metric("總分", num(row["score"], "{:.1f}"), f"第 {row['rank']} 名", delta_color="off")
    m[1].metric("收盤價", num(row["last_close"]))
    m[2].metric("30 天報酬", pct(row["return_30d"]))
    m[3].metric("RSI14", num(row["rsi14"], "{:.1f}"))
    m[4].metric("年化波動", pct(row["volatility_20d"], False))
    m[5].metric("一年最大回撤", pct(row["max_drawdown_1y"]))
    st.caption(f"資料最新交易日：{row['last_date']}（yfinance，已還原除權息）")

    fig = make_subplots(rows=2, cols=1, shared_xaxes=True, row_heights=[0.72, 0.28], vertical_spacing=0.04)
    fig.add_trace(go.Candlestick(x=df.index, open=df["Open"], high=df["High"], low=df["Low"],
                                 close=df["Close"], name="價格", increasing_line_color="#22C55E",
                                 decreasing_line_color="#F87171"), row=1, col=1)
    fig.add_trace(go.Scatter(x=df.index, y=df["SMA20"], name="SMA20", line=dict(color="#F59E0B", width=1.6)), row=1, col=1)
    fig.add_trace(go.Scatter(x=df.index, y=df["SMA50"], name="SMA50", line=dict(color="#4F8CFF", width=1.6)), row=1, col=1)
    fig.add_trace(go.Scatter(x=df.index, y=df["RSI14"], name="RSI14", line=dict(color="#E879F9", width=1.4)), row=2, col=1)
    fig.add_hline(y=70, line_dash="dot", line_color="#F87171", row=2, col=1)
    fig.add_hline(y=30, line_dash="dot", line_color="#22C55E", row=2, col=1)
    fig.update_layout(title=f"{pick} 價格、均線與 RSI", xaxis_rangeslider_visible=False)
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
    st.caption(f"Tavily 搜尋最近 {news_days} 天的新聞。情緒分數只是英文標題與摘要的正負面關鍵字計數，"
               "可能誤判，僅供參考，不代表股價會漲跌。")
    if not key_present:
        st.info("🔑 尚未設定 `TAVILY_API_KEY`，無法搜尋新聞。設定環境變數後重新啟動程式即可啟用。")
    else:
        for t in tickers:
            res = news_res[t]
            avg = res.avg_sentiment
            label = f"{t} — {len(res.items)} 則" + (f"，平均情緒 {avg:+.2f}" if avg is not None else "")
            with st.expander(label, expanded=(t == tickers[0])):
                if res.error:
                    st.error(res.error)
                elif not res.items:
                    st.info("這段期間沒有搜尋到新聞。")
                for it in res.items:
                    tag = "🟢" if it.sentiment > 0.2 else ("🔴" if it.sentiment < -0.2 else "⚪")
                    st.markdown(
                        f"<div class='news-item'><a href='{it.url}' target='_blank'>{it.title}</a>"
                        f"<div class='news-meta'>📅 {it.published} · 🏷️ {it.source} · {tag} 情緒 {it.sentiment:+.2f}</div>"
                        f"<div class='news-meta'>{it.snippet}</div></div>",
                        unsafe_allow_html=True,
                    )

# ================= 回測 =================
with tab_bt:
    st.markdown(
        f"**策略**：SMA{fast} 在 SMA{slow} 之上時持有，否則空手"
        + ("，且 RSI ≥ 70 時不持有" if use_rsi else "")
        + f"。**單邊交易成本** {cost_bps:.0f} 基點。比較對象為同期間「買入持有」。"
    )
    st.caption("無前視偏誤：第 t 天收盤後才算訊號，第 t+1 天的報酬才套用該訊號；未來資料絕不影響過去的部位（有自動測試驗證）。")
    bt_pick = st.selectbox("回測股票", list(ok), key="bt_pick")
    if fast >= slow:
        st.error("快線天數必須小於慢線天數。")
    else:
        bt_prices = load_prices(bt_pick, bt_period)
        if not bt_prices.ok:
            st.error(f"抓不到 {bt_pick} 的 {bt_period} 資料：{bt_prices.error}")
        else:
            try:
                res = run_backtest(bt_prices.df["Close"], int(fast), int(slow), float(cost_bps),
                                   70.0 if use_rsi else None)
            except ValueError as e:
                st.error(str(e))
                res = None
            if res:
                st.caption(f"回測期間：{res.start} ～ {res.end}（前 {slow} 天為均線暖機期，不計入）")
                s, h = res.strategy, res.buy_hold
                k = st.columns(4)
                k[0].metric("策略總報酬", pct(s["total_return"]), pct(s["total_return"] - h["total_return"]) + " vs 買入持有")
                k[1].metric("買入持有總報酬", pct(h["total_return"]))
                k[2].metric("策略最大回撤", pct(s["max_drawdown"]), pct(s["max_drawdown"] - h["max_drawdown"]) + " vs 買入持有")
                k[3].metric("交易次數", f"{s['trades']}", f"持有時間 {s['exposure']:.0%}", delta_color="off")

                fr = res.frame
                fig = make_subplots(rows=2, cols=1, shared_xaxes=True, row_heights=[0.7, 0.3], vertical_spacing=0.05)
                fig.add_trace(go.Scatter(x=fr.index, y=fr["strat_equity"], name="均線策略", line=dict(color="#4F8CFF", width=2.2)), row=1, col=1)
                fig.add_trace(go.Scatter(x=fr.index, y=fr["bh_equity"], name="買入持有", line=dict(color="#A9B1C4", width=1.6, dash="dot")), row=1, col=1)
                for col, name, color in [("strat_equity", "策略回撤", "#4F8CFF"), ("bh_equity", "買入持有回撤", "#A9B1C4")]:
                    dd = fr[col] / fr[col].cummax() - 1
                    fig.add_trace(go.Scatter(x=fr.index, y=dd, name=name, line=dict(color=color, width=1), fill="tozeroy", showlegend=False), row=2, col=1)
                fig.update_yaxes(tickformat=".0%", row=2, col=1)
                fig.update_layout(title=f"{bt_pick} 淨值曲線（起始 = 1）與回撤")
                st.plotly_chart(dark_layout(fig, 520), use_container_width=True)

                comp = pd.DataFrame({
                    "指標": ["總報酬", "年化報酬", "年化波動", "夏普值（無風險利率 0）", "最大回撤"],
                    "均線策略": [pct(s["total_return"]), pct(s["cagr"]), pct(s["volatility"], False), num(s["sharpe"]), pct(s["max_drawdown"])],
                    "買入持有": [pct(h["total_return"]), pct(h["cagr"]), pct(h["volatility"], False), num(h["sharpe"]), pct(h["max_drawdown"])],
                })
                st.dataframe(comp, hide_index=True, use_container_width=True)
                st.caption("過去績效不代表未來結果。回測未計入滑價、稅負與股息再投入的實際差異（價格已還原除權息）。")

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
- **SMA20／SMA50**：20／50 個交易日收盤價簡單平均
- **RSI14**：Wilder 14 日相對強弱指標
- **波動率**：最近 20 個交易日日報酬標準差 × √252（年化）
- **新聞情緒**：英文標題與摘要中正面詞與負面詞數量差 ÷ 總數，介於 −1～1

**重要聲明**：分數是根據過去價格與新聞用詞的規則化整理，**不是股價預測**，無法預知財報、政策或突發事件，**不保證獲利**。
""")

st.markdown("---")
st.caption(f"AI Stock Analyzer · 價格：yfinance · 新聞：Tavily · 頁面產生時間 {datetime.now():%Y-%m-%d %H:%M}（本機時間）")

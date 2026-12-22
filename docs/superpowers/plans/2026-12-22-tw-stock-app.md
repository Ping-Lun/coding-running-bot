# 台股持股助理 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在使用者 Windows 電腦上跑一個手機優先的台股網站：持股損益與續抱／賣出燈號、e點成金截圖匯入、AI 對話、每日主力股 Top 5、新聞摘要、個股搜尋。

**Architecture:** 單一 FastAPI 服務 + SQLite。資料層每天從證交所／櫃買中心抓全市場收盤、三大法人、融資融券存進 SQLite；評分與燈號是純函式（不碰 AI、不碰網路），AI 只用在讀截圖、新聞摘要、對話。APScheduler 在同一個行程內排程並在啟動時補跑。手機透過 Tailscale 連入。

**Tech Stack:** Python 3.11+、FastAPI、uvicorn、Jinja2、requests、APScheduler、anthropic SDK、itsdangerous、python-dotenv、pytest。前端是伺服器產生的 HTML + 原生 JS + 一支 CSS。

**Spec:** `docs/superpowers/specs/2026-12-22-tw-stock-app-design.md`

## Global Constraints

- 程式全部放在 `tw-stock-app/`；不得修改或 import `tw-paper-agent/`（可參考其 `market.py` 的端點與解析）。
- 燈號與 Top 5 只由 `scoring.py`、`signals.py` 的規則算出；AI 不得參與分數或燈號。
- 權重：法人 40%、量能 35%、融資融券 25%。否決：放大倍數 < 1.5 且三大法人同步賣超 → 剔除；融資單日暴增且爆量收黑 → 列入「風險觀察」、不進 Top 5。
- 選股範圍：上市 + 上櫃普通股，排除 ETF、處置／全額交割股、20 日均成交值 < 50,000,000 元。
- AI 模型：截圖與對話 `claude-sonnet-5-5`，新聞摘要 `claude-haiku-5-5`。每月 AI 上限預設 US$5（`.env` 的 `AI_MONTHLY_BUDGET_USD`），超過就停用 AI 功能並顯示提示。
- 祕密只放 `tw-stock-app/.env`（`APP_PASSWORD`、`ANTHROPIC_API_KEY`），`.env` 與 `data/` 不進 git；提供 `.env.example`。
- 每頁底部固定文字：「規則運算結果，僅供參考，非投資建議」。
- 資料抓不到時要顯示資料日期與「抓取失敗／尚未公布」，不得用 0 或舊資料冒充。
- 證交所／櫃買請求之間至少間隔 3 秒（`config.REQUEST_GAP_SEC = 3.0`）。
- 介面文字一律繁體中文。

## Review Focus

1. **非交易日或資料尚未公布**（證交所回 `stat != "OK"`、櫃買回空表）：不寫入任何列、記錄為「尚未公布」，頁面顯示最後一個有資料的日期。→ Task 2、Task 3 測試。
2. **持股代號查無行情**（打錯、下市、截圖辨識錯）：該列顯示「查無行情」，整頁照常顯示，總損益排除該列並註明。→ Task 6 測試。
3. **截圖不是庫存畫面或只讀到部分列**：回傳空清單或帶 `uncertain` 標記的列，什麼都不寫入，直到使用者按確認。→ Task 7、Task 9 測試。
4. **新上市或歷史不足 21 天的股票**：不評分、不進 Top 5；持股燈號為「資料不足」而不是續抱。→ Task 4、Task 5 測試。
5. **沒有 AI 金鑰或已超過月上限**：AI 功能回傳明確訊息，其他頁面完全正常。→ Task 7 測試。

---

## 檔案結構

```
tw-stock-app/
  app/
    config.py        設定與門檻參數（讀 .env）
    db.py            SQLite 連線與 schema
    models.py        DayRecord、ScoreRow、Signal 等 dataclass
    sources/
      twse.py        上市：日收盤、法人、融資融券、處置股
      tpex.py        上櫃：同上
      quotes.py      盤中即時價（mis.twse.com.tw）
      calendar.py    休市日
      news.py        RSS 新聞
    ingest.py        抓一天存進 DB、回補、讀歷史
    scoring.py       Top 5 評分（純函式）
    signals.py       持股燈號（純函式）
    holdings.py      持股 CRUD 與損益彙總
    ai.py            Claude 呼叫與用量控管
    jobs.py          排程工作與啟動補跑
    web.py           FastAPI 路由與登入
    templates/       base.html、holdings.html、top5.html、news.html、search.html、chat.html、login.html
    static/          app.css、app.js
  tests/
    fixtures/        錄下來的證交所／櫃買 JSON、RSS XML、截圖範例
  requirements.txt  .env.example  run.ps1  install_autostart.ps1  README.md
```

---

### Task 1: 專案骨架、設定、資料庫

**Files:**
- Create: `tw-stock-app/requirements.txt`, `.env.example`, `app/__init__.py`, `app/config.py`, `app/db.py`, `app/models.py`, `tests/conftest.py`, `tests/test_db.py`
- Modify: `.gitignore`（repo 根目錄，加 `tw-stock-app/.env`、`tw-stock-app/data/`）

**Interfaces:**
- Produces:
  - `config.Settings`（dataclass）欄位：`app_password: str`、`anthropic_api_key: str | None`、`ai_monthly_budget_usd: float = 5.0`、`data_dir: Path`、`secret_key: str`（沒設定就在 `data_dir/secret.key` 產生並保存）。`config.load_settings() -> Settings`。
  - 門檻常數（`config.py` 模組層級）：`REQUEST_GAP_SEC = 3.0`、`VETO_VOL_MULT = 1.5`、`MARGIN_SURGE_PCT = 0.05`、`MARGIN_SLIGHT_PCT = 0.01`、`BURST_VOL_MULT = 2.0`、`MIN_AVG_VALUE = 50_000_000`、`MIN_HISTORY_DAYS = 21`、`LOSS_WATCH_PCT = -0.10`。
  - `db.connect(path: Path) -> sqlite3.Connection`（`row_factory = sqlite3.Row`，第一次連線就建表）。
  - 資料表：`daily_bar(date TEXT, code TEXT, name, market, open, high, low, close, volume, value, PRIMARY KEY(date, code))`、`inst(date, code, foreign_net, trust_net, dealer_net, PK(date, code))`（單位：股）、`margin(date, code, margin_bal, short_bal, PK(date, code))`（單位：張）、`excluded(date, code, PK)`、`holdings(code PK, name, shares INTEGER, cost REAL, stop REAL NULL, updated_at)`、`top5(date, kind TEXT, rank INTEGER, code, payload TEXT)`（kind：`pick`／`risk`）、`news(url PK, published, title, source)`、`news_summary(date PK, text)`、`ai_usage(ts, model, input_tokens, output_tokens, usd)`、`chat(id INTEGER PK, ts, role, content)`、`job_runs(job, date, status, ts, PK(job, date))`。
  - `models.DayRecord`（frozen dataclass）：`date, open, high, low, close, volume, value, foreign_net, trust_net, dealer_net, margin_bal, short_bal`，後五個可為 `None`。

- [ ] **Step 1: 寫失敗測試** `tests/test_db.py::test_schema_created`：`connect(tmp_path/"t.db")` 後 `sqlite_master` 含上面所有表名；`test_settings_defaults`：只設 `APP_PASSWORD` 時 `ai_monthly_budget_usd == 5.0`、`anthropic_api_key is None`、`secret_key` 長度 ≥ 32 且第二次載入值相同。
- [ ] **Step 2:** `cd tw-stock-app; python -m pytest tests/test_db.py -v` → FAIL（module not found）。
- [ ] **Step 3:** 實作 `config.py`、`db.py`、`models.py`；`requirements.txt` 列出 Tech Stack 套件；`.env.example` 列 `APP_PASSWORD=`、`ANTHROPIC_API_KEY=`、`AI_MONTHLY_BUDGET_USD=5`。
- [ ] **Step 4:** 同指令 → PASS。
- [ ] **Step 5:** Commit `feat(tw-stock-app): 專案骨架、設定與資料庫`。

---

### Task 2: 資料來源（證交所、櫃買、即時價、休市日）

**Files:**
- Create: `app/sources/{__init__,twse,tpex,quotes,calendar}.py`, `tests/fixtures/*.json`, `tests/test_sources.py`

**Interfaces:**
- Produces（全部用 `requests`，User-Agent `Mozilla/5.0`，timeout 30；日期參數一律 `datetime.date`）：
  - `twse.daily(d) -> dict[str, dict] | None`：code → `{name, open, high, low, close, volume, value}`；`None` 表示尚未公布／休市。端點同 `tw-paper-agent/market.py` 的 `MI_INDEX`。
  - `twse.institutional(d) -> dict[str, dict] | None`：code → `{foreign_net, trust_net, dealer_net}`（股）。端點 `T86`。
  - `twse.margin(d) -> dict[str, dict] | None`：code → `{margin_bal, short_bal}`（張）。端點 `https://www.twse.com.tw/rwd/zh/marginTrading/MI_MARGN?date=YYYYMMDD&selectType=ALL&response=json`。
  - `twse.excluded(d) -> set[str]`：處置股 + 全額交割股代號。
  - `tpex.daily / institutional / margin / excluded`：同名同回傳格式，櫃買中心端點。
  - `quotes.realtime(codes: list[str], markets: dict[str, str]) -> dict[str, dict]`：code → `{name, last, ref, time}`，`markets` 值為 `"tse"`／`"otc"`；每批 40 檔。
  - `calendar.is_trading_day(d) -> bool`：週末 False；證交所休市日表（`https://www.twse.com.tw/rwd/zh/holidaySchedule/holidaySchedule?response=json`）每年快取一次；抓不到休市表時平日一律回 True（由 `daily` 回 None 兜底）。

- [ ] **Step 1: 錄 fixture。** 寫一支一次性腳本 `tests/fixtures/record.py`（保留在 repo），抓 2026-12-22（若當天沒資料，往前找最近交易日）的上市／上櫃日收盤、法人、融資融券、處置股，各存成 `tests/fixtures/{twse,tpex}_{daily,inst,margin,excluded}.json`，另存一份休市日 JSON 與一份 `stat != OK` 的回應（例如週日）。櫃買端點與處置／全額交割股端點要在這一步實際打開確認；把最後使用的 URL 寫進各函式的 docstring。
- [ ] **Step 2: 寫失敗測試**（用 `monkeypatch` 讓 `requests.get` 回傳 fixture）：
  - `test_twse_daily_parses`：結果含 `"2330"`，`close > 0`、`volume > 0`、`name == "台積電"`。
  - `test_twse_daily_not_ready`：用 `stat != OK` fixture → 回 `None`。
  - `test_twse_inst_units`：`"2330"` 的三個欄位都是 `float` 或 `int`。
  - `test_twse_margin_parses`：`"2330"` 的 `margin_bal >= 0`。
  - `test_tpex_daily_parses`：結果長度 > 500，且有一檔代號在 fixture 中確定存在（錄 fixture 時挑一檔填入）。
  - `test_tpex_empty_returns_none`：空表 → `None`。
  - `test_calendar_weekend`：`is_trading_day(date(2026,12,26)) is False`（週六）。
- [ ] **Step 3:** `python -m pytest tests/test_sources.py -v` → FAIL。
- [ ] **Step 4:** 實作。數字解析用同 `market.py` 的 `_num` 寫法（去逗號、失敗回 None）；漲跌符號要處理。
- [ ] **Step 5:** 測試 → PASS。
- [ ] **Step 6:** Commit `feat(tw-stock-app): 證交所與櫃買資料來源`。

---

### Task 3: 匯入、回補、讀歷史

**Files:**
- Create: `app/ingest.py`, `tests/test_ingest.py`

**Interfaces:**
- Consumes: Task 2 的 `twse.*`、`tpex.*`、`calendar.is_trading_day`；Task 1 的 `db.connect`、`DayRecord`、`config.REQUEST_GAP_SEC`。
- Produces:
  - `ingest.fetch_day(conn, d, *, sleep=time.sleep) -> str`：回 `"ok"`／`"not_ready"`／`"holiday"`／`"error"`，同時寫 `job_runs(job="ingest", date)`。上市＋上櫃的日收盤、法人、融資融券、排除清單寫入 DB（`INSERT OR REPLACE`）；每次請求之間 `sleep(REQUEST_GAP_SEC)`。日收盤任一市場回 `None` → 整天 `"not_ready"`，不寫任何列。
  - `ingest.backfill(conn, days: int = 30, *, today=None, sleep=time.sleep) -> int`：從今天往回補到 `days` 個交易日都有 `daily_bar`，跳過已有的日期，回傳新補的天數。
  - `ingest.history(conn, code, n: int) -> list[DayRecord]`：最近 n 個有資料的交易日，日期由舊到新。
  - `ingest.latest_date(conn) -> date | None`。
  - `ingest.all_codes(conn, d) -> dict[str, dict]`：code → `{name, market}`，供搜尋與即時價使用。

- [ ] **Step 1: 寫失敗測試**（monkeypatch 來源函式回傳小型假資料，`sleep=lambda s: None`）：
  - `test_fetch_day_writes_rows`：`fetch_day` 回 `"ok"`，`daily_bar`、`inst`、`margin` 各有列。
  - `test_fetch_day_not_ready_writes_nothing`：上櫃 daily 回 `None` → 回 `"not_ready"`，`daily_bar` 為空。
  - `test_backfill_skips_existing`：先放 1 天，`backfill(days=3)` 回 2。
  - `test_history_order_and_join`：`history("2330", 2)` 回 2 筆、日期遞增、`foreign_net` 有值；某天沒有融資資料時該筆 `margin_bal is None`。
- [ ] **Step 2:** `python -m pytest tests/test_ingest.py -v` → FAIL。
- [ ] **Step 3:** 實作。
- [ ] **Step 4:** 測試 → PASS。
- [ ] **Step 5:** Commit `feat(tw-stock-app): 資料匯入與回補`。

---

### Task 4: 主力股評分（Top 5）

**Files:**
- Create: `app/scoring.py`, `tests/test_scoring.py`

**Interfaces:**
- Consumes: `DayRecord`、`config` 門檻常數。
- Produces:
  - `scoring.features(records: list[DayRecord]) -> dict | None`：歷史少於 `MIN_HISTORY_DAYS` 回 `None`。鍵：`vol_mult5`（今日量 ÷ 前 5 日均量）、`vol_mult20`、`ma5`、`ma20`、`avg_value20`、`inst_total`（三者淨買合計，股）、`inst_ratio`（`inst_total / volume`）、`buy_streak`（合計淨買 > 0 的連續天數，含今天）、`same_dir`（外資、投信今天都 > 0）、`all_sell`（三者今天都 < 0）、`margin_chg_pct`（今日 vs 前一日融資餘額，缺資料為 `None`）、`short_up`（融券餘額增加）、`price_up`（收盤 > 前一日收盤）、`chg_pct`、`long_upper`（上影線 > 實體 × 2，實體為 0 時用 0.01 × 收盤）、`black`（收盤 < 開盤）。
  - `scoring.conflicts(f: dict) -> list[str]`：`inst_total > 0` 且 `margin_chg_pct > MARGIN_SURGE_PCT` →「法人買超但融資暴增」；`vol_mult5 >= VETO_VOL_MULT` 且 `long_upper` →「放量但留長上影線」；`inst_total < 0` 且 `vol_mult5 >= BURST_VOL_MULT` →「爆量但法人賣超」。
  - `models.ScoreRow`：`code, name, total, inst_score, vol_score, margin_score, raw: dict, conflicts: list[str], reasons: list[str]`。
  - `scoring.rank(feats: dict[str, dict], names: dict[str, str]) -> tuple[list[ScoreRow], list[ScoreRow]]`：回傳（Top 5、風險觀察清單）。
  - `scoring.run_for_date(conn, d) -> None`：讀範圍內股票歷史（`ingest.history(code, 25)`）、套用範圍過濾、`rank`、寫進 `top5` 表（payload 為 ScoreRow 的 JSON）。
- 計分（這幾行是規格，照寫）：
  ```
  pct(x, xs) = 該值在全範圍中的百分位 0–100（平手取平均名次）
  inst_score   = 0.5*pct(inst_ratio) + 0.5*pct(buy_streak) + (10 if same_dir) → clamp 0..100
  vol_score    = 0.5*pct(vol_mult5) + 0.5*pct(vol_mult20)
                 + (10 if close >= ma5 and close >= ma20)
                 - (20 if long_upper and vol_mult5 >= VETO_VOL_MULT) → clamp
  margin_score = 50（缺融資資料或價格未上漲）
                 價漲時：80 if margin_chg_pct <= MARGIN_SLIGHT_PCT else 40；+20 if short_up
                 爆量長紅（vol_mult5 >= BURST_VOL_MULT 且 chg_pct >= 0.04）且 margin_chg_pct > MARGIN_SURGE_PCT：-40 → clamp
  total = 0.40*inst_score + 0.35*vol_score + 0.25*margin_score
  否決：vol_mult5 < VETO_VOL_MULT 且 all_sell → 剔除
  風險：margin_chg_pct > MARGIN_SURGE_PCT 且 vol_mult5 >= BURST_VOL_MULT 且 black → 進風險清單、不進 Top 5
  ```
  `reasons` 用白話列出最高的兩個維度與其原始值（例如「外資投信同步買超，連買 4 天，買超占量 12%」「量為 5 日均量 2.3 倍，站上 5 日與 20 日線」）。
- 範圍過濾在 `run_for_date`：代號為 4 碼數字且不以 `00` 開頭、不在 `excluded`、`avg_value20 >= MIN_AVG_VALUE`。

- [ ] **Step 1: 寫失敗測試**（用工廠函式產生 25 天 `DayRecord`）：
  - `test_features_none_when_short_history`：20 天 → `None`。
  - `test_vol_mult5`：前 5 天量 1000、今天 3000 → `vol_mult5 == 3.0`。
  - `test_veto_removes_all_sell_low_volume`：`vol_mult5 = 1.2` 且三法人皆賣 → 不在 Top 5 也不在風險。
  - `test_risk_watch`：融資 +6%、量 2.5 倍、收黑 → 在風險清單、不在 Top 5。
  - `test_weights`：三個分數分別為 100、0、0 時 `total == 40`。
  - `test_conflict_label`：法人買超且融資 +6% → `conflicts` 含「法人買超但融資暴增」。
  - `test_rank_returns_at_most_five`：10 檔正常股 → Top 5 長度 5，依 `total` 遞減。
  - `test_run_for_date_excludes_etf`：代號 `0050` 不出現在結果。
- [ ] **Step 2:** `python -m pytest tests/test_scoring.py -v` → FAIL。
- [ ] **Step 3:** 實作。
- [ ] **Step 4:** 測試 → PASS。
- [ ] **Step 5:** Commit `feat(tw-stock-app): 主力股評分與否決規則`。

---

### Task 5: 持股燈號

**Files:**
- Create: `app/signals.py`, `tests/test_signals.py`

**Interfaces:**
- Consumes: `DayRecord`、`scoring.conflicts`、`scoring.features`。
- Produces:
  - `models.Signal`：`level: str`（`"hold"`／`"watch"`／`"sell"`／`"insufficient"`），`label: str`（`續抱`／`留意`／`考慮賣出`／`資料不足`），`reasons: list[str]`。
  - `signals.evaluate(records: list[DayRecord], cost: float, stop: float | None, live_price: float | None = None) -> Signal`。`live_price` 有值時取代最後一天收盤判斷均線、停損與虧損。
- 規則：
  - 歷史 < `MIN_HISTORY_DAYS` →「資料不足」。
  - 考慮賣出：（價格 < `ma20` 且最近 3 日三法人合計淨買 < 0）或（`stop` 有值且價格 <= `stop`）。
  - 留意：價格 < `ma5`、或今日法人合計 < 0 且前一日 > 0（轉賣超）、或 `conflicts` 非空、或 `(價格 - cost) / cost <= LOSS_WATCH_PCT`。
  - 其餘：續抱。`reasons` 列出所有觸發的條件（續抱時列出「站上 20 日線」等正面事實）。

- [ ] **Step 1: 寫失敗測試**：`test_sell_below_ma20_with_inst_selling`、`test_sell_stop_hit`、`test_watch_loss_over_10pct`、`test_watch_below_ma5`、`test_hold_default`、`test_insufficient_history`、`test_live_price_overrides_close`（收盤在 20 日線上但 `live_price` 跌破且法人 3 日賣超 → sell）。
- [ ] **Step 2:** `python -m pytest tests/test_signals.py -v` → FAIL。
- [ ] **Step 3:** 實作。
- [ ] **Step 4:** 測試 → PASS。
- [ ] **Step 5:** Commit `feat(tw-stock-app): 持股燈號規則`。

---

### Task 6: 持股管理與損益彙總

**Files:**
- Create: `app/holdings.py`, `tests/test_holdings.py`

**Interfaces:**
- Consumes: `db`、`ingest.history`、`ingest.all_codes`、`ingest.latest_date`、`quotes.realtime`、`signals.evaluate`。
- Produces:
  - `holdings.list_all(conn) -> list[dict]`、`holdings.upsert(conn, code, shares, cost, stop=None, name=None)`、`holdings.delete(conn, code)`、`holdings.replace_all(conn, rows: list[dict])`、`holdings.merge(conn, rows: list[dict])`（同代號覆蓋）。
  - `holdings.summary(conn, *, quote_fn=quotes.realtime) -> dict`：`{"as_of": str, "rows": [...], "total_cost", "total_value", "pnl", "pnl_pct", "missing": [code...]}`。每列：`code, name, shares, cost, price, price_source（"即時"／"收盤 MM/DD"）, value, pnl, pnl_pct, signal: Signal`。即時價失敗時退回最近收盤；兩者都沒有 → 列入 `missing`、`price=None`、不計入合計。
  - 損益計算不扣手續費與證交稅（頁面註明「未計交易成本」）。

- [ ] **Step 1: 寫失敗測試**：`test_upsert_and_list`、`test_merge_overrides_same_code`、`test_summary_pnl`（100 股、成本 50、價 60 → `pnl == 1000`、`pnl_pct == 0.2`）、`test_summary_missing_code`（代號 `9999` 查無行情 → 在 `missing`，合計只算其他檔）、`test_summary_falls_back_to_close`（`quote_fn` 拋例外 → `price_source` 以「收盤」開頭）。
- [ ] **Step 2:** `python -m pytest tests/test_holdings.py -v` → FAIL。
- [ ] **Step 3:** 實作。
- [ ] **Step 4:** 測試 → PASS。
- [ ] **Step 5:** Commit `feat(tw-stock-app): 持股管理與損益彙總`。

---

### Task 7: AI 模組（截圖辨識、新聞摘要、對話、用量控管）

**Files:**
- Create: `app/ai.py`, `tests/test_ai.py`, `tests/fixtures/ebroker_sample.png`（請使用者提供一張遮住帳號的 e點成金庫存截圖；拿不到時先用自製的假截圖，並在 Task 11 用真截圖再驗一次）

**Interfaces:**
- Consumes: `config.Settings`、`db`、`holdings.summary`、`scoring` 結果（`top5` 表）、`news` 表。
- Produces:
  - `ai.AIUnavailable(Exception)`，訊息為給使用者看的中文（「尚未設定 AI 金鑰」或「本月 AI 用量已達上限 US$X」）。
  - `ai.month_spend(conn) -> float`。
  - `ai.parse_screenshot(conn, image_bytes: bytes, media_type: str) -> list[dict]`：每列 `{code, name, shares, cost, uncertain: bool}`。用 `claude-sonnet-5-5`，以 tool use 強制 JSON 輸出；提示中說明 e點成金庫存欄位（代號／名稱、庫存股數、成本均價）；看不出是庫存畫面時回空清單。代號不在 `ingest.all_codes` 中的列標 `uncertain=True`。
  - `ai.summarize_news(conn, titles: list[str]) -> str`：`claude-haiku-5-5`，3 到 5 行繁中重點。
  - `ai.chat(conn, message: str, image: tuple[bytes, str] | None = None) -> str`：`claude-sonnet-5-5`；system prompt 帶入持股彙總（含燈號與理由）、當日 Top 5、近 20 則新聞標題，並要求：只根據提供的數據回答、引用數字、不保證報酬、結尾附「非投資建議」。對話歷史取 `chat` 表最近 10 則，回答後寫回。
  - 每次呼叫前檢查金鑰與 `month_spend >= budget` → `AIUnavailable`；呼叫後依回應 `usage` 寫 `ai_usage`。單價寫在 `ai.PRICES = {model: (input_per_mtok, output_per_mtok)}`，**實作時從 Claude 官方定價文件查最新值填入**，並在註解寫查詢日期。
  - 呼叫 Claude 的部分包在 `ai._client()`，測試時以 monkeypatch 取代。

- [ ] **Step 1: 寫失敗測試**（假 client 回固定 tool_use 內容與 usage）：`test_no_key_raises`、`test_budget_exceeded_raises`（先寫一筆 `usd=5.0`）、`test_parse_screenshot_flags_unknown_code`、`test_parse_screenshot_empty_when_not_holdings`、`test_usage_recorded`、`test_chat_context_includes_holdings`（檢查送出的 system prompt 含持股代號與燈號文字）。
- [ ] **Step 2:** `python -m pytest tests/test_ai.py -v` → FAIL。
- [ ] **Step 3:** 實作（呼叫 API 前先讀 `claude-api` skill 確認 SDK 寫法與 tool use 格式）。
- [ ] **Step 4:** 測試 → PASS。
- [ ] **Step 5:** Commit `feat(tw-stock-app): AI 截圖辨識、新聞摘要與對話`。

---

### Task 8: 新聞來源

**Files:**
- Create: `app/sources/news.py`, `tests/fixtures/news_*.xml`, `tests/test_news.py`

**Interfaces:**
- Produces:
  - `news.fetch() -> list[dict]`：`{url, published (ISO), title, source}`，合併 2 個台股新聞 RSS（實作者挑選並實測，例如鉅亨台股、Yahoo 股市；用標準庫 `xml.etree` 解析），依時間遞減、以 url 去重。
  - `news.refresh(conn) -> int`：寫入 `news` 表並回新增筆數；當天還沒摘要或新增 ≥ 5 則時呼叫 `ai.summarize_news` 更新 `news_summary`（`AIUnavailable` 時跳過、不報錯）。

- [ ] **Step 1: 錄 RSS fixture，寫失敗測試**：`test_parse_feed`（筆數 > 0、每筆有 title 與 url）、`test_dedupe`、`test_refresh_skips_summary_without_ai`。
- [ ] **Step 2:** `python -m pytest tests/test_news.py -v` → FAIL。
- [ ] **Step 3:** 實作。
- [ ] **Step 4:** 測試 → PASS。
- [ ] **Step 5:** Commit `feat(tw-stock-app): 新聞來源`。

---

### Task 9: 網站（登入、五個分頁、API）

**Files:**
- Create: `app/web.py`, `app/templates/*.html`, `app/static/app.css`, `app/static/app.js`, `tests/test_web.py`

**Interfaces:**
- Consumes: 前面所有模組。
- Produces（FastAPI `app`，`web.create_app(settings, conn_factory) -> FastAPI`）：
  - 登入：`GET /login`、`POST /login`（比對 `APP_PASSWORD`，用 `hmac.compare_digest`），成功發 `itsdangerous` 簽名 cookie `session`，30 天、`HttpOnly`、`SameSite=Lax`。未登入訪問任何其他路徑 → 302 到 `/login`（`/static/*` 除外）。連續 5 次密碼錯誤 → 同一 IP 鎖 10 分鐘。
  - 頁面：`GET /` 持股、`GET /top5`、`GET /news`、`GET /search?q=`、`GET /stock/{code}`、`GET /chat`。
  - 動作：`POST /holdings`（新增／修改）、`POST /holdings/{code}/delete`、`POST /holdings/import/preview`（上傳圖片 → `ai.parse_screenshot` → 回可編輯表格，**不寫入**）、`POST /holdings/import/confirm`（表單帶 `mode=replace|merge` 與各列）、`POST /chat`（文字 + 選填圖片，回 JSON `{reply}`）。
  - AI 相關路由遇 `AIUnavailable` → 頁面顯示其訊息，HTTP 200。
  - `GET /stock/{code}`：價格、近 3 個月收盤折線（inline SVG，伺服器產生，不用圖表套件）、近 10 日法人與融資融券表、`scoring.features` 原始值與 `signals.evaluate` 燈號。
  - 版面：手機優先，底部固定分頁列「持股｜推薦｜新聞｜搜尋｜對話」，寬度 ≥ 768px 時改為上方導覽。燈號顏色：續抱綠、留意橘、考慮賣出紅、資料不足灰，旁邊一定有文字（不只靠顏色）。每頁顯示資料日期與底部免責文字（見 Global Constraints）。版面草圖見 spec「頁面」一節。
  - 推薦頁：`top5` 表沒有任何資料且 `daily_bar` 不足 21 個交易日時顯示「資料累積中（已有 N 天）」；另列「風險觀察」區。
  - 搜尋：代號前綴或名稱包含，最多 20 筆，來源 `ingest.all_codes`。

- [ ] **Step 1: 寫失敗測試**（FastAPI `TestClient`、暫存 DB、假的 quote_fn 與 AI）：`test_redirects_when_logged_out`、`test_login_wrong_password`、`test_login_lockout_after_5`、`test_holdings_page_shows_signal_label`、`test_import_preview_does_not_write`、`test_import_confirm_merge`、`test_chat_ai_unavailable_message`、`test_search_by_name`、`test_disclaimer_on_every_page`。
- [ ] **Step 2:** `python -m pytest tests/test_web.py -v` → FAIL。
- [ ] **Step 3:** 實作。
- [ ] **Step 4:** 測試 → PASS。
- [ ] **Step 5:** Commit `feat(tw-stock-app): 網站介面與登入`。

---

### Task 10: 排程、啟動補跑、執行腳本、說明文件

**Files:**
- Create: `app/jobs.py`, `app/main.py`, `run.ps1`, `install_autostart.ps1`, `README.md`, `tests/test_jobs.py`
- Modify: repo 根目錄 `README.md` 表格加一列 `tw-stock-app/`

**Interfaces:**
- Consumes: `ingest`、`scoring.run_for_date`、`news.refresh`、`calendar.is_trading_day`。
- Produces:
  - `jobs.daily_close(conn, today)`：交易日才跑 `ingest.fetch_day`。
  - `jobs.daily_score(conn, today)`：若當天資料 `ok` 且融資融券已有 → `scoring.run_for_date`；融資還沒公布就重抓一次融資。
  - `jobs.catch_up(conn, now)`：啟動時執行：`ingest.backfill(days=30)`；最近交易日的 `top5` 不存在就補算；新聞超過 2 小時沒更新就 `news.refresh`。在背景執行緒跑，不擋網站啟動。
  - `app/main.py`：建立 settings、DB、`web.create_app`，啟動 APScheduler（`Asia/Taipei`）：週一到五 15:30 `daily_close`、21:30 `daily_score`、每 2 小時 `news.refresh`；startup 事件呼叫 `catch_up`。
  - `run.ps1`：切到 `tw-stock-app`，`python -m uvicorn app.main:app --host 0.0.0.0 --port 8000`，log 寫到 `data/server.log`。
  - `install_autostart.ps1`：用 `Register-ScheduledTask` 建立「使用者登入時」觸發、隱藏視窗執行 `run.ps1` 的工作，名稱 `TwStockApp`；重複執行時先移除舊的。
  - `README.md`（繁中）：安裝套件、填 `.env`、第一次啟動會回補約 10 分鐘、安裝開機自動啟動、**Tailscale 設定步驟**（電腦與手機各裝 App 登入同帳號、手機開 `http://<電腦名稱>:8000`），以及 ngrok 備案的一段說明。

- [ ] **Step 1: 寫失敗測試**：`test_catch_up_scores_missing_day`（有 30 天資料、無 top5 → 呼叫後 top5 有列）、`test_daily_close_skips_holiday`、`test_daily_score_waits_for_margin`（融資缺 → 不寫 top5、記 `job_runs` 狀態 `not_ready`）。
- [ ] **Step 2:** `python -m pytest tests/test_jobs.py -v` → FAIL。
- [ ] **Step 3:** 實作 `jobs.py`、`main.py` 與腳本、README。
- [ ] **Step 4:** 全部測試：`python -m pytest -v` → 全 PASS。
- [ ] **Step 5:** Commit `feat(tw-stock-app): 排程、自動啟動與說明文件`。

---

### Task 11: 實機驗證

**Files:** 無新檔（發現問題就回到對應 Task 修正並加測試）。

- [ ] **Step 1:** 在 `tw-stock-app/.env` 只填 `APP_PASSWORD`（AI 金鑰由使用者稍後自己填），執行 `run.ps1`，等回補完成（`data/server.log` 出現 catch_up 完成訊息）。
- [ ] **Step 2:** 用內建瀏覽器開 `http://localhost:8000`，手機尺寸（375×812）逐頁檢查：登入、持股（手動新增 2330 與一檔 ETF）、推薦頁有 5 檔且每檔有原始數值／分數／衝突警示、搜尋「台積」、個股頁有折線圖、新聞列表、對話頁在沒有金鑰時顯示「尚未設定 AI 金鑰」。每頁截圖。
- [ ] **Step 3:** 把 Top 5 其中一檔的原始數值，用 twstock MCP 工具（三大法人、融資融券、日成交）交叉核對，至少核對 1 檔上市、1 檔上櫃。
- [ ] **Step 4:** 使用者填好 `ANTHROPIC_API_KEY` 並提供 e點成金截圖後：測截圖匯入（預覽 → 修改 → 確認）、對話「我的持股現在怎樣」、新聞摘要。
- [ ] **Step 5:** 請使用者在手機上透過 Tailscale 開啟網址確認可用。
- [ ] **Step 6:** Commit 任何修正。

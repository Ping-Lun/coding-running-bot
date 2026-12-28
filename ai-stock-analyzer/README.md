# AI Stock Analyzer（台股版）

用 Python + Streamlit 做的台股分析儀表板。價格來自 yfinance（真實資料，上市 `.TW`、上櫃 `.TWO`），
新聞來自 Tavily API，股名對照來自 twstock 套件內建的證交所／櫃買中心清單。

> 本工具的分數是規則化的整理，**不是股價預測，也不保證獲利**。

## 功能

- 預設分析 2330 台積電、2317 鴻海、2454 聯發科、2308 台達電、2881 富邦金
- 查詢框可輸入 4 碼代號或中文名稱（例如 `2330`、`台積`），自動判斷上市或上櫃
- 最近一年價格（新台幣）：30 天報酬率、SMA20／SMA50、RSI14、年化波動率
- 顏色依台股習慣：紅漲綠跌
- Tavily 中文新聞（股名＋代號）：日期、來源、連結，以及中英文關鍵字情緒分數
- 可調權重的評分模型、排名、前三名、分數組成、分析摘要與風險提醒
- 均線交叉策略回測：與買入持有比較，含台股交易成本與最大回撤，無前視偏誤
  - 手續費買、賣各 0.1425%（可設定折數）
  - 賣出證交稅：股票 0.3%、ETF 0.1%
  - 回測最後一天仍持有的部位視為賣出，雙方扣同樣成本
- 抓不到資料時明確顯示錯誤，不會用模擬資料代替

## 價格說明

- K 線、收盤價與技術指標使用**實際收盤價**（與證交所公告一致）
- 回測使用**還原除權息價格**，股息視為再投入

## 安裝與執行

```powershell
cd ai-stock-analyzer
python -m pip install -r requirements.txt
streamlit run app.py
```

打開 http://localhost:8501

## 設定 Tavily 金鑰（選用）

金鑰只從環境變數 `TAVILY_API_KEY` 讀取，不寫進程式碼。沒有金鑰時新聞區塊會顯示提示，其他功能照常。

```powershell
setx TAVILY_API_KEY "你的金鑰"
```

設定後要關掉並重新開啟終端機，再重新啟動 Streamlit。

## 測試

```powershell
python -m pytest -q
```

`tests/test_backtest.py` 驗證回測沒有前視偏誤，以及台股買賣成本計算正確；
`tests/test_tw_symbols.py` 驗證代號／中文名稱解析與上市／上櫃判斷。

## 專案結構

```
app.py                  Streamlit 介面
analyzer/tw_symbols.py  台股代號／中文名稱解析
analyzer/data.py        yfinance 抓價（.TW → .TWO 自動判斷）
analyzer/indicators.py  技術指標
analyzer/news.py        Tavily 新聞與中英文情緒
analyzer/scoring.py     評分模型、摘要與風險
analyzer/backtest.py    回測（台股交易成本）
tests/                  pytest 測試
```

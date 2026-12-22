# 台股持股助理

在自己電腦上跑的台股網站，手機也能看：持股損益與「續抱／留意／考慮賣出」燈號、e點成金庫存截圖匯入、AI 對話、每日主力股 Top 5、新聞摘要、個股搜尋。

燈號與 Top 5 都是程式規則算出來的（規則在 `app/scoring.py`、`app/signals.py`，門檻在 `app/config.py`），AI 只負責讀截圖、摘要新聞、用白話解釋。**規則運算結果，僅供參考，非投資建議。**

## 第一次設定

1. 安裝套件：

   ```powershell
   cd tw-stock-app
   pip install -r requirements.txt
   ```

2. 複製 `.env.example` 成 `.env`，填入：
   - `APP_PASSWORD`：登入密碼（手機連進來要輸入）
   - `GEMINI_API_KEY`：Gemini API 金鑰（到 [Google AI Studio](https://aistudio.google.com/apikey) 免費申請）。有填就優先用 Gemini 的免費額度
   - `GEMINI_MODEL`：選填，預設 `gemini-flash-latest`
   - `ANTHROPIC_API_KEY`：選填，Claude API 金鑰（需要在 Claude Console 儲值）。只有沒填 Gemini 金鑰時才會用
   - 兩個都不填的話 AI 功能（截圖辨識、對話、新聞摘要）會停用，其他照常
   - `AI_MONTHLY_BUDGET_USD`：每月 AI 用量上限，預設 5 美元，超過就自動暫停 AI 功能

3. 啟動：

   ```powershell
   .\run.ps1
   ```

   打開 <http://localhost:8000>。**第一次啟動會在背景回補 30 個交易日的資料，大約 10 分鐘**，期間推薦頁會顯示「資料累積中」。進度看 `data\server.log`。

4. 開機自動啟動（建議）：

   ```powershell
   .\install_autostart.ps1
   ```

## 用手機連線（Tailscale）

1. 電腦安裝 [Tailscale](https://tailscale.com/download)，登入。
2. 手機安裝 Tailscale App，登入**同一個帳號**，打開連線。
3. 手機瀏覽器開 `http://<電腦名稱>:8000`（電腦名稱在 Tailscale App 的裝置清單裡看得到），輸入密碼。可以加到主畫面當成 App 用。

這樣網站只有你的裝置連得到，不會公開在網路上。

**備案（不想在手機裝 App）**：改用 ngrok 的免費固定網域把 8000 埠公開出去。這會變成公開網址，只靠登入密碼保護，密碼請設長一點。

## 排程

| 時間（台北） | 工作 |
|---|---|
| 週一到五 15:30 | 抓上市、上櫃收盤行情與三大法人 |
| 週一到五 21:30、23:00 | 抓融資融券後算出 Top 5 |
| 每 2 小時 | 更新新聞與 AI 摘要 |
| 每次啟動 | 補抓漏掉的日子、補算 Top 5 |

電腦關機時排程不會跑，下次開機會自動補。

## 開發

```powershell
python -m pytest
```

`tests/fixtures/record.py` 可以重新錄一份證交所／櫃買的真實回應當測試資料。

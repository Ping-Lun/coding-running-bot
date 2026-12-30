# Agent Studio 雲端版（第一階段）

手機在哪裡都能看辦公室，電腦關著也能看和修改待辦、行程、喝水、專注。電腦打開後會自動同步。

網址：https://agent-studio.agent-studio-cloud.workers.dev 。沒設定密碼之前，任何人打開都會被拒絕。

## 能做什麼

| 功能 | 電腦開著 | 電腦關著 |
|---|---|---|
| 3D 辦公室、員工、主題顏色 | 可以 | 可以 |
| 任務進度 | 即時 | 停在最後狀態，並顯示時間 |
| 待辦、行程、喝水、專注 | 可以 | 可以，開機後同步到電腦 |
| 天氣、新聞 | 自動更新 | 雲端自動更新：天氣每 30 分鐘、新聞每小時 |
| 用量、晨報 | 電腦上的最新資料 | 最後一次的資料 |
| 聊天、交辦、設定、音樂連結 | 請用電腦 | 請用電腦 |

到點提醒仍由電腦發出，電腦關著時不會響。

## 安全設計

- 用密碼登入，登入後這支裝置記住 90 天。沒登入連網頁檔案都拿不到，沒設定密碼就全部拒絕。
- Google 新聞會擋雲端主機，雲端抓不到時會改用自由時報和中央社的其他分類。
- 瀏覽器先把密碼做 60 萬次雜湊才送出，雲端只存結果。同一個網路位址 15 分鐘內錯 5 次就暫停，全部加起來 1 小時最多錯 60 次。
- 電腦用另一把隨機金鑰連線，存在 `~/.claude/agent-studio/config.json`，只能同步資料，不能看網頁。
- 電腦主動連出去，不開對外連接埠。
- 送上雲端的有：任務名稱、目前動作、步驟、待辦、行程、喝水、晨報、通知、交辦紀錄、用量、天氣和新聞。不送資料夾路徑、改過的檔名清單、動作紀錄；API 金鑰只有執行 `setup-keys.mjs` 才會加密存到你的 Cloudflare，不會送到頁面；但「目前動作」的文字可能提到檔名。
- 雲端不能叫電腦執行 Claude 或改設定，電腦端也會再擋一次。

## 辦公室連接器（手機 Claude、Claude Duet）

Claude 會用 `report_progress` 工具回報任務進度，辦公室的員工就會跟著動，電腦關著也可以。

1. 執行 `node setup-connector.mjs`，金鑰會放進剪貼簿。
2. 到 https://claude.ai/customize/connectors 新增自訂連接器，網址填 `https://agent-studio.agent-studio-cloud.workers.dev/mcp`，登入方式選 API key、`Authorization: Bearer`，貼上金鑰。
3. 在 Claude 的個人偏好和 Duet 的規則裡加上：

> 做需要好幾個步驟的工作時，用「AI 辦公室」連接器的 report_progress 回報：開始、換步驟、等我回答和完成時各一次，同一件工作用同一個 task_id。簡單問答不用回報。

金鑰只能送進度，看不到待辦、行程和頁面。做完的任務 10 分鐘後消失，30 分鐘沒消息的也會消失。想換金鑰就再執行一次步驟 1，並重新加入連接器。

## 本機測試

```powershell
npm test
npm run preview   # 打開 http://localhost:8788，用的是假資料
```

## 上線與換密碼

```powershell
npx.cmd wrangler login    # 第一次才需要
npm.cmd run deploy
node setup-login.mjs      # 設定密碼，並把電腦的連線金鑰寫進 config.json
node setup-keys.mjs       # 選用：把氣象署和 Gemini 金鑰複製到 Cloudflare，電腦關著也能更新天氣和新聞摘要
```

設定完，電腦會自動開始同步。手機用 Safari 打開網址並輸入密碼，再選「加入主畫面」。

- **手機掉了或想換密碼**：重新執行 `node setup-login.mjs`，所有裝置都會被登出。
- **停止同步**：刪掉 `config.json` 裡的 `cloud`。已經送上去的資料會留在雲端。
- **整個移除**：`npx.cmd wrangler delete`，雲端上的資料會一起刪除，無法復原。

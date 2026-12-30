# Agent Studio：3D AI 辦公室

丟任務給 Claude Code 時，用一間 3D 卡通辦公室即時顯示 Claude 正在做什麼：想事情、讀檔、寫程式、跑指令、搜尋、上網、規劃步驟、派小幫手、等你確認、發布、完成。

## 怎麼看

什麼都不用做：在 Claude Code 送出任務時，伺服器會自動啟動，畫面也會自動跳出來（Edge 的獨立小視窗）。畫面已經開著就不會再開一個。

- 也可以自己打開 <http://localhost:7777>。
- 想改成用預設瀏覽器的分頁開，或關掉自動開啟，建立 `~/.claude/agent-studio/config.json`：

  ```json
  { "autoOpen": true, "openWith": "browser" }
  ```

  `openWith` 可以是 `"app"`（Edge 小視窗，預設）或 `"browser"`；`autoOpen` 設成 `false` 就不會自動開。
- 想手動啟動：`node server.js`
- 想看所有動畫輪播一遍：<http://localhost:7777/?demo>。只看一種狀態用 `?demo=running`，預覽不同時段的光線加 `&hour=21`。
- 舊版 2D 機器人頁面：<http://localhost:7777/classic>
- 同時開好幾個 Claude 工作階段時，任務都在同一間辦公室。在「任務」面板按 ✕ 可以手動移除。
- 做完或待命的任務 10 分鐘沒動靜會自動關掉，工作階段已結束的 1 分鐘就關，停在工作中但超過 2 小時沒動靜的也會關；等你確認的不會關。移除的只是頁面上的顯示，Claude 的對話還在，再丟任務就會重新出現。時間可在 `config.json` 用 `"autoCloseMinutes": 10` 調整，設 `0` 就不自動關。

## 頁面上有什麼

- **3D 辦公室**：九位員工各管一種工作，誰在忙就看誰。點角色會跳一下、說句話；拖曳轉角度、滾輪拉近、雙擊復原。

  | 員工 | 負責 |
  |---|---|
  | 黑糖（台灣黑熊） | 主管：思考、規劃、等你確認、完成、待命；其他時候拿著資料夾走到負責的人旁邊 |
  | 阿虎（石虎） | 寫程式 |
  | 鹿鹿（梅花鹿） | 閱讀、搜尋 |
  | 鱗鱗（穿山甲） | 執行指令 |
  | 藍藍（台灣藍鵲） | 上網、發布 |
  | 雲雲（雲豹） | 做畫面：改 HTML、CSS、圖檔 |
  | 青青（台北樹蛙） | 測試、抓蟲 |
  | 琵琵（黑面琵鷺） | 寫文件：改 .md、.txt 等 |
  | 小鼻（白鼻心） | 審查：比對修改內容 |
  | 三台小機器人 | 派小幫手（subagent） |

  角色頭上只有名字；右邊「任務」分頁最上面的員工名單有頭像、名字和工作，忙的人會多一行目前的動作。人物大小由 `public/crew.js` 的 `SIZE` 決定。上方「員工介紹」有大頭照和完整說明。

- **辦公室裡的真資料**：白板是目前的任務步驟，飲水機水位是 5 小時額度剩餘，牆上的鐘是現在時間，窗外跟著時段和第一個城市的天氣變化。
- **所有任務同一間辦公室**：同時開好幾個 Claude 對話時不分頁，一個任務配一位員工，撞到同一種工作就由有空的人接手。每個任務一種顏色，工單、名牌、光環都對得起來；最多九個，再多的先排隊。`?demo=multi` 可以預覽。
- **工單**：上方每張單是一個步驟，框起來的是進行中。
- **步驟時間**：任務進度裡，做完的步驟顯示實際花的時間，進行中的顯示「已花／預估」，還沒做的顯示預估，上面還有整個任務大約還要多久。預估是過往同類步驟（閱讀、修改、測試、推送、其他）的中位數，所以只是參考；等你回覆的時間不算。紀錄在 `~/.claude/agent-studio/step-times.jsonl`，只存類別、秒數和時間點，刪掉就重新累積。
- **跟黑糖聊天**：沒設定金鑰時是「離線模式」，聽得懂用量、在忙什麼、笑話、新聞、幾點。想自由聊天，在 `~/.claude/agent-studio/config.json` 加上你自己的 Gemini 金鑰：

  ```json
  { "geminiApiKey": "你的金鑰", "geminiModel": "gemini-3.5-flash-lite" }
  ```

  聊天內容、目前動作和用量會送到 Google 的 Gemini 產生回覆。
- **Claude 用量**：5 小時與 7 天額度的百分比和重置時間。終端機的 Claude Code 由狀態列（`statusline.js`）隨時更新；桌面 App 的 Code 分頁不給 hook 用量，所以用量超過 10 分鐘沒更新時，`hook.js` 會在你送出任務時請那次的 Claude 用內建 `get_usage` 查一次，再用 `set-usage.js` 寫回來。Claude 沒在工作時數字不會動，卡片上會顯示「更新於 X 分前」。
- **上方按鈕**：「顏色」換整個頁面的配色（深藍、墨綠、酒紅、暖棕、霧灰），會記住你的選擇；「📖 指令地圖」打開 Skills 指令地圖（`public/skills-map.html`，也可以直接開 <http://localhost:7777/skills-map>），按 Esc 關閉；「⟳ 全部重新整理」一次重抓任務狀態、用量、天氣和新聞。
- **天氣**：中央氣象署開放資料，顯示各縣市現在氣溫（測站觀測）、今明 36 小時的天氣、最低／最高溫和降雨機率，每 30 分鐘更新。需要你自己的氣象署授權碼（到 <https://opendata.cwa.gov.tw> 註冊會員取得），和要看的縣市，都放在 config.json：

  ```json
  { "cwaApiKey": "你的授權碼", "weatherCities": ["臺中市", "桃園市"] }
  ```
- **今日重大新聞**：每小時從 Google 新聞焦點、中央社（政治、國際）、BBC 中文抓頭條，每則都附出處、發布時間和原文連結。有 Gemini 金鑰時，每天產生一次 AI 重點摘要（只根據頭條內容）；沒有金鑰就列出 Google 新聞焦點的前 5 則。

## 辦公室日常

不扣 token，頁面和本機伺服器自己跑：

- **劇情按鈕**（畫面下方）：自動、上工、開會（每人報告最近兩件沒打勾的事）、休息（聊新聞）、老闆來了、悄悄話、下午茶、貓咪闖禍。「交辦事情」直接跳到交辦欄位，「切到白天／晚上」只換光線，重新整理後照實際時間。老闆進來後點地板可以走動，靠近聊八卦的員工，他們會裝忙。Claude 在工作時，負責的員工一定回座位。
- **待辦**：交給某位員工、可設時間，時間到沒打勾會跳通知。
- **日常**：晨間簡報、喝水打卡、專注 25 分鐘、YouTube Music、今天結算，以及所有提醒時間的設定。
- **行事曆**：點牆上的月曆或上方按鈕。國定假日來自 [ruyut/TaiwanCalendar](https://github.com/ruyut/TaiwanCalendar)，每月更新。
- **YouTube Music**：貼歌曲或公開歌單的連結，用 YouTube 播放器播放（YouTube Music 沒有官方嵌入播放器）。私人歌單和「喜歡的音樂」放不出來。
- **窗外和布置**：日出日落依臺中當天的太陽計算，下雨跟著天氣資料；節日布置依國曆和農曆自動換，`?fest=lunar` 可以預覽（xmas、newyear、lunar、lantern、valentine、children、dragon、moon、national、halloween）。
- **通知**：頁面跳卡片，同時發 Windows 桌面通知，可在設定關掉。

會扣 Claude 用量，用這台電腦的 `claude` 指令執行，只給它上網工具，不能讀寫檔案或執行指令：

- **交辦**：送出才會跑，預設用 Sonnet。
- **每天一次的整理**：7:24 一次做完晨間簡報、員工閒聊和工作清單，預設用 Haiku。伺服器沒開就等開了再補做（18:00 前）。沒跑成功就改用不扣 token 的簡易版晨報。

第一次使用要先登入：在終端機執行 `claude`，輸入 `/login`。模型可在 config.json 用 `claudeModel`（交辦）和 `claudeDailyModel`（每日整理）更換。資料都在 `~/.claude/agent-studio/life.json`。

## 運作方式

1. `hook.js`：註冊在 `~/.claude/settings.json` 的 hooks（SessionStart、UserPromptSubmit、PreToolUse、PostToolUse、Notification、Stop、SubagentStop、SessionEnd）。每個事件把狀態寫到 `~/.claude/agent-studio/sessions/<session_id>.json`。Claude 的任務清單（update_plan／TodoWrite）會被讀出來當成進度條。
2. `server.js`：只聽 `127.0.0.1:7777`，提供網頁、`/api/state`、`/api/usage`、`/api/news`、`/api/chat`。工作狀態只存在這台電腦；新聞會連到上面幾個新聞來源，聊天和 AI 摘要只有在你設定 Gemini 金鑰後才會連到 Google。超過 24 小時沒動的工作階段會自動清掉。
3. `statusline.js`：Claude Code 的狀態列指令，把用量存到 `~/.claude/agent-studio/usage.json`，並在終端機底部顯示一行用量。
4. `public/office.html`（介面）和 `public/office.js`（3D 場景與角色）：每 0.7 秒抓一次狀態，切換動畫。模型全部用程式產生，沒有外部模型檔；3D 引擎是 Three.js 0.188（MIT，打包在 `public/vendor/`，離線可用）。舊版頁面是 `public/index.html`。超過 3 分鐘沒新動作會提示「可能在跑長指令、想很久，或在等額度恢復」。

## 移除

把 `~/.claude/settings.json` 裡指向 `agent-studio/hook.js` 的 hooks 和 `statusLine` 刪掉即可。安裝前的設定備份在 `~/.claude/settings.json.bak-agent-studio`。

## 之後可以加

- 手機小組件：需要一個公開的中繼站（例如 ntfy.sh）把狀態送到手機，iPhone 小組件約 5～15 分鐘更新一次，無法播連續動畫。

## 雲端版

手機在外面也能用的版本在 [cloud/](cloud/README.md)，用密碼登入。`config.json` 沒有 `cloud` 設定時，電腦不會連到任何雲端。

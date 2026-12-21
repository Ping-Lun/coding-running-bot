# Agent Studio：機器人工作室

丟任務給 Claude Code 時，用一隻小機器人的動畫即時顯示 Claude 正在做什麼：想事情、讀檔、寫程式、跑指令、搜尋、上網、規劃步驟、派小幫手、等你確認、發布、完成。

## 怎麼看

什麼都不用做：在 Claude Code 送出任務時，伺服器會自動啟動，畫面也會自動跳出來（Edge 的獨立小視窗）。畫面已經開著就不會再開一個。

- 也可以自己打開 <http://localhost:7777>。
- 想改成用預設瀏覽器的分頁開，或關掉自動開啟，建立 `~/.claude/agent-studio/config.json`：

  ```json
  { "autoOpen": true, "openWith": "browser" }
  ```

  `openWith` 可以是 `"app"`（Edge 小視窗，預設）或 `"browser"`；`autoOpen` 設成 `false` 就不會自動開。
- 想手動啟動：`node server.js`
- 想看所有動畫輪播一遍：<http://localhost:7777/?demo>
- 同時開好幾個 Claude 工作階段時，上方會出現分頁可以切換。

## 運作方式

1. `hook.js`：註冊在 `~/.claude/settings.json` 的 hooks（SessionStart、UserPromptSubmit、PreToolUse、PostToolUse、Notification、Stop、SubagentStop、SessionEnd）。每個事件把狀態寫到 `~/.claude/agent-studio/sessions/<session_id>.json`。Claude 的任務清單（update_plan／TodoWrite）會被讀出來當成進度條。
2. `server.js`：只聽 `127.0.0.1:7777`，提供網頁和 `/api/state`。資料不會離開這台電腦。超過 24 小時沒動的工作階段會自動清掉。
3. `public/index.html`：每 0.7 秒抓一次狀態，切換機器人動畫。超過 3 分鐘沒新動作會提示「可能在跑長指令、想很久，或在等額度恢復」。

## 移除

把 `~/.claude/settings.json` 裡指向 `agent-studio/hook.js` 的 hooks 刪掉即可。安裝前的設定備份在 `~/.claude/settings.json.bak-agent-studio`。

## 之後可以加

- 手機小組件：需要一個公開的中繼站（例如 ntfy.sh）把狀態送到手機，iPhone 小組件約 5～15 分鐘更新一次，無法播連續動畫。

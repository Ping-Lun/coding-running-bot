# ai_agent

各種 AI agent 小專案的集合。

| 資料夾 | 內容 |
|---|---|
| `agent-studio/` | Agent Studio 網頁與 Claude Code 的 hook、狀態列（全域設定直接指向這裡，請勿搬動） |
| `tw-paper-agent/` | 台股模擬交易 agent：broker、儀表板、手機版 |
| `tw-stock-app/` | 台股持股助理網站：持股燈號、截圖匯入、主力股 Top 5、新聞、搜尋、AI 對話（本機 + Tailscale） |
| `gemini-chat/` | LangChain + Gemini 多模態聊天程式（Chainlit 網頁版 `app.py`、指令列版 `chat.py`） |
| `mini-tools/` | 零散的小網頁工具（番茄鐘等） |
| `.agents/skills/` | 安裝的 skills 本體 |
| `.claude/skills/` | 指向 `.agents/skills` 的捷徑 |
| `.arena/` | arena 比賽紀錄 |

## 執行 gemini-chat

```powershell
cd gemini-chat
pip install -r requirements.txt
chainlit run app.py   # 網頁版
python chat.py        # 指令列版
```

`.env` 放在 `gemini-chat/` 裡，需要設定 `GEMINI_API_KEY`。

"""Claude：讀截圖、新聞摘要、對話。燈號與分數不經過這裡。"""
import base64
import datetime as dt
import json
import logging

from . import holdings, ingest
from .config import Settings
from .sources import quotes

log = logging.getLogger(__name__)

VISION_MODEL = "claude-sonnet-5-5"
SUMMARY_MODEL = "claude-haiku-5-5"
# 每百萬 token 美元單價（input, output）。2026-12-22 依 Claude API 官方定價表填入。
PRICES = {"claude-sonnet-5-5": (2.00, 10.00), "claude-haiku-5-5": (0.10, 0.50)}
# 安裝的 SDK 版本可能較舊，新參數一律用 extra_body 傳，任何版本都能送。
_FALLBACK = dict(extra_headers={"anthropic-beta": "server-side-fallback-2026-07-01"})


class AIUnavailable(Exception):
    pass


def _client(settings: Settings):
    import anthropic
    return anthropic.Anthropic(api_key=settings.anthropic_api_key)


def month_spend(conn) -> float:
    start = dt.date.today().replace(day=1).isoformat()
    return conn.execute("select coalesce(sum(usd),0) from ai_usage where ts >= ?", (start,)).fetchone()[0]


_gemini_clients: dict = {}
GEMINI_FALLBACK = "gemini-flash-lite-latest"


def _gemini_client(settings: Settings):
    # 要保留參考：genai.Client 被回收時會關掉連線，導致「client has been closed」
    from google import genai
    key = settings.gemini_api_key
    if key not in _gemini_clients:
        from google.genai import types
        # 每次最多等 25 秒、不自動重試：Google 太忙時快點告訴使用者，而不是卡好幾分鐘
        _gemini_clients[key] = genai.Client(api_key=key, http_options=types.HttpOptions(
            timeout=25_000, retry_options=types.HttpRetryOptions(attempts=1)))
    return _gemini_clients[key]


def _use_gemini(settings) -> bool:
    # 有 Gemini 金鑰就優先用 Gemini（免費額度）；否則用 Claude
    return bool(getattr(settings, "gemini_api_key", None))


def _check(conn, settings):
    if not _use_gemini(settings) and not settings.anthropic_api_key:
        raise AIUnavailable("尚未設定 AI 金鑰（.env 的 GEMINI_API_KEY 或 ANTHROPIC_API_KEY），AI 功能暫停。")
    if month_spend(conn) >= settings.ai_monthly_budget_usd:
        raise AIUnavailable(f"本月 AI 用量已達上限 US${settings.ai_monthly_budget_usd:g}，AI 功能暫停到下個月。")


def _strip_schema(x):
    # Gemini 的 response_schema 不接受 additionalProperties
    if isinstance(x, dict):
        return {k: _strip_schema(v) for k, v in x.items() if k != "additionalProperties"}
    if isinstance(x, list):
        return [_strip_schema(v) for v in x]
    return x


def _busy(msg: str) -> bool:
    m = msg.lower()
    return any(k in msg for k in ("503", "504", "UNAVAILABLE", "DEADLINE_EXCEEDED")) or "timed out" in m or "timeout" in m


def _call_gemini(conn, settings, kw):
    from google.genai import types
    contents = []
    for m in kw["messages"]:
        blocks = m["content"] if isinstance(m["content"], list) else [{"type": "text", "text": m["content"]}]
        parts = [types.Part.from_bytes(data=base64.b64decode(b["source"]["data"]), mime_type=b["source"]["media_type"])
                 if b["type"] == "image" else types.Part.from_text(text=b["text"]) for b in blocks]
        contents.append(types.Content(role="model" if m["role"] == "assistant" else "user", parts=parts))
    # Gemini 會先「思考」再作答，思考也算輸出 token，上限太低會把答案截斷
    cfg = dict(max_output_tokens=max(kw.get("max_tokens", 4000), 8000))
    if kw.get("system"):
        cfg["system_instruction"] = kw["system"]
    fmt = (kw.get("output_config") or {}).get("format")
    if fmt:
        cfg.update(response_mime_type="application/json", response_schema=_strip_schema(fmt["schema"]))
    model = settings.gemini_model
    client = _gemini_client(settings)
    config = types.GenerateContentConfig(**cfg)
    try:
        try:
            r = client.models.generate_content(model=model, contents=contents, config=config)
        except Exception as e:
            if not _busy(str(e)):
                raise
            model = GEMINI_FALLBACK  # 主模型太忙時改用輕量版再試一次
            r = client.models.generate_content(model=model, contents=contents, config=config)
    except Exception as e:
        msg = str(e)
        if _busy(msg):
            raise AIUnavailable("Gemini 目前使用人數太多，請過幾分鐘再試。") from e
        if "429" in msg or "RESOURCE_EXHAUSTED" in msg:
            raise AIUnavailable("Gemini 免費額度暫時用完了，請過一段時間（通常隔天）再試。") from e
        if "API_KEY_INVALID" in msg or "API key not valid" in msg:
            raise AIUnavailable("Gemini 金鑰無效，請到 Google AI Studio 重新產生並更新 .env 的 GEMINI_API_KEY。") from e
        raise
    u = r.usage_metadata
    conn.execute("insert into ai_usage values(?,?,?,?,?)",
                 (dt.datetime.now().isoformat(timespec="seconds"), model, getattr(u, "prompt_token_count", 0) or 0,
                  getattr(u, "candidates_token_count", 0) or 0, 0.0))  # 免費額度，不計費
    conn.commit()
    return r.text or ""


def _call(conn, settings, **kw):
    _check(conn, settings)
    if _use_gemini(settings):
        return _call_gemini(conn, settings, kw)
    model = kw["model"]
    extra = {}
    if model == VISION_MODEL:
        kw.update(_FALLBACK)
        extra["fallbacks"] = "default"
    if "output_config" in kw:
        extra["output_config"] = kw.pop("output_config")
    if extra:
        kw["extra_body"] = extra
    try:
        r = _client(settings).messages.create(**kw)
    except Exception as e:
        if "credit balance is too low" in str(e):
            raise AIUnavailable("Claude API 額度不足：請到 Claude Console 的 Billing 頁面儲值（最低 US$5）後再試。") from e
        raise
    pin, pout = PRICES.get(model, (2.0, 10.0))
    usd = r.usage.input_tokens * pin / 1e6 + r.usage.output_tokens * pout / 1e6
    conn.execute("insert into ai_usage values(?,?,?,?,?)",
                 (dt.datetime.now().isoformat(timespec="seconds"), model, r.usage.input_tokens, r.usage.output_tokens, usd))
    conn.commit()
    if r.stop_reason == "refusal":
        raise AIUnavailable("AI 拒絕回答這個請求。")
    return "".join(b.text for b in r.content if getattr(b, "type", "") == "text")


SCREENSHOT_SCHEMA = {
    "type": "object",
    "properties": {
        "is_holdings": {"type": "boolean"},
        "rows": {"type": "array", "items": {
            "type": "object",
            "properties": {"code": {"type": "string"}, "name": {"type": "string"},
                           "shares": {"type": "integer"}, "cost": {"type": "number"}},
            "required": ["code", "name", "shares", "cost"], "additionalProperties": False}},
    },
    "required": ["is_holdings", "rows"], "additionalProperties": False,
}

SCREENSHOT_PROMPT = """這是台灣企銀「e點成金」App 的畫面截圖。如果是「庫存」或「庫存損益」畫面，請把每一檔持股讀出來：
- code：股票代號（4 到 6 碼，ETF 可能是 00 開頭或帶英文字母）
- name：股票名稱
- shares：庫存股數（整數；畫面若以「張」表示，1 張 = 1000 股）
- cost：成本均價（每股，元）；畫面只有總成本時，用總成本 ÷ 股數
看不清楚的欄位用最合理的讀法，不要編造畫面上沒有的股票。
如果這不是庫存畫面，is_holdings 填 false、rows 填空陣列。"""


def parse_screenshot(conn, settings, image_bytes: bytes, media_type: str) -> list[dict]:
    text = _call(conn, settings, model=VISION_MODEL, max_tokens=4000,
                 output_config={"format": {"type": "json_schema", "schema": SCREENSHOT_SCHEMA}},
                 messages=[{"role": "user", "content": [
                     {"type": "image", "source": {"type": "base64", "media_type": media_type,
                                                  "data": base64.b64encode(image_bytes).decode()}},
                     {"type": "text", "text": SCREENSHOT_PROMPT}]}])
    try:
        data = json.loads(text)
    except json.JSONDecodeError:
        log.warning("截圖辨識回傳不是 JSON：%s", text[:200])
        return []
    if not data.get("is_holdings"):
        return []
    known = ingest.all_codes(conn)
    return [{"code": str(r["code"]).strip(), "name": r["name"], "shares": int(r["shares"]), "cost": float(r["cost"]),
             "uncertain": str(r["code"]).strip() not in known} for r in data.get("rows", [])]


def summarize_news(conn, settings, titles: list[str]) -> str:
    return _call(conn, settings, model=SUMMARY_MODEL, max_tokens=1000,
                 system="你是台股新聞編輯。用繁體中文寫 3 到 5 行重點，每行一句，只根據提供的標題，不加入標題以外的資訊，不給投資建議。",
                 messages=[{"role": "user", "content": "今天的台股新聞標題：\n" + "\n".join(f"- {t}" for t in titles)}]).strip()


def _context(conn, quote_fn) -> str:
    s = holdings.summary(conn, quote_fn=quote_fn)
    lines = [f"資料日期：{s['as_of']}", f"整體帳面損益：{s['pnl']:+,} 元（{s['pnl_pct']:+.1%}），未計交易成本", "持股："]
    for r in s["rows"]:
        if r["price"] is None:
            lines.append(f"- {r['code']} {r['name']}：查無行情")
            continue
        lines.append(f"- {r['code']} {r['name']}：{r['shares']} 股，成本 {r['cost']:g}，現價 {r['price']:g}（{r['price_source']}），"
                     f"損益 {r['pnl']:+,} 元（{r['pnl_pct']:+.1%}），燈號「{r['signal'].label}」：{'；'.join(r['signal'].reasons)}")
    top = conn.execute("select code, payload from top5 where kind='pick' and date=(select max(date) from top5) order by rank").fetchall()
    if top:
        lines.append("今日規則選出的主力股 Top 5：")
        for t in top:
            p = json.loads(t["payload"])
            lines.append(f"- {p['code']} {p['name']} 總分 {p['total']}：{'；'.join(p['reasons'])}"
                         + (f"（警示：{'、'.join(p['conflicts'])}）" if p["conflicts"] else ""))
    news = [r[0] for r in conn.execute("select title from news order by published desc limit 20")]
    if news:
        lines.append("近期新聞標題：" + "；".join(news))
    return "\n".join(lines)


CHAT_RULES = """你是使用者的台股持股助理，用繁體中文回答。
規則：只根據下面提供的數據回答，引用具體數字；燈號是程式規則算出的，你負責解釋，不要自己改判；
不保證任何報酬，不叫使用者買或賣，只說明數據顯示什麼、有哪些風險；資料沒有的就說沒有。
回答最後一行固定寫「以上為規則運算結果與數據整理，非投資建議」。"""


def chat(conn, settings, message: str, image: tuple[bytes, str] | None = None, *, quote_fn=quotes.realtime) -> str:
    _check(conn, settings)
    system = CHAT_RULES + "\n\n" + _context(conn, quote_fn)
    hist = [{"role": r["role"], "content": r["content"]}
            for r in reversed(conn.execute("select role, content from chat order by id desc limit 10").fetchall())]
    if hist and hist[0]["role"] == "assistant":
        hist = hist[1:]
    content = [{"type": "text", "text": message}]
    if image:
        content.insert(0, {"type": "image", "source": {"type": "base64", "media_type": image[1],
                                                       "data": base64.b64encode(image[0]).decode()}})
    reply = _call(conn, settings, model=VISION_MODEL, max_tokens=4000, system=system,
                  messages=hist + [{"role": "user", "content": content}])
    now = dt.datetime.now().isoformat(timespec="seconds")
    conn.execute("insert into chat(ts, role, content) values(?,?,?)", (now, "user", message + ("（附圖）" if image else "")))
    conn.execute("insert into chat(ts, role, content) values(?,?,?)", (now, "assistant", reply))
    conn.commit()
    return reply

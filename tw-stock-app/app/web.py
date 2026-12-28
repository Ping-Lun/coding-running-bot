"""FastAPI：登入、五個分頁、持股與截圖匯入、對話。"""
import hashlib
import hmac
import json
import logging
import re
from html import escape
import time
from pathlib import Path

from fastapi import FastAPI, File, Form, Request, UploadFile
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from markupsafe import Markup
from itsdangerous import BadSignature, URLSafeTimedSerializer

from . import ai, config, holdings, ingest, scoring, signals
from .analysis import service as analysis
from .sources import quotes

HERE = Path(__file__).parent
log = logging.getLogger(__name__)
COOKIE = "session"
MAX_AGE = 30 * 86400
LOCK_TRIES, LOCK_SEC = 5, 600


def _fmt_int(v):
    return "—" if v is None else f"{v:+,.0f}"


def _fmt_pct(v):
    return "—" if v is None else f"{v:+.2%}"


def _bullets(text):
    """AI 摘要：「* 」「- 」開頭的行轉成清單，**粗體** 轉 <b>，其餘照原樣（先跳脫 HTML）。"""
    out, items = [], []

    def inline(t):
        return re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", escape(t))

    def flush():
        if items:
            out.append('<ul class="bul">' + "".join(f"<li>{x}</li>" for x in items) + "</ul>")
            items.clear()

    for line in (text or "").splitlines():
        m = re.match(r"\s*[*\-•]\s+(.*)", line)
        if m:
            items.append(inline(m.group(1)))
        elif line.strip():
            flush()
            out.append(f"<p>{inline(line.strip())}</p>")
    flush()
    return Markup("".join(out))


def _tone(v):
    # 台股慣例：漲紅跌綠
    if not v:
        return "flat"
    return "up" if v > 0 else "down"


def sparkline(values, w=320, h=110, pad=6):
    if len(values) < 2:
        return ""
    lo, hi = min(values), max(values)
    span = (hi - lo) or 1
    step = (w - 2 * pad) / (len(values) - 1)
    pts = " ".join(f"{pad + i * step:.1f},{h - pad - (v - lo) / span * (h - 2 * pad):.1f}" for i, v in enumerate(values))
    tone = "up" if values[-1] >= values[0] else "down"
    return (f'<svg class="spark {tone}" viewBox="0 0 {w} {h}" role="img" aria-label="近 {len(values)} 日收盤走勢">'
            f'<polyline points="{pts}" fill="none" stroke-width="2" stroke-linejoin="round"/></svg>')


def create_app(settings: config.Settings, conn, *, quote_fn=quotes.realtime) -> FastAPI:
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    app.mount("/static", StaticFiles(directory=HERE / "static"), name="static")
    tpl = Jinja2Templates(directory=HERE / "templates")
    tpl.env.filters.update(int_signed=_fmt_int, pct=_fmt_pct, tone=_tone, bullets=_bullets)
    tpl.env.globals.update(DISCLAIMER=config.DISCLAIMER)
    signer = URLSafeTimedSerializer(settings.secret_key, salt="login")
    fails: dict[str, list] = {}

    def pw_tag():
        # 改密碼後舊的登入 cookie 立即失效
        return hashlib.sha256(settings.app_password.encode()).hexdigest()[:16]

    def authed(req: Request) -> bool:
        try:
            return signer.loads(req.cookies.get(COOKIE, ""), max_age=MAX_AGE) == pw_tag()
        except BadSignature:
            return False

    @app.middleware("http")
    async def guard(req: Request, call_next):
        p = req.url.path
        if p.startswith("/static") or p in ("/login", "/favicon.ico") or authed(req):
            return await call_next(req)
        return RedirectResponse("/login", status_code=303)

    def page(req, name, tab, **ctx):
        latest = ingest.latest_date(conn)
        return tpl.TemplateResponse(req, name, {"tab": tab, "as_of": latest.isoformat() if latest else None, **ctx})

    # ---------- 登入 ----------
    @app.get("/favicon.ico", include_in_schema=False)
    def favicon():
        return FileResponse(HERE / "static" / "icon.ico", media_type="image/x-icon")

    @app.get("/login", response_class=HTMLResponse)
    def login_form(req: Request):
        return tpl.TemplateResponse(req, "login.html", {"error": None})

    @app.post("/login")
    def login(req: Request, password: str = Form("")):
        ip = req.client.host if req.client else "?"
        count, until = fails.get(ip, [0, 0])
        if until > time.time():
            return tpl.TemplateResponse(req, "login.html", {"error": "嘗試太多次，請 10 分鐘後稍後再試。"})
        if settings.app_password and hmac.compare_digest(password.encode(), settings.app_password.encode()):
            fails.pop(ip, None)
            r = RedirectResponse("/", status_code=303)
            r.set_cookie(COOKIE, signer.dumps(pw_tag()), max_age=MAX_AGE, httponly=True, samesite="lax")
            return r
        count += 1
        fails[ip] = [0, time.time() + LOCK_SEC] if count >= LOCK_TRIES else [count, 0]
        msg = "嘗試太多次，請 10 分鐘後稍後再試。" if count >= LOCK_TRIES else "密碼錯誤。"
        if not settings.app_password:
            msg = "尚未設定登入密碼（.env 的 APP_PASSWORD）。"
        return tpl.TemplateResponse(req, "login.html", {"error": msg})

    @app.post("/logout")
    def logout():
        r = RedirectResponse("/login", status_code=303)
        r.delete_cookie(COOKIE)
        return r

    # ---------- 持股 ----------
    @app.get("/", response_class=HTMLResponse)
    def home(req: Request):
        return page(req, "holdings.html", "holdings", s=holdings.summary(conn, quote_fn=quote_fn),
                    ai_error=req.query_params.get("err"))

    @app.post("/holdings")
    def save_holding(code: str = Form(...), shares: int = Form(...), cost: float = Form(...), stop: str = Form("")):
        holdings.upsert(conn, code.strip(), shares, cost, float(stop) if stop.strip() else None)
        return RedirectResponse("/", status_code=303)

    @app.post("/holdings/{code}/delete")
    def delete_holding(code: str):
        holdings.delete(conn, code)
        return RedirectResponse("/", status_code=303)

    @app.post("/holdings/import/preview", response_class=HTMLResponse)
    async def import_preview(req: Request, image: UploadFile = File(...)):
        data = await image.read()
        try:
            rows = ai.parse_screenshot(conn, settings, data, image.content_type or "image/png")
            err = None if rows else "看不出這是庫存畫面，或沒有讀到任何持股。請換一張 e點成金「庫存」頁的截圖。"
        except ai.AIUnavailable as e:
            rows, err = [], str(e)
        except Exception:
            log.exception("截圖辨識失敗")
            rows, err = [], "辨識失敗：AI 服務暫時無法使用，或圖片格式不支援（請用 PNG／JPG、5 MB 以內）。請稍後再試。"
        return page(req, "import.html", "holdings", rows=rows, error=err)

    @app.post("/holdings/import/confirm")
    async def import_confirm(req: Request):
        form = await req.form()
        cols = [form.getlist(k) for k in ("code", "name", "shares", "cost")]
        rows = []
        for code, name, sh, cost in zip(*cols):
            if code.strip() and sh.strip() and cost.strip():
                rows.append({"code": code.strip(), "name": name.strip(), "shares": int(float(sh)), "cost": float(cost)})
        (holdings.replace_all if form.get("mode") == "replace" else holdings.merge)(conn, rows)
        return RedirectResponse("/", status_code=303)

    # ---------- 推薦 ----------
    @app.get("/top5", response_class=HTMLResponse)
    def top5(req: Request):
        d = conn.execute("select max(date) from top5").fetchone()[0]
        picks, risks = [], []
        if d:
            for r in conn.execute("select kind, payload from top5 where date=? order by rank", (d,)):
                (picks if r["kind"] == "pick" else risks).append(json.loads(r["payload"]))
        return page(req, "top5.html", "top5", date=d, picks=picks, risks=risks,
                    days=ingest.trading_days_count(conn), need=config.MIN_HISTORY_DAYS)

    # ---------- 分析 ----------
    price_cache = analysis.PriceCache()

    @app.get("/analysis", response_class=HTMLResponse)
    def analysis_page(req: Request, codes: str = "", pick: str = "", fast: int = 20, slow: int = 50, disc: float = 1.0):
        q = req.query_params
        weights = analysis.parse_weights(q)
        res = analysis.analyze(conn, codes, weights, price_cache)
        sym = analysis.resolve(pick) if pick.strip() else None
        if sym is None and res["ranked"]:
            sym = next(s for s in res["symbols"] if s.code == res["ranked"][0]["ticker"])
        disc = max(0.1, min(1.0, disc))
        bt = analysis.backtest(price_cache, sym, fast, slow, disc) if sym else None
        return page(req, "analysis.html", "analysis", codes=codes, res=res, bt=bt, pick=sym.code if sym else "")

    # ---------- 新聞 ----------
    @app.get("/news", response_class=HTMLResponse)
    def news_page(req: Request):
        summary = conn.execute("select date, text from news_summary order by date desc limit 1").fetchone()
        items = conn.execute("select * from news order by published desc limit 60").fetchall()
        return page(req, "news.html", "news", summary=summary, items=items)

    # ---------- 搜尋 ----------
    @app.get("/search", response_class=HTMLResponse)
    def search(req: Request, q: str = ""):
        q = q.strip()
        hits = []
        if q:
            for code, v in sorted(ingest.all_codes(conn).items()):
                if code.startswith(q) or q in v["name"]:
                    hits.append({"code": code, **v})
                    if len(hits) >= 20:
                        break
        return page(req, "search.html", "search", q=q, hits=hits)

    @app.get("/stock/{code}", response_class=HTMLResponse)
    def stock(req: Request, code: str):
        info = ingest.all_codes(conn).get(code)
        recs = ingest.history(conn, code, 70)
        if not info or not recs:
            return page(req, "stock.html", "search", code=code, info=None)
        f = scoring.features(recs[-25:])
        held = conn.execute("select * from holdings where code=?", (code,)).fetchone()
        sig = signals.evaluate(recs[-25:], held["cost"] if held else recs[-1].close, held["stop"] if held else None)
        return page(req, "stock.html", "search", code=code, info=info, last=recs[-1], prev=recs[-2] if len(recs) > 1 else None,
                    chart=sparkline([r.close for r in recs]), recent=list(reversed(recs[-10:])), f=f,
                    conflicts=scoring.conflicts(f) if f else [], sig=sig, held=held)

    # ---------- 對話 ----------
    @app.get("/chat", response_class=HTMLResponse)
    def chat_page(req: Request):
        hist = conn.execute("select role, content from chat order by id desc limit 30").fetchall()
        return page(req, "chat.html", "chat", hist=list(reversed(hist)))

    @app.post("/chat")
    async def chat(message: str = Form(""), image: UploadFile | None = File(None)):
        img = None
        if image is not None and image.filename:
            img = (await image.read(), image.content_type or "image/png")
        if not message.strip() and not img:
            return JSONResponse({"reply": "請輸入問題或附上圖片。"})
        try:
            reply = ai.chat(conn, settings, message.strip() or "請分析這張圖片", img, quote_fn=quote_fn)
        except ai.AIUnavailable as e:
            reply = str(e)
        except Exception:
            reply = "AI 暫時無法回應，請稍後再試。"
        return JSONResponse({"reply": reply})

    return app

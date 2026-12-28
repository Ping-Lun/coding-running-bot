"""台股代號／中文名稱解析：把「2330」「台積」「台積電」轉成 yfinance 代號（.TW 上市／.TWO 上櫃）。

對照表來自 twstock 套件內建的證交所／櫃買中心清單（離線）。
對照表裡找不到的代號，交給 data.fetch_history 依序試 .TW、.TWO。
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from functools import lru_cache

DEFAULT_CODES = ["2330", "2317", "2454", "2308", "2881"]

# twstock 不可用時的最小備援表（只含預設股票）
_FALLBACK = {
    "2330": ("台積電", "上市", "股票"),
    "2317": ("鴻海", "上市", "股票"),
    "2454": ("聯發科", "上市", "股票"),
    "2308": ("台達電", "上市", "股票"),
    "2881": ("富邦金", "上市", "股票"),
}

_ALLOWED_TYPES = {"股票", "ETF", "ETN", "特別股", "創新板", "臺灣存託憑證(TDR)",
                  "受益證券-不動產投資信託"}


@dataclass(frozen=True)
class TwSymbol:
    code: str          # 2330
    name: str          # 台積電；查不到時為代號本身
    market: str        # 上市／上櫃／未知
    kind: str          # 股票／ETF／…／未知

    @property
    def is_etf(self) -> bool:
        return self.kind in ("ETF", "ETN") or self.code.startswith("00")

    @property
    def yf_candidates(self) -> list[str]:
        if self.market.startswith("上市"):
            return [f"{self.code}.TW"]
        if self.market == "上櫃":
            return [f"{self.code}.TWO"]
        return [f"{self.code}.TW", f"{self.code}.TWO"]

    @property
    def label(self) -> str:
        return f"{self.code} {self.name}" if self.name != self.code else self.code


@lru_cache(maxsize=1)
def load_table() -> dict[str, tuple[str, str, str]]:
    """code → (name, market, kind)"""
    try:
        import twstock

        table = {}
        for code, info in twstock.codes.items():
            if info.type in _ALLOWED_TYPES:
                table[code] = (info.name, info.market, info.type)
        return table or dict(_FALLBACK)
    except Exception:
        return dict(_FALLBACK)


def resolve(query: str, table: dict | None = None) -> TwSymbol | None:
    """解析使用者輸入；無法辨識時回傳 None。"""
    table = load_table() if table is None else table
    q = (query or "").strip().upper()
    q = re.sub(r"\.(TW|TWO)$", "", q)
    if not q:
        return None
    if q in table:
        name, market, kind = table[q]
        return TwSymbol(q, name, market, kind)
    if re.fullmatch(r"\d{4,6}[A-Z]?", q):
        # 合法格式但不在清單（例如新上市）→ 交給 yfinance 試 .TW/.TWO
        return TwSymbol(q, q, "未知", "未知")
    # 中文名稱：完全相符 > 開頭相符 > 包含；同等級時股票優先、代號較短優先
    norm = q.replace("臺", "台")
    best = None
    for code, (name, market, kind) in table.items():
        n = name.upper().replace("臺", "台")
        if n == norm:
            rank = 0
        elif n.startswith(norm):
            rank = 1
        elif norm in n:
            rank = 2
        else:
            continue
        key = (rank, kind != "股票", len(code), code)
        if best is None or key < best[0]:
            best = (key, TwSymbol(code, name, market, kind))
    return best[1] if best else None


def parse_inputs(text: str, table: dict | None = None) -> tuple[list[TwSymbol], list[str]]:
    """以逗號、頓號、空白分隔；回傳（解析成功清單, 無法辨識的字串）。"""
    ok, bad, seen = [], [], set()
    for part in re.split(r"[,，、\s]+", text or ""):
        if not part.strip():
            continue
        sym = resolve(part, table)
        if sym is None:
            bad.append(part.strip())
        elif sym.code not in seen:
            seen.add(sym.code)
            ok.append(sym)
    return ok, bad

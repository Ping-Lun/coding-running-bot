"""證交所（上市）全市場資料。日期參數為 datetime.date；回 None 表示尚未公布或休市。"""
import requests  # noqa: F401  (測試以 monkeypatch 取代 requests.get)

from .common import num, H


def _get(url):
    return requests.get(url, headers=H, timeout=30).json()


def daily(d):
    """https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?date=YYYYMMDD&type=ALLBUT0999&response=json"""
    j = _get(f"https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?date={d:%Y%m%d}&type=ALLBUT0999&response=json")
    t = next((t for t in j.get("tables", []) if "每日收盤行情" in (t.get("title") or "")), None)
    if not t or not t.get("data"):
        return None
    out = {}
    for r in t["data"]:
        out[r[0].strip()] = {"name": r[1].strip(), "volume": num(r[2]), "value": num(r[4]), "open": num(r[5]),
                             "high": num(r[6]), "low": num(r[7]), "close": num(r[8])}
    return out


def institutional(d):
    """https://www.twse.com.tw/rwd/zh/fund/T86?date=YYYYMMDD&selectType=ALLBUT0999&response=json（單位：股）"""
    j = _get(f"https://www.twse.com.tw/rwd/zh/fund/T86?date={d:%Y%m%d}&selectType=ALLBUT0999&response=json")
    if j.get("stat") != "OK" or not j.get("data"):
        return None
    return {r[0].strip(): {"foreign_net": num(r[4]), "trust_net": num(r[10]), "dealer_net": num(r[11])}
            for r in j["data"]}


def margin(d):
    """https://www.twse.com.tw/rwd/zh/marginTrading/MI_MARGN?date=YYYYMMDD&selectType=ALL&response=json（單位：張）"""
    j = _get(f"https://www.twse.com.tw/rwd/zh/marginTrading/MI_MARGN?date={d:%Y%m%d}&selectType=ALL&response=json")
    t = next((t for t in j.get("tables", []) if "融資融券彙總" in (t.get("title") or "")), None)
    if j.get("stat") != "OK" or not t or not t.get("data"):
        return None
    return {r[0].strip(): {"margin_bal": num(r[6]), "short_bal": num(r[12])} for r in t["data"]}


def excluded(d):
    """處置股：https://www.twse.com.tw/rwd/zh/announcement/punish?response=json"""
    try:
        j = _get("https://www.twse.com.tw/rwd/zh/announcement/punish?response=json")
        return {str(r[2]).strip() for r in j.get("data", [])}
    except Exception:
        return set()

"""櫃買中心（上櫃）全市場資料，回傳格式同 twse。"""
import requests  # noqa: F401

from .common import num, H


def _get(url):
    return requests.get(url, headers=H, timeout=30).json()


def _table(j):
    ts = j.get("tables") or []
    return ts[0].get("data") if ts else None


def daily(d):
    """https://www.tpex.org.tw/www/zh-tw/afterTrading/dailyQuotes?date=YYYY/MM/DD&id=&response=json"""
    rows = _table(_get(f"https://www.tpex.org.tw/www/zh-tw/afterTrading/dailyQuotes?date={d:%Y/%m/%d}&id=&response=json"))
    if not rows:
        return None
    return {r[0].strip(): {"name": r[1].strip(), "close": num(r[2]), "open": num(r[4]), "high": num(r[5]),
                           "low": num(r[6]), "volume": num(r[8]), "value": num(r[9])} for r in rows}


def institutional(d):
    """https://www.tpex.org.tw/www/zh-tw/insti/dailyTrade?type=Daily&sect=EW&date=YYYY/MM/DD&id=&response=json"""
    rows = _table(_get(f"https://www.tpex.org.tw/www/zh-tw/insti/dailyTrade?type=Daily&sect=EW&date={d:%Y/%m/%d}&id=&response=json"))
    if not rows:
        return None
    return {r[0].strip(): {"foreign_net": num(r[4]), "trust_net": num(r[13]), "dealer_net": num(r[22])} for r in rows}


def margin(d):
    """https://www.tpex.org.tw/www/zh-tw/margin/balance?date=YYYY/MM/DD&id=&response=json（單位：張）"""
    rows = _table(_get(f"https://www.tpex.org.tw/www/zh-tw/margin/balance?date={d:%Y/%m/%d}&id=&response=json"))
    if not rows:
        return None
    return {r[0].strip(): {"margin_bal": num(r[6]), "short_bal": num(r[14])} for r in rows}


def excluded(d):
    """處置股：https://www.tpex.org.tw/www/zh-tw/bulletin/disposal?response=json"""
    try:
        return {str(r[2]).strip() for r in (_table(_get("https://www.tpex.org.tw/www/zh-tw/bulletin/disposal?response=json")) or [])}
    except Exception:
        return set()

"""休市日：https://www.twse.com.tw/rwd/zh/holidaySchedule/holidaySchedule?date=YYYY0101&response=json"""
import datetime as dt

import requests

from .common import H

_cache: dict[int, set] = {}


def _holidays(year):
    if year not in _cache:
        try:
            j = requests.get(f"https://www.twse.com.tw/rwd/zh/holidaySchedule/holidaySchedule?date={year}0101&response=json",
                             headers=H, timeout=30).json()
            # 名稱含「交易」的是開始／最後交易日（有開市），其餘是休市
            _cache[year] = {r[0] for r in j.get("data", []) if "交易" not in r[1]}
        except Exception:
            return set()  # 抓不到就不快取，下次再試；平日一律當交易日
    return _cache[year]


def is_trading_day(d: dt.date) -> bool:
    if d.weekday() >= 5:
        return False
    return d.isoformat() not in _holidays(d.year)

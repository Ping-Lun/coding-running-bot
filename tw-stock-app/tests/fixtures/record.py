"""一次性：錄下證交所／櫃買的真實回應當測試 fixture。用法：python tests/fixtures/record.py 20261222"""
import json
import sys
import time
from pathlib import Path

import requests

H = {"User-Agent": "Mozilla/5.0"}
OUT = Path(__file__).parent


def urls(d):
    roc = f"{int(d[:4]) - 1911}/{d[4:6]}/{d[6:]}"
    slash = f"{d[:4]}/{d[4:6]}/{d[6:]}"
    return {
        "twse_daily": f"https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?date={d}&type=ALLBUT0999&response=json",
        "twse_inst": f"https://www.twse.com.tw/rwd/zh/fund/T86?date={d}&selectType=ALLBUT0999&response=json",
        "twse_margin": f"https://www.twse.com.tw/rwd/zh/marginTrading/MI_MARGN?date={d}&selectType=ALL&response=json",
        "twse_excluded": f"https://www.twse.com.tw/rwd/zh/announcement/punish?response=json",
        "tpex_daily": f"https://www.tpex.org.tw/www/zh-tw/afterTrading/dailyQuotes?date={slash}&id=&response=json",
        "tpex_inst": f"https://www.tpex.org.tw/www/zh-tw/insti/dailyTrade?type=Daily&sect=EW&date={slash}&id=&response=json",
        "tpex_margin": f"https://www.tpex.org.tw/www/zh-tw/margin/balance?date={slash}&id=&response=json",
        "tpex_excluded": f"https://www.tpex.org.tw/www/zh-tw/bulletin/disposal?response=json",
        "holidays": "https://www.twse.com.tw/rwd/zh/holidaySchedule/holidaySchedule?response=json",
    }


if __name__ == "__main__":
    d = sys.argv[1]
    only = sys.argv[2:] or None
    for name, url in urls(d).items():
        if only and name not in only:
            continue
        try:
            r = requests.get(url, headers=H, timeout=30)
            data = r.json()
            (OUT / f"{name}.json").write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
            print(name, "OK", str(data)[:150])
        except Exception as e:
            print(name, "FAIL", r.status_code if 'r' in dir() else '', e)
        time.sleep(3)

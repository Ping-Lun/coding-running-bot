"""盤中即時價：https://mis.twse.com.tw/stock/api/getStockInfo.jsp"""
import requests

from .common import num, H


def realtime(codes, markets):
    out = {}
    codes = list(codes)
    for i in range(0, len(codes), 40):
        ex = "|".join(f"{markets.get(c, 'tse')}_{c}.tw" for c in codes[i:i + 40])
        j = requests.get(f"https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch={ex}&json=1&delay=0",
                         headers=H, timeout=5).json()  # 慢就放棄，改用收盤價，頁面不要卡住
        for m in j.get("msgArray", []):
            last = num(m.get("z")) or num(m.get("pz"))
            out[m["c"]] = {"name": m.get("n"), "last": last, "ref": num(m.get("y")), "time": m.get("t")}
    return out

import re

import requests

H = {"User-Agent": "Mozilla/5.0"}


def num(s):
    """'1,234.5' → 1234.5；'---'、'' 等 → None。"""
    if s is None:
        return None
    s = re.sub(r"<[^>]+>", "", str(s)).replace(",", "").strip()
    try:
        return float(s)
    except ValueError:
        return None


def get_json(url):
    return requests.get(url, headers=H, timeout=30).json()

import datetime as dt
import json
from pathlib import Path

import pytest

from app.sources import twse, tpex, calendar

FX = Path(__file__).parent / "fixtures"
D = dt.date(2026, 12, 22)


class Resp:
    def __init__(self, data):
        self._d = data
        self.status_code = 200

    def json(self):
        return self._d


def serve(monkeypatch, mod, name):
    data = json.loads((FX / f"{name}.json").read_text(encoding="utf-8"))
    monkeypatch.setattr(mod.requests, "get", lambda *a, **k: Resp(data))


def test_twse_daily_parses(monkeypatch):
    serve(monkeypatch, twse, "twse_daily")
    r = twse.daily(D)
    assert r["2330"]["name"] == "台積電"
    assert r["2330"]["close"] == 2145.0
    assert r["2330"]["volume"] > 0


def test_twse_daily_not_ready(monkeypatch):
    serve(monkeypatch, twse, "twse_not_ready")
    assert twse.daily(D) is None


def test_twse_inst_units(monkeypatch):
    serve(monkeypatch, twse, "twse_inst")
    r = twse.institutional(D)["2330"]
    assert r == {"foreign_net": -6569925.0, "trust_net": 343492.0, "dealer_net": 744831.0}


def test_twse_margin_parses(monkeypatch):
    serve(monkeypatch, twse, "twse_margin")
    assert twse.margin(D)["2330"] == {"margin_bal": 27968.0, "short_bal": 24.0}


def test_twse_excluded(monkeypatch):
    serve(monkeypatch, twse, "twse_excluded")
    assert "059664" in twse.excluded(D)


def test_tpex_daily_parses(monkeypatch):
    serve(monkeypatch, tpex, "tpex_daily")
    r = tpex.daily(D)
    assert len(r) > 500
    assert r["5483"]["close"] == 147.5 and r["5483"]["open"] == 150.0


def test_tpex_empty_returns_none(monkeypatch):
    serve(monkeypatch, tpex, "tpex_empty")
    assert tpex.daily(D) is None


def test_tpex_inst_and_margin(monkeypatch):
    serve(monkeypatch, tpex, "tpex_inst")
    i = tpex.institutional(D)["00411A"]
    assert i == {"foreign_net": -421000.0, "trust_net": 0.0, "dealer_net": 3338288.0}
    serve(monkeypatch, tpex, "tpex_margin")
    assert tpex.margin(D)["00411A"] == {"margin_bal": 26156.0, "short_bal": 1.0}


def test_tpex_excluded(monkeypatch):
    serve(monkeypatch, tpex, "tpex_excluded")
    assert "4198" in tpex.excluded(D)


def test_calendar_weekend():
    assert calendar.is_trading_day(dt.date(2026, 12, 26)) is False


def test_calendar_holiday(monkeypatch):
    serve(monkeypatch, calendar, "holidays")
    calendar._cache.clear()
    hol = [r[0] for r in json.loads((FX / "holidays.json").read_text(encoding="utf-8"))["data"]
           if "交易" not in r[1] and dt.date.fromisoformat(r[0]).weekday() < 5]
    assert calendar.is_trading_day(dt.date.fromisoformat(hol[0])) is False
    assert calendar.is_trading_day(D) is True


def test_quotes_realtime(monkeypatch):
    from app.sources import quotes
    seen = {}

    def fake(url, **k):
        seen["url"] = url
        return Resp({"msgArray": [{"c": "2330", "n": "台積電", "z": "-", "pz": "2145.00", "y": "2195.00", "t": "13:30:00"},
                                  {"c": "5483", "n": "中美晶", "z": "147.50", "y": "150.00", "t": "13:30:00"}]})
    monkeypatch.setattr(quotes.requests, "get", fake)
    r = quotes.realtime(["2330", "5483"], {"2330": "tse", "5483": "otc"})
    assert "tse_2330.tw" in seen["url"] and "otc_5483.tw" in seen["url"]
    assert r["2330"]["last"] == 2145.0 and r["5483"]["last"] == 147.5 and r["5483"]["ref"] == 150.0

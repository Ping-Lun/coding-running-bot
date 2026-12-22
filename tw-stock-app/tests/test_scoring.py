import datetime as dt

from app import db, scoring
from tests.factory import make


def test_features_none_when_short_history():
    assert scoring.features(make(20)) is None


def test_vol_mult5():
    f = scoring.features(make(last={"volume": 3000.0}))
    assert f["vol_mult5"] == 3.0


def feats(**over):
    base = make(last=dict(over))
    return scoring.features(base)


def good(i):
    return feats(volume=2000.0 + i * 100, close=103.0, high=103.5, open=100.0, foreign_net=50000.0 + i, trust_net=1000.0)


def test_veto_removes_all_sell_low_volume():
    fs = {f"{1000 + i}": good(i) for i in range(6)}
    fs["9999"] = feats(volume=1200.0, foreign_net=-1.0, trust_net=-1.0, dealer_net=-1.0)
    top, risk = scoring.rank(fs, {})
    assert "9999" not in [r.code for r in top + risk]


def test_risk_watch():
    fs = {f"{1000 + i}": good(i) for i in range(6)}
    fs["8888"] = feats(volume=2500.0, open=105.0, close=101.0, high=106.0, margin_bal=1060.0, foreign_net=999999.0)
    top, risk = scoring.rank(fs, {})
    assert "8888" in [r.code for r in risk]
    assert "8888" not in [r.code for r in top]


def test_weights():
    assert scoring.combine(100, 0, 0) == 40
    assert scoring.combine(0, 100, 0) == 35
    assert scoring.combine(0, 0, 100) == 25


def test_conflict_label():
    f = feats(foreign_net=1000.0, margin_bal=1060.0)
    assert "法人買超但融資暴增" in scoring.conflicts(f)


def test_rank_returns_at_most_five_sorted():
    fs = {f"{1000 + i}": good(i) for i in range(10)}
    top, _ = scoring.rank(fs, {})
    assert len(top) == 5
    assert [r.total for r in top] == sorted([r.total for r in top], reverse=True)
    assert top[0].reasons and top[0].raw["vol_mult5"] > 1


def test_run_for_date_excludes_etf_and_small(tmp_path):
    conn = db.connect(tmp_path / "t.db")
    d0 = dt.date(2026, 11, 1)
    for code, vol in (("0050", 900000.0), ("2330", 900000.0), ("1234", 10.0), ("5555", 900000.0)):
        for i, r in enumerate(make(25, vol=vol, last={"volume": vol * 3, "foreign_net": 9e5, "trust_net": 1.0})):
            ds = (d0 + dt.timedelta(days=i)).isoformat()
            conn.execute("insert into daily_bar values(?,?,?,?,?,?,?,?,?,?)",
                         (ds, code, code, "tse", r.open, r.high, r.low, r.close, r.volume, r.volume * r.close))
            conn.execute("insert into inst values(?,?,?,?,?)", (ds, code, r.foreign_net, r.trust_net, r.dealer_net))
    last = (d0 + dt.timedelta(days=24)).isoformat()
    conn.execute("insert into excluded values(?,?)", (last, "5555"))
    scoring.run_for_date(conn, dt.date.fromisoformat(last))
    codes = [r[0] for r in conn.execute("select code from top5 where date=? and kind='pick'", (last,))]
    assert codes == ["2330"]

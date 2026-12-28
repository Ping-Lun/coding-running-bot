from app.analysis.tw_symbols import DEFAULT_CODES, TwSymbol, load_table, parse_inputs, resolve

TABLE = {
    "2330": ("台積電", "上市", "股票"),
    "2317": ("鴻海", "上市", "股票"),
    "6488": ("環球晶", "上櫃", "股票"),
    "0050": ("元大台灣50", "上市", "ETF"),
    "00878": ("國泰永續高股息", "上市", "ETF"),
    "2881": ("富邦金", "上市", "股票"),
    "2881A": ("富邦特", "上市", "特別股"),
}


def test_resolve_code_listed_and_otc():
    assert resolve("2330", TABLE).yf_candidates == ["2330.TW"]
    assert resolve("6488", TABLE).yf_candidates == ["6488.TWO"]
    assert resolve("2330.TW", TABLE).code == "2330"


def test_resolve_chinese_name_partial():
    assert resolve("台積", TABLE).code == "2330"
    assert resolve("台積電", TABLE).name == "台積電"
    assert resolve("臺積電", TABLE).code == "2330"  # 臺／台 視為相同
    assert resolve("富邦", TABLE).code == "2881"   # 股票優先於特別股


def test_unknown_code_tries_both_markets():
    sym = resolve("9999", TABLE)
    assert sym.market == "未知" and sym.yf_candidates == ["9999.TW", "9999.TWO"]


def test_unknown_name_returns_none():
    assert resolve("不存在的公司", TABLE) is None


def test_etf_detection():
    assert resolve("0050", TABLE).is_etf
    assert not resolve("2330", TABLE).is_etf
    assert TwSymbol("00999", "x", "未知", "未知").is_etf


def test_parse_inputs_mixed_separators_and_dedup():
    ok, bad = parse_inputs("2330, 鴻海、台積 6488　查無此股", TABLE)
    assert [s.code for s in ok] == ["2330", "2317", "6488"]
    assert bad == ["查無此股"]


def test_real_table_has_defaults():
    table = load_table()
    for code in DEFAULT_CODES:
        assert code in table
    assert table["2330"][0] == "台積電"

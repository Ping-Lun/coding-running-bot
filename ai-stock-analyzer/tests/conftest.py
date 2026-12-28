import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


@pytest.fixture
def close_series():
    """測試專用的合成價格（只用於單元測試，不會出現在 App 裡）。"""
    rng = np.random.default_rng(42)
    idx = pd.bdate_range("2025-01-01", periods=300)
    prices = 100 * np.exp(np.cumsum(rng.normal(0.0005, 0.02, len(idx))))
    return pd.Series(prices, index=idx, name="Close")

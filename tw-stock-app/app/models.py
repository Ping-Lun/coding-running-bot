from dataclasses import dataclass, field


@dataclass(frozen=True)
class DayRecord:
    date: str
    open: float
    high: float
    low: float
    close: float
    volume: float
    value: float
    foreign_net: float | None = None
    trust_net: float | None = None
    dealer_net: float | None = None
    margin_bal: float | None = None
    short_bal: float | None = None


@dataclass
class ScoreRow:
    code: str
    name: str
    total: float
    inst_score: float
    vol_score: float
    margin_score: float
    raw: dict = field(default_factory=dict)
    conflicts: list = field(default_factory=list)
    reasons: list = field(default_factory=list)


@dataclass
class Signal:
    level: str   # hold / watch / sell / insufficient
    label: str
    reasons: list = field(default_factory=list)

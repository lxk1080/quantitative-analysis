from __future__ import annotations

from collections.abc import Collection, Mapping
from typing import Any


UNIVERSE_EXCLUSIONS = frozenset({"exclude_st", "exclude_star", "exclude_bj"})


def excluded_security_reason(
    security: Mapping[str, Any], exclusions: Collection[str] = UNIVERSE_EXCLUSIONS
) -> str | None:
    """Return a strategy-universe exclusion reason, independent of provider labels."""
    code = str(security.get("code", ""))
    exchange = str(security.get("exchange", ""))
    if "exclude_st" in exclusions and bool(security.get("is_st")):
        return "已排除 ST 股票"
    # Some provider snapshots mislabel post-reform BSE 920xxx codes as SH.
    # Keep code-range checks as the authoritative fallback: 4/8 are legacy
    # BSE ranges and 920 is the current range.
    if "exclude_bj" in exclusions and (exchange == "BJ" or code.startswith(("4", "8", "920"))):
        return "已排除北交所股票"
    if "exclude_star" in exclusions and code.startswith(("688", "689")):
        return "已排除科创板股票"
    return None

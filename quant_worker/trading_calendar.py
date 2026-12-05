from __future__ import annotations

import json
from datetime import date, datetime
from pathlib import Path
from tempfile import NamedTemporaryFile
from zoneinfo import ZoneInfo

from quant_worker.config import CACHE_PATH, SHANGHAI_TIMEZONE


CALENDAR_PATH = CACHE_PATH / "trading-calendar.json"


def shanghai_today() -> date:
    return datetime.now(ZoneInfo(SHANGHAI_TIMEZONE)).date()


def is_snapshot_trading_day(day: date) -> bool:
    if day.weekday() >= 5:
        return False
    try:
        payload = json.loads(CALENDAR_PATH.read_text(encoding="utf-8"))
        dates = payload["tradeDates"]
        return isinstance(dates, list) and day.isoformat() in dates
    except (OSError, ValueError, KeyError, TypeError):
        return False


def refresh_trading_calendar() -> date:
    import akshare as ak

    fetch = getattr(ak, "calendar_trade_date_hist_sina", None) or ak.tool_trade_date_hist_sina
    dates = sorted({date.fromisoformat(str(value)) for value in fetch()["trade_date"]})
    if not dates:
        raise ValueError("Sina trading calendar returned no dates")

    today = shanghai_today()
    retained = [day for day in dates if day < today][-100:] + [day for day in dates if day >= today]
    payload = {"tradeDates": [day.isoformat() for day in retained]}
    CALENDAR_PATH.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with NamedTemporaryFile(mode="w", encoding="utf-8", dir=CALENDAR_PATH.parent, delete=False) as handle:
            temporary = Path(handle.name)
            json.dump(payload, handle, separators=(",", ":"))
        temporary.replace(CALENDAR_PATH)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)
    return retained[-1]

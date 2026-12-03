from __future__ import annotations

import json
import sqlite3
import time
import uuid
from dataclasses import asdict
from datetime import UTC, datetime
from typing import Any
from zoneinfo import ZoneInfo

from quant_worker.config import SHANGHAI_TIMEZONE
from quant_worker.database import transaction, utc_now
from quant_worker.rules import evaluate_rule
from quant_worker.screening_data import build_screening_bars
from quant_worker.services import ensure_screening_data, sync_daily_bars, sync_realtime_quotes
from quant_worker.strategy_rules.registry import PRESET_EVALUATORS
from quant_worker.strategy_rules.universe import UNIVERSE_EXCLUSIONS, excluded_security_reason


def _claim_next_job(connection: sqlite3.Connection) -> sqlite3.Row | None:
    with transaction(connection):
        job = connection.execute(
            "SELECT * FROM sync_jobs WHERE status = 'queued' ORDER BY created_at LIMIT 1"
        ).fetchone()
        if job is None:
            return None
        connection.execute(
            "UPDATE sync_jobs SET status='running', started_at=? WHERE id=? AND status='queued'",
            (utc_now(), job["id"]),
        )
        return job


def _latest_context(
    connection: sqlite3.Connection,
    security: sqlite3.Row,
    mode: str,
    intraday_prices: dict[str, dict[str, float]] | None = None,
) -> tuple[dict[str, Any] | None, str]:
    code = str(security["code"])
    rows = connection.execute(
        """SELECT b.trade_date, b.open_qfq, b.high_qfq, b.low_qfq, b.close_qfq, b.raw_close,
                  b.volume, r.pre_close, i.ma5, i.ma10, i.ma60, i.dkx, i.madkx10
           FROM daily_bars b JOIN daily_indicators i
           ON i.stock_code=b.stock_code AND i.trade_date=b.trade_date
           LEFT JOIN daily_raw_bars r ON r.stock_code=b.stock_code AND r.trade_date=b.trade_date
           WHERE b.stock_code=? AND b.quality_status='valid'
           ORDER BY b.trade_date""",
        (code,),
    ).fetchall()
    if len(rows) < 2:
        return None, f"有效历史日线不足（现有 {len(rows)} 根，至少需要 2 根）"
    intraday_quote: dict[str, float] | None = None
    if mode == "intraday":
        intraday_quote = (intraday_prices or {}).get(code)
        if intraday_quote is None:
            return None, "缺少可用的盘中前复权报价"
    bars = build_screening_bars(code, [dict(row) for row in rows], intraday_quote)
    return {"bars": bars, "indicators": bars, "current_price": float(bars[-1]["close_qfq"]),
            "security": {"code": code, "exchange": security["exchange"], "is_st": bool(security["is_st"])}}, ""


def run_screening(connection: sqlite3.Connection, payload: dict[str, Any], job_id: str) -> dict[str, Any]:
    rule_id = str(payload["rule_id"])
    rule = connection.execute("SELECT * FROM screening_rules WHERE id=?", (rule_id,)).fetchone()
    if rule is None:
        raise ValueError(f"rule not found: {rule_id}")
    definition = payload.get("definition") if rule_id == "custom-rule" else None
    if not isinstance(definition, dict):
        definition = json.loads(rule["definition_json"])
    conditions = definition.get("conditions", [])
    condition_types = {str(item.get("type", "")) for item in conditions if isinstance(item, dict)}
    exclusions = UNIVERSE_EXCLUSIONS.intersection(condition_types)
    if definition.get("operator", "all") == "all":
        if any(
            item.get("type") == "preset" and str(item.get("preset_id", "")) in PRESET_EVALUATORS
            for item in conditions
            if isinstance(item, dict)
        ):
            exclusions = UNIVERSE_EXCLUSIONS
    else:
        # For stored OR rules, individual conditions are not mandatory.
        exclusions = frozenset()
    include_st = rule_id == "custom-rule" and "exclude_st" not in condition_types
    # A screening task is self-sufficient: backfill history first, then use a
    # configured intraday cache or the authoritative daily data when available.
    mode, intraday_prices = ensure_screening_data(connection, job_id, int(payload.get("max_workers", 4)), include_st=include_st, use_existing_realtime=payload.get("use_existing_realtime") is True)
    latest_date = connection.execute("SELECT MAX(trade_date) AS value FROM daily_bars").fetchone()["value"]
    if latest_date is None:
        raise ValueError("no daily bars available")
    run_id = str(uuid.uuid4())
    now = utc_now()
    today = datetime.fromisoformat(now).astimezone(ZoneInfo(SHANGHAI_TIMEZONE)).date().isoformat()
    active_securities = connection.execute(
        "SELECT code, exchange, is_st FROM securities WHERE security_type='A_SHARE' AND is_active=1" + ("" if include_st else " AND is_st=0") + " ORDER BY code"
    ).fetchall()
    securities = [
        security for security in active_securities
        if excluded_security_reason(dict(security), exclusions) is None
    ]
    contexts = {security["code"]: _latest_context(connection, security, mode, intraday_prices) for security in securities}
    if "two_month_return_rank" in condition_types:
        returns: list[tuple[str, float]] = []
        for code, (context, _) in contexts.items():
            if context is None or len(context["bars"]) < 41:
                continue
            start = float(context["bars"][-41]["close_qfq"])
            end = float(context["bars"][-1]["close_qfq"])
            if start > 0:
                returns.append((code, (end / start - 1) * 100))
        for rank, (code, _) in enumerate(sorted(returns, key=lambda item: item[1], reverse=True), start=1):
            context, _ = contexts[code]
            if context is not None:
                context["two_month_rank"] = rank
    matched = unavailable = 0
    with transaction(connection):
        connection.execute(
            """INSERT INTO screening_runs(id, rule_id, rule_version, mode, data_as_of, status,
               matched_count, unavailable_count, created_at) VALUES (?, ?, ?, ?, ?, 'running', 0, 0, ?)""",
            (run_id, rule_id, rule["version"], mode, latest_date, now),
        )
        for security in securities:
            code = security["code"]
            context, reason = contexts[code]
            if context is None:
                status, detail, price = "unavailable", {"reason": reason}, None
                unavailable += 1
            else:
                context["today"] = today
                evaluated = evaluate_rule(definition, context)
                status = evaluated.status
                detail = {"conditions": [asdict(item) for item in evaluated.conditions]}
                price = context["current_price"]
                matched += int(status == "matched")
                unavailable += int(status == "unavailable")
            connection.execute(
                "INSERT INTO screening_results(run_id, stock_code, status, current_price, detail_json) VALUES (?, ?, ?, ?, ?)",
                (run_id, code, status, price, json.dumps(detail, ensure_ascii=False)),
            )
        connection.execute(
            """UPDATE screening_runs SET status='succeeded', matched_count=?, unavailable_count=?, finished_at=?
               WHERE id=?""",
            (matched, unavailable, utc_now(), run_id),
        )
    return {"run_id": run_id, "matched": matched, "unavailable": unavailable, "total": len(securities)}


def process_one_job(connection: sqlite3.Connection) -> bool:
    job = _claim_next_job(connection)
    if job is None:
        return False
    try:
        payload = json.loads(job["payload_json"])
        if job["kind"] == "screening":
            summary = run_screening(connection, payload, job["id"])
        elif job["kind"] == "daily_sync":
            summary = sync_daily_bars(connection, job["id"], int(payload.get("max_workers", 4)))
        elif job["kind"] == "realtime_sync":
            summary = sync_realtime_quotes(connection, job["id"], int(payload.get("max_workers", 4)))
        else:
            raise ValueError(f"unsupported job kind: {job['kind']}")
        connection.execute(
            """UPDATE sync_jobs SET status='succeeded',
               progress_current=CASE WHEN progress_total > 0 THEN progress_total ELSE 1 END,
               progress_total=CASE WHEN progress_total > 0 THEN progress_total ELSE 1 END,
               summary_json=?, finished_at=? WHERE id=?""",
            (json.dumps(summary, ensure_ascii=False), utc_now(), job["id"]),
        )
    except Exception as error:
        connection.execute(
            "UPDATE sync_jobs SET status='failed', error_message=?, finished_at=? WHERE id=?",
            (str(error), utc_now(), job["id"]),
        )
    return True


def run_worker_loop(connection: sqlite3.Connection, poll_seconds: float = 1.0) -> None:
    while True:
        if not process_one_job(connection):
            time.sleep(poll_seconds)

from __future__ import annotations

import json
import tempfile
import unittest
from contextlib import closing
from datetime import datetime
from pathlib import Path
from unittest.mock import call, patch

from quant_worker.database import apply_migrations, connect
from quant_worker.demo import seed_demo_data
from quant_worker.config import RETAINED_TRADING_DAYS
from quant_worker.models import RawDailyBarInput
from quant_worker.services import sync_daily_bars
from quant_worker.worker import process_one_job, run_screening


class WorkerTests(unittest.TestCase):
    def test_manual_and_screening_sync_share_the_same_st_inclusive_history(self):
        now = datetime.fromisoformat("2026-12-07T16:30:00+08:00")
        previous = datetime.fromisoformat("2026-12-04").date()
        stock_codes = ("000001", "000002")
        for manual_first in (True, False):
            with (
                self.subTest(manual_first=manual_first),
                closing(connect(Path(":memory:"))) as db,
                patch("quant_worker.services.datetime") as clock,
                patch("quant_worker.services.RETAINED_TRADING_DAYS", 2),
                patch("quant_worker.services.is_snapshot_trading_day", return_value=True),
                patch("quant_worker.services._refresh_universe") as refresh,
                patch("quant_worker.services._write_provider_summary"),
                patch("quant_worker.services.TushareDailyProvider") as provider,
            ):
                clock.now.return_value = now
                provider.name = provider.return_value.name = "test"
                fetch_daily = provider.return_value.fetch_trade_date
                fetch_daily.side_effect = lambda day: [
                    RawDailyBarInput(code, day, 10, 11, 9, 9, 10, 100, 1000, "test", now)
                    for code in stock_codes
                ]
                apply_migrations(db)
                db.executemany(
                    """INSERT INTO securities(code, exchange, name, security_type, is_st, updated_at)
                       VALUES (?, 'SZ', ?, 'A_SHARE', ?, ?)""",
                    [(stock_codes[0], "普通股", 0, now.isoformat()), (stock_codes[1], "ST 股", 1, now.isoformat())],
                )
                db.execute(
                    """INSERT INTO sync_jobs(id, kind, payload_json, status, created_at)
                       VALUES ('test-job', 'screening', '{}', 'running', ?)""",
                    (now.isoformat(),),
                )
                if manual_first:
                    sync_daily_bars(db, "test-job")
                for exclude_st in (True, False):
                    conditions = [{"type": "today_candle"}]
                    if exclude_st:
                        conditions.insert(0, {"type": "exclude_st"})
                    result = run_screening(db, {
                        "rule_id": "custom-rule",
                        "definition": {"operator": "all", "conditions": conditions},
                    }, "test-job")
                    self.assertEqual(result["matched"], 1 if exclude_st else 2)
                    self.assertEqual(fetch_daily.call_args_list, [call(now.date()), call(previous)])
                self.assertEqual(refresh.call_count, int(manual_first))
                self.assertEqual(db.execute("SELECT COUNT(*) FROM daily_bars WHERE stock_code=?", (stock_codes[1],)).fetchone()[0], 2)
                self.assertIsNone(db.execute(
                    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='history_st_sync_dates'"
                ).fetchone())

    def test_intraday_candle_condition_keeps_stocks_without_quotes_unavailable(self):
        with closing(connect(Path(":memory:"))) as connection:
            apply_migrations(connection)
            seed_demo_data(connection)
            payload = {
                "rule_id": "custom-rule",
                "definition": {"operator": "all", "conditions": [{"type": "today_candle"}]},
            }
            with patch("quant_worker.worker.ensure_screening_data", return_value=("intraday", {})):
                result = run_screening(connection, payload, "missing-quote")
            rows = connection.execute(
                "SELECT status, detail_json FROM screening_results WHERE run_id=?", (result["run_id"],)
            ).fetchall()
            self.assertEqual(len(rows), 3)
            for row in rows:
                self.assertEqual(row["status"], "unavailable")
                self.assertEqual(json.loads(row["detail_json"])["reason"], "缺少可用的盘中前复权报价")

    def test_universe_filters_run_before_loading_history_and_ranking(self) -> None:
        with (
            tempfile.TemporaryDirectory() as directory,
            closing(connect(Path(directory) / "quant.db")) as connection,
        ):
            apply_migrations(connection)
            seed_demo_data(connection)
            connection.executemany(
                """INSERT INTO securities(code, exchange, name, security_type, is_st, is_active, updated_at)
                   VALUES (?, ?, ?, 'A_SHARE', ?, 1, '2026-01-01')""",
                [("688001", "SH", "STAR", 0), ("920001", "SH", "BSE", 0), ("000002", "SZ", "ST", 1)],
            )
            closes = {"000001": 12, "600000": 11, "300750": 10, "688001": 30}

            def make_context(_connection, security, _mode, _prices):
                code = security["code"]
                if code not in closes:
                    return None, "缺少日线"
                return {
                    "bars": [{"close_qfq": 10}] * 40 + [{"close_qfq": closes[code]}],
                    "current_price": closes[code],
                    "security": dict(security),
                }, ""

            rank = {"type": "two_month_return_rank", "top": 2}
            for exclusions, expected, evaluated_codes in (
                (["exclude_st", "exclude_star", "exclude_bj"], ["000001", "600000"], set(closes) - {"688001"}),
                (["exclude_st", "exclude_bj"], ["000001", "688001"], set(closes)),
            ):
                with self.subTest(exclusions=exclusions):
                    payload = {
                        "rule_id": "custom-rule",
                        "definition": {"operator": "all", "conditions": [rank, *({"type": item} for item in exclusions)]},
                    }
                    with patch("quant_worker.worker.ensure_screening_data", return_value=("post_close", {})), patch(
                        "quant_worker.worker._latest_context", side_effect=make_context
                    ) as latest:
                        result = run_screening(connection, payload, "rank-test")
                    self.assertEqual({call.args[1]["code"] for call in latest.call_args_list}, evaluated_codes)
                    self.assertEqual(result["unavailable"], 0)
                    matched = connection.execute(
                        "SELECT stock_code FROM screening_results WHERE run_id=? AND status='matched' ORDER BY stock_code",
                        (result["run_id"],),
                    ).fetchall()
                    self.assertEqual([row["stock_code"] for row in matched], expected)

    def test_screening_passes_snapshot_reuse_choice_to_data_service(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            connection = connect(Path(directory) / "quant.db")
            try:
                apply_migrations(connection)
                seed_demo_data(connection)
                connection.execute(
                    """INSERT INTO sync_jobs(id, kind, payload_json, status, created_at)
                       VALUES ('reuse-job', 'screening', ?, 'queued', '2025-01-01T00:00:00+00:00')""",
                    (json.dumps({"rule_id": "demo-trend-rule", "use_existing_realtime": True}),),
                )
                with patch("quant_worker.worker.ensure_screening_data", return_value=("post_close", {})) as ensure:
                    self.assertTrue(process_one_job(connection))
                self.assertTrue(ensure.call_args.kwargs["use_existing_realtime"])
            finally:
                connection.close()

    def test_demo_data_is_retained_and_screened_through_a_job(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            connection = connect(Path(directory) / "quant.db")
            try:
                apply_migrations(connection)
                seed_demo_data(connection)
                row_count = connection.execute("SELECT COUNT(*) FROM daily_bars").fetchone()[0]
                self.assertEqual(row_count, 3 * RETAINED_TRADING_DAYS)
                connection.execute(
                    """INSERT INTO sync_jobs(id, kind, payload_json, status, created_at)
                       VALUES ('screen-job', 'screening', ?, 'queued', '2025-01-01T00:00:00+00:00')""",
                    (json.dumps({"rule_id": "demo-trend-rule", "mode": "post_close"}),),
                )
                # Demo data intentionally has no live-provider staging rows.
                # Provider orchestration is covered separately; this test keeps
                # validating the queued screening persistence contract offline.
                with patch("quant_worker.worker.ensure_screening_data", return_value=("post_close", {})):
                    self.assertTrue(process_one_job(connection))
                job = connection.execute("SELECT status, summary_json FROM sync_jobs WHERE id='screen-job'").fetchone()
                self.assertEqual(job["status"], "succeeded")
                summary = json.loads(job["summary_json"])
                result_count = connection.execute(
                    "SELECT COUNT(*) FROM screening_results WHERE run_id=?", (summary["run_id"],)
                ).fetchone()[0]
                self.assertEqual(result_count, 3)
            finally:
                connection.close()


if __name__ == "__main__":
    unittest.main()

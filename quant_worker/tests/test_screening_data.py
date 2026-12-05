import copy
import unittest
from datetime import date, datetime, timedelta

from quant_worker.screening_data import build_screening_bars
from quant_worker.rules import evaluate_condition, evaluate_rule


class UnifiedScreeningTests(unittest.TestCase):
    def setUp(self):
        self.history = [dict(trade_date=(date(2026, 5, 1) + timedelta(days=i)).isoformat(),
                             open_qfq=10., high_qfq=10., low_qfq=10., close_qfq=10.,
                             raw_close=10., pre_close=10., volume=100) for i in range(70)]
        self.quote = dict(captured_timestamp=datetime.fromisoformat("2026-09-07T11:30:00+08:00").timestamp(),
                          qfq_open=10., qfq_high=10., qfq_low=9., qfq_price=9.,
                          raw_last_price=9., raw_pre_close=10., volume=100.)

    def context(self, bars):
        return dict(bars=bars, indicators=bars, current_price=bars[-1]["close_qfq"],
                    security=dict(code="600830", exchange="SH", is_st=False), two_month_rank=1)

    def test_today_is_appended_without_mutating_history_and_recomputes_indicators(self):
        original = copy.deepcopy(self.history)
        bars = build_screening_bars("600830", self.history, self.quote)
        self.assertEqual(self.history, original)
        self.assertEqual(len(bars), 71)
        self.assertEqual(bars[-1]["trade_date"], "2026-09-07")
        self.assertEqual(bars[-1]["close_qfq"], 9.)
        self.assertEqual(bars[-1]["ma5"], 9.8)
        self.assertIsNotNone(bars[-1]["dkx"])
        self.assertIsNotNone(bars[-1]["madkx10"])
        self.assertEqual(bars[-1]["trading_minutes"], 120)

    def test_persisted_today_is_not_duplicated_or_overwritten(self):
        today = dict(self.history[-1], trade_date="2026-09-07")
        bars = build_screening_bars("600830", self.history + [today], self.quote)
        self.assertEqual(len(bars), 71)
        self.assertEqual(bars[-1]["close_qfq"], 10.)
        self.assertEqual(bars[-1]["trading_minutes"], 240)

    def test_all_rules_are_independent_of_source_with_same_data(self):
        quote = dict(self.quote, captured_timestamp=datetime.fromisoformat("2026-09-07T15:00:00+08:00").timestamp())
        live = build_screening_bars("600830", self.history, quote)
        daily = build_screening_bars("600830", live)
        conditions = [
            dict(type="exclude_st"), dict(type="exclude_star"), dict(type="exclude_bj"),
            dict(type="kline_above_ma", days=3, ma_days=5),
            dict(type="close_above_dkx_days", days=9), dict(type="two_month_return_rank", top=30),
            dict(type="daily_return_range", days=3, lower=0, upper=3),
            dict(type="interval_return_below", days=4, maximum=0),
            dict(type="price_above_indicator", indicator="ma60"),
            dict(type="cross_above", left="dkx", right="madkx10"), dict(type="volume_multiple", window=5),
        ]
        for offset in range(4):
            conditions.extend(dict(type=kind, days_ago=offset) for kind in
                              ("limit_up_days_ago", "volume_ratio_days_ago", "close_dkx_deviation"))
        conditions.extend(dict(type="preset", preset_id=name) for name in
                          ("n_pattern", "n_low_absorption", "mid_term_trend"))
        for condition in conditions:
            with self.subTest(condition=condition):
                self.assertEqual(evaluate_condition(condition, self.context(live)),
                                 evaluate_condition(condition, self.context(daily)))

    def test_today_breaks_ma_and_is_included_in_recent_windows(self):
        bars = build_screening_bars("600830", self.history, self.quote)
        context = self.context(bars)
        self.assertEqual(evaluate_condition(dict(type="kline_above_ma", days=3, ma_days=5), context).status, "not_matched")
        self.assertEqual(evaluate_condition(dict(type="daily_return_range", days=3, lower=0, upper=3), context).status, "not_matched")
        self.assertEqual(evaluate_condition(dict(type="interval_return_below", days=4, maximum=0), context).status, "matched")
        bars[-4].update(raw_close=11., pre_close=10.)
        self.assertEqual(evaluate_condition(dict(type="preset", preset_id="n_pattern"), context).status, "not_matched")

    def test_interval_return_uses_close_before_window_and_latest_close(self):
        bars = build_screening_bars("600830", self.history, self.quote)
        bars[-4]["open_qfq"] = 10.5
        bars[-4]["close_qfq"] = 10.
        bars[-1]["close_qfq"] = 11.
        bars[-5].update(raw_close=11., pre_close=10., close_qfq=12.)
        context = self.context(bars)
        condition = dict(type="interval_return_below", days=4, maximum=0)
        result = evaluate_condition(condition, context)
        self.assertEqual(result.status, "matched")
        self.assertAlmostEqual(result.values["interval_return"], (11 / 12 - 1) * 100)
        preset = evaluate_condition(dict(type="preset", preset_id="n_low_absorption"), context)
        self.assertEqual(preset.status, "matched")
        self.assertAlmostEqual(preset.values["interval_return"], 11 / 12 - 1)
        self.assertEqual(evaluate_condition(condition, self.context(bars[-4:])).status, "unavailable")

    def test_offset_zero_to_three_select_exact_bar(self):
        bars = build_screening_bars("600830", self.history, self.quote)
        for offset in range(4):
            with self.subTest(offset=offset):
                result = evaluate_condition(dict(type="limit_up_days_ago", days_ago=offset), self.context(bars))
                self.assertEqual(result.values["date"], bars[-offset - 1]["trade_date"])
                result = evaluate_condition(dict(type="close_dkx_deviation", days_ago=offset), self.context(bars))
                self.assertEqual(result.values["date"], bars[-offset - 1]["trade_date"])

    def test_volume_ratio_uses_snapshot_duration_and_previous_five_days(self):
        bars = build_screening_bars("600830", self.history, self.quote)
        result = evaluate_condition(dict(type="volume_ratio_days_ago", days_ago=0), self.context(bars))
        self.assertEqual(result.values["volume_ratio"], 2.)
        result = evaluate_condition(dict(type="volume_ratio_days_ago", days_ago=1), self.context(bars))
        self.assertEqual(result.values["volume_ratio"], 1.)

    def test_first_bearish_candle_accepts_longer_streak_and_close_above_yesterday(self):
        bars = [
            dict(pre_close=10., raw_close=11.),
            dict(pre_close=11., raw_close=12.1),
            dict(pre_close=12.1, raw_close=13.31),
            dict(trade_date="2026-09-07", pre_close=13.31, raw_close=14., open_qfq=15., close_qfq=14.),
        ]
        context = self.context(bars)
        streak = dict(type="consecutive_limit_up")
        candle = dict(type="today_candle")
        self.assertEqual(evaluate_rule(dict(operator="all", conditions=[streak, candle]), context).status, "matched")
        self.assertEqual(evaluate_condition(dict(streak, days_ago=1, minimum=3), context).status, "matched")
        self.assertEqual(evaluate_condition(dict(streak, days_ago=0), context).status, "not_matched")
        self.assertEqual(evaluate_condition(dict(streak, days_ago=0), self.context([
            dict(bar, close_qfq=bar["raw_close"]) for bar in bars[:3]
        ])).status, "matched")
        bars.append(dict(pre_close=14., raw_close=14.1, close_qfq=14.1))
        self.assertEqual(evaluate_condition(dict(streak, days_ago=2, minimum=3), context).status, "matched")
        self.assertEqual(evaluate_condition(dict(streak, days_ago=2, minimum=4), context).status, "unavailable")
        self.assertEqual(evaluate_condition(candle, context).status, "unavailable")

    def test_today_candle_uses_intraday_price_when_present(self):
        for price, direction in ((9., "阴"), (11., "阳"), (10., "平")):
            with self.subTest(direction=direction):
                quote = dict(self.quote, qfq_price=price, qfq_high=max(10., price))
                bars = build_screening_bars("600830", self.history, quote)
                context = self.context(bars)
                self.assertEqual(evaluate_condition(dict(type="today_candle", direction=direction), context).status, "matched")

    def test_today_candle_uses_latest_formal_bar_without_a_current_day_bar(self):
        context = self.context([dict(trade_date="2026-12-04", open_qfq=10., close_qfq=9.)])
        self.assertEqual(evaluate_condition(dict(type="today_candle"), context).status, "matched")

    def test_high_consolidation_includes_gain_and_sideways_boundaries(self):
        for peak in (125, 160):
            with self.subTest(peak=peak):
                bars = [
                    dict(trade_date=str(index), open_qfq=opening, close_qfq=closing, high_qfq=999, low_qfq=1)
                    for index, (opening, closing) in enumerate(
                        [(100, 110), (110, peak), (peak * 9 / 10, peak), (peak, peak * 105 / 100), (peak, peak)]
                    )
                ]
                condition = dict(type="high_consolidation", bars=5)
                result = evaluate_condition(condition, self.context(bars))
                self.assertEqual(result.status, "matched")
                self.assertEqual(result.values["split_date"], "1")
                self.assertEqual(result.values["sideways_bars"], 3)
                self.assertEqual(evaluate_condition(condition, self.context(bars[1:])).status, "unavailable")

    def test_high_consolidation_continues_after_a_candidate_fails(self):
        prices = [(100, 120), (120, 125), (125, 139), (139, 140), (140, 141), (141, 142)]
        bars = [
            dict(trade_date=str(index), open_qfq=opening, close_qfq=closing)
            for index, (opening, closing) in enumerate(prices)
        ]
        condition = dict(type="high_consolidation", bars=6)
        result = evaluate_condition(condition, self.context(bars))
        self.assertEqual(result.status, "matched")
        self.assertEqual(result.values["split_date"], "2")
        self.assertEqual(evaluate_condition(dict(condition, max_gain=38), self.context(bars)).status, "not_matched")

    def test_high_consolidation_uses_last_low_open_and_first_high_close(self):
        prices = [(100, 125), (100, 125), (120, 121), (121, 122), (122, 123)]
        bars = [dict(open_qfq=opening, close_qfq=closing) for opening, closing in prices]
        result = evaluate_condition(dict(type="high_consolidation", bars=5), self.context(bars))
        self.assertEqual(result.status, "not_matched")

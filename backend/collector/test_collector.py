import io
import sqlite3
import unittest
from unittest.mock import patch
from zipfile import ZipFile

import pandas as pd

from collector import apply_verified_closes, calculate_rsi, fetch_and_store, init_db, store_rates


class CollectorTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        init_db(self.db)

    def test_wilder_seed_and_flat_market(self):
        prices = pd.Series([100, 102, 101, 104, 102])
        result = calculate_rsi(prices, 3)
        self.assertTrue(result.iloc[:3].isna().all())
        self.assertAlmostEqual(result.iloc[3], 100 * 5 / 6)
        self.assertAlmostEqual(result.iloc[4], 100 * 10 / 18)
        for step, expected in [(0, 50), (1, 100), (-1, 0)]:
            values = pd.Series([100 + step * i for i in range(15)])
            self.assertEqual(calculate_rsi(values).iloc[-1], expected)

    def test_rising_market_rsi_cannot_round_outside_the_signal_range(self):
        prices = pd.Series([100 + 29 * i / 10 for i in range(15)])
        self.assertEqual(calculate_rsi(prices).iloc[-1], 100)
        with self.assertRaises(ValueError):
            calculate_rsi(prices, 0)

    @patch("collector.yf.Ticker")
    def test_incremental_matches_full_including_one_day_and_corrections(self, ticker):
        prices = [100 + (i * 7) % 19 for i in range(40)]
        data = pd.DataFrame({"Close": prices}, index=pd.date_range("2024-01-01", periods=40))

        def store(symbol, frame):
            ticker.return_value.history.return_value = frame
            fetch_and_store(self.db, symbol, "BTC-USD", str(frame.index[0].date()))

        def rows(symbol):
            return self.db.execute(
                "SELECT date, close, rsi FROM price_data WHERE symbol=? ORDER BY date",
                (symbol,),
            ).fetchall()

        store("full", data)
        store("daily", data.iloc[:20])
        store("daily", data.iloc[20:21])
        self.assertAlmostEqual(rows("daily")[-1][2], rows("full")[20][2])
        store("daily", data.iloc[20:31])
        store("daily", data.iloc[30:])
        self.assertEqual(rows("daily"), rows("full"))
        self.assertEqual(sum(row[2] is None for row in rows("daily")), 14)
        data.iloc[25, 0] += 3
        store("daily", data.iloc[23:28])
        store("corrected", data)
        self.assertEqual(rows("daily"), rows("corrected"))

    @patch("collector.yf.Ticker")
    def test_invalid_batch_preserves_history(self, ticker):
        ticker.return_value.history.return_value = pd.DataFrame(
            {"Close": [100, float("nan")]}, index=pd.date_range("2024-01-01", periods=2)
        )
        with self.assertRaises(ValueError):
            fetch_and_store(self.db, "BTC", "BTC-USD", "2024-01-01")
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM price_data").fetchone()[0], 0)

    @patch("collector.yf.Ticker")
    def test_adjustment_on_overlap_refreshes_prior_prices(self, ticker):
        dates = pd.date_range("2024-01-01", periods=3)
        history = ticker.return_value.history
        history.side_effect = [
            pd.DataFrame({"Close": [90, 100]}, index=dates[:2]),
            pd.DataFrame({"Close": [50, 60]}, index=dates[1:]),
            pd.DataFrame({"Close": [45, 50, 60]}, index=dates),
        ]
        fetch_and_store(self.db, "VT", "VT", "2015-01-01")
        fetch_and_store(self.db, "VT", "VT", "2024-01-02")
        self.assertEqual(history.call_args.kwargs["start"], "2015-01-01")
        self.assertTrue(history.call_args.kwargs["auto_adjust"])
        actual = self.db.execute("SELECT close FROM price_data ORDER BY date").fetchall()
        self.assertEqual(actual, [(45,), (50,), (60,)])

    @patch("collector.yf.Ticker")
    def test_truncated_adjustment_refresh_preserves_existing_basis(self, ticker):
        dates = pd.date_range("2024-01-01", periods=3)
        history = ticker.return_value.history
        history.side_effect = [
            pd.DataFrame({"Close": [80, 90, 100]}, index=dates),
            pd.DataFrame({"Close": [50]}, index=dates[2:]),
            pd.DataFrame({"Close": [40, 50]}, index=dates[[0, 2]]),
        ]
        fetch_and_store(self.db, "VT", "VT", "2015-01-01")
        with self.assertRaisesRegex(ValueError, "Incomplete adjusted history"):
            fetch_and_store(self.db, "VT", "VT", "2024-01-03")
        actual = self.db.execute("SELECT close FROM price_data ORDER BY date").fetchall()
        self.assertEqual(actual, [(80,), (90,), (100,)])

    @patch("collector.yf.Ticker")
    def test_empty_duplicate_and_live_batches_do_not_write(self, ticker):
        history = ticker.return_value.history
        for frame in [
            pd.DataFrame(),
            pd.DataFrame({"Close": [10, 20]}, index=pd.to_datetime(["2024-01-01"] * 2)),
            pd.DataFrame({"Close": [10]}, index=pd.to_datetime(["2100-01-01"])),
        ]:
            history.return_value = frame
            with self.assertRaises(ValueError):
                fetch_and_store(self.db, "BTC", "BTC-USD", "2024-01-01")
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM price_data").fetchone()[0], 0)

    def test_invalid_fx_history_is_rejected_atomically(self):
        for day in ("2024-02-30", "2024-02-01"):
            data = io.BytesIO()
            with ZipFile(data, "w") as archive:
                archive.writestr(
                    "eurofxref-hist.csv",
                    "Date,USD,GBP,CNY,HKD,JPY\n2024-02-01,1.2,0.8,8,9,150\n"
                    f"{day},1.3,0.9,9,10,155\n",
                )
            with self.assertRaises(ValueError):
                store_rates(self.db, data.getvalue())
            self.assertEqual(self.db.execute("SELECT COUNT(*) FROM usd_rates").fetchone()[0], 0)

    def test_verified_closes_respect_primary_prices_and_rebase(self):
        batch = {"2026-12-17": 178.22 / 2, "2026-12-21": 91, "2026-12-22": 180.90 / 2}
        apply_verified_closes("VWRA.L", batch)
        self.assertAlmostEqual(batch["2026-12-18"], 180.86 / 2)
        self.assertEqual(batch["2026-12-21"], 91)
        partial = {"2026-12-17": 178.22}
        apply_verified_closes("VWRA.L", partial)
        self.assertNotIn("2026-12-18", partial)
        with self.assertRaisesRegex(ValueError, "Inconsistent adjustment"):
            apply_verified_closes("VWRA.L", {**partial, "2026-12-22": 120})

    def test_ecb_cross_rates(self):
        data = io.BytesIO()
        with ZipFile(data, "w") as archive:
            archive.writestr(
                "eurofxref-hist.csv",
                "Date,USD,GBP,CNY,HKD,JPY,\n"
                "2024-02-01,1.2,0.8,8,9,150,\n"
                "2024-02-02,1.2,0.8,N/A,,150,\n",
            )
        store_rates(self.db, data.getvalue())
        rows = self.db.execute("SELECT date,eur,gbp,cny,hkd,jpy FROM usd_rates ORDER BY date").fetchall()
        self.assertEqual(len(rows), 2)
        _, eur, gbp, cny, hkd, jpy = rows[0]
        self.assertAlmostEqual(eur, 1.2)
        self.assertAlmostEqual(gbp, 1.5)
        self.assertAlmostEqual(cny, 0.15)
        self.assertAlmostEqual(hkd, 1.2 / 9)
        self.assertAlmostEqual(jpy, 0.008)
        self.assertEqual(rows[1][3:5], (None, None))
        self.assertAlmostEqual(rows[1][5], 0.008)

    def test_ecb_rejects_missing_required_currency_or_bad_optional(self):
        for bad_row in ("2024-02-01,1.2,N/A,8,9,150", "2024-02-01,1.2,0.8,-1,9,150"):
            data = io.BytesIO()
            with ZipFile(data, "w") as archive:
                archive.writestr("eurofxref-hist.csv", f"Date,USD,GBP,CNY,HKD,JPY\n{bad_row}\n")
            with self.assertRaises(ValueError):
                store_rates(self.db, data.getvalue())

    def test_legacy_rate_migration_is_idempotent(self):
        self.db.execute("DROP TABLE usd_rates")
        self.db.execute("CREATE TABLE usd_rates(date TEXT PRIMARY KEY, eur REAL, gbp REAL)")
        self.db.execute("INSERT INTO usd_rates VALUES('2024-01-01',1.1,1.25)")
        init_db(self.db)
        init_db(self.db)
        self.assertEqual(self.db.execute("SELECT eur,gbp,cny FROM usd_rates").fetchone(), (1.1,1.25,None))


if __name__ == "__main__":
    unittest.main()

#!/usr/bin/env python3
"""
Historical Price Data Collector

Fetches historical price data from Yahoo Finance and stores it in SQLite.
Run this script daily (manually or via cron) to keep data up-to-date.

Usage:
    python collector.py [--full]  # --full to fetch all history, otherwise incremental
"""

import argparse
import csv
import io
import math
import sqlite3
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from urllib.request import urlopen
from zipfile import ZipFile

import pandas as pd
import yfinance as yf

# Asset ID to Yahoo Finance symbol mapping
ASSET_SYMBOLS = {
    # Crypto
    "BTC": "BTC-USD",
    "ETH": "ETH-USD",
    "BNB": "BNB-USD",
    "SOL": "SOL-USD",
    "XRP": "XRP-USD",
    "LTC": "LTC-USD",
    # Global Equity
    "VWRA": "VWRA.L",
    "IWDA": "IWDA.L",
    "VT": "VT",
    # Regional Equity
    "CSPX": "CSPX.L",
    "VTI": "VTI",
    "EXSA": "EXSA.DE",
    "VWO": "VWO",
    # Fixed Income (Bonds)
    "BND": "BND",
    "EMB": "EMB",
    # Commodities
    "GLD": "GLD",
    "DBC": "DBC",
    # Real Estate (REITs)
    "VNQ": "VNQ",
    # Thematic & Sector
    "QQQ": "QQQ",
    "ICLN": "ICLN",
    "VHYL": "VHYL.L",
}

# Database path (same directory as this script)
DB_PATH = Path(__file__).parent / "data.db"
HISTORY_START = "2015-01-01"


def calculate_rsi(prices: pd.Series, period: int = 14) -> pd.Series:
    """Wilder RSI starts after period price changes, not period prices."""
    if period <= 0:
        raise ValueError("RSI period must be positive")
    values = prices.tolist()
    result = [float("nan")] * len(values)
    gain = loss = 0.0
    for i in range(1, len(values)):
        change = values[i] - values[i - 1]
        up, down = max(change, 0), max(-change, 0)
        if i <= period:
            gain += up / period
            loss += down / period
        else:
            gain += (up - gain) / period
            loss += (down - loss) / period
        if i >= period:
            # Divide first so a run of only gains cannot round above 100.
            result[i] = 100 * (gain / (gain + loss)) if gain + loss else 50.0
    return pd.Series(result, index=prices.index)


def rebuild_rsi(conn: sqlite3.Connection, symbol: str) -> None:
    # Rebuild from the merged series so every batch has the same Wilder seed.
    rows = conn.execute(
        "SELECT date, close FROM price_data WHERE symbol=? ORDER BY date", (symbol,)
    ).fetchall()
    rsi = calculate_rsi(pd.Series([close for _, close in rows], dtype=float))
    conn.executemany(
        "UPDATE price_data SET rsi=? WHERE symbol=? AND date=?",
        [(value if math.isfinite(value) else None, symbol, date)
         for (date, _), value in zip(rows, rsi)],
    )


ECB_HISTORY = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist.zip"


def store_rates(conn: sqlite3.Connection, archive: bytes) -> None:
    """Store USD per unit of each currency using the ECB's quotes per EUR."""
    rates = []
    seen = set()
    with ZipFile(io.BytesIO(archive)) as data, data.open("eurofxref-hist.csv") as source:
        for row in csv.DictReader(io.TextIOWrapper(source, encoding="utf-8-sig")):
            day = row["Date"]
            if date.fromisoformat(day).isoformat() != day or day in seen:
                raise ValueError("Invalid or duplicate ECB date")
            if day < "2014-12-24":
                continue
            seen.add(day)
            usd = float(row["USD"])
            gbp = float(row["GBP"])
            if not (math.isfinite(usd) and usd > 0 and math.isfinite(gbp) and gbp > 0):
                raise ValueError("Invalid ECB rate")
            optional = []
            for currency in ("CNY", "HKD", "JPY"):
                raw = (row.get(currency) or "").strip()
                if not raw or raw.upper() == "N/A":
                    optional.append(None)
                else:
                    quote = float(raw)
                    if not (math.isfinite(quote) and quote > 0):
                        raise ValueError("Invalid ECB rate")
                    optional.append(usd / quote)
            rates.append((day, usd, usd / gbp, *optional))
    if not rates:
        raise ValueError("Missing ECB rates")
    with conn:
        conn.executemany(
            "INSERT OR REPLACE INTO usd_rates(date, eur, gbp, cny, hkd, jpy) VALUES (?, ?, ?, ?, ?, ?)", rates
        )


def init_db(conn: sqlite3.Connection) -> None:
    """Initialize the database schema."""
    conn.execute("""
        CREATE TABLE IF NOT EXISTS price_data (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            symbol TEXT NOT NULL,
            date TEXT NOT NULL,
            close REAL NOT NULL,
            rsi REAL,
            UNIQUE(symbol, date)
        )
    """)
    conn.execute("CREATE INDEX IF NOT EXISTS idx_symbol_date ON price_data(symbol, date)")
    conn.execute("""
        CREATE TABLE IF NOT EXISTS usd_rates (
            date TEXT PRIMARY KEY, eur REAL NOT NULL, gbp REAL NOT NULL
        )
    """)
    columns = {r[1] for r in conn.execute("PRAGMA table_info(usd_rates)")}
    for column in ("cny", "hkd", "jpy"):
        if column not in columns:
            conn.execute(f"ALTER TABLE usd_rates ADD COLUMN {column} REAL")
    conn.commit()


def get_last_date(conn: sqlite3.Connection, symbol: str) -> str | None:
    """Get the last date we have data for a symbol."""
    cursor = conn.execute(
        "SELECT MAX(date) FROM price_data WHERE symbol = ?", (symbol,)
    )
    result = cursor.fetchone()[0]
    return result


def apply_verified_closes(symbol: str, batch: dict[str, float]) -> None:
    """Restore documented missing closes only on a consistent adjustment basis."""
    with Path(__file__).with_name("verified_closes.csv").open(encoding="utf-8") as stream:
        for row in csv.DictReader(stream):
            day, left, right = row["date"], row["previous"], row["following"]
            if symbol != row["symbol"] or day in batch or left not in batch or right not in batch:
                continue
            # The price is an observed exchange close. Only the adjustment
            # factor is taken from the surrounding Yahoo sessions.
            factor = batch[left] / float(row["previous_close"])
            check = batch[right] / float(row["following_close"])
            if not left < day < right or not math.isclose(factor, check, rel_tol=1e-6):
                raise ValueError(f"Inconsistent adjustment for {symbol} on {day}")
            price = float(row["close"]) * (1 if math.isclose(factor, 1, rel_tol=1e-6) else factor)
            if not math.isfinite(price) or price <= 0:
                raise ValueError(f"Invalid supplemental close for {symbol} on {day}")
            batch[day] = price


def fetch_and_store(
    conn: sqlite3.Connection, asset_id: str, yahoo_symbol: str, start_date: str
) -> int:
    """Fetch data from Yahoo Finance and store in SQLite. Returns the number of refreshed rows."""
    print(f"Fetching {asset_id} ({yahoo_symbol}) from {start_date}...")

    # Exclude the current UTC day. Refresh the last stored session on each run.
    end = datetime.now(timezone.utc).date().isoformat()
    if start_date >= end:
        return 0

    ticker = yf.Ticker(yahoo_symbol)

    def download(start: str) -> dict[str, float]:
        df = ticker.history(start=start, end=end, interval="1d", auto_adjust=True)
        # Normal incremental requests include the most recent known session.
        # An empty response must not count as a successful refresh.
        if df.empty:
            raise ValueError(f"Empty price history for {asset_id}")
        batch = {}
        for timestamp, close in df["Close"].items():
            day = timestamp.strftime("%Y-%m-%d")
            if not start <= day < end or day in batch:
                raise ValueError(f"Invalid or duplicate session for {asset_id}: {day}")
            if not math.isfinite(close) or close <= 0:
                raise ValueError(f"Invalid price for {asset_id}: {day}")
            batch[day] = float(close)
        apply_verified_closes(yahoo_symbol, batch)
        return batch

    batch = download(start_date)
    # A distribution or split can rebase all historical adjusted closes.
    previous = conn.execute(
        "SELECT close FROM price_data WHERE symbol=? AND date=?", (asset_id, start_date)
    ).fetchone()
    if start_date > HISTORY_START and previous and (
        start_date not in batch or not math.isclose(previous[0], batch[start_date], rel_tol=1e-6)
    ):
        replacement = download(HISTORY_START)
        if batch.keys() - replacement.keys():
            raise ValueError(f"Incomplete adjusted history for {asset_id}")
        batch = replacement
        start_date = HISTORY_START

    with conn:
        if start_date == HISTORY_START:
            # Upserting an incomplete series would silently combine prices
            # from two adjustment bases and create artificial returns.
            stored = conn.execute(
                "SELECT date FROM price_data WHERE symbol=?",
                (asset_id,),
            )
            if any(day not in batch for (day,) in stored):
                raise ValueError(f"Incomplete adjusted history for {asset_id}")
        conn.executemany(
            """INSERT INTO price_data (symbol, date, close) VALUES (?, ?, ?)
               ON CONFLICT(symbol, date) DO UPDATE SET close = excluded.close""",
            ((asset_id, day, close) for day, close in batch.items()),
        )
        rebuild_rsi(conn, asset_id)
    return len(batch)


def main():
    parser = argparse.ArgumentParser(description="Fetch historical price data")
    parser.add_argument(
        "--full",
        action="store_true",
        help="Fetch full history (from 2015-01-01) instead of incremental",
    )
    args = parser.parse_args()

    print(f"Database: {DB_PATH}")
    conn = sqlite3.connect(DB_PATH)
    init_db(conn)

    total_rows = 0
    failed = []
    fx_ok = True
    try:
        with urlopen(ECB_HISTORY, timeout=30) as response:
            store_rates(conn, response.read())
    except Exception as e:
        fx_ok = False
        failed.append("ECB")
        print(f"Error refreshing ECB rates: {e}")

    latest_fx = conn.execute("SELECT MAX(date) FROM usd_rates").fetchone()[0]
    fx_cutoff = (datetime.now(timezone.utc).date() - timedelta(days=7)).isoformat()
    if not fx_ok and (not latest_fx or latest_fx < fx_cutoff):
        print("Skipping price updates because FX history is missing or stale (>7 days).")
    else:
        for asset_id, yahoo_symbol in ASSET_SYMBOLS.items():
            last = None if args.full else get_last_date(conn, asset_id)
            try:
                count = fetch_and_store(conn, asset_id, yahoo_symbol, last or HISTORY_START)
                total_rows += count
            except Exception as e:
                failed.append(asset_id)
                print(f"  Error fetching {asset_id}: {e}")

    conn.close()
    print(f"Done! Total records processed: {total_rows}")
    if failed:
        raise SystemExit(f"Failed updates: {', '.join(failed)}")


if __name__ == "__main__":
    main()

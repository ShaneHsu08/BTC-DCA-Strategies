//! Historical Price Data API Server
//!
//! Serves price data from SQLite database via HTTP.
//! Endpoints: GET /api/history/{symbol}, GET /api/rates, GET /health

use axum::{
    Router,
    extract::{Path, State},
    http::{
        HeaderValue, Method, StatusCode,
        header::{ACCEPT, CONTENT_TYPE},
    },
    response::Json,
    routing::get,
};
use rusqlite::{Connection, OpenFlags};
use serde::Serialize;
use std::sync::Arc;
use std::{env, path::PathBuf};
use tower_http::cors::CorsLayer;
use tracing::{error, info, warn};

/// Price data point returned by the API
#[derive(Debug, Serialize)]
struct PriceDataPoint {
    date: String,
    close: f64,
    rsi: Option<f64>,
    usd_rate: Option<f64>,
}

/// Application state holding the database connection
struct AppState {
    db_path: PathBuf,
}

fn parse_allowed_origins() -> Vec<HeaderValue> {
    let default_origins = "http://localhost:3000,http://127.0.0.1:3000,https://dca.btc.sv";
    let raw_origins = env::var("ALLOWED_ORIGINS").unwrap_or_else(|_| default_origins.to_string());

    raw_origins
        .split(',')
        .filter_map(|origin| {
            let trimmed = origin.trim();
            if trimmed.is_empty() {
                return None;
            }

            match HeaderValue::from_str(trimmed) {
                Ok(value) => Some(value),
                Err(e) => {
                    warn!(
                        "Ignoring invalid ALLOWED_ORIGINS entry '{}': {}",
                        trimmed, e
                    );
                    None
                }
            }
        })
        .collect()
}

impl AppState {
    fn open(&self) -> rusqlite::Result<Connection> {
        // A missing data file must not be recreated as an empty database.
        Connection::open_with_flags(&self.db_path, OpenFlags::SQLITE_OPEN_READ_ONLY)
    }
}

fn data_ready(conn: &Connection) -> rusqlite::Result<bool> {
    conn.query_row(
        "SELECT EXISTS(SELECT symbol, date, close, rsi FROM price_data WHERE close > 0)
            AND EXISTS(SELECT date FROM usd_rates WHERE eur > 0 AND gbp > 0
                AND cny > 0 AND hkd > 0 AND jpy > 0)",
        [],
        |row| row.get(0),
    )
}

/// Data readiness checks availability, not market freshness.
async fn health(State(state): State<Arc<AppState>>) -> Result<&'static str, StatusCode> {
    let result =
        tokio::task::spawn_blocking(move || state.open().and_then(|conn| data_ready(&conn))).await;
    match result {
        Ok(Ok(true)) => Ok("OK"),
        Ok(Ok(false)) => Err(StatusCode::SERVICE_UNAVAILABLE),
        Ok(Err(e)) => {
            error!("Health check database error: {}", e);
            Err(StatusCode::SERVICE_UNAVAILABLE)
        }
        Err(e) => {
            error!("Health check task failed: {}", e);
            Err(StatusCode::SERVICE_UNAVAILABLE)
        }
    }
}

/// Get historical price data for a symbol
async fn get_history(
    Path(symbol): Path<String>,
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<PriceDataPoint>>, (StatusCode, String)> {
    // Validate symbol
    let valid_symbols = [
        // Crypto
        "BTC", "ETH", "BNB", "SOL", "XRP", "LTC", // Global Equity
        "VWRA", "IWDA", "VT", // Regional Equity
        "CSPX", "VTI", "EXSA", "VWO", // Fixed Income (Bonds)
        "BND", "EMB", // Commodities
        "GLD", "DBC", // Real Estate (REITs)
        "VNQ", // Thematic & Sector
        "QQQ", "ICLN", "VHYL",
    ];
    let symbol_upper = symbol.to_uppercase();

    if !valid_symbols.contains(&symbol_upper.as_str()) {
        return Err((
            StatusCode::BAD_REQUEST,
            format!("Invalid symbol: {}", symbol),
        ));
    }

    let query_symbol = symbol_upper.clone();
    let data = tokio::task::spawn_blocking(move || {
        let conn = state.open().map_err(|e| {
            error!("Database open error ({}): {}", state.db_path.display(), e);
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                "Internal server error".to_string(),
            )
        })?;
        load_history(&conn, &query_symbol).map_err(|e| {
            error!("Database query error for {}: {}", query_symbol, e);
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                "Internal server error".to_string(),
            )
        })
    })
    .await
    .map_err(|e| {
        error!("History query task failed for {}: {}", symbol_upper, e);
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            "Internal server error".to_string(),
        )
    })??;

    if data.is_empty() {
        return Err((
            StatusCode::NOT_FOUND,
            format!("No data found for symbol: {}", symbol_upper),
        ));
    }

    info!("Returning {} records for {}", data.len(), symbol_upper);
    Ok(Json(data))
}

// Preserve the local close and RSI. Only a rate available on or before the
// session can be used, with a bounded carry over ECB holidays.
fn load_history(conn: &Connection, symbol: &str) -> rusqlite::Result<Vec<PriceDataPoint>> {
    let sql = match symbol {
        "EXSA" | "VHYL" => {
            "
            SELECT p.date, p.close, p.rsi,
                (SELECT CASE p.symbol WHEN 'EXSA' THEN eur ELSE gbp END
                 FROM usd_rates
                 WHERE date BETWEEN date(p.date, '-7 days') AND p.date
                 ORDER BY date DESC LIMIT 1)
            FROM price_data p WHERE p.symbol = ? ORDER BY p.date"
        }
        _ => "SELECT date, close, rsi, 1.0 FROM price_data WHERE symbol = ? ORDER BY date",
    };
    conn.prepare(sql)?
        .query_map([symbol], |row| {
            Ok(PriceDataPoint {
                date: row.get(0)?,
                close: row.get(1)?,
                rsi: row.get(2)?,
                usd_rate: row.get(3)?,
            })
        })?
        .collect()
}

// The client uses these USD-per-unit rates for dated cross rates.
#[derive(Debug, Serialize)]
struct Rates {
    date: String,
    eur: f64,
    gbp: f64,
    cny: Option<f64>,
    hkd: Option<f64>,
    jpy: Option<f64>,
}

fn load_rates(conn: &Connection) -> rusqlite::Result<Vec<Rates>> {
    conn.prepare("SELECT date,eur,gbp,cny,hkd,jpy FROM usd_rates ORDER BY date")?
        .query_map([], |row| {
            Ok(Rates {
                date: row.get(0)?,
                eur: row.get(1)?,
                gbp: row.get(2)?,
                cny: row.get(3)?,
                hkd: row.get(4)?,
                jpy: row.get(5)?,
            })
        })?
        .collect()
}

async fn get_rates(State(state): State<Arc<AppState>>) -> Result<Json<Vec<Rates>>, StatusCode> {
    let rows = tokio::task::spawn_blocking(move || state.open().and_then(|conn| load_rates(&conn)))
        .await
        .map_err(|e| {
            error!("Exchange rates task failed: {}", e);
            StatusCode::INTERNAL_SERVER_ERROR
        })?
        .map_err(|e| {
            error!("Exchange rates unavailable: {}", e);
            StatusCode::INTERNAL_SERVER_ERROR
        })?;
    if rows.is_empty() {
        return Err(StatusCode::NOT_FOUND);
    }
    Ok(Json(rows))
}

#[tokio::main]
async fn main() {
    // Initialize tracing
    tracing_subscriber::fmt::init();

    // Database path can be overridden for deployments/tests.
    let default_db_path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../collector/data.db");
    let db_path = env::var("DB_PATH")
        .map(PathBuf::from)
        .unwrap_or(default_db_path);

    if !db_path.exists() {
        error!("Database not found at {}", db_path.display());
        error!("Run collector: cd ../collector && python collector.py --full");
        std::process::exit(1);
    }

    let state = Arc::new(AppState { db_path });

    // CORS configuration
    let allowed_origins = parse_allowed_origins();
    if allowed_origins.is_empty() {
        warn!("No valid CORS origins configured via ALLOWED_ORIGINS");
    }
    let cors = CorsLayer::new()
        .allow_origin(allowed_origins)
        .allow_methods([Method::GET, Method::OPTIONS])
        .allow_headers([ACCEPT, CONTENT_TYPE]);

    // Build router
    let app = Router::new()
        .route("/api/rates", get(get_rates))
        .route("/health", get(health))
        .route("/api/history/{symbol}", get(get_history))
        .layer(cors)
        .with_state(state);

    let bind_addr = env::var("BIND_ADDR").unwrap_or_else(|_| "127.0.0.1:3001".to_string());
    info!("Starting API server on {}", bind_addr);

    let listener = match tokio::net::TcpListener::bind(&bind_addr).await {
        Ok(listener) => listener,
        Err(e) => {
            error!("Failed to bind {}: {}", bind_addr, e);
            std::process::exit(1);
        }
    };

    if let Err(e) = axum::serve(listener, app).await {
        error!("API server error: {}", e);
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn readiness_requires_usable_price_and_rate_data() {
        let conn = Connection::open_in_memory().unwrap();
        assert!(data_ready(&conn).is_err());
        conn.execute_batch(
            "CREATE TABLE price_data(symbol TEXT, date TEXT, close REAL, rsi REAL);
             CREATE TABLE usd_rates(date TEXT, eur REAL, gbp REAL, cny REAL, hkd REAL, jpy REAL);
             INSERT INTO price_data VALUES ('BTC','2025-01-02',10,NULL);",
        )
        .unwrap();
        assert!(!data_ready(&conn).unwrap());
        conn.execute_batch("INSERT INTO usd_rates VALUES ('2025-01-02',1,1.2,0.14,0.13,0.007);")
            .unwrap();
        assert!(data_ready(&conn).unwrap());
    }

    #[test]
    fn read_endpoints_do_not_create_missing_files() {
        let state = AppState {
            db_path: env::temp_dir().join(format!("missing-history-{}.db", std::process::id())),
        };
        assert!(state.open().is_err());
        assert!(!state.db_path.exists());
    }

    #[test]
    fn rates_are_ordered_and_missing_rates_stay_unknown() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE usd_rates(date TEXT,eur REAL,gbp REAL,cny REAL,hkd REAL,jpy REAL);
            INSERT INTO usd_rates VALUES ('2024-01-02',1,1.2,0.14,0.13,0.007),('2024-01-01',1,1.2,NULL,NULL,NULL);").unwrap();
        let rates = load_rates(&conn).unwrap();
        assert_eq!(rates[0].cny, None);
        assert_eq!(rates[1].hkd, Some(0.13));
        assert_eq!(rates[1].jpy, Some(0.007));
    }

    #[test]
    fn fx_is_local_to_the_listing_and_never_looks_ahead() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "
            CREATE TABLE price_data(symbol TEXT, date TEXT, close REAL, rsi REAL);
            CREATE TABLE usd_rates(date TEXT PRIMARY KEY, eur REAL, gbp REAL);
            INSERT INTO usd_rates VALUES ('2025-01-03',1.1,1.3),('2025-01-07',1.2,1.4);
            INSERT INTO price_data VALUES
              ('EXSA','2025-01-02',10,20), ('EXSA','2025-01-06',10,30),
              ('VHYL','2025-01-07',10,40), ('VHYL','2025-01-15',10,50),
              ('VT','2025-01-02',10,60);
        ",
        )
        .unwrap();
        let eur = load_history(&conn, "EXSA").unwrap();
        let gbp = load_history(&conn, "VHYL").unwrap();
        assert_eq!(eur[0].usd_rate, None);
        assert_eq!(eur[1].usd_rate, Some(1.1));
        assert_eq!(gbp[0].usd_rate, Some(1.4));
        assert_eq!(gbp[1].usd_rate, None);
        assert_eq!(load_history(&conn, "VT").unwrap()[0].usd_rate, Some(1.0));
    }

    #[tokio::test]
    async fn rates_endpoint_returns_404_when_empty_and_ok_when_populated() {
        let db_path = env::temp_dir().join(format!("rates-test-{}.db", std::process::id()));
        let conn = Connection::open(&db_path).unwrap();
        conn.execute_batch(
            "CREATE TABLE usd_rates(date TEXT PRIMARY KEY, eur REAL, gbp REAL, cny REAL, hkd REAL, jpy REAL);",
        )
        .unwrap();
        let state = Arc::new(AppState {
            db_path: db_path.clone(),
        });
        assert_eq!(
            get_rates(State(state.clone())).await.unwrap_err(),
            StatusCode::NOT_FOUND
        );
        conn.execute(
            "INSERT INTO usd_rates VALUES ('2025-01-02', 1.1, 1.3, NULL, 0.13, 0.007)",
            [],
        )
        .unwrap();
        drop(conn);
        let Json(rows) = get_rates(State(state)).await.unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].cny, None);
        let _ = std::fs::remove_file(db_path);
    }
}

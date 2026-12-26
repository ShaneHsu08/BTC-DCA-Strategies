# DCA Strategy Simulator
[中文版](README_zh.md)

<div align="center"><h1><a href=https://dca.btc.sv>Online Demo</a></h1></div>

A React-based web application for comparing different Dollar-Cost Averaging (DCA) strategies. Compare up to eight strategies on one asset or on a weighted portfolio of crypto assets and ETFs. Study historical starting dates, funding limits and parameter sensitivity. Build a weighted portfolio and compare rebalancing policies in six account currencies.

## About DCA

### Why DCA?
- Optimistic about the long-term value of BTC, but want to avoid the timing risk of a lump-sum investment, so spread out the buying times to reduce overall risk.
- Optimistic about the long-term value of BTC, but want to build a position gradually due to limited funds.
- Although unable to predict BTC's short-term trends, believe it has long-term holding value, and hope to use DCA to spread out volatility risk and accumulate some BTC at a relatively low average price.
- There is a need for "forced savings and long-term BTC accumulation." By using DCA, you can convert small, leftover funds each month (such as salary surplus) into BTC, which not only prevents idle funds or impulsive spending, but also allows you to accumulate assets over the long term.
In short, the prerequisite for DCA in any asset is that you are optimistic about its long-term value.

### Three Strategies
1. Standard DCA Strategy: Invest a fixed amount at regular intervals, such as $500 every week.
- Pros: The simplest, most exchanges support it directly, just transfer funds at a fixed time to execute the purchase.
- Cons: The same amount is invested regardless of whether the price is high or low, so the cost may be higher.
2. Dynamic DCA Strategy: Add some timing operations on top of standard DCA, most commonly using the RSI indicator (for example, RSI > 70 is considered "overbought, most people are buying," so buy less; RSI < 30 is considered "oversold, most people are selling," so buy more).
- Pros: A larger purchase at lower prices can reduce average cost. Both the cost and the drawdown depend on the realized path and funding constraints.
- Cons: Each DCA requires calculating the specific investment amount based on indicators (such as RSI), making the operation more complex than standard DCA. Some exchanges may not support it directly, so manual calculation or tools are needed.
3. Value Averaging Strategy (VA): Regularly increase the value of holdings by a fixed amount, for example, the target portfolio value increases by $500 every week. If the BTC price surges this week and the current holding value exceeds the next point on the predetermined target path, buy less or even sell the excess.
- Pros: Can be seen as a passive buy-low-sell-high strategy. In a long-term sideways market, it can lower the holding cost more quickly. The calculation is also relatively simple.
- Cons: In a market crash, a large amount of additional funds is needed, which may be difficult to execute due to budget constraints; in a market surge, a large amount of BTC needs to be sold, which is not favorable for "stackers." We can improve this by limiting the maximum amount invested or sold each time.

### When to Stop
- Fiat-based: For example, stop when the total investment reaches $100,000.
- BTC-based: For example, stop when the BTC holdings reach 1 BTC.
- Strategic take-profit: When using the value averaging strategy, if the market continues to rise and the portfolio profit reaches the preset target (or the holding cost is much lower than the current market price), you can consider taking profit and exiting, and start the next round of DCA.
- If your fundamental conviction in the long-term value of BTC changes (for example, due to fundamental regulatory risks or the underlying technology being disrupted), causing the logic of "long-term holding" to become invalid, you should immediately stop DCA to avoid continued losses.

The biggest enemy of DCA is not the market, but giving up halfway. The key is to choose a strategy that you can execute long-term and stress-free, and then stick to it like eating and sleeping.

## About This Application
- Uses real historical price data from Yahoo Finance (from 2015, subject to listing date and local coverage) via a custom backend API.
- Supports flexible investment frequencies: Daily, Weekly, or Monthly. Choose the schedule that best suits your lifestyle and cash flow.
- Trading costs default to zero. Open **Trading costs & limits** to model them.
- Results are for reference only.


## Features

### Supported Assets (21 Total)
- **Cryptocurrency**: Bitcoin (BTC), Ethereum (ETH), BNB, Solana (SOL), XRP, Litecoin (LTC)
- **Global Equity**:
  - Vanguard FTSE All-World UCITS ETF (VWRA)
  - iShares Core MSCI World UCITS ETF (IWDA)
  - Vanguard Total World Stock ETF (VT)
  - iShares Core S&P 500 UCITS ETF (CSPX)
  - Vanguard Total Stock Market ETF (VTI)
  - iShares STOXX Europe 600 UCITS ETF (EXSA)
  - Vanguard FTSE Emerging Markets ETF (VWO)
- **Fixed Income (Bonds)**:
  - Vanguard Total Bond Market ETF (BND)
  - iShares J.P. Morgan USD EM Bond ETF (EMB)
- **Commodities**:
  - SPDR Gold Shares (GLD)
  - Invesco DB Commodity Index Tracking Fund (DBC)
- **Real Estate (REITs)**: Vanguard Real Estate ETF (VNQ)
- **Thematic & Sector**:
  - Invesco QQQ Trust (QQQ)
  - iShares Global Clean Energy ETF (ICLN)
  - Vanguard FTSE All-World High Dividend Yield ETF (VHYL)

### Core Features
- **Standard DCA**: Fixed-amount periodic investment strategy
- **Dynamic DCA**: Intelligent DCA strategy based on RSI indicators
- **Value Averaging**: Value averaging strategy with limitations

### Technical Features
- 📊 Real-time data visualization (portfolio value, BTC accumulation, cost basis, etc.)
- 🌍 Multi-language support (Chinese, English, Japanese)
- 📱 Responsive design, mobile-friendly
- ⚡ Fast development environment based on Vite
- 🎨 Modern UI design (Tailwind CSS + ShadCN/UI)

## Tech Stack

### Frontend
- **Framework**: React 19 + TypeScript
- **Build Tool**: Vite
- **UI Framework**: Tailwind CSS + ShadCN/UI
- **Chart Library**: Recharts
- **Internationalization**: Custom i18n solution

### Backend
- **Data Collector**: Python 3 + yfinance + pandas
- **API Server**: Rust + axum + rusqlite
- **Database**: SQLite

## Project Structure

```
BTCStrategies/
├── backend/             # Backend services
│   ├── collector/       # Python data collector
│   │   ├── collector.py # Fetches data from Yahoo Finance
│   │   ├── requirements.txt
│   │   └── data.db      # SQLite database
│   └── api-server/      # Rust API server
│       ├── Cargo.toml
│       └── src/main.rs  # HTTP server
├── components/          # React components
│   ├── ui/             # Basic UI components
│   ├── Header.tsx      # Page header
│   ├── InputForm.tsx   # Parameter input form
│   ├── ResultsDashboard.tsx # Results display panel
│   └── ...
├── contexts/           # React contexts
├── data/              # Static data
│   └── assetRegistry.ts # Asset definitions
├── i18n/              # Internationalization
│   ├── locales/       # Language files
│   └── LanguageProvider.tsx
├── services/          # Business logic
│   ├── apiService.ts  # API client
│   └── simulationService.ts # Strategy simulation service
├── types.ts          # TypeScript type definitions
└── utils.ts          # Utility functions
```

## Quick Start

### Prerequisites
- Node.js 22.18+ (required for `npm test`; Node.js 18+ for build/dev)
- Python 3.10+
- Rust with edition 2024 support (for API server)

### Installation and Running

1. **Set up Python data collector**:
   ```bash
   cd backend/collector
   python3 -m venv venv
   source venv/bin/activate  # On Windows: venv\Scripts\activate
   pip install -r requirements.txt
   python collector.py --full  # Optional for the bundled V1.1 snapshot
   ```

2. **Start Rust API server**:
   ```bash
   cd backend/api-server
   cargo run --release
   # Server runs on http://localhost:3001
   ```

3. **Install frontend dependencies**:
   ```bash
   npm install
   ```

4. **Start frontend development server**:
   ```bash
   npm run dev
   ```

5. **Access the application**:
   Open browser and visit `http://localhost:3000`

### Build for Production

```bash
npm run build
```

## User Guide

### 1. Set Parameters
- **Investment Budget**: Set base investment amount per period
- **Investment Frequency**: Choose between Daily, Weekly, or Monthly
- **Time Range**: Select simulation start and end dates
- **Dynamic DCA Parameters**: Configure RSI thresholds and corresponding investment amounts
- **Value Averaging Parameters**: Set target growth and buy/sell limits

### 2. Run Simulation
Click the "Run Simulation" button, and the system will calculate the performance of the selected strategies based on historical data.

### 3. Analyze Results
- View key metric comparisons (ROI, BTC accumulation, maximum drawdown, etc.)
- Analyze portfolio value trends over time
- Compare capital efficiency of different strategies

## Strategy Descriptions

### Standard DCA
- Invest a fixed amount at regular intervals (Daily/Weekly/Monthly)
- Simple to execute, low psychological pressure
- Suitable for long-term investors

### Dynamic DCA
- Adjust investment amount based on RSI indicators
- RSI < custom threshold: Increase investment (oversold market)
- RSI > custom threshold: Decrease investment (overbought market)
- Balance risk and return

### Value Averaging
- Goal: Portfolio value increases by a fixed amount each period
- Buy when below target, sell when above target
- Set buy/sell limits to avoid extreme operations


## V3.1 portfolio strategy research

Choose **Portfolio**, edit the target weights and select a rebalancing rule. **Strategies** includes standard DCA, RSI-based DCA and VA by default. Enable any of the five optional strategies and run the simulation. Each strategy has its own cash, holdings and cost basis. Select a strategy in the comparison table or the selector to inspect its valuation, risk contributions, allocations, orders and no-rebalance reference. The time-weighted return chart compares paths after removing external deposits.

### Signals and orders

The portfolio signal index starts at 100. At each common close it compounds the target-weighted arithmetic return of the constituents in the account currency. It is used only to compute indicators. RSI uses Wilder smoothing over 14 changes. Moving-average and drawdown tiers use the same index. All three signals use only information through the preceding common close. Missing RSI or insufficient moving-average history selects the base budget. Earlier common sessions warm up indicators without carrying holdings into the range.

Each strategy sizes a single account-level request before allocation. VA targets the actual market value of invested holdings, excluding cash. It sizes the required cash including listing-specific fees and applies the cap once across the portfolio. The VA sell cap limits the requested reduction in exposure. A simultaneous rebalance can sell additional units to fund other holdings. VA reductions are proportional to existing holding values unless netted into a simultaneous rebalance. The proceeds remain available for later purchases. Buy-only VA, disabled VA sales and new-cash-only allocation prohibit sales, including internal switches for these accounts.

In both account types, **As needed** invests the opening purchase at the first available close, subject to the deposit cap and execution constraints. The actual marked opening purchase seeds the VA target, then the path increases by the specified amount each period. Subsequent buys reuse available cash before drawing further deposits. A skipped strategy order draws no new funds. **Equal budget** initially holds the reserve as cash and credits identical deposits on each scheduled date or on the first common session of each month. A shortfall reduces or skips the entire requested buy before assigning funds across assets. Rebalancing cannot spend the uncommitted reserve. Cash earmarked for a whole-share purchase remains available for that asset until a rebalance. The lump-sum strategy requests the full scheduled standard budget only once. Later deposits do not retry that request.

### Portfolio studies

Rolling returns, funding stress and both sensitivity grids use the same portfolio execution engine. Only common observations enter these studies. Each window and each side of the chronological split starts a fresh account. The pressure replay separates external funding demand from internal, sale-funded rebalancing. A complete cut in recurring deposits can leave a zero-balance account. The heat maps use portfolio RSI or actual portfolio VA, respectively. The controls and ranking rules follow the research conventions below.

The Excel workbook adds a strategy comparison sheet to the selected strategy's detailed report. Daily rows include the prior index RSI, request, funded buy budget and shortfall. **Portfolio orders** separates these strategy requests from actual constituent fills. Study CSVs identify the allocation, account currency, funding mode and rebalancing rule.

## V3.0 portfolios and currencies

Choose **Portfolio**, set positive weights for two or more distinct assets and run the simulation. Weights must sum to 100%. The editable example uses BTC (30%), VT (50%), BND (10%) and GLD (10%). Adding or removing a row redistributes weights equally. Saved plans and shared links include allocations, currency, policy and drift threshold. Older plans open in single-asset mode with USD as the account currency.

### Funding and execution

Each simulated portfolio has one cash balance. Initial cash is invested immediately in the default as-needed mode. The base budget sets the standard DCA request. The deposit cap includes the initial cash. Unspent cash earns the configured cash rate. The reference portfolio uses the same strategy, funding policy and execution costs without rebalancing. In as-needed mode the strategy can request a different amount as its holdings change. Regular purchases retain the unspent budget of each asset between dates so that small contributions can accumulate to buy a whole share.

Only dates with observed adjusted closes for **every** constituent enter planning, valuation, correlation and risk. Use the displayed common date range to check coverage. Mixed crypto and ETF portfolios omit weekends and different exchange holidays. Closing times across markets may differ. The single-asset mode retains its own exchange calendar and uses the listing currency for signal indicators.

| Policy | Execution |
| --- | --- |
| Weighted deposits | Allocate purchases by target weight. Only the strategy can initiate sales. |
| Monthly, quarterly or yearly | On the first common session of a new calendar period, sell overweight holdings and direct available cash to positive target gaps. |
| Weight drift | Check each shared session before new purchases. Trigger if any holding differs from target by at least the selected number of percentage points of invested capital. |
| New cash only | Allocate cash in proportion to funding gaps on deposit days. Never sell. |

Rebalancing releases earmarked cash, executes sales before purchases and uses a single post-deposit target value. Costs, lot sizes and order minimums may leave residual cash or drift. The account cannot borrow or short. The order log records skipped and filled orders. Rebalance counts include only dates with executed adjustments.

### Currency and FX history

Choose USD, EUR, GBP, CNY, HKD or JPY. Changing the currency keeps all numeric budget and fee inputs unchanged. A budget of 500 means 500 units of the newly selected currency. Historical values are computed in the chosen currency, including single-asset research. Single-asset signals use local adjusted closes. Portfolio signals use the account-currency index. The API provides USD per unit of quote currency and a separate `GET /api/rates` series with USD per unit of each non-USD account currency. The engine multiplies the local price by the first rate and divides by the second. Matching quote and account currencies require no conversion. Cross-currency orders incur the configured FX charge.

The bundled database contains the extended rate history. For a separate V1.1 or V2.0 database, back it up and run the updated collector once to add columns and populate the [ECB history](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html). Update the API and frontend together. Confirm the ECB import succeeded before running non-USD accounts. No future or more than seven-day-old rate is used.

### Correlation and risk

Use all common returns or a lookback of 30, 90 or 252 intervals, limited by coverage. Invalid daily gaps are excluded within that window without backfilling older observations. Degenerate variance has no defined relative risk shares. At least three common closes are required. Pearson correlations and sample covariances use consecutive simple returns in the account currency. The annualization factor is 365 for crypto-only portfolios and 252 otherwise.

The risk panel uses either static target weights or the final weights relative to total account value, treating cash as zero variance. It estimates the volatility of that fixed mix over the chosen sample. With covariance matrix Σ, weights w and annualization factor A, annual volatility is √(A × wᵀΣw). Each asset's relative contribution is wᵢ(Σw)ᵢ / (wᵀΣw). Its contribution in percentage points is its share times annualized volatility in percent. Negative contributions are retained. Undefined correlations and risk shares display a dash. See [HKUST portfolio risk decomposition](https://palomar.home.ece.ust.hk/MAFS6010R_lectures/slides_risk_parity_portfolio.html).

The portfolio workbook contains summary, settings, allocation, daily values, orders, correlation and strategy comparison sheets. Risk exports use the current window and weight selection. CSV exports include every order regardless of the on-screen filter. Print / PDF includes the overview and risk tables.

## V2.0 research tools

Open **Strategies** to add benchmarks, then run the backtest. Research tabs use the last completed settings. Choose the selected date range or all available history. A separate browser worker runs each study and stops when the inputs or tab change. Use **Export study CSV** to download the underlying observations. The overview retains its own ledger, workbook, print and comparison controls.

The original three strategies remain enabled. Five optional strategies share the same price series, fees, funding rules, trading calendar and settlement code.

| Strategy | Order rule |
| --- | --- |
| Lump sum | On the first order date request the standard per-order budget times the number of scheduled sessions. In equal-budget mode only funds already deposited are available. The shortfall policy applies once. For a fully funded comparison, use an initial reserve and set subsequent deposits to zero. |
| Moving average | Multiply the base budget by the trailing arithmetic mean divided by the previous close. Both use local adjusted closes through the prior session. Default to 200 sessions, clamp to 0.5–2 times the budget and use the base budget during warm-up. |
| Drawdown tiers | Measure the prior local close against the highest available local close through that date. Each full drawdown step adds half a base budget, up to three base budgets. The default step is 10 percentage points. |
| Buy-only VA | Follow the same VA target and purchase cap, with no sales. |
| Annual step-up | Compound the order amount on each anniversary of the first scheduled purchase, at 5% by default. Equal-budget deposits remain unchanged. |

### Rolling returns

Choose a 1, 3, 5 or 10-year holding period and a 1, 3, 6 or 12-month start interval. Each run starts with a fresh account and retains pre-window signals. Calendar windows start on the original day of month, clamped in short months, and end the day before the anniversary. Incomplete trailing windows are omitted. Gaps longer than seven days at a boundary or inside a window exclude that window. The heat map shows XIRR by start month. Select a cell to see the actual observation dates.

The profit share counts active windows with positive net profit. Win shares rank defined XIRRs from at least two active strategies and split tied wins. Sample counts may differ. The median and 90th percentile of maximum drawdown use linear interpolation. Overlapping historical periods are correlated and do not estimate independent future probabilities.

### Funding stress

Choose **Equal budget** to configure reserve, deposit timing, deposit limit, interest and shortfall handling. The study always compares two equal-budget runs. It cuts recurring deposits by 0–100% while preserving the initial reserve. For historical crises use the backtest dates to select the event.

The demand replay runs the same strategies with unrestricted cash. Peak monthly demand sums single-asset purchase debits including fees, or portfolio commitments after releasing any prior earmarks. Internal switches do not require outside funding. Peak daily purchases include all filled purchases that day. A standalone order below the minimum even at full funding does not create a cash gap. A portfolio can retain an allocation toward a later whole-share purchase, so the account-level commitment still counts. Reserved cash earns interest until spent. A streak counts successive scheduled orders above the base budget. Extra reserve is the largest discounted cash deficit before an executable order, allowing for net sales, interest and actual scheduled deposits. It assumes an extra opening buffer outside any cap and enough cash to submit the full requested amount before lot rounding. The cumulative sum of order gaps can count a shortage repeatedly. Loss duration counts calendar days from portfolio value falling below cumulative deposits to recovery or the final observation. An open loss is flagged.

### Sensitivity

A 5×5 grid varies the extreme RSI thresholds or the VA growth and buy cap as multiples of the base budget. Inner RSI thresholds remain fixed. Incompatible pairs are skipped. The first 70% of observations determine the highlighted training XIRR. The last 30% start with fresh balances and retain historical indicators and the original weekly or monthly calendar anchor. No holdout values enter the initial selection. Each panel has its own color scale. The near-best group is within 0.5 percentage points of the top training XIRR. Its holdout range is descriptive and depends on this particular split.

Saved V1.2 plans and links load with the three original strategies. V2.0 plan links also carry the new strategy selection and settings. Research controls are session-only.

## V1.2 budgeting, execution and reports

**As needed** retains the original funding model. **Equal budget** credits all selected accounts with the same amounts on the same dates, including when a strategy skips a trade. Enter a reserve and choose deposits on scheduled trading days or the first available session of each calendar month. The first deposit can coincide with the reserve. A blank recurring amount follows the base budget. A zero deposit cap is unlimited. The cap includes the reserve. Idle cash compounds at the selected effective annual rate using actual days over 365. A cash shortfall triggers either a partial fill or a skipped order. The sum of gaps measures unmet requests across dates and can count repeated requests for the same funds.

Buy budgets include commission and FX charges. A sale request limits gross proceeds. Each fill pays the larger of the percentage commission and the minimum fee, plus the configured FX fee when the listing and account currencies differ. The execution price moves against the order by half the full spread plus slippage. This cost is already reflected in balances. The minimum order applies to gross execution value after optional whole-share rounding. Skipped orders incur no fees. The VA target uses the marked value of holdings. Disable sales to keep existing units. Net profit equals realized plus unrealized P/L plus cash interest.

**Saved plans** stores named settings in this browser. Select a name to load it and run again. **Pin for comparison** keeps one baseline until cleared or the page is refreshed. The generated link contains all parameters including budget amounts, so share it only with intended readers. It contains no saved plan names or price history. Price history is cached until reload.

**Account activity** lists order dates, cash movements and interest. Select a date to inspect the fill and its costs. Summary and ledger CSV files cover all selected strategies. Excel adds a settings sheet. **Print / PDF** opens the browser print dialog with a compact report. All exports reflect the last completed run even when the form has unsaved changes. The activity filter and pinned comparison do not restrict or extend the export.

## Backtest conventions

- The range includes both endpoints. The engine values every available session and executes at the adjusted close with fractional units by default. Daily means one order per session. Weekly and monthly schedules default to the start date's weekday or day of month. Missing month days clamp to month end. Closed dates move to the next available session within seven calendar days and within the range. Multiple due dates rolling to the same session are combined into one scheduled decision. Later dates retain the original anchor.
- Dynamic DCA uses the previous available session's local-price Wilder RSI (14 changes), even for the first trade. The result reports how many orders used the base budget because a signal was unavailable.
- The default account currency is USD. EXSA and VHYL use EUR and GBP quotes respectively. The API returns the local close plus `usd_rate`, using [ECB reference rates](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html) from the session date or up to seven calendar days earlier. Missing rates block the run. Adjusted historical units can differ from actual broker balances.
- Value averaging targets holdings only. Sales preserve the average unit cost and remain in cash, earning zero interest by default. Purchases spend cash first. External deposits cover the balance. Total value includes cash. ROI compares total value with cumulative external deposits. XIRR annualizes dated deposits against terminal value on an actual/365 basis.
- The reported ROI divides net profit by cumulative deposits. With no funded balance, ROI, time-weighted return and drawdown are unavailable. XIRR requires a positive terminal value net of all final-day deposits and at least one earlier deposit. It uses [actual dates over 365 days](https://support.microsoft.com/en-us/excel/functions/xirr-function). An unrepresentable rate is left blank.
- Single-asset and portfolio accounts use the same linked return calculation. First revalue existing holdings and accrued cash relative to the previous close. Then multiply by the closing value divided by pre-trade value plus the new deposit. This isolates the external flow and includes all transaction costs. Drawdown uses the peak of the linked NAV series, starting at one. Unrealized loss uses the remaining position at each close.
- Annualized Sharpe uses sample volatility, a zero risk-free rate and 365 crypto or 252 exchange sessions per year. Opening costs enter the first holding interval without adding an extra return sample. Fewer than two intervals, zero volatility or an invalid gap suppress the ratio. Crypto intervals require consecutive calendar days. Exchange intervals allow weekends and holidays up to seven days. Risk estimates use only eligible intervals. Undefined statistics and inactive strategies are excluded from rankings.
- VA and rebalancing use same-close valuation and execution as a modeling assumption. A live order cannot be assumed to fill at that exact closing price. The lump-sum benchmark uses the simulated schedule count, so it is a retrospective capital comparison. Historical results are sensitive to price coverage, costs and the chosen period.

### Updating and testing

The API opens SQLite read-only. The health endpoint checks for usable price and exchange-rate tables and returns HTTP 503 on a failed check. It does not measure freshness. The collector rejects a partial replacement of an adjusted price series to avoid mixing adjustment bases. The bundled database includes rebuilt RSI and the ECB rates table. For a separate pre-V1.1 database, back it up and run `python collector.py --full` in the collector environment before serving it. Deploy the updated API and frontend together. Regular runs refresh the previous close and rebuild the indicator from the merged series.

From the repository root, with the collector environment active and dependencies installed, run the offline checks below. The TypeScript tests use Node.js 22.18+.

```sh
npm test
npx tsc --noEmit
npm run build
python -m unittest discover -s backend/collector
cargo test --locked --manifest-path backend/api-server/Cargo.toml
```

## Data Description

- Real historical price data fetched from Yahoo Finance (from 2015, subject to listing date and local coverage)
- Keep `backend/collector/verified_closes.csv` alongside the collector. It records 12 verified London and Xetra closes missing from the December 2026 Yahoo download. The loader preserves primary observations and fills only the listed gaps when the adjustment factors from the two surrounding sessions agree. Each row links to its price source.
- Data stored in SQLite database and served via Rust API
- Includes RSI technical indicator calculations for supported assets
- Run `python collector.py` daily to update with latest prices

## Development Guide

### Adding New Strategies
1. Define new strategy types in `types.ts`
2. Implement strategy logic in `simulationService.ts`
3. Add parameter inputs in `InputForm.tsx`
4. Display results in `ResultsDashboard.tsx`

### Internationalization
- Add new language files in `i18n/locales/`
- Register new languages in `LanguageProvider.tsx`
- Use `useLanguage` hook to get translated text

## Deployment

### Build
```bash
npm run build
```

### Preview
```bash
npm run preview
```

## Contributing

Welcome to submit Issues and Pull Requests to improve this project.

## Disclaimer

This tool is for educational and research purposes only and does not constitute investment advice. Investment involves risks, please make decisions carefully.

## License

MIT License

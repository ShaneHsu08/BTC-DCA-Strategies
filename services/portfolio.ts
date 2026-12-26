import type { SimulationParams, PriceDataPoint, Rebalancing, Currency, StrategyName } from '../types';
import { getAssetById } from '../data/assetRegistry.ts';
import { schedule, validSessions, validateSimulationParams, marketSignals, orderPlanner, strategyNames, type MarketSignal } from './simulationService.ts';
import { executionRules } from './execution.ts';
import { basePrice } from './currency.ts';
import { isSessionInterval, performanceTracker, xirr } from './metrics.ts';

export type Histories = Record<string, PriceDataPoint[]>;
export interface Session { date: string; prices: number[] }
export type Order = ReturnType<ReturnType<typeof executionRules>['execute']> & {
    date: string; asset: string; price: number; requested: number; reason: 'deposit' | 'rebalance' | 'contributions' | 'vaSale';
    cash: number; units: number; averageCost: number; realized: number;
};

const sum = (values: number[]) => values.reduce((a,b) => a+b, 0);

function byDate(rows: PriceDataPoint[]) {
    return new Map(validSessions(rows).map(p => [p.date,p]));
}

function intersection(maps: ReturnType<typeof byDate>[]) {
    return maps.length ? [...maps[0].keys()].filter(d => maps.every(s => s.has(d))) : [];
}

export function commonDates(histories: Histories) {
    return intersection(Object.values(histories).map(byDate));
}

export interface PortfolioSession extends Session { prior?: MarketSignal }

// A cash-flow-free, constant-target-weight return index. It supplies signals
// only. Executed trades and NAV are always calculated on the actual holdings.
export function portfolioSessions(params: SimulationParams, histories: Histories, fullHistory = false): PortfolioSession[] {
    validateSimulationParams({ ...params, portfolio:true });
    const items = params.allocations!;
    const ids = items.map(r => r.asset);
    if (ids.some(id => !histories[id]?.length)) throw new Error('Not enough data for portfolio.');
    const maps = ids.map(id => byDate(histories[id].filter(p => fullHistory || p.date <= params.endDate)));
    const dates = intersection(maps);
    const quotes = ids.map(id => getAssetById(id)!.quoteCurrency);
    const sessions: Session[] = [];
    for (const date of dates) {
        try {
            sessions.push({ date, prices: maps.map((map,i) => basePrice(map.get(date)!, quotes[i], params.currency)) });
        } catch (e) {
            // Restart warm-up after a missing pre-window FX rate. Never bridge
            // the gap, and never silently drop an invalid in-window session.
            if (fullHistory || date >= params.startDate || !(e instanceof Error) || e.message !== 'Missing FX rate') throw e;
            sessions.length = 0;
        }
    }
    let close = 100, up = 0, down = 0;
    const index = sessions.map(({date, prices}, i) => {
        if (i) {
            const change = close * sum(prices.map((price,k) =>
                items[k].weight / 100 * (price / sessions[i-1].prices[k] - 1)));
            close += change;
            up = (i <= 14 ? up : up * 13/14) + Math.max(change,0)/14;
            down = (i <= 14 ? down : down * 13/14) + Math.max(-change,0)/14;
        }
        const rsi = i < 14 ? undefined : up + down ? 100 * (up / (up + down)) : 50;
        return {date,close,rsi};
    });
    const signals = marketSignals(index,params.maSessions ?? 200);
    return sessions.map((s,i) => ({ ...s, prior: signals[i-1] }));
}

function period(date: string, rule: Rebalancing) {
    if (rule === 'yearly') return date.slice(0,4);
    if (rule === 'quarterly') return date.slice(0,4) + Math.floor((Number(date.slice(5,7))-1)/3);
    return date.slice(0,7);
}

export function replay(params: SimulationParams, sessions: PortfolioSession[], rule: Rebalancing,
    strategyName: StrategyName, details = true) {
    if (sessions.length < 2) throw new Error('Not enough data for portfolio.');
    const fixed = params.fundingMode === 'fixed';
    const buyOnly = strategyName === 'buyOnlyVa' ||
        (strategyName === 'valueAveraging' && params.allowSales === false);
    const noSales = rule === 'contributions' || buyOnly;
    const items = params.allocations!;
    const weights = items.map(a => a.weight / 100);
    const rules = items.map(({asset}) => {
        const a = getAssetById(asset)!;
        return executionRules({ ...params, allowSales: true }, a.quoteCurrency !== (params.currency ?? 'USD'), a.unit === 'shares');
    });
    const due = schedule(params, sessions);
    if (!due.size && !params.initialCash && !(fixed && params.fundingFrequency === 'monthly')) {
        throw new Error('Not enough data for the selected schedule.');
    }
    const impact = ((params.spreadPct ?? 0) / 2 + (params.slippagePct ?? 0)) / 100;
    const hasCosts = !!(params.commissionPct || params.minCommission || params.fxFeePct || impact);
    const va = strategyName === 'valueAveraging' || strategyName === 'buyOnlyVa';
    let openingValue = 0;
    // Allocate the available cash to the requested marked proportions.
    // With minimum fees, simply scaling the full-size costs distorts small lots.
    function costShares(proportions: number[], pool: number) {
        const total = sum(proportions);
        if (!total || !pool) return proportions;
        const unit = proportions.map(v => v / total);
        const costs = (value: number) => rules.map((r,k) => r.buyCost(unit[k] * value));
        if (!params.minCommission) return costs(pool);
        if (pool <= params.minCommission * unit.filter(w => w > 0).length) return proportions;
        let low = 0, high = pool;
        for (let i = 0; i < 48; i++) {
            const mid = (low + high) / 2;
            if (sum(costs(mid)) <= pool) low = mid;
            else high = mid;
        }
        return costs(high);
    }
    // Estimate net marked capital added by cashAmount across positive rebalance
    // gaps, so transaction fees do not inflate target weights into spurious buys.
    function netAdded(cashAmount: number, values: number[], invested: number, out: number) {
        if (cashAmount <= 0 || !hasCosts) return cashAmount;
        const costOf = (m: number) => {
            const t = Math.max(0, invested + m - out);
            const pos = values.map((v,k) => { const g = t * weights[k] - v; return g > 1e-8 ? g : 0; });
            const totalPos = sum(pos);
            const parts = totalPos > 0 ? pos.map(g => m * g / totalPos) : weights.map(w => m * w);
            return sum(rules.map((r,k) => r.buyCost(parts[k])));
        };
        let low = 0, high = cashAmount;
        for (let j = 0; j < 48; j++) {
            const mid = (low + high) / 2;
            if (costOf(mid) <= cashAmount) low = mid;
            else high = mid;
        }
        return low;
    }
    let stepValues: number[] = [];
    let stepDirect = false;
    const request = orderPlanner(params, strategyName, due, gap => {
        if (gap < 0) return noSales ? 0 : Math.max(-params.vaMaxSellCap, gap * (1 - impact));
        if (gap < 1e-9) return 0;
        let portions = weights;
        const invested = sum(stepValues);
        if (stepDirect && invested > 0) {
            const target = invested + gap;
            const positive = stepValues.map((v,k) => { const g = target * weights[k] - v; return g > 1e-8 ? g : 0; });
            const totalPos = sum(positive);
            if (totalPos > 0) portions = positive.map(g => g / totalPos);
        }
        // Apply the VA cap exactly once, across all listings.
        return Math.min(params.vaMaxBuyCap, sum(rules.map((r,k) => r.buyCost(gap * portions[k]))));
    });
    let tradeCount = 0, shortfallCount = 0, shortfallUsd = 0;
    const holdings = items.map(() => ({ units: 0, averageCost: 0, realized: 0, fees: 0 }));
    const orders: Order[] = [];
    // Retain unspent allocations between regular buys. Otherwise a small
    // recurring contribution may never accumulate enough for a whole share.
    let reserved = items.map(() => 0);
    let cash = 0, deposits = 0, fees = 0, interest = 0, purchases = 0, sales = 0;
    const annual = items.every(a => getAssetById(a.asset)!.category === 'crypto') ? 365 : 252;
    const performance = performanceTracker(annual);
    let rebalances = 0;
    const points = sessions.map(({ date, prices }, i) => {
        const previous = sessions[i-1];
        const elapsed = previous ? (Date.parse(date) - Date.parse(previous.date)) / 86400000 : 0;
        const earned = cash * Math.expm1(Math.log1p((params.cashRate ?? 0) / 100) * elapsed / 365);
        cash += earned;
        interest += earned;
        const values = holdings.map((h,k) => h.units * prices[k]);
        const invested = sum(values);
        const before = invested + cash;
        const scheduled = due.has(date);
        const opening = i === 0 ? params.initialCash ?? 0 : 0;
        const payday = params.fundingFrequency === 'monthly'
            ? !previous || date.slice(0,7) !== previous.date.slice(0,7) : scheduled;
        // Measure price drift on invested capital before any new money is allocated.
        const drift = invested ? Math.max(...values.map((v,k) => Math.abs(v / invested - weights[k]))) : 0;
        const calendar = rule === 'monthly' || rule === 'quarterly' || rule === 'yearly';
        const trigger = drift > 1e-10 && (calendar ? period(date,rule) !== period(previous.date,rule)
            : rule === 'threshold' && drift * 100 + 1e-9 >= (params.thresholdPct ?? 5));
        stepValues = values;
        stepDirect = trigger || (rule === 'contributions' && drift > 1e-10);
        const requested = scheduled ? request(date, sessions[i].prior, invested - openingValue) : 0;
        const earmarked = Math.min(cash, sum(reserved));
        // VA sizes a fresh total gap each time. Unfilled prior allocations
        // already finance part of that gap, unlike incremental DCA orders.
        const released = scheduled && va ? earmarked : 0;
        const available = cash - earmarked + released;
        const planned = fixed ? opening + (payday ? params.recurringDeposit ?? params.baseBudget : 0)
            : opening + Math.max(0, requested - available);
        const offered = Math.min(planned, Math.max(0, (params.depositLimit || Infinity) - deposits));
        const wanted = Math.max(0,requested) + (fixed ? 0 : opening);
        const shortage = wanted - available - offered;
        const shortfall = shortage > 1e-8 ? shortage : 0;
        if (shortfall) shortfallCount++;
        shortfallUsd += shortfall;
        const skipped = shortfall > 0 && params.shortfallPolicy === 'skip';
        // A skipped order has no funding need in as-needed mode. Fixed
        // accounts still receive the same deposit irrespective of execution.
        const deposit = skipped && !fixed ? 0 : offered;
        cash += deposit;
        deposits += deposit;
        const budget = skipped ? 0 : Math.min(wanted,available + deposit);
        const directed = rule === 'contributions' && budget > 0 && invested > 0 && drift > 1e-10;
        const reason = trigger ? 'rebalance' : requested < 0 ? 'vaSale' :
            rule === 'contributions' ? 'contributions' : 'deposit';
        let filled = false, buyDebit = 0;
        function order(k: number, requested: number) {
            if (Math.abs(requested) < 1e-8) return 0;
            const h = holdings[k];
            const fill = rules[k].execute(requested, prices[k], cash, h.units);
            const debit = fill.periodInvestment + fill.commission + fill.fxFee;
            if (fill.unitsTraded > 0) {
                h.averageCost = (h.units * h.averageCost + debit) / (h.units + fill.unitsTraded);
                purchases += fill.periodInvestment;
                buyDebit += debit;
            } else if (fill.unitsTraded < 0) {
                h.realized += -debit + fill.unitsTraded * h.averageCost;
                sales -= fill.periodInvestment;
            }
            if (fill.unitsTraded) { filled = true; tradeCount++; }
            h.units += fill.unitsTraded;
            if (h.units === 0) h.averageCost = 0;
            const cost = fill.commission + fill.fxFee + fill.executionLoss;
            h.fees += cost;
            fees += cost;
            cash -= debit;
            if (Math.abs(cash) < Math.max(1e-8, Math.abs(debit) * 1e-14)) cash = 0;
            if (cash < 0 || h.units < 0 || !Number.isFinite(cash + h.units)) throw new Error('Invalid portfolio balance.');
            if (details) orders.push({ date, asset: items[k].asset, price: prices[k], requested, reason, ...fill,
                cash, units: h.units, averageCost: h.averageCost, realized: h.realized });
            return debit;
        }

        // Never spend uncommitted equal-budget cash on an internal rebalance.
        // Net simultaneous VA reductions and rebalancing before executing orders.
        const withdrawal = Math.max(0, -requested);
        const movable = budget + (earmarked - released);
        const out = withdrawal / (1 - impact);
        const netMovable = trigger || directed ? netAdded(movable, values, invested, out) : movable;
        const target = Math.max(0, invested + netMovable - out);
        const gaps = values.map((value,k) => target * weights[k] - value);
        const cashBeforeSales = cash;
        let grossSold = 0;
        if (trigger && !noSales) {
            gaps.forEach((gap,k) => {
                if (gap < 0) {
                    const priorSales = sales;
                    order(k, gap * (1 - impact));
                    grossSold += sales - priorSales;
                }
            });
        } else if (withdrawal && invested > 0) {
            values.forEach((value,k) => order(k,-withdrawal * value / invested));
        }
        const proceeds = cash - cashBeforeSales;
        const retained = withdrawal && grossSold ? proceeds * Math.min(1, withdrawal/grossSold) : 0;
        const pool = Math.min(cash, movable + (trigger ? proceeds - retained : 0));
        if (released) reserved.fill(0);
        if ((trigger || budget > 0) && pool > 1e-8) {
            const carried = Math.min(movable, earmarked - released);
            const fresh = movable - carried;
            let requests: number[];
            if (trigger || directed) {
                const positive = gaps.map(g => g > 1e-8 ? g : 0);
                requests = va ? costShares(positive, pool) : positive;
            } else {
                const costs = va ? costShares(weights, fresh) : weights;
                const totalCost = sum(costs);
                requests = costs.map((cost,k) => (earmarked ? reserved[k] * carried / earmarked : 0)
                    + (totalCost ? cost / totalCost * fresh : 0));
            }
            const total = sum(requests);
            if (total > 0) {
                reserved = requests.map((v,k) => {
                    const share = pool * (v / total);
                    const debit = order(k, Math.min(share,cash));
                    return Math.max(0, share - debit);
                });
            }
        }
        const rebalanced = (trigger || directed) && filled;
        if (rebalanced) rebalances++;
        const amounts = holdings.map((h,k) => h.units * prices[k]);
        // The initial as-needed purchase seeds the VA path at the amount
        // actually invested after the deposit cap, fees and lot rounding.
        if (i === 0 && va && !fixed && budget > 0) {
            openingValue = sum(amounts) * Math.min(opening, budget) / budget;
        }
        const portfolioValue = cash + sum(amounts);
        if (!Number.isFinite(portfolioValue)) throw new Error('Invalid portfolio value.');
        const nav = performance.mark(before,deposit,portfolioValue,date);
        return { date, deposit, deposits, cash, portfolioValue, amounts, interest:earned,
            scheduled, requested, shortfall, budget, buyDebit, signalRsi:sessions[i].prior?.rsi,
            // Net external demand excludes self-financed switches between assets.
            earmarked, released, demand: budget - released - (trigger ? retained : proceeds),
            rebalanced, driftPct:drift*100, nav };
    });
    const last = points.at(-1)!;
    const positions = holdings.map((h,k) => ({
        ...h, asset: items[k].asset, target: items[k].weight, price: sessions.at(-1)!.prices[k],
        amount: last.amounts[k], weight: last.portfolioValue ? last.amounts[k] / last.portfolioValue * 100 : 0,
        unrealized: last.amounts[k] - h.units * h.averageCost,
    }));
    return { strategyName, points, orders, positions, metrics: {
        finalValue: last.portfolioValue, deposits, netProfit: last.portfolioValue - deposits,
        roi: deposits ? 100 * (last.portfolioValue / deposits - 1) : null, xirr: xirr(points),
        ...performance.stats(), fees, purchases, sales, cash, interest, rebalances,
        tradeCount, shortfallCount, shortfallUsd,
    }};
}

export function runPortfolioStrategies(params: SimulationParams, histories: Histories, only?: StrategyName) {
    const sessions = portfolioSessions(params,histories).filter(s => s.date >= params.startDate && s.date <= params.endDate);
    const annual = params.allocations!.every(r => getAssetById(r.asset)!.category === 'crypto') ? 365 : 252;
    const names = only ? [only] : strategyNames(params);
    return names.map(name => {
        const result = replay(params,sessions,params.rebalance ?? 'none',name);
        const benchmarkParams = params.rebalance === 'contributions' ? { ...params, allowSales:false } : params;
        const benchmark = params.rebalance === 'none' ? result : replay(benchmarkParams,sessions,'none',name,false);
        return { ...result, benchmark, currency:params.currency ?? 'USD', sessions, annual };
    });
}

export function runPortfolio(params: SimulationParams, histories: Histories, name: StrategyName = 'standardDca') {
    return runPortfolioStrategies(params,histories,name)[0];
}

export type Portfolio = ReturnType<typeof runPortfolio>;

// Positive and negative component contributions are retained. Cash has
// zero variance in the account currency and is excluded from the covariance.
export function portfolioRisk(sessions: Session[], weights: number[], annual: number, lookback = 0) {
    const sample = lookback ? sessions.slice(-lookback - 1) : sessions;
    // Reject a gap without reconnecting its endpoints or extending the
    // requested lookback into earlier data.
    const intervals = sample.slice(1).map((to,i) => ({from:sample[i],to})).filter(({from,to}) =>
        isSessionInterval((Date.parse(to.date) - Date.parse(from.date)) / 86400000, annual));
    const n = intervals.length;
    if (n < 2) return null;
    const returns = weights.map((_,k) => intervals.map(({from,to}) => to.prices[k] / from.prices[k] - 1));
    const centered = returns.map(series => {
        const mean = sum(series)/n;
        return series.map(r => r - mean);
    });
    const covariance = centered.map(a => centered.map(b => sum(a.map((x,i) => x*b[i]))/(n-1)));
    const deviations = covariance.map((row,i) => Math.sqrt(row[i]));
    const correlation = covariance.map((row,i) => row.map((c,j) => {
        if (deviations[i] < 1e-12 || deviations[j] < 1e-12) return null;
        return i === j ? 1 : Math.max(-1,Math.min(1,c / (deviations[i] * deviations[j])));
    }));
    // Project the centered observations first. Summing signed covariance
    // terms for a perfect hedge can manufacture nonzero portfolio variance.
    const basket = Array.from({length:n}, (_,j) => sum(centered.map((row,i) => weights[i] * row[j])));
    const variance = sum(basket.map(v => v*v)) / (n-1);
    const parts = centered.map((row,i) => weights[i] * sum(row.map((v,j) => v*basket[j])) / (n-1));
    const volatility = Math.sqrt(variance * annual) * 100;
    const contributions = parts.map(x => variance > 1e-20 ? 100*x/variance : null);
    return {
        n, start: intervals[0].from.date, end: intervals.at(-1)!.to.date, correlation, volatility, contributions,
        componentVolatility: contributions.map(c => c === null ? null : volatility*c/100),
        assetVolatility: deviations.map(d => d*Math.sqrt(annual)*100),
    };
}

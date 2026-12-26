import { isSessionDate } from './currency.ts';
import type { Metrics, TimeSeriesPoint } from '../types';

// Deposits are the only external flows before liquidation. Their compounded
// value is monotonic in log(1 + rate), so bisection has at most one solution.
export function xirr(points: Pick<TimeSeriesPoint, 'date' | 'deposit' | 'portfolioValue'>[]): number | null {
    if (!points.length) return null;
    const last = points[points.length - 1];
    let terminal = last.portfolioValue;
    const end = Date.parse(last.date);
    const flows: { amount: number; years: number }[] = [];
    let previousDate = -Infinity;
    for (const p of points) {
        const date = Date.parse(p.date);
        if (!isSessionDate(p.date) || date < previousDate || !Number.isFinite(p.deposit) || p.deposit < 0) return null;
        previousDate = date;
        if (date === end) terminal -= p.deposit;
        else if (p.deposit) flows.push({ amount: p.deposit, years: (end-date)/(365*86400000) });
    }
    if (!flows.length || !Number.isFinite(terminal) || terminal <= 0) return null;
    const value = (logRate: number) => flows.reduce((sum, f) =>
        sum + f.amount * Math.exp(logRate * f.years), 0);
    // Do not report infinity or a spurious -100% if annualization overflows.
    let low = Math.log(Number.EPSILON / 2);
    let high = Math.log(Number.MAX_VALUE / 100);
    if (value(low) > terminal || value(high) < terminal) return null;
    for (let i = 0; i < 80; i++) {
        const mid = (low + high) / 2;
        if (value(mid) < terminal) low = mid;
        else high = mid;
    }
    const result = Math.expm1(high) * 100;
    if (!Number.isFinite(result) || result <= -100) return null;
    return Math.abs(high) < 1e-12 ? 0 : result;
}

// Continuously traded assets require consecutive calendar days. Exchange
// closures can span weekends and holidays, with a bounded seven-day gap.
export function isSessionInterval(days: number, sessionsPerYear: number) {
    return Number.isInteger(days) && days > 0 && days <= (sessionsPerYear === 365 ? 1 : 7);
}

// Mark prior holdings first, then deposit and execute at the close. The
// closing balance includes idle cash, proceeds and all execution costs.
export function performanceTracker(sessionsPerYear: number) {
    let previous = 0, previousTime = 0, nav = 1, peak = 1, worst = 0;
    let n = 0, mean = 0, m2 = 0;
    let daily = true;
    let fundedOnce = false;
    return {
        mark(before: number, deposit: number, after: number, date: string) {
            const time = Date.parse(date);
            const funded = before + deposit;
            if (![time, before, deposit, funded, after].every(Number.isFinite) ||
                Math.min(before, deposit, after) < 0) throw new Error('Invalid account valuation.');
            if (funded > 0) {
                fundedOnce = true;
                const factor = (previous > 0 ? before / previous : 1) * (after / funded);
                // Entry fees belong to the first holding interval. A charge at
                // inception cannot manufacture an extra day of observations.
                if (previous > 0) {
                    const days = (time - previousTime) / 86400000;
                    if (!isSessionInterval(days,sessionsPerYear)) daily = false;
                    const r = (n === 0 ? nav * factor : factor) - 1;
                    const delta = r - mean;
                    n++;
                    mean += delta / n;
                    m2 += delta * (r - mean);
                }
                nav *= factor;
                if (!Number.isFinite(nav)) throw new Error('Invalid time-weighted return.');
                peak = Math.max(peak, nav);
                worst = Math.max(worst, 1 - nav / peak);
            } else if (previous > 0) {
                const days = (time - previousTime) / 86400000;
                if (!isSessionInterval(days,sessionsPerYear)) daily = false;
                const r = -1;
                const delta = r - mean;
                n++;
                mean += delta / n;
                m2 += delta * (r - mean);
                nav = 0;
                worst = 1;
            }
            previous = after;
            previousTime = time;
            return nav;
        },
        stats() {
            const variance = n > 1 ? m2 / (n - 1) : 0;
            const sharpeRatio = daily && variance > 1e-24 ? mean * Math.sqrt(sessionsPerYear / variance) : null;
            return { twr: fundedOnce ? (nav-1)*100 : null, drawdown: fundedOnce ? worst*100 : null, sharpeRatio };
        },
    };
}

export function calculateMetrics(points: TimeSeriesPoint[], sessionsPerYear: number): Metrics {
    const last = points[points.length - 1];
    const performance = performanceTracker(sessionsPerYear);
    let maxUnrealizedLoss = 0;
    let totalPurchases = 0;
    let totalSales = 0;
    let tradeCount = 0;
    let totalCommission = 0;
    let totalFxFees = 0;
    let totalExecutionLoss = 0;
    let totalInterest = 0;
    let shortfallUsd = 0;
    let shortfallCount = 0;
    let skippedCount = 0;
    for (const [i, p] of points.entries()) {
        const prev = points[i - 1];
        // The market and cash accrue before the close. Then deposits enter
        // at par and execution costs reduce the entire funded account.
        const before = prev ? prev.assetAccumulated * p.price + prev.cash + p.interest : 0;
        performance.mark(before, p.deposit, p.portfolioValue, p.date);
        totalCommission += p.commission;
        totalFxFees += p.fxFee;
        totalExecutionLoss += p.executionLoss;
        totalInterest += p.interest;
        if (p.shortfall > 0) shortfallCount++;
        shortfallUsd += p.shortfall;
        if (p.requested !== 0 && !p.unitsTraded) skippedCount++;
        maxUnrealizedLoss = Math.max(maxUnrealizedLoss, -p.unrealizedProfit);
        if (p.periodInvestment !== 0) tradeCount++;
        totalPurchases += Math.max(0, p.periodInvestment);
        totalSales += Math.max(0, -p.periodInvestment);
    }
    const { twr, drawdown, sharpeRatio } = performance.stats();

    return {
        netProfit: last.portfolioValue - last.usdInvested,
        totalCosts: totalCommission + totalExecutionLoss + totalFxFees,
        totalCommission, totalExecutionLoss, totalFxFees, totalInterest,
        shortfallCount, shortfallUsd, skippedCount,
        tradeCount, totalPurchases, totalSales, maxUnrealizedLoss, sharpeRatio,
        totalUsdInvested: last.usdInvested,
        totalAssetAccumulated: last.assetAccumulated,
        finalPortfolioValue: last.portfolioValue,
        averageCostBasis: last.assetAccumulated ? last.averageCostBasis : null,
        cash: last.cash,
        realizedProfit: last.realizedProfit,
        unrealizedProfit: last.unrealizedProfit,
        roiPercentage: last.usdInvested ? (last.portfolioValue / last.usdInvested - 1) * 100 : null,
        maxDrawdown: drawdown,
        twrPercentage: twr,
        xirrPercentage: xirr(points),
    };
}

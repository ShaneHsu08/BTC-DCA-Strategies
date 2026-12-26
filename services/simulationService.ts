import { basePrice, currencies, isSessionDate } from './currency.ts';
import { executionRules } from './execution.ts';
import type { SimulationParams, PriceDataPoint, StrategyResult, TimeSeriesPoint, ExtraStrategy, StrategyName } from '../types';
import { getAssetById } from '../data/assetRegistry.ts';
import { calculateMetrics } from './metrics.ts';

export const extras: ExtraStrategy[] = ['lumpSum', 'movingAverage', 'drawdownDca', 'buyOnlyVa', 'stepUp'];

function getDynamicInvestment(params: SimulationParams, rsi: number | undefined): number {
    if (typeof rsi !== 'number' || !Number.isFinite(rsi)) {
        return params.baseBudget;
    }

    if (rsi <= params.rsiExtremeLow) return params.budgetExtremeLow;
    if (rsi <= params.rsiLow) return params.budgetLow;
    if (rsi >= params.rsiExtremeHigh) return params.budgetExtremeHigh;
    if (rsi >= params.rsiHigh) return params.budgetHigh;
    return params.baseBudget;
}

export const isValidDateString = isSessionDate;

export function validSessions(history: PriceDataPoint[]): PriceDataPoint[] {
    const data = history.filter(p => isValidDateString(p.date) && Number.isFinite(p.close) && p.close > 0)
        .sort((a,b) => a.date.localeCompare(b.date));
    if (data.some((p,i) => i > 0 && p.date === data[i - 1].date)) throw new Error('Duplicate session.');
    return data;
}

export function validateSimulationParams(params: SimulationParams): void {
    if (!currencies.includes(params.currency ?? 'USD') ||
        (params.portfolio !== undefined && typeof params.portfolio !== 'boolean') ||
        !['none','monthly','quarterly','yearly','threshold','contributions'].includes(params.rebalance ?? 'none') ||
        !Number.isFinite(params.thresholdPct ?? 5) || (params.thresholdPct ?? 5) <= 0 || (params.thresholdPct ?? 5) > 100) {
        throw new Error('Invalid portfolio settings.');
    }
    if (params.allocations !== undefined || params.portfolio) {
        const items = params.allocations;
        if (!Array.isArray(items) || items.length < 2 || items.some(row => !row ||
            !getAssetById(row.asset) || !Number.isFinite(row.weight) || row.weight <= 0 ||
            Object.keys(row).some(k => k !== 'weight' && k !== 'asset')) ||
            new Set(items.map(row => row.asset)).size !== items.length ||
            Math.abs(items.reduce((sum, row) => sum + row.weight, 0) - 100) > 1e-7) {
            throw new Error('Invalid allocations.');
        }
    }
    if (!(params.baseBudget > 0)) throw new Error('Investment budget must be positive.');
    const selected = params.extraStrategies ?? [];
    const ma = params.maSessions ?? 200;
    const step = params.drawdownStep ?? 10;
    const increase = params.annualIncrease ?? 5;
    if (!Array.isArray(selected) || new Set(selected).size !== selected.length || selected.some(s => !extras.includes(s))
        || !Number.isInteger(ma) || ma < 2 || ma > 1000
        || !Number.isFinite(step) || step <= 0 || step > 100
        || !Number.isFinite(increase) || increase < 0 || increase > 100) {
        throw new Error('Invalid strategy settings.');
    }
    if (!getAssetById(params.selectedAsset) || !['daily','weekly','monthly'].includes(params.frequency)
        || !['fixed','flexible'].includes(params.fundingMode ?? 'flexible')
        || !['scheduled','monthly'].includes(params.fundingFrequency ?? 'scheduled')
        || !['partial','skip'].includes(params.shortfallPolicy ?? 'partial')
        || [params.allowSales, params.wholeShares, params.linkBudgets].some(v => v !== undefined && typeof v !== 'boolean')) {
        throw new Error('Invalid plan settings.');
    }
    for (const [day, max] of [[params.weekday, 6], [params.monthDay, 31]]) {
        if (day !== undefined && (!Number.isInteger(day) || day < 0 || day > max)) throw new Error('Invalid schedule day.');
    }
    for (const value of [params.initialCash, params.recurringDeposit, params.depositLimit, params.cashRate,
        params.commissionPct, params.minCommission, params.minOrder, params.spreadPct, params.slippagePct, params.fxFeePct]) {
        if (value !== undefined && (!Number.isFinite(value) || value < 0)) throw new Error('Invalid funding or cost.');
    }
    if ((params.spreadPct ?? 0) / 2 + (params.slippagePct ?? 0) >= 100 ||
        (params.commissionPct ?? 0) + (params.fxFeePct ?? 0) >= 100 || (params.cashRate ?? 0) > 100) {
        throw new Error('Invalid percentage.');
    }
    if (params.startDate >= params.endDate) throw new Error('Start date must be before end date.');
    const numericFields: Array<[string, number]> = [
        ['baseBudget', params.baseBudget],
        ['budgetExtremeLow', params.budgetExtremeLow],
        ['budgetLow', params.budgetLow],
        ['budgetHigh', params.budgetHigh],
        ['budgetExtremeHigh', params.budgetExtremeHigh],
        ['vaMaxBuyCap', params.vaMaxBuyCap],
        ['vaMaxSellCap', params.vaMaxSellCap],
        ['vaPeriodGrowth', params.vaPeriodGrowth],
    ];

    for (const [field, value] of numericFields) {
        if (!Number.isFinite(value)) {
            throw new Error(`Invalid numeric value for ${field}.`);
        }
        if (value < 0) {
            throw new Error(`${field} must be >= 0.`);
        }
    }

    const rsiValues = [params.rsiExtremeLow, params.rsiLow, params.rsiHigh, params.rsiExtremeHigh];
    if (rsiValues.some(value => !Number.isFinite(value) || value < 0 || value > 100)) {
        throw new Error('RSI thresholds must be between 0 and 100.');
    }

    if (!(params.rsiExtremeLow < params.rsiLow && params.rsiLow < params.rsiHigh && params.rsiHigh < params.rsiExtremeHigh)) {
        throw new Error('Invalid RSI threshold order.');
    }

    if (!isValidDateString(params.startDate) || !isValidDateString(params.endDate)) {
        throw new Error('Invalid start or end date.');
    }
}

// Generate calendar dates independently of the previous fill. A closed market
// rolls forward once, without shifting the following week's or month's anchor.
export function schedule(params: SimulationParams, sessions: { date: string }[]): Set<string> {
    if (params.frequency === 'daily') return new Set(sessions.map(p => p.date));
    const start = new Date(params.startDate);
    const weekly = params.frequency === 'weekly';
    const day = weekly ? params.weekday ?? start.getUTCDay() : params.monthDay ?? start.getUTCDate();
    if (!Number.isInteger(day) || day < 0 || day > (weekly ? 6 : 31)) {
        throw new Error('Invalid schedule day.');
    }
    const dates = new Set<string>();
    const end = Date.parse(params.endDate);
    const firstWeek = start.getTime() + ((day - start.getUTCDay() + 7) % 7) * 86400000;
    let index = 0;
    for (let period = 0; index < sessions.length; period++) {
        let due: Date;
        if (weekly) {
            due = new Date(firstWeek + period * 7 * 86400000);
        } else {
            due = new Date(start);
            due.setUTCFullYear(start.getUTCFullYear(), start.getUTCMonth() + period + 1, 0);
            if (day) due.setUTCDate(Math.min(day, due.getUTCDate()));
        }
        if (due < start) continue;
        if (due.getTime() > end) break;
        const date = due.toISOString().slice(0, 10);
        while (index < sessions.length && sessions[index].date < date) index++;
        // Roll through weekends and holidays, never roll months of missing
        // history into an extra trade on the first available quote.
        if (index < sessions.length && Date.parse(sessions[index].date) - due.getTime() <= 7 * 86400000) {
            dates.add(sessions[index].date);
        }
    }
    return dates;
}

export function strategyNames(params: SimulationParams): StrategyName[] {
    return ['standardDca', 'dynamicDca', 'valueAveraging', ...(params.extraStrategies ?? [])];
}

export function marketSignals(prices: PriceDataPoint[], length: number) {
    let sum = 0;
    let high = 0;
    return prices.map(({ close, rsi }, index) => {
        sum += close;
        high = Math.max(high, close);
        if (index >= length) sum -= prices[index - length].close;
        return { close, rsi: rsi != null && rsi >= 0 && rsi <= 100 ? rsi : undefined, average: index + 1 >= length ? sum / length : null, drop: 100 * (1 - close / high) };
    });
}

export type MarketSignal = ReturnType<typeof marketSignals>[number];

// Call once per scheduled session. The caller supplies only the previous
// completed signal. Each account and window owns a separate target path.
export function orderPlanner(params: SimulationParams, strategy: StrategyName, dates: Set<string>,
    targetOrder: (gap: number) => number) {
    const first = dates.values().next().value!;
    const budget = params.baseBudget;
    let target = 0;
    return (date: string, prior: MarketSignal | undefined, invested: number): number => {
        switch (strategy) {
            case 'standardDca': return budget;
            case 'dynamicDca': return getDynamicInvestment(params, prior?.rsi);
            case 'lumpSum': return date === first ? budget * dates.size : 0;
            case 'stepUp': {
                const year = Number(date.slice(0,4));
                const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
                const anniversary = first.slice(5) === '02-29' && !leap ? '02-28' : first.slice(5);
                const years = year - Number(first.slice(0,4)) - Number(date.slice(5) < anniversary);
                return budget * (1 + (params.annualIncrease ?? 5) / 100) ** years;
            }
            case 'movingAverage': {
                const ratio = prior?.average ? prior.average / prior.close : 1;
                return budget * Math.max(0.5, Math.min(2,ratio));
            }
            case 'drawdownDca': {
                const levels = Math.floor((prior?.drop ?? 0) / (params.drawdownStep ?? 10) + 1e-10);
                return budget * (1 + Math.min(4, levels) * 0.5);
            }
            case 'valueAveraging':
            case 'buyOnlyVa': {
                target += params.vaPeriodGrowth;
                const value = targetOrder(target - invested);
                return strategy === 'buyOnlyVa' ? Math.max(0, value) : value;
            }
        }
    };
}

export function runSimulation(params: SimulationParams, history: PriceDataPoint[], only?: StrategyName): StrategyResult[] {
    validateSimulationParams(params);
    const asset = getAssetById(params.selectedAsset);
    if (!asset) throw new Error('Unknown asset.');
    const prices = validSessions(history.filter(p => p.date <= params.endDate));
    const sessions = prices.filter(p => p.date >= params.startDate);
    if (sessions.length < 2) throw new Error('Not enough data for the selected date range.');
    const dates = schedule(params, sessions);
    if (!dates.size && !params.initialCash && !(params.fundingMode === 'fixed' && params.fundingFrequency === 'monthly')) throw new Error('Not enough data for the selected schedule.');
    const converted: PriceDataPoint[] = [];
    for (const point of prices) {
        try {
            converted.push({ ...point, close: basePrice(point, asset.quoteCurrency, params.currency) });
        } catch (e) {
            // Restart warm-up after a missing pre-window FX rate, matching portfolioSessions.
            if (point.date >= params.startDate || !(e instanceof Error) || e.message !== 'Missing FX rate') throw e;
            converted.length = 0;
        }
    }
    const offset = converted.length - sessions.length;
    const signals = marketSignals(converted, params.maSessions ?? 200);
    const days = sessions.map((point, i) => {
        const { date } = point;
        const price = converted[offset + i].close;
        const signalRsi = signals[offset + i - 1]?.rsi;
        return { date, price, scheduled: dates.has(date), signalRsi };
    });

    const fixed = params.fundingMode === 'fixed';
    const rules = executionRules(params, asset.quoteCurrency !== (params.currency ?? 'USD'), asset.unit === 'shares');
    const deposits = days.map(({ date, scheduled }, i) => {
        if (!fixed) return 0;
        const payday = params.fundingFrequency === 'monthly'
            ? !i || date.slice(0, 7) !== days[i - 1].date.slice(0, 7) : scheduled;
        return (i === 0 ? params.initialCash ?? 0 : 0) + (payday ? params.recurringDeposit ?? params.baseBudget : 0);
    });

    function simulate(strategyName: StrategyResult['strategyName']): StrategyResult {
        let units = 0;
        let cash = 0;
        let contributions = 0;
        let averageCost = 0;
        let openingValue = 0;
        let realized = 0;
        const request = orderPlanner(params, strategyName, dates, rules.targetOrder);

        const timeSeries: TimeSeriesPoint[] = days.map(({ date, price, scheduled, signalRsi }, i) => {
            const elapsed = i ? (Date.parse(date) - Date.parse(days[i - 1].date)) / 86400000 : 0;
            const interest = cash * Math.expm1(Math.log1p((params.cashRate ?? 0) / 100) * elapsed / 365);
            const remaining = Math.max(0, (params.depositLimit || Infinity) - contributions);
            let deposit = Math.min(deposits[i], remaining);
            cash += deposit + interest;
            const opening = !fixed && i === 0 ? params.initialCash ?? 0 : 0;
            const requested = opening + (scheduled ? request(date, signals[offset + i - 1], units * price - openingValue) : 0);
            const fill = rules.execute(requested, price, fixed ? cash : cash + remaining, units);
            const debit = fill.periodInvestment + fill.commission + fill.fxFee;
            if (fill.unitsTraded > 0) {
                if (!fixed) {
                    deposit = Math.min(remaining, Math.max(0, debit - cash));
                    cash += deposit;
                }
                const cost = units * averageCost + debit;
                units += fill.unitsTraded;
                averageCost = cost / units;
                if (opening) {
                    const budget = Math.min(requested, remaining);
                    openingValue = units * price * Math.min(opening, budget) / budget;
                }
            } else if (fill.unitsTraded < 0) {
                realized += -debit + fill.unitsTraded * averageCost;
                units += fill.unitsTraded;
                if (units === 0) averageCost = 0;
            }
            contributions += deposit;
            cash -= debit;
            if (Math.abs(cash) < Math.max(1e-9, Math.abs(debit) * 1e-14)) cash = 0;
            if (cash < 0) throw new Error('Insufficient cash for execution.');
            if (![cash, contributions, units, realized, averageCost, units * price + cash].every(Number.isFinite)) {
                throw new Error('Amount exceeds the supported range.');
            }

            return {
                date, price, scheduled, signalRsi, deposit, cash, requested, interest, ...fill,
                assetAccumulated: units, averageCostBasis: averageCost, usdInvested: contributions,
                portfolioValue: units * price + cash,
                realizedProfit: realized, unrealizedProfit: units * (price - averageCost),
            };
        });
        return {
            assetId: asset.id, currency: params.currency ?? 'USD', strategyName, timeSeries,
            metrics: calculateMetrics(timeSeries, asset.sessionsPerYear),
        };
    }

    if (only) return [simulate(only)];
    return strategyNames(params).map(simulate);
}

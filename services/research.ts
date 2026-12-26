import type { Metrics, PriceDataPoint, SimulationParams, StrategyName, TimeSeriesPoint } from '../types';
import { portfolioSessions, replay, type Histories } from './portfolio.ts';
import { runSimulation, strategyNames, validateSimulationParams, validSessions } from './simulationService.ts';
import { getAssetById } from '../data/assetRegistry.ts';

export type Study = 'rolling' | 'stress' | 'sensitivity';
export interface Options {
    study: Study;
    fullHistory: boolean;
    years: number;
    stepMonths: number;
    cutPct: number;
    grid: 'rsi' | 'va';
}
export const studyDefaults: Options = {
    study: 'rolling', fullHistory: true, years: 3, stepMonths: 1, cutPct: 25, grid: 'rsi',
};
type Progress = (done: number, total: number) => void;
const dayMs = 86400000;
const distance = (start: string, end: string) => (Date.parse(end) - Date.parse(start)) / dayMs;
const iso = (d: Date) => d.toISOString().slice(0, 10);

function shiftMonths(anchor: string, offset: number) {
    const date = new Date(anchor);
    const last = new Date(date);
    last.setUTCFullYear(date.getUTCFullYear(), date.getUTCMonth() + offset + 1, 0);
    last.setUTCDate(Math.min(last.getUTCDate(), date.getUTCDate()));
    return last;
}

export function quantile(values: number[], fraction: number): number | null {
    if (!values.length) return null;
    const data = [...values].sort((a,b) => a - b);
    const n = fraction * (data.length - 1);
    const lower = Math.floor(n);
    return data[lower] + (n - lower) * (data[Math.ceil(n)] - data[lower]);
}

type Observation = Pick<Metrics, 'roiPercentage' | 'xirrPercentage' | 'maxDrawdown' | 'netProfit'
    | 'totalUsdInvested' | 'totalCosts' | 'shortfallUsd' | 'tradeCount'>;
interface Run {
    strategyName: StrategyName;
    metrics: Observation & { shortfallCount: number };
    timeSeries: (Pick<TimeSeriesPoint, 'date' | 'deposit' | 'periodInvestment' | 'commission' | 'fxFee' |
        'requested' | 'scheduled' | 'shortfall' | 'portfolioValue' | 'usdInvested'> &
        { buyDebit?: number; earmarked?: number; released?: number })[];
}
type Runner = (p: SimulationParams, only?: StrategyName) => Run[];

function source(params: SimulationParams, history: PriceDataPoint[] | Histories, fullHistory: boolean) {
    if (Array.isArray(history)) {
        if (params.portfolio) throw new Error('Missing portfolio histories');
        validateSimulationParams(params);
        const data = validSessions(fullHistory ? history : history.filter(p => p.date <= params.endDate));
        const run: Runner = (p,only) => runSimulation(p,data,only);
        return { data,run };
    }
    if (!params.portfolio) throw new Error('Expected a single asset history');
    // Compute lagged indicators once. Every replay starts with new holdings,
    // target paths, cash, and cost bases, including the holdout.
    const data = portfolioSessions(params,history,fullHistory);
    const run: Runner = (p,only) => {
        const window = data.filter(s => s.date >= p.startDate && s.date <= p.endDate);
        return (only ? [only] : strategyNames(p)).map(strategyName => {
            const { metrics:m, points } = replay(p,window,p.rebalance ?? 'none',strategyName,false);
            return {
                strategyName, metrics: {
                    roiPercentage:m.roi, xirrPercentage:m.xirr, maxDrawdown:m.drawdown, netProfit:m.netProfit,
                    totalUsdInvested:m.deposits, totalCosts:m.fees, shortfallUsd:m.shortfallUsd,
                    shortfallCount:m.shortfallCount, tradeCount:m.tradeCount,
                },
                timeSeries:points.map(day => ({
                    date:day.date, scheduled:day.scheduled, requested:day.requested, deposit:day.deposit,
                    usdInvested:day.deposits, shortfall:day.shortfall, portfolioValue:day.portfolioValue,
                    periodInvestment:day.demand, commission:0, fxFee:0, buyDebit:day.buyDebit,
                    earmarked:day.earmarked, released:day.released,
                })),
            };
        });
    };
    return { data, run };
}

function observation(m: Observation): Observation {
    const { roiPercentage, xirrPercentage, maxDrawdown, netProfit, totalUsdInvested, totalCosts, shortfallUsd, tradeCount } = m;
    return { roiPercentage, xirrPercentage, maxDrawdown, netProfit, totalUsdInvested, totalCosts, shortfallUsd, tradeCount };
}

export interface WindowResult extends Observation {
    strategy: StrategyName;
    start: string;
    end: string;
    first: string;
    last: string;
    win: number | null;
}

function rolling(params: SimulationParams, {data,run}: ReturnType<typeof source>, opts: Options, progress: Progress) {
    if (![1,3,5,10].includes(opts.years) || ![1,3,6,12].includes(opts.stepMonths)) throw new Error('invalid');
    const periods: {startDate: string; endDate: string}[] = [];
    const assets = params.portfolio ? params.allocations!.map(a => a.asset) : [params.selectedAsset];
    const exchangeCalendar = assets.some(id => getAssetById(id)?.category !== 'crypto');
    // Universal Western exchange holidays (New Year's, Good Friday, Christmas)
    // so rolling windows anchored on holidays are not dropped before session checks.
    function isExchangeClosure(day: Date) {
        const wd = day.getUTCDay();
        if (wd === 0 || wd === 6) return true;
        const y = day.getUTCFullYear(), m = day.getUTCMonth() + 1, d = day.getUTCDate();
        // New Year's Day (Jan 1) and Monday observed (Jan 2 when Jan 1 is Sunday)
        if (m === 1 && (d === 1 || (d === 2 && wd === 1))) return true;
        // Christmas Day (Dec 25) and observed (Dec 26 when Sunday, Dec 24 when Saturday)
        if (m === 12 && (d === 25 || (d === 26 && wd === 1) || (d === 24 && wd === 5))) return true;
        // Good Friday (2 days before Gregorian Easter Sunday)
        const a = y % 19, b = Math.floor(y / 100), c = y % 100;
        const e = Math.floor(b / 4), f = b % 4, g = Math.floor((b + 8) / 25);
        const h = Math.floor((b - g + 1) / 3), i = (19 * a + b - e - h + 15) % 30;
        const k = Math.floor(c / 4), l = c % 4, q = (32 + 2 * f + 2 * k - i - l) % 7;
        const n = Math.floor((a + 11 * i + 22 * q) / 451);
        const easterMonth = Math.floor((i + q - 7 * n + 114) / 31);
        const easterDay = ((i + q - 7 * n + 114) % 31) + 1;
        const goodFriday = new Date(Date.UTC(y, easterMonth - 1, easterDay - 2));
        return m === goodFriday.getUTCMonth() + 1 && d === goodFriday.getUTCDate();
    }
    // A requested ETF window can begin on a weekend/holiday before the first quote,
    // or end on a weekend/holiday after the final close.
    function boundary(date: string, direction: -1 | 1) {
        const day = new Date(date);
        if (exchangeCalendar) {
            while (isExchangeClosure(day)) day.setUTCDate(day.getUTCDate() + direction);
        }
        return iso(day);
    }
    const first = data[0].date, last = data.at(-1)!.date;
    const anchor = new Date(params.startDate);
    // Keep the original day-of-month for buys as well as window boundaries.
    // A February start clamped from the 31st must not produce a 13th buy.
    const monthDay = params.monthDay ?? anchor.getUTCDate();
    const end = new Date(params.endDate);
    const span = (end.getUTCFullYear() - anchor.getUTCFullYear()) * 12 + end.getUTCMonth() - anchor.getUTCMonth();
    for (let i = 0; i + opts.years * 12 <= span + 1; i += opts.stepMonths) {
        const startDate = iso(shiftMonths(params.startDate, i));
        // Both boundaries must derive from the original anchor. A clamped
        // February 28 must not permanently displace a February 29 anniversary.
        const anniversary = shiftMonths(params.startDate, i + opts.years * 12);
        const endDate = iso(new Date(anniversary.getTime() - dayMs));
        if (endDate > params.endDate || boundary(endDate, -1) > last) break;
        if (boundary(startDate, 1) < first) continue;
        periods.push({ startDate, endDate });
    }
    if (!periods.length) throw new Error('short');
    const windows: WindowResult[] = [];
    let omitted = 0;
    for (const [i, range] of periods.entries()) {
        const sessions = data.filter(p => p.date >= range.startDate && p.date <= range.endDate);
        // Reject truncated windows and large interior gaps, while allowing exchange holidays.
        if (sessions.length < 2 || distance(range.startDate, sessions[0].date) > 7 ||
            distance(sessions.at(-1)!.date, range.endDate) > 7 ||
            sessions.some((p,j) => j > 0 && distance(sessions[j - 1].date, p.date) > 7)) {
            omitted++;
        } else {
            const runs = run({ ...params, ...range, monthDay });
            const rows = runs.map(r => ({
                ...observation(r.metrics), strategy: r.strategyName,
                xirrPercentage: r.metrics.tradeCount ? r.metrics.xirrPercentage : null,
                start: range.startDate, end: range.endDate, first: sessions[0].date, last: sessions.at(-1)!.date,
            }));
            const ranked = rows.filter(r => r.tradeCount && r.xirrPercentage != null);
            const best = Math.max(...ranked.map(r => r.xirrPercentage!));
            const winners = ranked.filter(r => Math.abs(best - r.xirrPercentage!) < 1e-8);
            for (const row of rows) {
                const win = ranked.length < 2 || !ranked.includes(row) ? null : winners.includes(row) ? 1 / winners.length : 0;
                windows.push({ ...row, win });
            }
        }
        progress(i + 1, periods.length);
    }
    if (!windows.length) throw new Error('short');
    const summary = [...new Set(windows.map(w => w.strategy))].map(strategy => {
        const active = windows.filter(w => w.strategy === strategy && w.tradeCount > 0);
        const ranked = active.filter(w => w.win != null);
        const ordered = active.filter(w => w.xirrPercentage != null).sort((a,b) => a.xirrPercentage! - b.xirrPercentage!);
        return {
            strategy, count: active.length, validXirr: ordered.length, ranked: ranked.length,
            profitRate: active.length ? 100 * active.filter(w => w.netProfit > 1e-8).length / active.length : null,
            winRate: ranked.length ? 100 * ranked.reduce((sum,w) => sum + w.win!, 0) / ranked.length : null,
            median: quantile(ordered.map(w => w.xirrPercentage!), 0.5),
            medianDrawdown: quantile(active.map(w => w.maxDrawdown), 0.5),
            p90Drawdown: quantile(active.map(w => w.maxDrawdown), 0.9),
            worst: ordered[0] ?? null, best: ordered.at(-1) ?? null,
        };
    });
    return { study: 'rolling' as const, windows, summary, omitted, count: periods.length - omitted };
}

// Replay the unconstrained orders against the stressed deposits. Discount
// cumulative deficits to inception so reserve dollars earn the same cash APY.
export function pressure(actual: Run, desired: Run, cashRate: number, baseBudget: number) {
    const months = new Map<string, number>();
    let peakBuy = 0, peakRequest = 0, streak = 0, longestStreak = 0;
    let reserve = 0, balance = 0, previousDiscount = 1, lossStart = '', longestLoss = 0, firstGap = '';
    const start = actual.timeSeries[0].date;
    for (const [i, p] of actual.timeSeries.entries()) {
        const full = desired.timeSeries[i];
        const discount = (1 + cashRate / 100) ** (-distance(start, p.date) / 365);
        const debit = full.periodInvestment + full.commission + full.fxFee;
        // Earmarked cash is committed but still earns interest in the account.
        // The discounted interest is P * (D_previous - D_today).
        balance += p.deposit * discount + (full.earmarked ?? 0) * (previousDiscount - discount);
        previousDiscount = discount;
        // Skip policy compares cash to the full requested amount before lot rounding.
        if (debit > 0 || ((full.released ?? 0) > 0 && full.requested > 0)) {
            peakRequest = Math.max(peakRequest, full.requested);
        }
        if (debit > 0) {
            // VA releases the old unfilled budget before submitting the
            // revised request. Only the difference requires new funding.
            const demand = full.requested - (full.released ?? 0);
            reserve = Math.max(reserve, demand * discount - balance);
            const month = p.date.slice(0, 7);
            months.set(month, (months.get(month) ?? 0) + debit);
        }
        balance -= debit * discount;
        if (p.shortfall > 0 && !firstGap) firstGap = p.date;
        peakBuy = Math.max(peakBuy, p.buyDebit ?? (p.periodInvestment > 0 ? p.periodInvestment + p.commission + p.fxFee : 0));
        if (p.scheduled) {
            streak = full.requested > baseBudget + 1e-8 ? streak + 1 : 0;
            longestStreak = Math.max(longestStreak, streak);
        }
        if (p.portfolioValue < p.usdInvested - 1e-8 && !lossStart) lossStart = p.date;
        if (lossStart) longestLoss = Math.max(longestLoss, distance(lossStart, p.date));
        if (p.portfolioValue >= p.usdInvested - 1e-8) lossStart = '';
    }
    const peak = [...months].sort((a,b) => b[1] - a[1])[0];
    return {
        strategy: actual.strategyName, peakBuy, peakRequest, peakMonth: peak?.[0] ?? '', monthDemand: peak?.[1] ?? 0,
        extraReserve: reserve < 1e-8 ? 0 : reserve, longestStreak, longestLoss, unrecovered: !!lossStart, firstGap,
        shortfallCount: actual.metrics.shortfallCount, ...observation(actual.metrics),
    };
}

function stress(params: SimulationParams, {run}: ReturnType<typeof source>, cutPct: number) {
    if (!Number.isFinite(cutPct) || cutPct < 0 || cutPct > 100) throw new Error('invalid');
    const fixed = { ...params, fundingMode: 'fixed' as const };
    const desired = run({ ...params, fundingMode: 'flexible', initialCash:0, depositLimit:0 });
    const baseline = run(fixed);
    const amount = params.recurringDeposit ?? params.baseBudget;
    const stressed = run({ ...fixed, recurringDeposit: amount * (1 - cutPct / 100) });
    const rows = stressed.map((r,i) => ({
        ...pressure(r, desired[i], params.cashRate ?? 0, params.baseBudget),
        normalGaps: baseline[i].metrics.shortfallCount, normalProfit: baseline[i].metrics.netProfit,
    }));
    return { study: 'stress' as const, rows, amount, reduced: amount * (1 - cutPct / 100) };
}

function sensitivity(params: SimulationParams, {data,run}: ReturnType<typeof source>, opts: Options, progress: Progress) {
    const sessions = data.filter(p => p.date >= params.startDate && p.date <= params.endDate);
    const split = Math.floor(sessions.length * 0.7);
    if (split < 2 || sessions.length - split < 2) throw new Error('short');
    const trainEnd = sessions[split - 1].date, testStart = sessions[split].date;
    // Reset the account between samples, but keep the same calendar settings.
    // Otherwise the cut itself silently changes the implicit weekday/month day.
    const anchor = new Date(params.startDate);
    const schedule = {
        weekday: params.weekday ?? anchor.getUTCDay(),
        monthDay: params.monthDay ?? anchor.getUTCDate(),
    };
    const rsi = opts.grid === 'rsi';
    const xs = rsi ? [15,20,25,30,35] : [0.5,0.75,1,1.25,1.5];
    const ys = rsi ? [72,76,80,84,88] : [1,1.5,2,3,4];
    function evaluate(p: SimulationParams) {
        try {
            const m = run(p, rsi ? 'dynamicDca' : 'valueAveraging')[0].metrics;
            return m.tradeCount > 0 ? observation(m) : null;
        } catch (e) {
            if (e instanceof Error && e.message.startsWith('Not enough data')) return null;
            throw e;
        }
    }
    const cells = ys.flatMap(y => xs.map(x => {
        const patch = rsi ? { rsiExtremeLow: x, rsiExtremeHigh: y }
            : { vaPeriodGrowth: params.baseBudget * x, vaMaxBuyCap: params.baseBudget * y };
        const valid = !rsi || (x < params.rsiLow && y > params.rsiHigh);
        const train = valid ? evaluate({ ...params, ...patch, endDate: trainEnd }) : null;
        const test = valid ? evaluate({ ...params, ...patch, ...schedule, startDate: testStart }) : null;
        progress(ys.indexOf(y) * xs.length + xs.indexOf(x) + 1, xs.length * ys.length);
        return { x, y, train, test, patch };
    }));
    const scored = cells.filter(c => c.train?.xirrPercentage != null);
    if (!scored.length || !cells.some(c => c.test)) throw new Error('short');
    const top = Math.max(...scored.map(c => c.train!.xirrPercentage!));
    // Define a near-best set without consulting holdout returns.
    const nearBest = scored.filter(c => top - c.train!.xirrPercentage! <= 0.5);
    const validation = nearBest.flatMap(c => c.test?.xirrPercentage == null ? [] : [c.test.xirrPercentage]);
    return { study: 'sensitivity' as const, cells, xs, ys, trainEnd, testStart, top,
        nearCount: nearBest.length, scoredCount: scored.length, validationCount: validation.length,
        validationMin: quantile(validation, 0), validationMax: quantile(validation, 1) };
}

export function study(params: SimulationParams, history: PriceDataPoint[] | Histories, opts: Options,
    progress: Progress = () => {}) {
    const input = source(params,history,opts.fullHistory);
    const { data } = input;
    if (data.length < 2) throw new Error('short');
    const first = data[0].date, last = data.at(-1)!.date;
    // Keep an explicit schedule anchor even when no bar exists on that date.
    const startDate = opts.fullHistory ? first : params.startDate;
    const endDate = opts.fullHistory ? last : params.endDate;
    const covered = data.filter(p => p.date >= startDate && p.date <= endDate);
    if (covered.length < 2) throw new Error('short');
    const p = { ...params, startDate, endDate };
    const output = opts.study === 'rolling' ? rolling(p, input, opts, progress)
        : opts.study === 'stress' ? stress(p, input, opts.cutPct)
        : sensitivity(p, input, opts, progress);
    return { ...output, startDate: covered[0].date, endDate: covered.at(-1)!.date, currency: params.currency ?? 'USD' };
}

export type StudyResult = ReturnType<typeof study>;

export function studyTable(result: StudyResult, options: Options, params: SimulationParams) {
    const rows = result.study === 'rolling' ? result.windows :
        result.study === 'stress' ? result.rows :
        result.cells.flatMap(({ x, y, train, test }) => (['train','test'] as const).map(sample => ({
            x, y, sample, nearBest: train?.xirrPercentage != null && result.top - train.xirrPercentage <= 0.5,
            trainEnd: result.trainEnd, testStart: result.testStart,
            ...(sample === 'train' ? train : test),
        })));
    const records = rows.map(row => ({
        asset: params.portfolio ? 'Portfolio' : params.selectedAsset,
        ...(params.portfolio && { allocations:params.allocations!.map(a=>a.asset+' '+a.weight+'%').join(' / '),
            rebalance:params.rebalance, thresholdPct:params.thresholdPct }),
        currency: result.currency, study: result.study, frequency: params.frequency,
        funding: result.study === 'stress' ? 'fixed' : params.fundingMode, baseBudget: params.baseBudget,
        ...(result.study === 'rolling' && { years: options.years, stepMonths: options.stepMonths }),
        from: result.startDate, to: result.endDate,
        ...(result.study === 'stress' && { cutPct: options.cutPct, deposit: result.amount, reducedDeposit: result.reduced }),
        ...(result.study === 'sensitivity' && { grid: options.grid }),
        ...row,
    }));
    const keys = [...new Set(records.flatMap(r => Object.keys(r)))];
    const headings = keys.map(k => k.replace('Usd', result.currency));
    return [headings, ...records.map(r => keys.map(k => {
        // No funded balance means no return or drawdown denominator.
        if (!r.totalUsdInvested && ['roiPercentage','xirrPercentage','maxDrawdown'].includes(k)) return null;
        return r[k];
    }))];
}

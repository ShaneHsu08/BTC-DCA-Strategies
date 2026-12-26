import test from 'node:test';
import assert from 'node:assert/strict';
import { defaults } from '../services/plans.ts';
import { runPortfolio } from '../services/portfolio.ts';
import { runSimulation } from '../services/simulationService.ts';
import { study, studyDefaults, studyTable, type Options } from '../services/research.ts';

const days = (first: string, length: number) => Array.from({ length }, (_, i) => ({
    date: new Date(Date.parse(first) + i * 86400000).toISOString().slice(0, 10),
    close: 100,
    rsi: 50,
}));
const weekly = { ...defaults, startDate: '2023-01-01', endDate: '2023-12-31' };
const rolling: Options = { ...studyDefaults, years: 1, fullHistory: false };
const sensitivity: Options = { ...rolling, study: 'sensitivity' };
const stress: Options = { ...rolling, study: 'stress', cutPct: 0 };

test('an ETF year may start and end on a weekend without inventing a missing trading day', () => {
    const sessions = days(weekly.startDate, 365).filter(p => {
        const weekday = new Date(p.date).getUTCDay();
        return weekday > 0 && weekday < 6;
    });
    const p = { ...weekly, selectedAsset: 'VT' };
    const result = study(p, sessions, rolling);
    if (result.study !== 'rolling') return assert.fail();
    assert.equal(result.count, 1);
    const row = result.windows[0];
    assert.equal(row.start, '2023-01-01');
    assert.equal(row.first, '2023-01-02');
    assert.equal(row.end, '2023-12-31');
    assert.equal(row.last, '2023-12-29');
    assert.throws(() => study(p, sessions.slice(0, -1), rolling), /short/);
    assert.throws(() => study(weekly, days(weekly.startDate, 364), rolling), /short/);
    const portfolio = { ...p, portfolio: true, allocations: [{ asset: 'VT', weight: 50 }, { asset: 'BTC', weight: 50 }] };
    const mixed = study(portfolio, { VT: sessions, BTC: days(weekly.startDate, 365) }, rolling);
    if (mixed.study !== 'rolling') return assert.fail();
    assert.equal(mixed.windows[0].last, row.last);
});

test('leap-day annual windows use one calendar anchor without losing a day in year four', () => {
    const rows = days('2020-02-29', 1830);
    const result = study(weekly, rows, { ...rolling, stepMonths: 12, fullHistory: true });
    if (result.study !== 'rolling') return assert.fail();
    const years = result.windows.filter(w => w.strategy === 'standardDca');
    assert.equal(years[3].end, '2024-02-28');
    assert.equal(years[4].start, '2024-02-29');
    for (let i = 1; i < years.length; i++) {
        assert.equal(Date.parse(years[i].start) - Date.parse(years[i-1].end), 86400000);
    }
});

test('a rolling February start clamped from January 31 still buys on subsequent month ends', () => {
    const bars = days('2023-01-31', 430);
    const output = study({ ...weekly, frequency: 'monthly' }, bars, { ...rolling, fullHistory: true });
    if (output.study !== 'rolling') return assert.fail();
    const feb = output.windows.find(w => w.strategy === 'standardDca' && w.start === '2023-02-28')!;
    assert.equal(feb.end, '2024-02-28');
    assert.equal(feb.tradeCount, 12);
    assert.equal(feb.totalUsdInvested, 6000);
});

test('no-cut stress preserves the selected weekday even before the first market session', () => {
    const sessions = days('2023-01-02', 5);
    const plan = { ...weekly, selectedAsset: 'VT', startDate: '2022-12-28', endDate: '2023-01-08',
        fundingMode: 'fixed' as const };
    const direct = runSimulation(plan, sessions)[0];
    const stressResult = study(plan, sessions, stress);
    if (stressResult.study !== 'stress') return assert.fail();
    assert.equal(direct.metrics.tradeCount, 2);
    assert.equal(stressResult.rows[0].tradeCount, direct.metrics.tradeCount);
    assert.equal(stressResult.rows[0].totalUsdInvested, direct.metrics.totalUsdInvested);
    assert.equal(stressResult.startDate, sessions[0].date);
    assert.equal(stressResult.endDate, sessions.at(-1)!.date);
});

test('a study export leaves return and drawdown fields blank for unfunded accounts', () => {
    const opts = { ...stress, cutPct: 100 };
    const result = study(weekly, days(weekly.startDate, 30), opts);
    const [head, row] = studyTable(result, opts, weekly);
    for (const key of ['roiPercentage', 'xirrPercentage', 'maxDrawdown']) {
        assert.equal(row[head.indexOf(key)], null);
    }
    assert.equal(row[head.indexOf('tradeCount')], 0);
});

test('an inactive strategy that earns cash interest is not an eligible heat-map return', () => {
    const result = study({ ...weekly, vaMaxBuyCap: 0, fundingMode: 'fixed', cashRate: 5 },
        days(weekly.startDate, 365), rolling);
    if (result.study !== 'rolling') return assert.fail();
    const va = result.windows.find(w => w.strategy === 'valueAveraging')!;
    assert.equal(va.tradeCount, 0);
    assert.ok(va.netProfit > 0);
    assert.equal(va.xirrPercentage, null);
    assert.equal(va.win, null);
});

test('holdout starts fresh without moving the weekly purchase to the split weekday', () => {
    const bars = days(weekly.startDate, 365);
    for (const bar of bars.slice(256)) bar.close = 200;
    const result = study(weekly, bars, sensitivity);
    if (result.study !== 'sensitivity') return assert.fail();
    assert.equal(result.testStart, '2023-09-13'); // Wednesday. First Sunday purchase is after the jump.
    assert.equal(result.cells[0].test!.roiPercentage, 0);
    const explicit = study({ ...weekly, weekday: 3 }, bars, sensitivity);
    if (explicit.study !== 'sensitivity') return assert.fail();
    assert.ok(explicit.cells[0].test!.roiPercentage > 0);
});

test('the holdout inherits the original monthly anchor even across short months', () => {
    const bars = days('2023-01-31', 130);
    const p = { ...weekly, frequency: 'monthly' as const, startDate: bars[0].date, endDate: bars.at(-1)!.date };
    const result = study(p, bars, sensitivity);
    if (result.study !== 'sensitivity') return assert.fail();
    assert.equal(result.testStart, '2023-05-02');
    assert.equal(result.cells[0].test!.tradeCount, 1);
    const direct = runSimulation({ ...p, startDate: result.testStart, monthDay: 31 }, bars)[1];
    assert.equal(result.cells[0].test!.totalUsdInvested, direct.metrics.totalUsdInvested);
});

test('the 70/30 split uses validated sessions and rejects duplicates at the split', () => {
    const bars = days('2024-01-01', 100);
    const invalid = ['2024-02-30','2024-02-31'].map(date => ({ date, close: 999, rsi: 10 }));
    const opts = { ...sensitivity, fullHistory: true };
    const result = study(weekly, [...invalid, ...bars].reverse(), opts);
    if (result.study !== 'sensitivity') return assert.fail();
    assert.equal(result.trainEnd, bars[69].date);
    assert.equal(result.testStart, bars[70].date);
    bars[70].date = bars[69].date;
    assert.throws(() => study(weekly, bars, opts), /Duplicate/);
});

test('reserve discounts interest on retained lot budgets and deducts released VA cash once', () => {
    const bars = ['2023-01-01','2024-01-01','2024-12-31'].map(date => ({ date, close: 120 }));
    const history = { VT: bars, VTI: bars };
    const p = { ...weekly, portfolio: true, frequency: 'daily' as const, rebalance: 'none' as const,
        endDate: bars.at(-1)!.date, wholeShares: true, cashRate: 10, baseBudget: 100, vaPeriodGrowth: 100,
        allocations: [{ asset: 'VT', weight: 50 }, { asset: 'VTI', weight: 50 }] };
    const studyResult = study(p, history, { ...stress, cutPct: 100 });
    if (studyResult.study !== 'stress') return assert.fail();
    // No asset can be purchased until the third date. All cash earns two years of interest.
    const required = 300 / 1.1 ** 2;
    for (const row of studyResult.rows) {
        assert.ok(Math.abs(row.extraReserve - required) < 1e-7);
        const gaps = (amount: number) => runPortfolio({
            ...p, fundingMode: 'fixed', recurringDeposit: 0, initialCash: amount,
        }, history, row.strategy).metrics.shortfallCount;
        assert.equal(gaps(row.extraReserve), 0);
        assert.equal(gaps(row.extraReserve - 1), 1);
    }
});

test('ETF rolling windows allow universal weekday holidays without accepting missing trading days', () => {
    const observed2023 = days('2023-01-01', 365).filter(p => {
        const wd = new Date(p.date).getUTCDay();
        return wd > 0 && wd < 6 && p.date !== '2023-01-02';
    });
    const p2023 = { ...weekly, selectedAsset: 'VT' };
    const r2023 = study(p2023, observed2023, rolling);
    if (r2023.study !== 'rolling') return assert.fail();
    assert.equal(r2023.count, 1);
    assert.equal(r2023.windows[0].first, '2023-01-03');
    assert.equal(r2023.windows[0].last, '2023-12-29');

    // Window ending on Good Friday 2024-03-29 (last trading day Thursday 2024-03-28)
    const goodFriday = days('2023-03-30', 366).filter(p => {
        const wd = new Date(p.date).getUTCDay();
        return wd > 0 && wd < 6 && p.date !== '2024-03-29';
    });
    const p2024 = { ...weekly, selectedAsset: 'VT', startDate: '2023-03-30', endDate: '2024-03-29' };
    const r2024 = study(p2024, goodFriday, rolling);
    if (r2024.study !== 'rolling') return assert.fail();
    assert.equal(r2024.count, 1);
    assert.equal(r2024.windows[0].last, '2024-03-28');
});

test('stress peakRequest still captures VA orders funded by released reservations', () => {
    const bars = ['2024-01-01', '2024-01-02', '2024-01-03'].map((date, i) => ({ date, close: [1000, 1000, 500][i] }));
    const history = { VT: bars, VTI: bars };
    const p = {
        ...weekly, portfolio: true, frequency: 'daily' as const, rebalance: 'none' as const,
        startDate: bars[0].date, endDate: bars[2].date, wholeShares: true,
        vaPeriodGrowth: 500, vaMaxBuyCap: 2000,
        allocations: [{ asset: 'VT', weight: 50 }, { asset: 'VTI', weight: 50 }],
    };
    const out = study(p, history, { ...stress, cutPct: 100 });
    if (out.study !== 'stress') return assert.fail();
    const va = out.rows.find(r => r.strategy === 'valueAveraging')!;
    assert.ok(va.peakRequest >= 1000);
});

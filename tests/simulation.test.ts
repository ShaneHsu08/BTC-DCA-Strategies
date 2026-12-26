import test from 'node:test';
import assert from 'node:assert/strict';
import { runSimulation } from '../services/simulationService.ts';
import type { PriceDataPoint, SimulationParams } from '../types.ts';

const defaults: SimulationParams = {
    selectedAsset: 'BTC', frequency: 'daily', baseBudget: 500,
    startDate: '2024-09-20', endDate: '2025-09-20',
    rsiExtremeLow: 30, rsiLow: 40, rsiHigh: 70, rsiExtremeHigh: 80,
    budgetExtremeLow: 1000, budgetLow: 750, budgetHigh: 375, budgetExtremeHigh: 250,
    vaPeriodGrowth: 500, vaMaxBuyCap: 1500, vaMaxSellCap: 500,
};
function series(prices: number[], start = defaults.startDate): PriceDataPoint[] {
    return prices.map((close, i) => ({
        date: new Date(Date.parse(start) + 86400000 * i).toISOString().slice(0, 10), close,
    }));
}
const near = (actual: number, expected: number) =>
    assert.ok(Math.abs(actual - expected) < 1e-7, `${actual} != ${expected}`);
const dates = (params: Partial<SimulationParams>, data: PriceDataPoint[]) =>
    runSimulation({ ...defaults, ...params }, data)[0].timeSeries.filter(p => p.scheduled).map(p => p.date);

test('inclusive default BTC year has 366 valuations but 366/53/13 buys', () => {
    const prices = series(Array(366).fill(100));
    for (const frequency of ['daily', 'weekly', 'monthly'] as const) {
        const [result] = runSimulation({ ...defaults, frequency }, prices);
        const count = { daily: 366, weekly: 53, monthly: 13 }[frequency];
        assert.equal(result.metrics.tradeCount, count);
        assert.equal(result.metrics.totalUsdInvested, count * 500);
        assert.equal(result.timeSeries.length, 366);
    }
});

test('monthly clamps without drift in a leap year and supports month end', () => {
    const startDate = '2024-01-30';
    const prices = series(Array(94).fill(100), startDate);
    const opts = { startDate, frequency: 'monthly' as const };
    assert.deepEqual(dates(opts, prices), ['2024-01-30','2024-02-29','2024-03-30','2024-04-30']);
    assert.deepEqual(dates({ ...opts, monthDay: 0 }, prices),
        ['2024-01-31','2024-02-29','2024-03-31','2024-04-30']);
});

test('ETF calendar rolls forward only once and keeps subsequent anchors', () => {
    const prices = ['2024-09-20','2024-09-24','2024-09-25','2024-09-30','2024-10-01']
        .map(date => ({ date, close: 100 }));
    const opts = { frequency: 'weekly' as const, weekday: 1, selectedAsset: 'VT' };
    assert.deepEqual(dates(opts, prices), ['2024-09-24','2024-09-30']);
    assert.deepEqual(dates({ ...opts, weekday: 6 }, prices), ['2024-09-24','2024-09-30']);
    assert.deepEqual(dates({ ...opts, frequency: 'daily' }, prices), prices.map(p => p.date));
    assert.deepEqual(dates({ ...opts, endDate: '2024-09-29' }, prices), ['2024-09-24']);
});

test('intra-week falls count and the last available session determines value', () => {
    const [result] = runSimulation({ ...defaults, frequency: 'weekly' }, series([100, 50, 120]));
    near(result.metrics.maxDrawdown, 50);
    near(result.metrics.finalPortfolioValue, 600);
    near(result.metrics.maxUnrealizedLoss, 250);
});

test('deposits do not create returns or mask losses', () => {
    const flat = runSimulation(defaults, series([100, 100, 100, 100]))[0].metrics;
    near(flat.twrPercentage, 0);
    near(flat.xirrPercentage!, 0);
    assert.equal(flat.sharpeRatio, null);
    const fall = runSimulation(defaults, series([100, 50]))[0].metrics;
    near(fall.maxDrawdown, 50);
    near(fall.twrPercentage, -50);
    near(fall.roiPercentage, -25);
    near(fall.maxUnrealizedLoss, 250);
});

test('XIRR uses actual dates and nets terminal deposits', () => {
    const prices = [{ date: defaults.startDate, close: 100 }, { date: defaults.endDate, close: 110 }];
    near(runSimulation(defaults, prices)[0].metrics.xirrPercentage!, 10);
    const three = [100,100,121].map((close,i) => ({date: (2021+i)+'-01-01', close}));
    const m = runSimulation({ ...defaults, startDate: '2021-01-01' }, three)[0].metrics;
    near(m.xirrPercentage!, ((Math.sqrt(1+4*2.42)-1)/2-1)*100);
});

test('Sharpe uses daily sample returns, zero risk-free rate and the asset calendar', () => {
    for (const selectedAsset of ['BTC', 'VT']) {
        const [result] = runSimulation({ ...defaults, selectedAsset, frequency: 'weekly' }, series([100,110,110]));
        near(result.metrics.sharpeRatio!, Math.sqrt((selectedAsset === 'BTC' ? 365 : 252) / 2));
    }
});

test('RSI applies the previous session, including before the range and between buys', () => {
    const prices = series(Array(9).fill(100), '2024-09-19');
    prices[0].rsi = 30;
    prices[1].rsi = 80;
    prices[7].rsi = 70;
    const [, dynamic] = runSimulation({ ...defaults, frequency: 'weekly' }, prices);
    assert.deepEqual(dynamic.timeSeries.filter(p => p.scheduled).map(p => p.periodInvestment), [1000,375]);
    assert.deepEqual(runSimulation(defaults, prices)[1].timeSeries.slice(0,3).map(p => p.periodInvestment),
        [1000,250,500]);
});

test('VA keeps sales in cash, preserves cost and reuses cash before deposits', () => {
    const va = runSimulation(defaults, series([100,300,300]))[2];
    const sale = va.timeSeries[1];
    near(sale.cash, 500);
    near(sale.usdInvested, 500);
    near(sale.portfolioValue, 1500);
    near(sale.averageCostBasis, 100);
    near(sale.realizedProfit, 1000/3);
    near(sale.unrealizedProfit, 2000/3);
    near(va.timeSeries[2].deposit, 0);
    near(va.metrics.cash, 0);
    near(va.metrics.totalPurchases, 1000);
    near(va.metrics.totalSales, 500);
    near(va.metrics.roiPercentage, 200);
    near(va.metrics.averageCostBasis, 500/3);
});

test('VA caps and daily accounting identities hold even across large price changes', () => {
    const va = runSimulation({ ...defaults, vaMaxBuyCap: 600, vaMaxSellCap: 200 },
        series([100, 1000, 10, 5, 100, 20]))[2];
    near(va.timeSeries[1].periodInvestment, -200);
    near(va.timeSeries[2].periodInvestment, 600);
    near(va.timeSeries[2].deposit, 400);
    for (const p of va.timeSeries) {
        assert.ok(p.cash >= 0 && p.assetAccumulated >= 0);
        near(p.portfolioValue, p.usdInvested + p.realizedProfit + p.unrealizedProfit);
    }
    const zero = runSimulation({ ...defaults, vaMaxBuyCap: 0 }, series([100,200]))[2].metrics;
    assert.equal(zero.tradeCount, 0);
    assert.equal(zero.xirrPercentage, null);
});

test('foreign quotes require FX and affect both fills and valuations', () => {
    for (const selectedAsset of ['EXSA','VHYL']) {
        const params = { ...defaults, selectedAsset, frequency: 'weekly' as const };
        assert.throws(() => runSimulation(params, series([100,100])), /FX/);
        const prices = series([100,100]).map((p,i) => ({ ...p, usdRate: i ? 1.5 : 1.25 }));
        const [result] = runSimulation(params, prices);
        near(result.metrics.totalAssetAccumulated, 4);
        near(result.metrics.finalPortfolioValue, 600);
        near(result.metrics.twrPercentage, 20);
    }
});

test('invalid dates, invalid thresholds and empty schedules are rejected', () => {
    const prices = series([10,20]);
    assert.throws(() => runSimulation({ ...defaults, startDate: '2024-02-30' }, prices));
    assert.throws(() => runSimulation({ ...defaults, rsiLow: 90 }, prices));
    assert.throws(() => runSimulation({ ...defaults, frequency:'monthly', monthDay:25 }, prices));
});

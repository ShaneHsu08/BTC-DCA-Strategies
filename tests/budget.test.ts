import test from 'node:test';
import assert from 'node:assert/strict';
import { defaults } from '../services/plans.ts';
import { runSimulation } from '../services/simulationService.ts';
import type { SimulationParams } from '../types.ts';

const fixed: SimulationParams = { ...defaults, frequency: 'daily', fundingMode: 'fixed' };
const simulate = (overrides: Partial<SimulationParams>, values = [100, 100, 100]) =>
    runSimulation({ ...fixed, ...overrides }, values.map((close, i) =>
        ({ date: '2024-09-' + (20+i), close, rsi: 25, usdRate: 1.25 })));
const near = (actual: number, expected: number) =>
    assert.ok(Math.abs(actual - expected) < 1e-7, `${actual} != ${expected}`);

test('equal accounts get identical deposits even when no trades execute', () => {
    const [standard, dynamic, va] = simulate({ initialCash: 250, recurringDeposit: 300, depositLimit: 1000, vaMaxBuyCap: 0 });
    for (const r of [standard, dynamic, va]) {
        assert.deepEqual(r.timeSeries.map(p => p.deposit), [550,300,150]);
        assert.equal(r.metrics.totalUsdInvested, 1000);
        near(r.metrics.finalPortfolioValue, 1000);
    }
    near(va.metrics.cash, 1000);
    assert.equal(va.metrics.tradeCount, 0);
    assert.equal(dynamic.metrics.shortfallCount, 2);
    near(dynamic.metrics.shortfallUsd, 1500);
    assert.equal(dynamic.timeSeries[1].status, 'partial');
    const [spent] = simulate({ commissionPct: 0.3, recurringDeposit: 300, cashRate: 3 });
    assert.equal(spent.metrics.totalInterest, 0);
});

test('monthly funding on the first available day is independent of the trading weekday', () => {
    const data = ['2024-09-20','2024-09-23','2024-09-30','2024-10-01','2024-10-07'].map(date => ({ date, close: 50 }));
    for (const r of runSimulation({ ...fixed, fundingFrequency: 'monthly', frequency: 'weekly', weekday: 1 }, data)) {
        assert.deepEqual(r.timeSeries.map(p => p.deposit), [500,0,0,500,0]);
        assert.deepEqual(r.timeSeries.map(p => p.scheduled), [false,true,true,false,true]);
    }
});

test('skips retain cash, minimum fees only apply on fills', () => {
    const [r] = simulate({ recurringDeposit: 250, shortfallPolicy: 'skip', minCommission: 3 });
    assert.deepEqual(r.timeSeries.map(p => p.status), ['insufficient','buy','insufficient']);
    assert.equal(r.metrics.skippedCount, 2);
    near(r.metrics.totalCosts, 3);
    near(r.metrics.cash, 250);
    near(r.metrics.netProfit, -3);
});

test('commission floor, FX, half spread and slippage fit within the cash budget', () => {
    const params = { selectedAsset: 'EXSA', commissionPct: 0.2, minCommission: 5,
        spreadPct: 2, slippagePct: 1, fxFeePct: 1 };
    const [r] = simulate(params);
    const p = r.timeSeries[0];
    near(p.price, 125);
    near(p.fillPrice!, 127.5);
    near(p.periodInvestment, 495/1.01);
    near(p.fxFee, 495/101);
    near(p.commission, 5);
    near(p.cash, 0);
    near(p.averageCostBasis, 500 / p.unitsTraded);
    near(r.metrics.netProfit, -r.metrics.totalCosts);
    assert.ok(r.metrics.maxDrawdown > 0 && r.metrics.twrPercentage < 0);
    const [usd] = simulate({ ...params, selectedAsset: 'VT', commissionPct: 2 });
    near(usd.metrics.totalFxFees, 0);
    near(usd.metrics.totalCommission, 1500 * 0.02 / 1.02);
});

test('whole ETF units retain change, small orders and uneconomic sales are skipped', () => {
    const [whole] = simulate({ wholeShares: true, selectedAsset: 'VT', minCommission: 1 });
    near(whole.metrics.totalAssetAccumulated, 12);
    near(whole.metrics.cash, 297);
    const [small] = simulate({ minOrder: 500, minCommission: 1 });
    assert.equal(small.metrics.tradeCount, 0);
    assert.equal(small.metrics.totalCosts, 0);
    const [, , va] = simulate({ minCommission: 10, vaMaxSellCap: 5, initialCash: 1000 }, [100, 300]);
    assert.equal(va.timeSeries[1].status, 'minimum');
    near(va.metrics.totalCommission, 10);
});

test('sale proceeds are net of costs, sales may be disabled', () => {
    const options = { minCommission: 5, initialCash: 50, spreadPct: 1, slippagePct: 0.5 };
    const [, , va] = simulate(options, [100, 400]);
    const sale = va.timeSeries[1];
    near(sale.fillPrice!, 396);
    near(sale.periodInvestment, -500);
    near(sale.cash, 50 + 1000 - 510 + 495);
    near(sale.realizedProfit, 495 - 500/396 * 102);
    near(va.metrics.totalCosts, 10 + 5 + 500/396*4);
    const [, , locked] = simulate({ ...options, allowSales: false }, [100,400]);
    assert.equal(locked.timeSeries[1].status, 'disabled');
    assert.equal(locked.metrics.totalSales, 0);
});

test('cash compounds over actual dates and deposits do not generate returns', () => {
    const data = [fixed.startDate, fixed.endDate].map(date => ({ date, close: 100 }));
    const [r] = runSimulation({ ...fixed, minOrder: 600, cashRate: 5 }, data);
    near(r.metrics.totalInterest, 25);
    near(r.metrics.finalPortfolioValue, 1025);
    near(r.metrics.twrPercentage, 5);
    near(r.metrics.xirrPercentage!, 5);
});

test('net P/L reconciles with cost basis, realized P/L and interest on every session', () => {
    for (const fundingMode of ['flexible','fixed'] as const) {
        for (const r of simulate({ fundingMode, cashRate: 8, initialCash: 100,
            commissionPct: 1.7, minCommission: 3, spreadPct: 1, slippagePct: 0.2 }, [100,500,5,60,250,30])) {
            let interest = 0;
            for (const p of r.timeSeries) {
                interest += p.interest;
                near(p.portfolioValue - p.usdInvested, p.realizedProfit + p.unrealizedProfit + interest);
                assert.ok(p.cash >= 0 && p.assetAccumulated >= 0);
            }
        }
    }
});

test('invalid costs and invalid funding options are rejected', () => {
    for (const options of [{ initialCash:-1 }, { minCommission: NaN }, { cashRate: Infinity },
        { spreadPct: 80, slippagePct: 60 }, { fxFeePct: 98, commissionPct: 3 }]) {
        assert.throws(() => simulate(options));
    }
});

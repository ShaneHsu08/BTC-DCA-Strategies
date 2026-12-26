import test from 'node:test';
import assert from 'node:assert/strict';
import { defaults } from '../services/plans.ts';
import { portfolioRisk, runPortfolio } from '../services/portfolio.ts';
import type { SimulationParams } from '../types.ts';

const dates = ['2024-01-31', '2024-02-01', '2024-02-02', '2024-02-05'];
const series = (...values: number[]) => values.map((close,i) => ({ date: dates[i], close }));
const params: SimulationParams = {
    ...defaults, portfolio:true, startDate:dates[0], endDate:dates[3], frequency:'daily',
    allocations:[{ asset:'VT', weight:50 }, { asset:'VTI', weight:50 }], rebalance:'none',
};
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-7, `${a} != ${b}`);

test('VA reuses earmarked cash when sizing the next target instead of depositing the gap twice', () => {
    const data = { VT:series(1000,1000,1000,1000), VTI:series(1000,1000,1000,1000) };
    for (const name of ['valueAveraging', 'buyOnlyVa'] as const) {
        const r = runPortfolio({ ...params, wholeShares:true, vaMaxBuyCap:2000 },data,name);
        assert.deepEqual(r.points.map(p => p.deposit),[500,500,500,500]);
        assert.deepEqual(r.points.map(p => p.cash),[500,1000,1500,0]);
        assert.deepEqual(r.points.map(p => p.buyDebit),[0,0,0,2000]);
        const fixed = runPortfolio({ ...params, wholeShares:true, vaMaxBuyCap:2000, fundingMode:'fixed' },data,name);
        assert.equal(fixed.metrics.shortfallCount,0);
        assert.equal(fixed.metrics.shortfallUsd,0);
    }
});

test('VA releases reservations that a rally makes unnecessary and does not purchase over target', () => {
    const data = { VT:series(100,500,400), VTI:series(1000,1000,1000) };
    const r = runPortfolio({ ...params, wholeShares:true, vaPeriodGrowth:400 },data,'valueAveraging');
    near(r.points[0].cash,200);
    near(r.points[1].deposit,0);
    // At 500 the two VT shares have already exceeded the 800 target.
    // The next target is 1,200 and the gap of 400 includes the old 200.
    near(r.points[2].deposit,200);
    near(r.metrics.deposits,600);
});

test('VA keeps the original flexible investment in its target, including fees and caps', () => {
    const data = { VT:series(100,100,100), VTI:series(100,100,100) };
    const r = runPortfolio({ ...params, initialCash:1000 },data,'valueAveraging');
    assert.deepEqual(r.points.map(p => p.amounts[0]+p.amounts[1]),[1500,2000,2500]);
    assert.equal(r.metrics.sales,0);
    const limited = runPortfolio({ ...params, initialCash:1000, depositLimit:500, minCommission:5 },data,'valueAveraging');
    near(limited.points[0].amounts[0]+limited.points[0].amounts[1],490);
    near(limited.points[1].requested,1010);
    const fixed = runPortfolio({ ...params, initialCash:1000, fundingMode:'fixed' },data,'valueAveraging');
    assert.deepEqual(fixed.points.map(p => p.cash),[1000,1000,1000]);
});

test('VA allocates per-listing fees without changing the target value', () => {
    const data = { VT:series(100,100), EXSA:series(100,100).map(p=>({...p,usdRate:1})) };
    const p: SimulationParams = { ...params, allocations:[{asset:'VT',weight:50},{asset:'EXSA',weight:50}],
        fxFeePct:10 };
    for (const rebalance of ['none','contributions'] as const) {
        const r = runPortfolio({ ...p,rebalance },data,'valueAveraging');
        near(r.points[0].deposit,525);
        near(r.points[0].amounts[0],250);
        near(r.points[0].amounts[1],250);
        near(r.points[1].amounts[0]+r.points[1].amounts[1],1000);
    }
});

test('a calendar boundary without drift does not turn regular purchases into rebalances', () => {
    const data = { VT:series(100,100,100), VTI:series(100,100,100) };
    const r = runPortfolio({ ...params, rebalance:'monthly' },data);
    assert.equal(r.metrics.rebalances,0);
    assert.ok(r.orders.every(o => o.reason === 'deposit'));
});

test('perfectly offsetting returns have zero volatility and no relative risk contributions', () => {
    const sessions = [[100,100],[104,96],[99.84,99.84],[103.8336,95.8464]].map((prices,i)=>({date:dates[i],prices}));
    const r = portfolioRisk(sessions,[0.5,0.5],252)!;
    near(r.volatility,0);
    assert.deepEqual(r.contributions,[null,null]);
    assert.deepEqual(r.componentVolatility,[null,null]);
});

test('invalid dates cannot enter common portfolio sessions or override a valid price', () => {
    const invalid = [{date:'2024-02-31',close:120},{date:'2024-02-02',close:-10}];
    const a = [...series(100,100,100),...invalid];
    const r = runPortfolio({ ...params, endDate:'2024-03-01' },{ VT:a,VTI:a });
    assert.deepEqual(r.points.map(d=>d.date),dates.slice(0,3));
    near(r.metrics.finalValue,1500);
});

test('risk estimates exclude long gaps without filling them or expanding the lookback', () => {
    const sessions = [
        { date:'2024-01-01', prices:[100,100] },
        { date:'2024-01-02', prices:[110,110] },
        { date:'2024-12-01', prices:[500,250] },
        { date:'2024-12-02', prices:[450,225] },
    ];
    const r = portfolioRisk(sessions,[0.5,0.5],365)!;
    assert.equal(r.n,2);
    near(r.volatility,10*Math.sqrt(2*365));
    near(r.correlation[0][1]!,1);
    assert.equal(portfolioRisk(sessions,[0.5,0.5],365,2),null);
    assert.equal(portfolioRisk(sessions,[0.5,0.5],252,2),null);
});

test('portfolio Sharpe uses marked returns and suppresses annualization over long gaps', () => {
    const data = { VT:series(100,110,110), VTI:series(100,110,110) };
    const r = runPortfolio(params,data);
    near(r.metrics.sharpeRatio!, Math.sqrt(252/2));
    for (const rows of Object.values(data)) rows[2].date = '2024-03-01';
    assert.equal(runPortfolio({ ...params, endDate:'2024-03-01' },data).metrics.sharpeRatio,null);
});

test('VA clears stale reservations when released cash meets a sub-tolerance residual gap', async () => {
    const { study, studyDefaults } = await import('../services/research.ts');
    const data = { VT: series(250, 1000 - 5e-9, 1000), VTI: series(1000, 1000, 1000) };
    const p: SimulationParams = { ...params, endDate: dates[2], wholeShares: true };
    const r = runPortfolio(p, data, 'valueAveraging');
    near(r.points[1].released, 250);
    near(r.points[2].earmarked, 0);
    near(r.points[2].released, 0);
    const stress = study(p, data, { ...studyDefaults, study: 'stress', cutPct: 100 });
    if (stress.study !== 'stress') return assert.fail();
    const va = stress.rows.find(row => row.strategy === 'valueAveraging')!;
    const funded = runPortfolio({ ...p, fundingMode: 'fixed', recurringDeposit: 0, initialCash: va.extraReserve }, data, 'valueAveraging');
    assert.equal(funded.metrics.shortfallCount, 0);
});

test('VA with fees and FX under contributions rebalancing avoids spurious trades on at-target assets', () => {
    const data = { VT: series(100, 200), EXSA: series(100, 100).map(p => ({ ...p, usdRate: 1 })) };
    const p: SimulationParams = {
        ...params, endDate: dates[1], rebalance: 'contributions',
        allocations: [{ asset: 'VT', weight: 50 }, { asset: 'EXSA', weight: 50 }],
        vaPeriodGrowth: 500, minCommission: 10, fxFeePct: 10,
    };
    const r = runPortfolio(p, data, 'valueAveraging');
    const day1Orders = r.orders.filter(o => o.date === dates[1]);
    assert.equal(day1Orders.length, 1);
    assert.equal(day1Orders[0].asset, 'EXSA');
    near(r.points[1].requested, 285);
    near(r.points[1].amounts[0], 500);
    near(r.points[1].amounts[1], 500);
    near(r.points[1].amounts[0] + r.points[1].amounts[1], 1000);
});

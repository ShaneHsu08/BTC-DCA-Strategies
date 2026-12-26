import test from 'node:test';
import assert from 'node:assert/strict';
import { defaults, checkedParams, linkedParams, planLink } from '../services/plans.ts';
import { commonDates, portfolioRisk, runPortfolio } from '../services/portfolio.ts';
import { portfolioReport } from '../services/portfolioExport.ts';
import { csv, workbook } from '../services/exports.ts';
import type { SimulationParams } from '../types.ts';

const near = (a: number, b: number) => assert.ok(Math.abs(a-b) < 1e-7, `${a} != ${b}`);
const dates = ['2024-01-31','2024-02-01','2024-02-02','2024-04-01','2025-01-02'];
const series = (values: number[]) => values.map((close,i) => ({ date:dates[i], close }));
const data = { BTC:series([100,200,200,200,200]), VT:series([100,100,150,150,100]) };
const p: SimulationParams = { ...defaults, startDate:dates[0], endDate:dates[2], frequency:'daily',
    baseBudget:1000, portfolio:true, allocations:[{asset:'BTC',weight:50},{asset:'VT',weight:50}],
    depositLimit:1000,rebalance:'none' };

test('weighted purchases use one cash account and preserve closing drift', () => {
    const r = runPortfolio(p,data);
    assert.equal(r.annual,252);
    assert.equal(r.metrics.deposits,1000);
    assert.equal(r.metrics.tradeCount,2);
    assert.equal(r.metrics.finalValue,1750);
    near(r.positions[0].weight,100*1000/1750);
    near(r.metrics.twr,75);
    assert.equal(r.metrics.sales,0);
    assert.deepEqual(r.metrics,r.benchmark.metrics);
});

test('calendar rebalance sells before buying, resets drift and keeps the benchmark unchanged', () => {
    const r = runPortfolio({ ...p, rebalance:'monthly' },data);
    assert.equal(r.metrics.rebalances,1);
    assert.deepEqual(r.points[1].amounts,[750,750]);
    assert.deepEqual(r.orders.slice(2).map(o => o.periodInvestment),[-250,250]);
    near(r.metrics.finalValue,1875);
    near(r.metrics.twr,87.5);
    near(r.positions[0].realized,125);
    assert.equal(r.benchmark.metrics.finalValue,1750);
    assert.equal(r.metrics.deposits,1000);
});

test('quarter and year boundaries use first shared session in period', () => {
    const quarterly=runPortfolio({ ...p,endDate:dates[4],rebalance:'quarterly' },data);
    const yearly=runPortfolio({ ...p,endDate:dates[4],rebalance:'yearly' },data);
    assert.deepEqual(quarterly.points.filter(row => row.rebalanced).map(row=>row.date),[dates[3],dates[4]]);
    assert.deepEqual(yearly.points.filter(row => row.rebalanced).map(row=>row.date),[dates[4]]);
});

test('drift is measured before new deposits in percentage points, including equality', () => {
    const opts = { ...p,rebalance:'threshold' as const, endDate:dates[1] };
    assert.equal(runPortfolio({ ...opts, thresholdPct:100/6 },data).metrics.rebalances,1);
    assert.equal(runPortfolio({ ...opts, thresholdPct:17 },data).metrics.rebalances,0);
    const flat = { BTC:series([10,10]),VT:series([10,10]) };
    assert.equal(runPortfolio({ ...opts, depositLimit:0 },flat).metrics.rebalances,0);
});

test('cash-only rebalancing targets underweights without selling or adding capital', () => {
    const r=runPortfolio({ ...p,rebalance:'contributions', endDate:dates[1],depositLimit:1250 },data);
    assert.equal(r.metrics.sales,0);
    assert.equal(r.metrics.deposits,1250);
    assert.deepEqual(r.points[1].amounts,[1000,750]);
    assert.equal(r.orders.at(-1)!.reason,'contributions');
});

test('missing dates never trade on a closed market or use future prices', () => {
    const gaps = { ...data, VT:data.VT.filter(r => r.date !== dates[1]) };
    assert.deepEqual(commonDates(gaps),[dates[0],dates[2],dates[3],dates[4]]);
    const r = runPortfolio({ ...p,rebalance:'monthly' },gaps);
    assert.equal(r.orders[2].date,dates[2]);
    assert.equal(r.points.length,2);
    assert.throws(()=>runPortfolio(p,{ ...data,VT:data.VT.slice(2) }), /Not enough/);
    assert.throws(()=>runPortfolio(p,{ ...data,VT:[...data.VT,...data.VT] }),/Duplicate/);
});

test('whole-share residuals, minimum orders and all-in costs reconcile every day', () => {
    const r=runPortfolio({ ...p,rebalance:'monthly',wholeShares:true,minCommission:1,
        commissionPct:0.5,spreadPct:0.2,slippagePct:0.3,initialCash:1100,depositLimit:0,cashRate:4,
        endDate:dates[4] },data);
    assert.ok(r.metrics.fees > 0 && r.metrics.interest > 0);
    assert.ok(r.orders.filter(o => o.asset === 'VT').every(o => Number.isInteger(o.unitsTraded)));
    for (const row of r.points) {
        assert.ok(row.cash >= 0);
        near(row.portfolioValue,row.cash+row.amounts.reduce((a,b)=>a+b,0));
    }
    near(r.metrics.finalValue,r.metrics.deposits+r.metrics.interest+
        r.positions.reduce((s,a)=>s+a.realized+a.unrealized,0));
    near(r.metrics.cash,r.metrics.deposits+r.metrics.interest-r.orders.reduce((s,o)=>s+o.periodInvestment+o.commission+o.fxFee,0));
    const blocked=runPortfolio({ ...p,minOrder:600 },data);
    assert.equal(blocked.metrics.tradeCount,0);
    assert.equal(blocked.metrics.fees,0);
    assert.equal(blocked.metrics.cash,1000);
});

test('portfolio settings round-trip, legacy plans work and malformed assets fail', () => {
    assert.deepEqual(linkedParams(new URL(planLink('https://example.org',p)).hash),p);
    const { currency,portfolio,allocations,rebalance,thresholdPct,...legacy }=defaults;
    assert.deepEqual(checkedParams(legacy),defaults);
    for (const opts of [{ currency:'XYZ' },{ thresholdPct:-1 },{rebalance:'invalid'},
        { allocations:[{asset:'BTC',weight:100}] },
        { allocations:[{asset:'BTC',weight:50},{asset:'BTC',weight:50}] },
        { allocations:[{asset:'BTC',weight:50},{asset:'ZZZ',weight:50}] },
        { allocations:[{asset:'VT',weight:40},{asset:'BTC',weight:50}] },
        { allocations:[{asset:'VT',weight:110},{asset:'BTC',weight:-10}] }]) {
        assert.throws(()=>checkedParams({ ...p,...opts }));
    }
});

test('correlation uses aligned returns, including a negative hedge contribution', () => {
    const rows = [[100,100],[110,95],[99,99.75]].map((prices,i)=>({ prices,date:dates[i] }));
    const r = portfolioRisk(rows,[0.5,0.5],252)!;
    near(r.correlation[0][1]!, -1);
    near(r.correlation[1][0]!, -1);
    near(r.contributions[0]!,200);
    near(r.contributions[1]!,-100);
    near(r.volatility, Math.sqrt(2*252)*2.5);
    near(r.componentVolatility[0]!+r.componentVolatility[1]!,r.volatility);
    const cash = portfolioRisk(rows,[0.25,0.25],252)!;
    near(cash.volatility, r.volatility / 2);
    assert.equal(portfolioRisk(rows.slice(0,2),[0.5,0.5],252), null);
});

test('flat assets have no correlation, zero portfolio variance has no risk shares', () => {
    // The shared fixture jumps from February to April. Use four consecutive
    // crypto sessions so the two-return lookback contains two daily changes.
    const daily = [...dates.slice(0,3), '2024-02-03'];
    const rows = [[10,10],[11,10],[9,10],[12,10]].map((prices,i)=>({ prices,date:daily[i] }));
    const r=portfolioRisk(rows,[1,0],365,2)!;
    assert.equal(r.n,2);
    assert.equal(r.start,dates[1]);
    assert.deepEqual(r.correlation,[[1,null],[null,null]]);
    near(r.contributions[0]!,100);
    assert.deepEqual(portfolioRisk(rows,[0,1],365)!.contributions,[null,null]);
});

test('portfolio exports contain typed, reconcilable observations and risk metadata', async () => {
    const r=runPortfolio(p,data);
    const risk=portfolioRisk(r.sessions,[0.5,0.5],252);
    const report=portfolioReport(r,p,risk,true);
    assert.equal(report.daily.length,4);
    assert.equal(report.ledger.length,3);
    assert.equal(report.correlation.length,3);
    assert.match(csv(report.allocation),/Relative risk/);
    assert.equal(report.settings.find(row => row[0]==='Risk weights')![1],'Target');
    const blob=await workbook(report);
    assert.ok(blob.size > 2000);
});

test('whole-share budgets accumulate for the intended asset across scheduled deposits', () => {
    const r=runPortfolio({ ...p,baseBudget:100,depositLimit:0,wholeShares:true },
        { BTC:series([100,100,100]),VT:series([150,150,150]) });
    assert.deepEqual(r.points.map(row=>row.cash),[50,100,0]);
    assert.deepEqual(r.points[2].amounts,[150,150]);
    near(r.metrics.finalValue,300);
});

test('contribution-only corrections are counted after drift, never as sales', () => {
    const r=runPortfolio({ ...p,rebalance:'contributions',depositLimit:0,endDate:dates[1] },data);
    assert.equal(r.metrics.rebalances,1);
    assert.equal(r.metrics.sales,0);
    assert.deepEqual(r.points.map(row=>row.rebalanced),[false,true]);
    assert.deepEqual(r.points[1].amounts,[1250,1250]);
});

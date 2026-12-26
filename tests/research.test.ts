import test from 'node:test';
import assert from 'node:assert/strict';
import { study, studyDefaults, studyTable, quantile, type Options } from '../services/research.ts';
import { defaults } from '../services/plans.ts';
import { runSimulation } from '../services/simulationService.ts';

function prices(n: number, start = '2024-01-01') {
    return Array.from({ length: n }, (_,i) => ({
        date: new Date(Date.parse(start) + i*86400000).toISOString().slice(0,10),
        close: 100, rsi: 50,
    }));
}
const rolling: Options = { ...studyDefaults, years:1 };
const stress: Options = { ...studyDefaults, study:'stress', cutPct:50 };
const sensitivity: Options = { ...studyDefaults, study:'sensitivity' };
const daily = { ...defaults, frequency: 'daily' as const };
const near = (a: number, b: number) => assert.ok(Math.abs(a-b) < 1e-6, `${a} != ${b}`);

test('rolling requires complete periods and excludes the next anniversary', () => {
    assert.throws(() => study(defaults,prices(365),rolling),/short/);
    const out = study(defaults,prices(366),rolling);
    if (out.study !== 'rolling') return assert.fail();
    assert.equal(out.count,1);
    assert.equal(out.windows[0].last,'2024-12-31');
    for (const row of out.summary) {
        near(row.winRate!,100/3);
        near(row.median!,0);
        assert.equal(row.profitRate,0);
    }
    assert.equal(studyTable(out,rolling,defaults).length,4);
});

test('month-end anchors stay stable, each window starts fresh and uses prior indicators', () => {
    const data = prices(431,'2024-01-31');
    data[28].rsi = 12;
    const out = study(daily,data,rolling);
    if (out.study !== 'rolling') return assert.fail();
    const starts = out.windows.filter(w => w.strategy === 'dynamicDca');
    assert.deepEqual(starts.map(w => w.start), ['2024-01-31','2024-02-29','2024-03-31']);
    const window = starts[1];
    const same = runSimulation({ ...daily, startDate: window.start, endDate:window.end },data)[1];
    near(window.totalUsdInvested,same.metrics.totalUsdInvested);
    near(same.timeSeries[0].requested,1000);
});

test('selected date scope, non-monthly steps and large data gaps are respected', () => {
    const data = prices(800);
    const selected = study({ ...defaults,startDate:'2024-02-01',endDate:'2025-02-28' }, data,
        { ...rolling, fullHistory:false });
    if (selected.study !== 'rolling') return assert.fail();
    assert.equal(selected.count,2);
    const out = study(defaults,data.filter((_,i) => i<20 || i>=35), { ...rolling,stepMonths:3 });
    if (out.study !== 'rolling') return assert.fail();
    assert.equal(out.omitted,1);
    assert.equal(out.count,4);
    assert.throws(() => study(defaults,data,{...rolling,stepMonths:0}));
});

test('inactive strategies cannot win or lower the drawdown distribution', () => {
    const out = study({ ...defaults, vaMaxBuyCap:0 },prices(366),rolling);
    if (out.study !== 'rolling') return assert.fail();
    assert.equal(out.summary[2].winRate,null);
    assert.equal(out.summary[2].p90Drawdown,null);
    assert.equal(out.summary[0].winRate,50);
    assert.equal(quantile([5,2,1,6],0.5),3.5);
    near(quantile([0,100],0.9)!,90);
    assert.equal(quantile([],0.5),null);
});

test('stress separates recurring gaps, peak requests, funding cap and required reserve', () => {
    const out = study({ ...daily, initialCash:100, depositLimit:600 },prices(3),stress);
    if (out.study !== 'stress') return assert.fail();
    const row = out.rows[0];
    assert.equal(row.totalUsdInvested,600);
    near(row.extraReserve,900);
    near(row.monthDemand,1500);
    near(row.peakBuy,350);
    near(row.peakRequest,500);
    assert.equal(row.firstGap,'2024-01-01');
    assert.equal(row.shortfallCount,3);
    assert.equal(row.normalGaps,2);
});

test('skipped orders and their retained cash do not double-count needed reserve', () => {
    const out = study({ ...daily, shortfallPolicy:'skip' },prices(4),stress);
    if (out.study !== 'stress') return assert.fail();
    near(out.rows[0].extraReserve,1000);
    assert.equal(out.rows[0].shortfallCount,2);
    assert.equal(out.rows[0].tradeCount,2);
    const zero = study(daily,prices(3),{ ...stress,cutPct:100 });
    if (zero.study !== 'stress') return assert.fail();
    assert.equal(zero.rows[0].tradeCount,0);
    near(zero.rows[0].extraReserve,1500);
});

test('discounted reserve earns cash interest while waiting for orders', () => {
    const data = prices(2);
    data[1].date = '2024-12-31';
    const out = study({ ...daily,cashRate:10 }, data, { ...stress,cutPct:100 });
    if (out.study !== 'stress') return assert.fail();
    near(out.rows[0].extraReserve,500+500/1.1);
});

test('pressure counts consecutive high requests and days to recovery or end', () => {
    const data = prices(5).map((d,i) => ({...d,close:[100,50,50,120,40][i],rsi:[10,10,50,50,50][i]}));
    const out = study(daily,data,{ ...stress,cutPct:0 });
    if (out.study !== 'stress') return assert.fail();
    assert.equal(out.rows[0].longestLoss,2);
    assert.equal(out.rows[0].unrecovered,true);
    assert.equal(out.rows[1].longestStreak,2);
});

test('sensitivity uses a disjoint chronological split and never selects on later prices', () => {
    const data = prices(100).map((p,i) => ({...p,close:100+i,rsi:i%2 ? 22 : 87}));
    const a = study(daily,data,sensitivity);
    const b = study(daily,data.map((p,i) => i<70 ? p : {...p,close:200-i}),sensitivity);
    if (a.study !== 'sensitivity' || b.study !== 'sensitivity') return assert.fail();
    assert.equal(a.cells.length,25);
    assert.equal(a.trainEnd,data[69].date);
    assert.equal(a.testStart,data[70].date);
    assert.equal(a.top,b.top);
    assert.equal(a.nearCount,b.nearCount);
    const eligible = a.cells.filter(c => a.top - c.train!.xirrPercentage! <= 0.5);
    assert.equal(a.nearCount,eligible.length);
    assert.equal(a.validationMax,Math.max(...eligible.map(c => c.test!.xirrPercentage!)));
    assert.deepEqual(a.cells.map(c=>c.train),b.cells.map(c=>c.train));
    assert.notDeepEqual(a.cells[0].test,b.cells[0].test);
    assert.equal(a.cells[0].test!.tradeCount,30);
    assert.equal(studyTable(a,sensitivity,daily).length,51);
});

test('invalid RSI pairs are excluded and VA sensitivity scales with base budget', () => {
    const data = prices(120);
    const rsi = study(daily,data,sensitivity);
    const va = study({ ...daily,baseBudget:200 },data,{ ...sensitivity,grid:'va' });
    if (rsi.study !== 'sensitivity' || va.study !== 'sensitivity') return assert.fail();
    assert.ok(rsi.cells.every(c => c.train && c.test));
    const invalid = study({ ...daily, rsiLow:32 },data,sensitivity);
    if (invalid.study !== 'sensitivity') return assert.fail();
    assert.ok(invalid.cells.filter(c => c.x===35).every(c=>!c.train && !c.test));
    assert.equal(va.cells[0].patch.vaPeriodGrowth,100);
    assert.equal(va.cells[0].patch.vaMaxBuyCap,200);
    assert.throws(() => study(daily,prices(3),sensitivity),/short/);
});

test('stress reserve funds full fills including commissions without double-counting VA sales', () => {
    const data = prices(6).map((p,i) => ({ ...p, close: [100, 300, 100, 70, 85, 100][i] }));
    const params = { ...daily, commissionPct:0.3, slippagePct:0.1, initialCash:25, cashRate:2 };
    const result = study(params,data,stress);
    if (result.study !== 'stress') return assert.fail();
    for (const row of result.rows) {
        const run = (dollars:number) => runSimulation({ ...params, fundingMode:'fixed', recurringDeposit:250,
            startDate:data[0].date, endDate:data.at(-1)!.date, initialCash:25 + dollars }, data, row.strategy)[0];
        assert.equal(run(row.extraReserve).metrics.shortfallCount,0);
        if (row.extraReserve > 1) assert.ok(run(row.extraReserve - 1).metrics.shortfallCount > 0);
    }
});

test('study exports carry the range, funding assumptions and per-window counts', () => {
    const data = prices(400);
    const result = study(defaults,data,rolling);
    const table = studyTable(result,rolling,defaults);
    const columns = table[0];
    assert.equal(table[1][columns.indexOf('years')],1);
    assert.equal(table[1][columns.indexOf('stepMonths')],1);
    assert.equal(table[1][columns.indexOf('funding')],'flexible');
    assert.equal(table.length,7);
    assert.ok(table.every(row => row.length === columns.length));
    const stressRows = studyTable(study(defaults,data,stress),stress,defaults);
    assert.equal(stressRows[1][stressRows[0].indexOf('funding')],'fixed');
    assert.equal(stressRows[1][stressRows[0].indexOf('reducedDeposit')],250);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { defaults } from '../services/plans.ts';
import { executionRules } from '../services/execution.ts';
import { runSimulation, schedule } from '../services/simulationService.ts';
import { performanceTracker, xirr } from '../services/metrics.ts';
import { runPortfolio } from '../services/portfolio.ts';
import { study, studyDefaults } from '../services/research.ts';
import type { SimulationParams } from '../types.ts';

const p: SimulationParams = { ...defaults, frequency: 'daily', startDate: '2023-01-01', endDate: '2025-12-31' };
const data = (values: number[]) => values.map((close,i) => ({
    close, date: new Date(Date.UTC(2023, 0, i+1)).toISOString().slice(0,10),
}));
function near(actual: number | null, expected: number, tolerance = 1e-8) {
    assert.ok(actual != null && Math.abs(actual - expected) < tolerance, `${actual} != ${expected}`);
}

test('whole-share boundaries survive binary division without rounding up a real shortage', () => {
    const rules = executionRules({ ...p, wholeShares:true },false,true);
    assert.equal(rules.execute(0.30,0.1,0.30,0).unitsTraded,3);
    assert.equal(rules.execute(-0.30,0.1,0,3).unitsTraded,-3);
    assert.equal(rules.execute(0.29999,0.1,0.29999,0).unitsTraded,2);
    const withFees = executionRules({ ...p, wholeShares:true, minCommission:0.01, fxFeePct:1 },true,true);
    near(withFees.execute(0.313,0.1,0.313,0).unitsTraded,3);
    assert.throws(() => rules.execute(NaN,100,0,0));
});

test('a fully funded order below the venue minimum is not a funding shortfall', () => {
    const options = { ...p, fundingMode:'fixed' as const, recurringDeposit:0, minOrder:600 };
    const [r] = runSimulation(options, data([100,100,100]));
    assert.equal(r.metrics.shortfallCount,0);
    assert.ok(r.timeSeries.every(t => t.status === 'minimum'));
    const studyResult = study(options,data([100,100,100]),{ ...studyDefaults, study:'stress' });
    if (studyResult.study !== 'stress') return assert.fail();
    near(studyResult.rows[0].extraReserve,0);
    near(studyResult.rows[0].shortfallUsd,0);
    const rules = executionRules({...p,wholeShares:true},false,true);
    assert.equal(rules.execute(90,100,0,0).status,'minimum');
    const short = rules.execute(150,100,50,0);
    assert.equal(short.status,'insufficient');
    near(short.shortfall,100);
});

test('flexible accounts obey the cap and reuse VA sale proceeds before new deposits', () => {
    const [r] = runSimulation({...p, depositLimit:600},data([100,100,100]));
    assert.deepEqual(r.timeSeries.map(d=>d.deposit),[500,100,0]);
    assert.deepEqual(r.timeSeries.map(d=>d.status),['buy','partial','insufficient']);
    near(r.metrics.shortfallUsd,900);
    const [skip] = runSimulation({...p, depositLimit:600, shortfallPolicy:'skip'},data([100,100,100]));
    near(skip.metrics.totalUsdInvested,500);
    const va = runSimulation({...p, depositLimit:500, cashRate:10},data([100,300,100]))[2];
    near(va.metrics.totalInterest,500*(1.1**(1/365)-1));
    near(va.metrics.totalUsdInvested,500);
    near(va.metrics.finalPortfolioValue,1000/3 + 500*1.1**(1/365));
});

test('the opening investment seeds the marked VA path once, net of fees', () => {
    const va = runSimulation({...p, initialCash:1010, minCommission:5},data([100,100,100]))[2];
    const opened = va.timeSeries[0];
    const seed = opened.portfolioValue * 1010 / opened.requested;
    near(va.timeSeries[1].portfolioValue,seed+1000);
    near(va.timeSeries[2].portfolioValue,seed+1500);
    assert.equal(va.metrics.totalSales,0);
    const first = runSimulation({...p, frequency:'weekly', weekday:1, initialCash:200}, data([100,100,100]))[0];
    near(first.timeSeries[0].periodInvestment,200);
    near(first.timeSeries[1].periodInvestment,500);
});

test('a fee at inception affects the first interval without adding a day to Sharpe', () => {
    const path = data([100,110,110]);
    const noFee = runSimulation(p,path)[0].metrics;
    const tiny = runSimulation({...p,minCommission:1e-6},path)[0].metrics;
    near(tiny.sharpeRatio,noFee.sharpeRatio!,1e-5);
    const charged = runSimulation({...p,minCommission:5},path)[0].metrics;
    // Buy 4.95 units at 100, prior holdings are worth 544.50 before the next deposit.
    const r1 = 0.99 * 1.10 * (1039.5 / 1044.5) - 1;
    const r2 = 1534.5 / 1539.5 - 1;
    near(charged.twrPercentage,((1+r1)*(1+r2)-1)*100);
    near(charged.sharpeRatio,Math.sqrt(365)*(r1+r2)/2 / (Math.abs(r1-r2)/Math.sqrt(2)));
    near(charged.maxDrawdown,1);
    assert.equal(runSimulation({...p,minCommission:5},path.slice(0,2))[0].metrics.sharpeRatio,null);
});

test('identical assets reconcile with single-asset TWR, drawdown and Sharpe after trading costs', () => {
    const params = {...p, commissionPct:0.25, slippagePct:0.5, rebalance:'none' as const,
        allocations:[{asset:'BTC',weight:40},{asset:'ETH',weight:60}]};
    const prices = data([100,150,50,160,170]);
    const single = runSimulation(params,prices)[0].metrics;
    const basket = runPortfolio({...params,portfolio:true},{BTC:prices,ETH:prices}).metrics;
    near(basket.twr,single.twrPercentage);
    near(basket.drawdown,single.maxDrawdown);
    near(basket.sharpeRatio,single.sharpeRatio!);
});

test('long gaps cannot be annualized as daily observations', () => {
    const tracker = performanceTracker(365);
    tracker.mark(0,100,100,'2023-01-01');
    tracker.mark(120,0,120,'2023-06-01');
    tracker.mark(108,0,108,'2023-06-02');
    assert.equal(tracker.stats().sharpeRatio,null);
    near(tracker.stats().twr,8);
    near(tracker.stats().drawdown,10);
});

test('XIRR solves an irregular dated account and rejects invalid or unidentifiable flows', () => {
    const end = '2024-01-01';
    const flows = [
        {date:'2023-01-01',deposit:100,portfolioValue:100},
        {date:'2023-04-01',deposit:200,portfolioValue:300},
        {date:end,deposit:100,portfolioValue:400},
        {date:end,deposit:50,portfolioValue:150+100*0.8+200*0.8**(275/365)},
    ];
    near(xirr(flows),-20);
    assert.equal(xirr([]),null);
    assert.equal(xirr(flows.slice(2)),null);
    assert.equal(xirr([...flows].reverse()),null);
    assert.equal(xirr([...flows,{date:end,deposit:-10,portfolioValue:500}]),null);
    assert.equal(xirr([...flows,{date:end,deposit:10,portfolioValue:NaN}]),null);
});

test('old orders cannot become extra purchases after a long hole in price coverage', () => {
    const sessions = ['2024-05-06','2024-05-20','2024-06-21'].map(date=>({date}));
    assert.deepEqual([...schedule({...p,frequency:'monthly',monthDay:20},sessions)],['2024-05-20','2024-06-21']);
    const weekend = ['2024-06-03','2024-06-04'].map(date=>({date}));
    assert.deepEqual([...schedule({...p,frequency:'monthly',monthDay:1},weekend)],['2024-06-03']);
    assert.throws(() => runSimulation({...p,startDate:'2024-02-29'},[
        ...data([1,2]), ...data([1,2]), {date:'2024-03-01',close:1},{date:'2024-03-02',close:2},
    ]),/Duplicate/);
});

test('annual increases clamp the leap-day anniversary to February 28', () => {
    const prices = ['2024-02-29','2025-02-27','2025-02-28','2025-03-01'].map(date=>({date,close:50}));
    const [result] = runSimulation({...p,annualIncrease:10},prices,'stepUp');
    [500,500,550,550].forEach((v,i)=>near(result.timeSeries[i].requested,v));
});

test('VA caps apply once to an 80/20 basket and preserve marked weights after minimum fees', () => {
    const plan = { ...p, portfolio:true, vaPeriodGrowth:500, vaMaxBuyCap:100,
        allocations:[{asset:'VT',weight:80},{asset:'VTI',weight:20}] };
    const VT = data([100,100,100]);
    for (const strategy of ['valueAveraging','buyOnlyVa'] as const) {
        const plain = runPortfolio(plan,{VT,VTI:VT},strategy);
        near(plain.points[0].amounts[0],80);
        near(plain.points[0].amounts[1],20);
        const fee = runPortfolio({...plan,minCommission:5},{VT,VTI:VT},strategy);
        near(fee.points[0].amounts[0],72);
        near(fee.points[0].amounts[1],18);
        near(fee.metrics.deposits,300);
        near(fee.metrics.fees,30);
    }
});

test('a skipped order cannot draw on unused flexible deposit capacity', () => {
    const options: SimulationParams = { ...p, depositLimit:600, shortfallPolicy:'skip',
        allocations:[{asset:'BTC',weight:50},{asset:'ETH',weight:50}] };
    const prices = data([100,100,100]);
    const histories = { BTC:prices, ETH:prices };
    const flexible = runPortfolio({...options,portfolio:true},histories);
    assert.deepEqual(flexible.points.map(row=>row.deposit),[500,0,0]);
    assert.equal(flexible.metrics.shortfallUsd,800);
    assert.equal(flexible.metrics.cash,0);
    const fixed = runPortfolio({...options,portfolio:true,fundingMode:'fixed'},histories);
    assert.deepEqual(fixed.points.map(row=>row.deposit),[500,100,0]);
    assert.equal(fixed.metrics.cash,100);
});

test('unfunded accounts have no return denominator in the engine or exported reports', async () => {
    const { reportData } = await import('../services/exports.ts');
    const { portfolioReport } = await import('../services/portfolioExport.ts');
    const opts: SimulationParams = { ...p,fundingMode:'fixed',recurringDeposit:0,
        allocations:[{asset:'BTC',weight:50},{asset:'ETH',weight:50}] };
    const prices = data([100,110,120]);
    const results = runSimulation(opts,prices);
    for (const r of results) {
        assert.equal(r.metrics.roiPercentage,null);
        assert.equal(r.metrics.twrPercentage,null);
        assert.equal(r.metrics.maxDrawdown,null);
        assert.equal(r.metrics.averageCostBasis,null);
    }
    const report = reportData(results,opts);
    assert.equal(report.summary.find(r => r[0] === 'roiPercentage')![1],null);
    const portfolio = runPortfolio({ ...opts,portfolio:true },{BTC:prices,ETH:prices});
    const exported = portfolioReport(portfolio,opts,null,false);
    assert.equal(exported.summary.find(r => r[0] === 'drawdown')![1],null);
    assert.equal(exported.allocation[1][2],null);
    assert.equal(exported.correlation[1].length,exported.correlation[0].length);
});

test('opening orders rejected before the first schedule remain in the activity export', async () => {
    const { entries } = await import('../services/exports.ts');
    const [r] = runSimulation({ ...p,frequency:'weekly',weekday:1,initialCash:100,minOrder:200 },
        data([100,100,100]));
    const [open,scheduled] = entries(r);
    assert.equal(open.scheduled,false);
    assert.equal(open.requested,100);
    assert.equal(open.status,'minimum');
    assert.equal(open.deposit,0);
    assert.equal(scheduled.deposit,500);
});

test('all eight strategies reconcile independently from signed fills and dated external flows', () => {
    const prices = data(Array.from({length:400},(_,i) => 70 + 20*Math.cos(i/7) + i/20));
    const history = prices.map((p,i)=>({...p,rsi: [15,37,55,75,90][i%5]}));
    for (const fundingMode of ['flexible','fixed'] as const) {
        const runs = runSimulation({ ...p,frequency:'weekly',fundingMode,initialCash:450,
            extraStrategies:['lumpSum','movingAverage','drawdownDca','buyOnlyVa','stepUp'],
            minCommission:0.75, commissionPct:0.2, spreadPct:0.5, slippagePct:0.25, cashRate:3,
            recurringDeposit:375 }, history);
        assert.equal(runs.length,8);
        for (const run of runs) {
            let cash=0, units=0, deposits=0, value=0, nav=1, high=1, worst=0;
            const irr = run.metrics.xirrPercentage;
            assert.ok(irr != null);
            const discount = (date:string) => (1 + irr / 100) ** (-(Date.parse(date)-Date.parse(p.startDate))/86400000/365);
            let discountedDeposits=0;
            for (const bar of run.timeSeries) {
                cash += bar.interest;
                const before = cash + units * bar.price;
                if (value) nav *= before/value;
                deposits += bar.deposit;
                discountedDeposits += bar.deposit * discount(bar.date);
                cash += bar.deposit - bar.unitsTraded * (bar.fillPrice ?? 0) - bar.commission - bar.fxFee;
                units += bar.unitsTraded;
                value = cash + units * bar.price;
                near(value,bar.portfolioValue);
                near(cash,bar.cash);
                if (before+bar.deposit > 0) nav *= value/(before+bar.deposit);
                high = Math.max(high,nav);
                worst = Math.max(worst,1-nav/high);
            }
            near(run.metrics.twrPercentage,(nav-1)*100);
            near(run.metrics.maxDrawdown,worst*100);
            near(run.metrics.netProfit,value-deposits);
            near(discountedDeposits,value * discount(history.at(-1)!.date));
        }
    }
});

test('performanceTracker reports -100% TWR and 100% drawdown on total wipeout', () => {
    const tracker = performanceTracker(365);
    tracker.mark(0, 100, 100, '2024-01-01');
    tracker.mark(0, 0, 0, '2024-01-02');
    const stats = tracker.stats();
    near(stats.twr, -100);
    near(stats.drawdown, 100);
});

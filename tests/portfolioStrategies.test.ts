import test from 'node:test';
import assert from 'node:assert/strict';
import { runPortfolioStrategies, runPortfolio, portfolioRisk, portfolioSessions, type Histories } from '../services/portfolio.ts';
import { defaults, linkedParams, planLink } from '../services/plans.ts';
import { portfolioReport } from '../services/portfolioExport.ts';
import { workbook } from '../services/exports.ts';
import { extras, runSimulation } from '../services/simulationService.ts';
import { study, studyDefaults, studyTable } from '../services/research.ts';
import type { SimulationParams } from '../types.ts';

const params: SimulationParams = {
    ...defaults, portfolio:true, extraStrategies:extras, frequency:'daily', rebalance:'none',
    allocations:[{asset:'BTC',weight:60},{asset:'ETH',weight:40}],
    startDate:'2023-01-01', endDate:'2025-12-31', maSessions:3,
};
const date = (i:number) => new Date(Date.UTC(2023,0,1+i)).toISOString().slice(0,10);
function history(count:number, a=(i:number)=>100+i, b=(i:number)=>100+i):Histories {
    return {
        BTC:Array.from({length:count},(_,i)=>({date:date(i),close:a(i),rsi:0})),
        ETH:Array.from({length:count},(_,i)=>({date:date(i),close:b(i),rsi:0})),
    };
}
const near = (x:number,y:number) => assert.ok(Math.abs(x-y) < 1e-6,`${x} != ${y}`);

test('all eight strategies share the single-asset order rules on identical price paths',()=>{
    const data=history(410,i=>100+35*Math.sin(i/6),i=>100+35*Math.sin(i/6));
    const p={...params, frequency:'weekly' as const};
    const combo=runPortfolioStrategies(p,data);
    const sessions=portfolioSessions(p,data);
    const prices=data.BTC.map((d,i)=>({...d,rsi:sessions[i+1]?.prior?.rsi}));
    const single=runSimulation({...p,portfolio:false},prices);
    assert.equal(combo.length,8);
    combo.forEach((r,i)=>{
        assert.equal(r.strategyName,single[i].strategyName);
        r.points.forEach((point,j)=>{
            near(point.requested,single[i].timeSeries[j].periodInvestment);
            near(point.portfolioValue,single[i].timeSeries[j].portfolioValue);
        });
        near(r.metrics.deposits,single[i].metrics.totalUsdInvested);
        near(r.metrics.twr,single[i].metrics.twrPercentage);
    });
});

test('portfolio RSI uses the lagged basket and remains insensitive to future prices and individual RSI',()=>{
    const data=history(18);
    const r=runPortfolio(params,data,'dynamicDca');
    assert.equal(r.points[14].signalRsi,undefined);
    assert.equal(r.points[14].requested,500);
    near(r.points[15].signalRsi!,100);
    assert.equal(r.points[15].requested,250);
    data.BTC[15].close=1;
    const changed=runPortfolio({...params,startDate:date(15)},data,'dynamicDca');
    near(changed.points[0].signalRsi!,100);
    assert.equal(changed.points[0].requested,250);
    assert.equal(changed.points[1].requested,1000);
});

test('market index uses target-weighted daily returns, common dates and account FX',()=>{
    const data=history(5,i=>[100,200,100,100,100][i],()=>100);
    data.ETH.splice(3,1);
    const sessions=portfolioSessions(params,data);
    assert.equal(sessions.length,4);
    near(sessions[1].prior!.close,100);
    near(sessions[2].prior!.close,160);
    near(sessions[3].prior!.close,112);
    for (const rows of Object.values(data)) rows.forEach((r,i)=>{r.usdPerBase=i===0 ? 1 : 2;r.rateCurrency='EUR';});
    const converted=portfolioSessions({...params,currency:'EUR'},data);
    near(converted[2].prior!.close,80);
    near(converted[3].prior!.drop,44);
});

test('fixed funding deposits are identical, idle cash survives internal switches and skipped lump sum',()=>{
    const p={...params,fundingMode:'fixed' as const,recurringDeposit:250,initialCash:100,
        shortfallPolicy:'skip' as const,rebalance:'monthly' as const};
    const results=runPortfolioStrategies(p,history(70,i=>100+i,()=>100));
    for(const r of results) {
        assert.deepEqual(r.points.map(v=>v.deposit),results[0].points.map(v=>v.deposit));
        near(r.metrics.deposits,17600);
        assert.ok(r.points.every(v=>v.cash>=0));
    }
    const lump=results.find(r=>r.strategyName==='lumpSum')!;
    assert.equal(lump.metrics.shortfallCount,1);
    near(lump.metrics.cash,17600);
    assert.equal(lump.metrics.tradeCount,0);
    const fast=runPortfolio({...p,recurringDeposit:750,initialCash:0},history(70),'standardDca');
    near(fast.metrics.cash,17500);
});

test('VA targets actual total holdings, caps once and retains proceeds across rebalance days',()=>{
    const data=history(3,i=>i ? 400:100,i=>i ? 400:100);
    for(const rows of Object.values(data)) rows.forEach((r,i)=>{r.date=['2023-01-31','2023-02-01','2023-02-02'][i]});
    const p={...params,rebalance:'monthly' as const};
    const va=runPortfolio(p,data,'valueAveraging');
    near(va.points[1].requested,-500);
    near(va.points[1].cash,500);
    near(va.points[1].portfolioValue,2000);
    near(va.metrics.sales,500);
    for(const r of [runPortfolio(p,data,'buyOnlyVa'),runPortfolio({...p,allowSales:false},data,'valueAveraging'),
        runPortfolio({...p,rebalance:'contributions'},data,'valueAveraging')]){
        assert.equal(r.metrics.sales,0);
        assert.ok(r.orders.every(o=>o.unitsTraded>=0));
    }
    const capped=runPortfolio({...p,vaMaxBuyCap:100},data,'valueAveraging');
    assert.ok(capped.points.every(s=>s.budget<=100));
});

test('costs and retained balances reconcile across policies and mixed trading calendars',()=>{
    const h=history(68,i=>120+60*Math.cos(i/7),i=>150+80*Math.sin(i/3));
    const data={BTC:h.BTC,VT:h.ETH.filter((_,i)=>i%7<5)};
    for (const rebalance of ['none','monthly','quarterly','yearly','threshold','contributions'] as const) {
        const p={...params,rebalance,wholeShares:true,commissionPct:0.5,minCommission:0.75,
            slippagePct:0.1,spreadPct:0.3,initialCash:300,cashRate:3,fundingMode:'fixed' as const,
            allocations:[{asset:'BTC',weight:30},{asset:'VT',weight:70}]};
        for (const r of runPortfolioStrategies(p,data)) {
            assert.equal(r.points.length,data.VT.length);
            near(r.metrics.netProfit,r.positions.reduce((a,v)=>a+v.realized+v.unrealized,0)+r.metrics.interest);
            near(r.metrics.cash,r.metrics.deposits+r.metrics.interest-r.orders.reduce((a,v)=>a+v.periodInvestment+v.commission+v.fxFee,0));
            assert.ok(r.orders.filter(o=>o.asset==='VT').every(o=>Number.isInteger(o.unitsTraded)));
            assert.equal(r.benchmark.strategyName,r.strategyName);
            if(rebalance==='contributions' || r.strategyName==='buyOnlyVa') assert.equal(r.metrics.sales,0);
        }
    }
});

test('portfolio rolling observations match independent replays and retain pre-window signals',()=>{
    const data=history(430,i=>100+i/10,i=>100+Math.sin(i/10));
    const opts={...studyDefaults,years:1};
    const p={...params,frequency:'weekly' as const,rebalance:'quarterly' as const};
    const r=study(p,data,opts);
    if(r.study!=='rolling')return assert.fail();
    assert.equal(r.count,3);
    assert.equal(r.summary.length,8);
    for(const row of r.windows.slice(8,16)){
        const independent=runPortfolio({...p,startDate:row.start,endDate:row.end},data,row.strategy);
        near(independent.metrics.netProfit,row.netProfit);
        near(independent.metrics.drawdown,row.maxDrawdown);
        near(independent.metrics.xirr!,row.xirrPercentage!);
    }
    const table=studyTable(r,opts,p);
    assert.equal(table[1][table[0].indexOf('asset')],'Portfolio');
    assert.equal(table[1][table[0].indexOf('allocations')],'BTC 60% / ETH 40%');
    assert.throws(()=>study(p,data.BTC,opts),/histories/);
});

test('portfolio cash stress models partial funding, complete cuts, external reserves and recurring gaps',()=>{
    const h=history(50,i=>120+Math.cos(i)*15,i=>80+Math.sin(i)*10);
    const p={...params,rebalance:'threshold' as const,commissionPct:0.15,cashRate:3,initialCash:250};
    const s=study(p,h,{...studyDefaults,study:'stress',cutPct:50});
    if(s.study!=='stress')return assert.fail();
    assert.equal(s.rows.length,8);
    near(s.rows[0].monthDemand,15500);
    for(const row of s.rows){
        const actual=runPortfolio({...p,initialCash:250+row.extraReserve,recurringDeposit:250,fundingMode:'fixed'},h,row.strategy);
        assert.equal(actual.metrics.shortfallCount,0,row.strategy);
    }
    const stopped=study({...p,initialCash:0},h,{...studyDefaults,study:'stress',cutPct:100});
    if(stopped.study!=='stress')return assert.fail();
    assert.ok(stopped.rows.every(r=>!r.totalUsdInvested&&!r.tradeCount));
});

test('both grids split by common observations and training never uses holdout prices',()=>{
    const data=history(125,i=>150+Math.sin(i/5)*80,i=>150-i/2);
    data.ETH=data.ETH.filter((_,i)=>i%5!==4);
    for(const grid of ['rsi','va'] as const){
        const opts={...studyDefaults,study:'sensitivity' as const,grid};
        const a=study(params,data,opts);
        const b=study(params,{ ...data,BTC:data.BTC.map((r,i)=>i>=87?{...r,close:1000+i}:r) },opts);
        if(a.study!=='sensitivity'||b.study!=='sensitivity')return assert.fail();
        assert.equal(a.trainEnd,data.ETH[69].date);
        assert.equal(a.testStart,data.ETH[70].date);
        assert.equal(a.cells.length,25);
        assert.deepEqual(a.cells.map(c=>c.train),b.cells.map(c=>c.train));
        assert.notDeepEqual(a.cells[0].test,b.cells[0].test);
        const direct=runPortfolio({...params,...a.cells[0].patch,startDate:a.testStart},data,
            grid==='rsi'?'dynamicDca':'valueAveraging');
        near(direct.metrics.netProfit,a.cells[0].test!.netProfit);
    }
});

test('linked settings, selected-strategy details and all comparison rows survive export',async()=>{
    const linked=linkedParams(new URL(planLink('https://example.org',params)).hash);
    const results=runPortfolioStrategies(linked,history(60));
    const va=results[2];
    const report=portfolioReport(va,linked,portfolioRisk(va.sessions,[0.6,0.4],365),true,results);
    assert.equal(report.comparison.length,9);
    assert.ok(report.settings.some(r=>r[0]==='Strategy'&&r[1]==='valueAveraging'));
    assert.ok(report.daily[0].includes('Prior index RSI'));
    assert.equal(report.daily[1][report.daily[0].indexOf('Strategy')],'valueAveraging');
    assert.ok((await workbook(report)).size>1000);
});

test('FX outside the requested range cannot corrupt signals or fail a completed backtest',()=>{
    const data=history(12);
    for (const series of Object.values(data)) {
        for(const point of series.slice(2,10)) {
            point.usdPerBase=0.125;
            point.rateCurrency='CNY';
        }
    }
    const p={...params,currency:'CNY' as const,startDate:date(4),endDate:date(9)};
    const result=runPortfolio(p,data,'movingAverage');
    near(result.points[0].requested,500);
    assert.equal(result.sessions.length,6);
    assert.throws(()=>runPortfolio({...p,endDate:date(10)},data),/FX/);
    assert.throws(()=>study(p,data,{ ...studyDefaults,study:'stress',fullHistory:true }),/FX/);
    const out=study(p,data,{...studyDefaults,study:'stress',fullHistory:false});
    assert.equal(out.endDate,date(9));
});

test('monthly paydays can precede orders, and no-sale allocation applies to both reference and active VA',()=>{
    const h=history(42,i=>i<8?100:1000,i=>i<8?100:1000);
    const p={...params,frequency:'weekly' as const,weekday:1,fundingMode:'fixed' as const,
        fundingFrequency:'monthly' as const,recurringDeposit:1500,rebalance:'contributions' as const};
    const va=runPortfolio(p,h,'valueAveraging');
    assert.equal(va.points[0].deposit,1500);
    assert.equal(va.points[0].cash,1500);
    assert.equal(va.points[1].budget,500);
    assert.equal(va.points[31].deposit,1500);
    assert.equal(va.metrics.sales,0);
    assert.equal(va.benchmark.metrics.sales,0);
    assert.equal(va.metrics.deposits,va.benchmark.metrics.deposits);
});

test('short windows without a scheduled order reject the run instead of reporting a profit',()=>{
    assert.throws(()=>runPortfolio({...params,frequency:'monthly',monthDay:22},history(5)),/Not enough data/);
});

test('multi-currency movingAverage and drawdownDca match between single-asset and portfolio modes', () => {
    const data = history(5, () => 100, () => 100);
    for (const rows of Object.values(data)) {
        rows.forEach((r, i) => {
            r.usdPerBase = i === 0 ? 0.01 : 0.01 / 0.7;
            r.rateCurrency = 'JPY';
        });
    }
    const p: SimulationParams = {
        ...params, currency: 'JPY', startDate: date(0), endDate: date(4),
        maSessions: 2, drawdownStep: 10, extraStrategies: ['movingAverage', 'drawdownDca'],
    };
    const single = runSimulation({ ...p, portfolio: false }, data.BTC);
    const combo = runPortfolioStrategies(p, data);
    for (const name of ['movingAverage', 'drawdownDca'] as const) {
        const s = single.find(r => r.strategyName === name)!;
        const c = combo.find(r => r.strategyName === name)!;
        s.timeSeries.forEach((pt, i) => near(pt.requested, c.points[i].requested));
    }
});

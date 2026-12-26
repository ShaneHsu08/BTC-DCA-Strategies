import test from 'node:test';
import assert from 'node:assert/strict';
import type { SimulationParams } from '../types.ts';
import { runSimulation, extras } from '../services/simulationService.ts';
import { defaults, checkedParams, planLink, linkedParams } from '../services/plans.ts';
import { reportData, workbook } from '../services/exports.ts';

const p: SimulationParams = {
    ...defaults, frequency: 'daily', extraStrategies: extras, maSessions: 2, annualIncrease: 10,
};
const history = (values: number[]) => values.map((close,i) => ({
    close, date: '2024-09-' + (20+i),
}));
const near = (a: number, b: number) => assert.ok(Math.abs(a-b) < 1e-7, `${a} != ${b}`);

test('lump sum requests the entire scheduled budget once without borrowing future deposits', () => {
    const data = history([100, 150, 200]);
    const [r] = runSimulation(p, data, 'lumpSum');
    assert.deepEqual(r.timeSeries.map(d => d.requested), [1500,0,0]);
    near(r.metrics.finalPortfolioValue, 3000);
    const [fixed] = runSimulation({ ...p, fundingMode: 'fixed' }, data, 'lumpSum');
    near(fixed.metrics.totalUsdInvested, 1500);
    near(fixed.metrics.totalPurchases, 500);
    near(fixed.metrics.cash, 1000);
    near(fixed.metrics.shortfallUsd, 1000);
    const [skipped] = runSimulation({ ...p, fundingMode:'fixed', shortfallPolicy:'skip' }, data, 'lumpSum');
    assert.equal(skipped.metrics.tradeCount, 0);
});

test('moving average uses prior local sessions only with warm-up and bounds', () => {
    const data = history([100,50,1,1000,100]);
    const [r] = runSimulation(p, data, 'movingAverage');
    assert.deepEqual(r.timeSeries.slice(0,4).map(d => d.requested), [500,500,750,1000]);
    near(r.timeSeries[4].requested,250.25);
    const [late] = runSimulation({ ...p, startDate: data[2].date }, data, 'movingAverage');
    near(late.timeSeries[0].requested,750);
});

test('prior drawdown changes tiers at exact boundaries, resets on a new high', () => {
    const [r] = runSimulation(p, history([100,90,80,5,120,100]), 'drawdownDca');
    assert.deepEqual(r.timeSeries.map(d => d.requested), [500,500,750,1000,1500,500]);
});

test('buy-only VA retains holdings through a rally', () => {
    const data = history([100,400,100]);
    const [r] = runSimulation(p,data,'buyOnlyVa');
    assert.deepEqual(r.timeSeries.map(d => d.requested), [500,0,1000]);
    assert.equal(r.metrics.totalSales, 0);
    assert.ok(runSimulation(p,data,'valueAveraging')[0].metrics.totalSales > 0);
});

test('step-up compounds on anniversaries, independent of funding', () => {
    const data = ['2023-05-02','2024-05-01','2024-05-02','2025-05-02'].map(date => ({date,close:100}));
    const [r] = runSimulation({ ...p, fundingMode:'fixed', startDate:data[0].date }, data, 'stepUp');
    [500,500,550,605].forEach((v,i) => near(r.timeSeries[i].requested,v));
    assert.equal(r.metrics.totalUsdInvested,2000);
    near(r.metrics.shortfallUsd,155);
});

test('legacy plans load and new strategies survive links, typed Excel sheets, and ledger export', async () => {
    const { extraStrategies, annualIncrease, maSessions, drawdownStep, ...old } = defaults;
    assert.deepEqual(checkedParams(old),defaults);
    assert.deepEqual(linkedParams(new URL(planLink('https://example.org',p)).hash),p);
    const results = runSimulation(p,history([100,200,50]));
    const data = reportData(results,p);
    assert.equal(data.summary[0].length,9);
    assert.equal(new Set(data.ledger.slice(1).map(r => r[1])).size,8);
    assert.ok((await workbook(data)).size > 1000);
});

test('reject duplicate, unknown or malformed strategy options', () => {
    for (const opts of [{extraStrategies:['stepUp','stepUp']}, {extraStrategies:['invalid']},
        {maSessions: 1.5}, {annualIncrease: -1}, {drawdownStep:0}]) {
        assert.throws(() => checkedParams({ ...p, ...opts }));
    }
});

test('all three locales cover each strategy and study control', async () => {
    const [{ en }, { zh }, { ja }] = await Promise.all([
        import('../i18n/locales/en.ts'), import('../i18n/locales/zh.ts'), import('../i18n/locales/ja.ts'),
    ]);
    for (const locale of [en, zh, ja]) {
        assert.deepEqual(Object.keys(locale.research).sort(), Object.keys(en.research).sort());
        for (const strategy of extras) {
            assert.ok(locale.strategies[strategy]);
            assert.ok(locale.research[strategy]);
        }
    }
});

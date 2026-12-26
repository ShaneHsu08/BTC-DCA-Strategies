import test from 'node:test';
import assert from 'node:assert/strict';
import { defaults, readPlans, writePlans, withBudget, planLink, linkedParams } from '../services/plans.ts';
import { runSimulation } from '../services/simulationService.ts';
import { csv, entries, reportData, workbook } from '../services/exports.ts';

const params = { ...defaults, fundingMode: 'fixed' as const, commissionPct: 0.5, recurringDeposit: 175.25,
    fundingFrequency: 'monthly' as const, weekday: 1, cashRate: 3, initialCash: 100 };
const results = runSimulation(params, ['2024-09-20','2024-09-23','2024-10-01'].map(date => ({ date, close: 100 })));

test('automatic budget tiers keep their ratios and manual budgets stay fixed', () => {
    const scaled = withBudget(defaults, 100);
    assert.deepEqual([scaled.budgetExtremeLow, scaled.budgetLow, scaled.budgetHigh, scaled.budgetExtremeHigh,
        scaled.vaPeriodGrowth, scaled.vaMaxSellCap, scaled.vaMaxBuyCap], [200,150,75,50,100,100,300]);
    assert.equal(withBudget({ ...scaled, linkBudgets: false }, 500).budgetLow, 150);
});

test('local plans survive a round trip, deletion and unavailable storage', () => {
    const store = new Map<string,string>();
    const storage = { setItem: (k: string,v: string) => store.set(k,v), getItem: (k: string) => store.get(k) ?? null };
    const plans = [{ name: 'Fixed', params }, { name: 'Flexible', params: defaults }];
    assert.deepEqual(readPlans(storage), []);
    writePlans(storage, plans);
    assert.deepEqual(readPlans(storage), plans);
    writePlans(storage, plans.slice(1));
    assert.deepEqual(readPlans(storage), plans.slice(1));
    assert.throws(() => writePlans(storage, [{ name: '   ', params }]), /Invalid plan name/);
    assert.throws(() => readPlans({ getItem: () => '{' }));
    assert.throws(() => writePlans({ setItem: () => { throw new Error('Quota'); } }, plans));
});

test('links reproduce all settings and reject arbitrary or malformed input', () => {
    const link = planLink('https://example.org/#old', params);
    assert.deepEqual(linkedParams(new URL(link).hash), params);
    assert.throws(() => linkedParams('#plan=invalid'));
    for (const p of [{ ...params, selectedAsset:'NOPE' }, { ...params, cashRate:-1 },
        { ...params, unknown:1 }, { ...params, baseBudget: null }, { ...params, weekday:8 }]) {
        assert.throws(() => linkedParams('#plan=' + encodeURIComponent(JSON.stringify(p))));
    }
});

test('CSV retains numeric signs and escapes text, quotes and formulas', () => {
    assert.equal(csv([['=1+1','A,"B"',-125.5, null]]), '\uFEFF"\'=1+1","A,""B""",-125.5,\r\n');
});

test('reports include all strategies, skipped orders, actual dates, fees and non-trade deposits', () => {
    const data = reportData(results, params);
    assert.equal(data.summary[0].length, 4);
    assert.equal(data.ledger.length, 1 + results.reduce((n,r) => n + entries(r).length, 0));
    assert.equal(data.ledger[1][16], 275.25);
    assert.equal(data.ledger[2][3], 'partial');
    assert.ok(Number(data.ledger[2][11]) > 0);
    assert.ok(data.settings.some(row => row[0] === 'commissionPct' && row[1] === 0.5));
    assert.ok(data.ledger.every(row => row.length === data.ledger[0].length));
    assert.ok(data.summary.some(row => row[0] === 'netProfit' && row[1] === results[0].metrics.netProfit));
});

test('workbook serializes actual numeric data into a nonempty XLSX archive', async () => {
    const file = await workbook(reportData(results, params));
    const bytes = new Uint8Array(await file.arrayBuffer());
    assert.deepEqual([...bytes.slice(0,4)], [80,75,3,4]);
    assert.ok(bytes.length > 1000);
});

test('range presets clamp leap days and dates before listing', async () => {
    const { historyRange } = await import('../services/plans.ts');
    assert.equal(historyRange('2020-01-01', '2024-02-29', 1).startDate, '2023-02-28');
    assert.equal(historyRange('2023-01-01', '2024-02-29', 3).startDate, '2023-01-01');
    assert.equal(historyRange('2015-01-01', '2024-02-29', 0).startDate, '2015-01-01');
});

test('preview and simulation share a single request, failures can be retried', async t => {
    const { priceHistory } = await import('../services/apiService.ts');
    let calls = 0;
    t.mock.method(globalThis, 'fetch', async () => {
        if (++calls === 1) throw new Error('offline');
        return Response.json([{ date: '2025-01-01', close: 100 }]);
    });
    await assert.rejects(priceHistory('VT'));
    const [a, b] = await Promise.all([priceHistory('VT'), priceHistory('VT')]);
    assert.equal(a, b);
    assert.equal(calls, 2);
});

test('the plan, execution and comparison labels exist in each supported language', async () => {
    const [{ en }, { zh }, { ja }] = await Promise.all([
        import('../i18n/locales/en.ts'), import('../i18n/locales/zh.ts'), import('../i18n/locales/ja.ts'),
    ]);
    for (const translation of [en, zh, ja]) {
        assert.deepEqual(Object.keys(translation.plan).sort(), Object.keys(en.plan).sort());
        assert.ok(translation.results.table.maxDrawdown);
        for (const status of ['buy','sell','hold','partial','insufficient','minimum','disabled']) {
            assert.ok(translation.plan[status]);
        }
    }
});

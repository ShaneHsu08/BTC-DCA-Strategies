import test from 'node:test';
import assert from 'node:assert/strict';
import { attachRates, basePrice, currencies, currencyLabel, quoteLabel } from '../services/currency.ts';
import { runSimulation } from '../services/simulationService.ts';
import { runPortfolio } from '../services/portfolio.ts';
import { defaults } from '../services/plans.ts';
import { reportData } from '../services/exports.ts';
import { study, studyDefaults } from '../services/research.ts';
import { formatCurrency } from '../utils.ts';
import { formatCurrencyAxis } from '../components/chartConfig.ts';
import { priceHistory } from '../services/apiService.ts';

const prices = ['2024-10-04','2024-10-05','2024-10-07'].map(date => ({date,close:10,usdRate:1.25}));
const rates = [
    { date:'2024-10-04',eur:1.25,gbp:1.5,cny:0.125,hkd:0.13,jpy:0.007 },
    { date:'2024-10-07',eur:1.25,gbp:1.5,cny:0.1,hkd:0.13,jpy:0.007 },
];

test('daily cross rates use the last available reference rate, never a future or stale quote', () => {
    const cny = attachRates(prices,rates,'CNY');
    assert.equal(basePrice(cny[0],'EUR','CNY'),100);
    assert.equal(basePrice(cny[1],'EUR','CNY'),100);
    assert.equal(basePrice(cny[2],'EUR','CNY'),125);
    assert.equal(basePrice(cny[0],'USD','CNY'),80);
    assert.equal(basePrice(cny[0],'EUR','EUR'),10);
    assert.equal(basePrice(prices[0],'USD','USD'),10);
    assert.throws(() => basePrice(cny[0],'USD','GBP'),/FX/);
    for (const date of ['2024-10-03','2024-10-15']) {
        const [point] = attachRates([{ date,close:10 }],rates,'CNY');
        assert.throws(() => basePrice(point,'USD','CNY'),/FX/);
    }
    assert.throws(() => basePrice(attachRates(prices,[{...rates[0],jpy:null}],'JPY')[0],'GBP','JPY'),/FX/);
});

test('all currencies change the account economics, formatted labels and exports', () => {
    for (const currency of currencies) {
        const params = { ...defaults,currency,selectedAsset:'EXSA',baseBudget:125,fxFeePct:1 };
        const [r] = runSimulation(params,attachRates(prices,rates,currency));
        assert.ok(r.metrics.finalPortfolioValue > 0);
        if (currency === 'EUR') {
            assert.equal(r.metrics.totalFxFees,0);
            assert.equal(r.metrics.finalPortfolioValue,125);
        } else assert.ok(r.metrics.totalFxFees > 0);
        const report=reportData([r],params);
        assert.ok(report.ledger[0].includes('Close '+currency));
        assert.equal(report.settings.filter(row => String(row[0]).toLowerCase() === 'currency').length, 1);
        assert.ok(report.settings.some(row => row[0] === 'Currency' && row[1] === currency));
        if (currency !== 'USD') {
            assert.ok(formatCurrency(200,'en-US',currency).includes(currency));
            assert.ok(formatCurrencyAxis(200,currency).includes(currency));
            assert.equal(formatCurrencyAxis(-500,currency), `-${currency} 500`);
            assert.equal(currencyLabel('Deposit ($)',currency),'Deposit ('+currency+')');
        } else {
            assert.equal(formatCurrencyAxis(-500,'USD'), '-$500');
            assert.equal(formatCurrencyAxis(-1500,'USD'), '-$1.5k');
        }
    }
});

test('portfolioReport localizes shortfallUsd header to the account currency', async () => {
    const { portfolioReport } = await import('../services/portfolioExport.ts');
    const params = { ...defaults, currency:'EUR' as const, baseBudget:1000, depositLimit:1000,
        portfolio:true, allocations:[{asset:'BTC',weight:50},{asset:'EXSA',weight:50}] };
    const history = attachRates(prices, rates, 'EUR');
    const result = runPortfolio(params, { BTC: history, EXSA: history });
    const report = portfolioReport(result, params, null, false, [result]);
    assert.ok(report.summary.some(row => row[0] === 'shortfallEUR'));
    assert.ok(!report.summary.some(row => row[0] === 'shortfallUsd'));
    assert.ok(report.comparison[0].includes('shortfallEUR'));
    assert.ok(!report.comparison[0].includes('shortfallUsd'));
});

test('portfolio and stress studies revalue holdings at each close in the chosen base currency', () => {
    const params = { ...defaults,currency:'CNY' as const,baseBudget:1000,depositLimit:1000,
        portfolio:true,allocations:[{asset:'BTC',weight:50},{asset:'EXSA',weight:50}] };
    const history = attachRates(prices,rates,'CNY');
    const result = runPortfolio(params,{ BTC:history,EXSA:history });
    assert.equal(result.positions[0].units,6.25);
    assert.equal(result.positions[1].units,5);
    assert.equal(result.metrics.finalValue,1250);
    const stress=study({ ...params,portfolio:false },history,{ ...studyDefaults,study:'stress',cutPct:0 });
    if (stress.study !== 'stress') return assert.fail();
    assert.equal(stress.currency,'CNY');
    assert.equal(stress.rows[0].netProfit,250);
});

test('the API cache isolates currency views while sharing raw prices and rates',async t => {
    const calls:string[]=[];
    t.mock.method(globalThis,'fetch',async (url:string) => {
        calls.push(url);
        return Response.json(url === '/api/rates' ? rates : prices.map(p => ({ ...p,usd_rate:1.25 })));
    });
    const [cny,jpy,usd]=await Promise.all([priceHistory('EXSA','CNY'),priceHistory('EXSA','JPY'),priceHistory('EXSA')]);
    assert.equal(calls.length,2);
    assert.equal(cny[0].usdPerBase,0.125);
    assert.equal(jpy[0].usdPerBase,0.007);
    assert.equal(usd[0].usdPerBase,undefined);
    assert.equal(usd[0].usdRate,1.25);
});

test('the reported FX pair matches the account rather than the bridge currency', () => {
    assert.equal(quoteLabel('EUR','HKD'),'EUR → HKD (ECB)');
    assert.equal(quoteLabel('EUR','EUR'),'EUR');
    assert.equal(quoteLabel('GBP'),'GBP → USD (ECB)');
});

test('every portfolio label is available in all supported languages', async () => {
    const [{ en }, { zh }, { ja }] = await Promise.all([
        import('../i18n/locales/en.ts'), import('../i18n/locales/zh.ts'), import('../i18n/locales/ja.ts'),
    ]);
    for (const locale of [zh, ja]) {
        assert.deepEqual(Object.keys(locale.portfolio).sort(),Object.keys(en.portfolio).sort());
        assert.ok(Object.values(locale.portfolio).every(label=>label.length>0));
    }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchPriceData, priceHistory } from '../services/apiService.ts';
import { basePrice } from '../services/currency.ts';

test('invalid sessions cannot silently move trade dates or lagged signals', async t => {
    const good = {date:'2024-02-28',close:100,rsi:50};
    const next = {date:'2024-03-01',close:120,rsi:70};
    let payload: unknown[] = [];
    t.mock.method(globalThis,'fetch',async () => Response.json(payload));
    for (const bar of [
        null, good, {...good,date:'2024-02-30'}, {...good,date:'2024-02-27'},
        {...good,date:'2024-02-29',close:0}, {...good,date:'2024-02-29',rsi:101},
    ]) {
        payload = [good,bar,next];
        await assert.rejects(fetchPriceData('BTC'), /Invalid price history/);
    }
    payload = [good,{date:'2024-02-29',close:110,rsi:null},next];
    const prices = await fetchPriceData('BTC');
    assert.equal(prices.length,3);
    assert.equal(prices[1].rsi,undefined);
});

test('cross conversions use one dated FX snapshot and reject incomplete sources', async t => {
    const prices = [
        {date:'2024-03-02',close:10,usd_rate:1.2},
        {date:'2024-03-04',close:10,usd_rate:1.3},
    ];
    let rows: unknown[] = [];
    t.mock.method(globalThis,'fetch',async (url:string) =>
        Response.json(url === '/api/rates' ? rows : prices));
    for (const invalid of [[],[{date:'2024-02-30'}],[{date:'2024-03-01'},{date:'2024-03-01'}]]) {
        rows = invalid;
        await assert.rejects(priceHistory('EXSA','CNY'), /Missing FX rate/);
    }
    rows = [{date:'2024-03-01',eur:1.25,cny:0.125},{date:'2024-03-04',eur:null,cny:0.1}];
    const cny = await priceHistory(' exsa ','CNY');
    assert.equal(basePrice(cny[0],'EUR','CNY'),100);
    assert.throws(() => basePrice(cny[1],'EUR','CNY'), /Missing FX rate/);
    const original = await priceHistory('EXSA','USD');
    assert.equal(basePrice(original[0],'EUR','USD'),12);
    assert.throws(() => basePrice({date:'2024-03-02',close:100,usdRate:Number.MAX_VALUE},'GBP'), /Missing FX rate/);
});

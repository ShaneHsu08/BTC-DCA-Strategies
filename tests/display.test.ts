import test from 'node:test';
import assert from 'node:assert/strict';
import { formatCurrencyAxis, formatDateForChart } from '../components/chartConfig.ts';
import { formatAsset, formatCurrency, bestResults } from '../utils.ts';
import type { StrategyResult } from '../types.ts';
import { fetchPriceData } from '../services/apiService.ts';

test('locale changes the display, never the currency or ticker', () => {
    assert.equal(formatAsset(0.125, 'ETH', 'en-US'), '0.125 ETH');
    assert.equal(formatAsset(10, 'VT', 'en-US'), '10 VT shares');
    assert.equal(formatAsset(10, 'EXSA', 'zh-CN'), '10 EXSA 份');
    assert.equal(formatAsset(10, 'VHYL', 'ja-JP'), '10 VHYL 口');
    assert.equal(formatCurrencyAxis(1500), '$1.5k');
    assert.match(formatCurrency(1500, 'ja-JP'), /\$/);
    assert.equal(formatDateForChart('2025-01-01', 'en-US'), 'Jan 1');
});

test('zero trades and undefined values cannot win', () => {
    const results = [
        { metrics: { tradeCount: 0, maxDrawdown: 0, xirrPercentage: null } },
        { metrics: { tradeCount: 2, maxDrawdown: 20, xirrPercentage: null } },
    ] as StrategyResult[];
    assert.deepEqual(bestResults(results, 'maxDrawdown'), [results[1]]);
    assert.deepEqual(bestResults(results, 'xirrPercentage'), []);
});

test('API parser preserves USD conversion and missing RSI', async t => {
    t.mock.method(globalThis, 'fetch', async () => Response.json([
        { date: '2025-01-02', close: 80, usd_rate: 1.25, rsi: null },
        { date: '2025-01-03', close: 70, usd_rate: null, rsi: 55 },
    ]));
    const prices = await fetchPriceData('VHYL');
    assert.equal(prices[0].usdRate, 1.25);
    assert.equal(prices[0].rsi, undefined);
    assert.equal(prices[1].usdRate, undefined);
});

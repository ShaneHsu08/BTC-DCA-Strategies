import { getAssetById } from '../data/assetRegistry.ts';
import { attachRates, isSessionDate, type RateRow } from './currency.ts';
import type { Currency, PriceDataPoint } from '../types';

const ASSET_ID_PATTERN = /^[A-Z0-9.-]{1,16}$/;

function isPositiveFiniteNumber(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function sanitizeAssetId(assetId: string): string {
    const normalized = assetId.trim().toUpperCase();
    if (!ASSET_ID_PATTERN.test(normalized)) {
        throw new Error('Invalid asset identifier.');
    }
    return normalized;
}

/**
 * Fetches historical price data from the API server.
 *
 * @param assetId - The asset identifier (e.g., 'BTC', 'VWRA')
 * @returns Promise resolving to array of price data points
 */
export async function fetchPriceData(assetId: string): Promise<PriceDataPoint[]> {
    const sanitizedAssetId = sanitizeAssetId(assetId);
    const response = await fetch(`/api/history/${encodeURIComponent(sanitizedAssetId)}`, {
        headers: {
            Accept: 'application/json',
        },
    });

    if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to fetch price data for ${sanitizedAssetId}: ${errorText}`);
    }

    const payload: unknown = await response.json();
    if (!Array.isArray(payload)) {
        throw new Error('Invalid response format from API.');
    }

    if (payload.length === 0) {
        throw new Error(`No valid price data returned for ${sanitizedAssetId}.`);
    }
    // Dropping a malformed bar would silently move fills and lagged signals
    // to a different session. Require one chronological row per date.
    let previous = '';
    return payload.map((point): PriceDataPoint => {
        const { date, close, rsi, usd_rate } = point ?? {};
        if (!isSessionDate(date) || date <= previous || !isPositiveFiniteNumber(close) ||
            (rsi != null && (!Number.isFinite(rsi) || rsi < 0 || rsi > 100))) {
            throw new Error(`Invalid price history for ${sanitizedAssetId}.`);
        }
        previous = date;
        return {
            date, close, rsi: rsi ?? undefined,
            usdRate: isPositiveFiniteNumber(usd_rate) ? usd_rate : undefined,
        };
    });
}

// Keep one shared request per asset for the current page. Failed requests
// are evicted so a retry after the API comes back can succeed.
const histories = new Map<string, Promise<PriceDataPoint[]>>();

function rawHistory(id: string): Promise<PriceDataPoint[]> {
    const cached = histories.get(id);
    if (cached) return cached;
    const request = fetchPriceData(id).catch(error => {
        histories.delete(id);
        throw error;
    });
    histories.set(id, request);
    return request;
}

let rates: Promise<RateRow[]> | undefined;

export async function priceHistory(id: string, currency: Currency = 'USD'): Promise<PriceDataPoint[]> {
    const symbol = sanitizeAssetId(id);
    const prices = await rawHistory(symbol);
    const quote = getAssetById(symbol)?.quoteCurrency;
    if (currency === 'USD' || quote === currency) return prices;
    rates ??= fetch('/api/rates', { headers: { Accept: 'application/json' } }).then(async response => {
        if (!response.ok) throw new Error('Missing FX rate');
        const rows = await response.json();
        if (!Array.isArray(rows) || !rows.length || !rows.every((r,i) => isSessionDate(r?.date) &&
            (!i || r.date > rows[i - 1].date))) throw new Error('Missing FX rate');
        return rows;
    }).catch(() => {
        rates = undefined;
        throw new Error('Missing FX rate');
    });
    return attachRates(prices, await rates, currency, quote);
}

export async function portfolioHistory(params: import('../types').SimulationParams) {
    const rows = await Promise.all(params.allocations!.map(async a =>
        [a.asset, await priceHistory(a.asset, params.currency)] as const));
    return Object.fromEntries(rows);
}

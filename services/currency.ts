import type { Currency, PriceDataPoint } from '../types';

export const currencies: Currency[] = ['USD', 'EUR', 'GBP', 'CNY', 'HKD', 'JPY'];
export type RateRow = { date: string } & Partial<Record<'eur' | 'gbp' | 'cny' | 'hkd' | 'jpy', number | null>>;

export function isSessionDate(value: unknown): value is string {
    if (typeof value !== 'string' || value.startsWith('0000') || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(value);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value;
}

export function attachRates(prices: PriceDataPoint[], rows: RateRow[], base: Currency,
    quote?: 'USD' | 'EUR' | 'GBP'): PriceDataPoint[] {
    if (base === 'USD') return prices;
    const key = base.toLowerCase() as Exclude<keyof RateRow, 'date'>;
    // Both histories are ascending. No interpolation from future sessions.
    let cursor = 0;
    return prices.map(point => {
        while (cursor < rows.length && rows[cursor].date <= point.date) cursor++;
        const candidate = rows[cursor - 1];
        const age = candidate ? Date.parse(point.date) - Date.parse(candidate.date) : Infinity;
        const row = age >= 0 && age <= 7 * 86400000 ? candidate : undefined;
        const rate = row?.[key];
        // Both legs of a cross must come from the same ECB observation.
        // The cached history endpoint may predate a later rates refresh.
        const usdRate = quote === 'GBP' ? row?.gbp : quote === 'EUR' ? row?.eur : point.usdRate;
        return { ...point, usdRate: usdRate ?? undefined, rateCurrency: base,
            usdPerBase: rate != null && Number.isFinite(rate) && rate > 0
                ? rate : undefined };
    });
}

export function basePrice(point: PriceDataPoint, quote: Currency, base: Currency = 'USD') {
    if (quote === base) return point.close;
    const numerator = quote === 'USD' ? 1 : point.usdRate;
    const denominator = base === 'USD' ? 1 : point.rateCurrency === base ? point.usdPerBase : undefined;
    if (!numerator || !denominator || numerator <= 0 || denominator <= 0 ||
        !Number.isFinite(numerator) || !Number.isFinite(denominator)) throw new Error('Missing FX rate');
    const converted = point.close * numerator / denominator;
    if (!Number.isFinite(converted) || converted <= 0) throw new Error('Missing FX rate');
    return converted;
}

export function currencyLabel(label: string, currency: Currency = 'USD') {
    return currency === 'USD' ? label : label.replaceAll('USD', currency).replaceAll('$', currency);
}

export function quoteLabel(quote: Currency, currency: Currency = 'USD') {
    return quote === currency ? currency : `${quote} → ${currency} (ECB)`;
}

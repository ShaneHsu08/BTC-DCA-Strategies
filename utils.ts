import type { Metrics, StrategyResult } from './types';
import { getAssetById } from './data/assetRegistry.ts';

export const formatCurrency = (value: number, locale: string = 'en-US', currency = 'USD'): string => {
    return new Intl.NumberFormat(locale, {
        style: 'currency',
        currency,
        currencyDisplay: currency === 'USD' ? 'symbol' : 'code',
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    }).format(Math.abs(value) < 0.005 ? 0 : value);
};

export const formatNumber = (value: number, decimalPlaces = 2): string => {
    return value.toFixed(decimalPlaces);
};

export function formatAsset(value: number, assetId: string, locale: string): string {
    const asset = getAssetById(assetId);
    const shares = asset?.unit === 'shares';
    const unit = shares ? (locale === 'zh-CN' ? '份' : locale === 'ja-JP' ? '口' : 'shares') : '';
    const number = value.toLocaleString(locale, { maximumFractionDigits: shares ? 6 : 8 });
    return [number, assetId, unit].filter(Boolean).join(' ');
}

export const formatPercentage = (value: number | null): string => {
    if (value === null || !Number.isFinite(value)) return '—';
    return `${(Math.abs(value) < 0.005 ? 0 : value).toFixed(2)}%`;
};

export function bestResults(
    results: StrategyResult[],
    metric: keyof Metrics,
) {
    const eligible = results.filter(r => r.metrics.tradeCount > 0 && Number.isFinite(r.metrics[metric]));
    const choose = metric === 'maxDrawdown' || metric === 'averageCostBasis' ? Math.min : Math.max;
    const best = choose(...eligible.map(r => r.metrics[metric]!));
    return eligible.filter(r => Math.abs(r.metrics[metric]! - best) < 1e-9);
}

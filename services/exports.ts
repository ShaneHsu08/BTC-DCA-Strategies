import type { SimulationParams, StrategyResult, TimeSeriesPoint } from '../types';

export function entries(result: StrategyResult) {
    return result.timeSeries.filter(p => p.scheduled || p.requested !== 0 || p.deposit > 0 || p.interest > 0);
}

export const costs = (p: TimeSeriesPoint) => p.commission + p.fxFee + p.executionLoss;

export function reportData(results: StrategyResult[], params: SimulationParams) {
    const currency = params.currency ?? 'USD';
    const metrics = Object.keys(results[0].metrics) as (keyof StrategyResult['metrics'])[];
    const series = results[0].timeSeries;
    const summary = [
        [`Metric (${currency}, percentages in points)`, ...results.map(r => r.strategyName)],
        ...metrics.map(key => [key.replace('Usd',currency), ...results.map(r => r.metrics[key])]),
    ];
    const settings = [
        ['Parameter', 'Value'], ['Version', '3.1.0'], ['First valuation', series[0].date],
        ['Last valuation', series.at(-1)!.date], ['Currency', currency],
        ...Object.entries(params).filter(([k,v]) => v !== undefined && k !== 'allocations' && k !== 'currency').map(([k,v]) => [k, Array.isArray(v) ? v.join(', ') : v]),
    ];
    const ledger = [
        ['Asset','Strategy','Date','Status','Scheduled','Prior RSI','Close USD','Request USD',
            'Fill USD','Signed units','Signed gross USD','Commission USD','FX fee USD','Spread + slip USD',
            'All costs USD','Unfunded USD','Deposit USD','Interest USD','Cash USD','Units held',
            'Unit basis USD','Realized USD','Unrealized USD','Total USD','Total deposits USD'].map(s => s.replace('USD', currency)),
        ...results.flatMap(r => entries(r).map(p => [
            r.assetId, r.strategyName, p.date, p.status, p.scheduled, p.signalRsi, p.price, p.requested,
            p.fillPrice, p.unitsTraded, p.periodInvestment, p.commission, p.fxFee, p.executionLoss,
            costs(p), p.shortfall, p.deposit, p.interest, p.cash, p.assetAccumulated,
            p.assetAccumulated ? p.averageCostBasis : null, p.realizedProfit, p.unrealizedProfit, p.portfolioValue, p.usdInvested,
        ])),
    ];
    return { summary, settings, ledger };
}

export type Table = (string | number | boolean | null | undefined)[][];

export function csv(rows: Table) {
    return '\uFEFF' + rows.map(row => row.map(value => {
        if (value == null) return '';
        if (typeof value !== 'string') return String(value);
        const safe = /^[\s]*[=+@-]/.test(value) ? "'" + value : value;
        return '"' + safe.replaceAll('"', '""') + '"';
    }).join(',')).join('\r\n') + '\r\n';
}

export async function workbook(report: Record<string, Table>) {
    const { default: write } = await import('write-excel-file/universal-single-thread');
    return write(Object.entries(report).map(([sheet, rows]) => ({
        sheet, columns: rows[0].map((_, i) => ({ width: i ? 23 : 38 })),
        data: [rows[0].map(v => ({ value: String(v), fontWeight: 'bold' as const, color: '#FFFFFF',
            backgroundColor: '#1D4263' })), ...rows.slice(1)],
    }))).toBlob();
}

export function download(name: string, file: Blob) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(file);
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

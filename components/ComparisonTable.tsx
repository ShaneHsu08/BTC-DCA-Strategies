import { currencyLabel } from '../services/currency';
import { CHART_COLORS } from './chartConfig';
import React from 'react';
import type { Metrics, StrategyResult } from '../types';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from './ui/Card';
import { formatCurrency, formatAsset, bestResults, formatPercentage, formatNumber } from '../utils';
import { useLanguage } from '../i18n/LanguageProvider';
import { getTranslatedStrategyName } from '../i18n';

interface ComparisonTableProps {
    results: StrategyResult[];
}

// Crown icon for best performers
const CrownIcon: React.FC<{ className?: string }> = ({ className }) => (
    <svg
        xmlns="http://www.w3.org/2000/svg"
        width="12"
        height="12"
        viewBox="0 0 24 24"
        fill="currentColor"
        className={className}
    >
        <path d="M5 16L3 5l5.5 5L12 4l3.5 6L21 5l-2 11H5z" />
        <path d="M19 19H5v2h14v-2z" />
    </svg>
);

// Trend up icon
const TrendUpIcon: React.FC = () => (
    <svg
        xmlns="http://www.w3.org/2000/svg"
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="text-green-500"
    >
        <polyline points="23 6 13.5 15.5 8.5 10.5 1 18" />
        <polyline points="17 6 23 6 23 12" />
    </svg>
);

export const ComparisonTable: React.FC<ComparisonTableProps> = ({ results }) => {
    const { language, t, getLocale } = useLanguage();

    const money = (value: number) => formatCurrency(value, getLocale(), results[0].currency);
    const units = (value: number) => formatAsset(value, results[0].assetId, getLocale());
    const rows: [keyof Metrics, string, (value: number) => string, boolean?][] = [
        ['finalPortfolioValue', 'results.table.finalValue', money, true],
        ['totalUsdInvested', 'results.table.totalInvested', money],
        ['netProfit', 'plan.netProfit', money],
        ['totalCosts', 'plan.totalCosts', money],
        ['roiPercentage', 'results.table.roi', formatPercentage, true],
        ['xirrPercentage', 'results.table.xirr', formatPercentage, true],
        ['twrPercentage', 'results.table.twr', formatPercentage],
        ['maxDrawdown', 'results.table.maxDrawdown', formatPercentage, true],
        ['sharpeRatio', 'results.table.sharpeRatio', v => formatNumber(v)],
        ['maxUnrealizedLoss', 'results.table.maxLoss', money],
        ['totalAssetAccumulated', 'results.table.assetAccumulated', units, true],
        ['averageCostBasis', 'results.table.avgCost', money, true],
        ['cash', 'results.table.cash', money],
        ['totalPurchases', 'results.table.purchases', money],
        ['totalSales', 'results.table.sales', money],
        ['realizedProfit', 'results.table.realized', money],
        ['unrealizedProfit', 'results.table.unrealized', money],
        ['tradeCount', 'results.table.tradeCount', String],
        ['totalCommission', 'plan.totalCommission', money],
        ['totalFxFees', 'plan.totalFxFees', money],
        ['totalExecutionLoss', 'plan.totalExecutionLoss', money],
        ['totalInterest', 'plan.totalInterest', money],
        ['shortfallCount', 'plan.shortfallCount', String],
        ['shortfallUsd', 'plan.shortfallUsd', money],
        ['skippedCount', 'plan.skippedCount', String],
    ];

    return (
        <Card className="glass-panel overflow-hidden">
            <CardHeader className="relative">
                <div className="flex items-center gap-2">
                    <div className="p-2 rounded-lg bg-gradient-to-br from-primary/20 to-accent/10 border border-primary/20">
                        <TrendUpIcon />
                    </div>
                    <div>
                        <CardTitle className="text-lg">{t('results.table.title')}</CardTitle>
                        <CardDescription>{t('results.table.description')}</CardDescription>
                    </div>
                </div>
            </CardHeader>
            <CardContent className="lg:max-xl:!px-3">
                <div className="w-full overflow-x-auto rounded-xl border border-border/30 table-premium">
                    <table className="w-full text-xs xl:text-sm">
                        <thead>
                            <tr className="border-b border-border/30">
                                <th className="px-1.5 py-3 xl:px-3 font-sans text-left font-semibold text-muted-foreground uppercase tracking-wider text-xs bg-muted/30">
                                    {t('results.table.metric')}
                                </th>
                                {results.map((result, index) => (
                                    <th
                                        key={result.strategyName}
                                        className="px-1.5 py-3 xl:px-3 font-sans text-right font-semibold bg-muted/30"
                                    >
                                        <div className="flex items-center justify-end gap-2">
                                            <span
                                                className="w-2 h-2 rounded-full"
                                                style={{
                                                    backgroundColor: CHART_COLORS[index].stroke
                                                }}
                                            />
                                            <span className="text-foreground">
                                                {getTranslatedStrategyName(result.strategyName, language)}
                                            </span>
                                        </div>
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-border/20">
                            {rows.map(([key, label, format, rank]) => {
                                const winners = rank ? bestResults(results, key) : [];
                                return (
                                    <tr key={key} className="even:bg-muted/10 hover:bg-primary/5">
                                        <th scope="row" className="px-2 py-3 xl:px-3 text-left font-sans font-medium">{currencyLabel(t(label), results[0].currency)}</th>
                                        {results.map(r => {
                                            const value = r.metrics[key];
                                            const best = winners.includes(r);
                                            const missing = value == null;
                                            return (
                                                <td key={r.strategyName} className="px-1.5 py-3 xl:px-3 text-right font-mono">
                                                    <div className={`flex items-center justify-end gap-1 ${best ? 'text-green-500' : ''}`}>
                                                        {best && <CrownIcon className="shrink-0 text-amber-500" />}
                                                        {missing ? '—' : format(value)}
                                                    </div>
                                                </td>
                                            );
                                        })}
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
                <p className="mt-3 text-xs text-muted-foreground">{t('results.table.notes')}</p>
            </CardContent>
        </Card>
    );
};

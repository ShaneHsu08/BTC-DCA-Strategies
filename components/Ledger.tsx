import React, { useState } from 'react';
import { useLanguage } from '../i18n/LanguageProvider';
import { costs, entries } from '../services/exports';
import { formatAsset, formatCurrency } from '../utils';
import type { StrategyResult } from '../types';

export function Ledger({ results }: { results: StrategyResult[] }) {
    const { t, getLocale } = useLanguage();
    const [index, setIndex] = useState(0);
    const [filter, setFilter] = useState('all');
    const [page, setPage] = useState(0);
    const [detail, setDetail] = useState('');
    const selected = results[index];
    const rows = entries(selected).filter(p => {
        if (filter === 'buy') return p.unitsTraded > 0;
        if (filter === 'sell') return p.unitsTraded < 0;
        if (filter === 'skipped') return p.requested !== 0 && p.unitsTraded === 0;
        if (filter === 'shortfall') return p.shortfall > 0;
        return true;
    }).reverse();
    const size = 12;
    const money = (n: number) => formatCurrency(n, getLocale(), selected.currency);
    const units = (n: number) => formatAsset(n, selected.assetId, getLocale());

    return <section className="panel ledger">
        <div className="flex flex-wrap justify-between items-center gap-3">
            <h2>{t('plan.ledger')}</h2>
            <div className="flex flex-wrap gap-2">
                <select aria-label={t('plan.strategy')} value={index} onChange={e => {
                    setIndex(Number(e.target.value)); setPage(0); setDetail('');
                }}>
                    {results.map((r,i) => <option key={r.strategyName} value={i}>{t('strategies.' + r.strategyName)}</option>)}
                </select>
                <select aria-label={t('plan.filter')} value={filter} onChange={e => {
                    setFilter(e.target.value); setPage(0); setDetail('');
                }}>
                    {['all','buy','sell','shortfall','skipped'].map(k => <option key={k} value={k}>{t('plan.' + k)}</option>)}
                </select>
            </div>
        </div>
        <p className="hint my-3">{t('plan.openDetail')}</p>
        <div className="overflow-x-auto">
            <table className="w-full whitespace-nowrap text-right tabular-nums">
                <thead><tr>{['date','status','gross','totalCosts','deposit','cash','value'].map(k =>
                    <th key={k}>{t('plan.' + k)}</th>)}</tr></thead>
                <tbody>{rows.slice(page*size, (page+1)*size).map(p => <React.Fragment key={p.date}>
                    <tr>
                        <td><button className="cursor-pointer text-primary underline-offset-4 hover:underline"
                            aria-expanded={detail === p.date} onClick={() => setDetail(detail === p.date ? '' : p.date)}>
                            {detail === p.date ? '−' : '+'} {p.date}</button></td>
                        <td>{t('plan.' + p.status)}</td>
                        {[p.periodInvestment, costs(p), p.deposit, p.cash, p.portfolioValue].map((n,i) => <td key={i}>{money(n)}</td>)}
                    </tr>
                    {detail === p.date && <tr><td colSpan={7}>
                        <dl className="grid grid-cols-3 gap-3 bg-muted/60 p-3 text-left">
                            {Object.entries({
                                close: money(p.price), fill: p.fillPrice ? money(p.fillPrice) : '—',
                                units: units(p.unitsTraded), requested: money(p.requested), shortfall: money(p.shortfall),
                                rsi: p.signalRsi?.toFixed(2) ?? '—', totalCommission: money(p.commission),
                                totalFxFees: money(p.fxFee), totalExecutionLoss: money(p.executionLoss),
                                totalInterest: money(p.interest), holdings: units(p.assetAccumulated),
                                basis: p.assetAccumulated ? money(p.averageCostBasis) : '—', realized: money(p.realizedProfit),
                                unrealized: money(p.unrealizedProfit), deposits: money(p.usdInvested),
                            }).map(([key, value]) => <div key={key}><dt className="hint">{t('plan.' + key)}</dt><dd>{value}</dd></div>)}
                        </dl>
                    </td></tr>}
                </React.Fragment>)}</tbody>
            </table>
        </div>
        <div className="flex items-center justify-between mt-4 gap-2">
            <span>{rows.length ? `${page*size+1}–${Math.min((page+1)*size, rows.length)} / ${rows.length}` : t('plan.empty')}</span>
            <div className="flex gap-2">
                <button className="action" disabled={!page} onClick={() => setPage(page-1)}>{t('plan.prev')}</button>
                <button className="action" disabled={(page+1)*size >= rows.length} onClick={() => setPage(page+1)}>{t('plan.next')}</button>
            </div>
        </div>
    </section>;
}

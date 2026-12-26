import { currencyLabel, quoteLabel } from '../services/currency';
import { Research } from './Research';
import type { Study, Options } from '../services/research';
import React, { useState } from 'react';
import { getAssetById } from '../data/assetRegistry';
import { formatCurrency, formatPercentage } from '../utils';
import { download, csv, reportData, workbook } from '../services/exports';
import type { SimulationParams, StrategyResult } from '../types';
import { ComparisonTable } from './ComparisonTable';
import { PortfolioChart } from './PortfolioChart';
import { InvestmentChart } from './InvestmentChart';
import { Ledger } from './Ledger';
import { useLanguage } from '../i18n/LanguageProvider';
import { CHART_COLORS } from './chartConfig';

interface Props {
    results: StrategyResult[] | null;
    params: SimulationParams | null;
    changed: boolean;
    isLoading: boolean;
}

export function ResultsDashboard({ results, params, changed, isLoading }: Props) {
    const { t: translate, getLocale } = useLanguage();
    const t = (key: string) => currencyLabel(translate(key), params?.currency);
    const [controls, setControls] = useState<Partial<Record<Study, Options>>>({});
    const [view, setView] = useState<'overview' | Study>('overview');
    const [chart, setChart] = useState<'portfolioValue' | 'assetAccumulated' | 'averageCostBasis' | 'periodInvestment' | 'cash'>('portfolioValue');
    const [log, setLog] = useState(false);
    const [baseline, setBaseline] = useState<{ results: StrategyResult[]; params: SimulationParams } | null>(null);
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);
    if (isLoading || !params || !results) return <div className="panel py-16 text-center" role="status">
        {isLoading ? t('results.loading') : t('results.initialState.description')}
    </div>;

    const { assetId, timeSeries } = results[0];
    const first = timeSeries[0].date;
    const last = timeSeries.at(-1)!.date;
    const asset = getAssetById(assetId)!;
    const fallback = timeSeries.filter(p => p.scheduled && p.signalRsi == null).length;
    const money = (value: number) => formatCurrency(value, getLocale(), params.currency);
    const labels = {
        portfolioValue: t('results.charts.tabPortfolioValue'), cash: t('plan.cash'),
        assetAccumulated: t('results.charts.tabAssetAccumulated'),
        averageCostBasis: t('results.charts.tabAvgCostBasis'),
        periodInvestment: t('results.charts.tabPeriodInvestment'),
    };

    async function exportFile(kind: 'summary' | 'ledger' | 'xlsx') {
        setBusy(true);
        setFailed(false);
        try {
            const data = reportData(results!, params!);
            const file = kind === 'xlsx' ? await workbook(data)
                : new Blob([csv(data[kind])], { type: 'text/csv;charset=utf-8' });
            download(`${assetId}-${params!.currency}-${first}-${last}-${kind === 'xlsx' ? 'report.xlsx' : kind + '.csv'}`, file);
        } catch { setFailed(true); }
        finally { setBusy(false); }
    }

    return <div className="report space-y-5">
        {changed && <div role="status" className="no-print text-sm bg-accent/10 p-3 rounded-lg">{t('plan.changed')}</div>}
        <nav className="study-nav no-print">
            {(['overview', 'rolling', 'stress', 'sensitivity'] as const).map(tab =>
                <button type="button" key={tab} aria-pressed={view === tab} onClick={() => setView(tab)}>
                    {t('research.' + tab)}
                </button>)}
        </nav>
        {view !== 'overview' ? <div key={JSON.stringify(params) + view}><Research params={params} mode={view} previous={controls[view]}
            remember={options => setControls(prev => ({ ...prev, [view]: options }))} /></div> : <>
        <div className="report-header">
            <h2 className="font-semibold text-xl">{assetId} · {t('plan.' + params.fundingMode)}</h2>
            <p className="mt-1 text-sm">{first} – {last} · {t('plan.' + params.frequency)} · {t('form.baseBudget')} {money(params.baseBudget)} · {timeSeries.filter(p => p.scheduled).length} {t('results.periods')}</p>
            {params.fundingMode === 'fixed' && <p className="text-sm mt-1">
                {t('plan.recurringDeposit')} {money(params.recurringDeposit ?? params.baseBudget)} · {t('plan.' + params.fundingFrequency)}
                {' · '}{t('plan.deposits')} {money(results[0].metrics.totalUsdInvested)}
            </p>}
            {(params.startDate < first || params.endDate > last) &&
                <p className="hint">{t('plan.requestedRange')} {params.startDate} – {params.endDate}</p>}
            <p className="hint mt-1">{t('plan.adjusted')} · {t(params.wholeShares && asset.unit === 'shares' ? 'plan.wholeShares' : 'plan.fractional')} · {quoteLabel(asset.quoteCurrency, params.currency)}</p>
            {fallback > 0 && <p className="hint">{t('results.rsiFallback')} {fallback}</p>}
            <div className="flex flex-wrap gap-2 mt-3 no-print">
                {(['summary','ledger','xlsx'] as const).map(k => <button className="action" disabled={busy} key={k}
                    onClick={() => exportFile(k)}>{t('plan.export' + k)}</button>)}
                <button className="action" onClick={() => setBaseline(baseline ? null : { params, results })}>
                    {t(baseline ? 'plan.unpin' : 'plan.pin')}
                </button>
                <button className="action" onClick={() => window.print()}>{t('plan.print')}</button>
            </div>
            {failed && <p role="alert">{t('plan.exportError')}</p>}
        </div>
        {baseline && <div className="panel no-print">
            <h2>{t('plan.baseline')} · {baseline.params.selectedAsset} · {t('plan.' + baseline.params.frequency)}
                {' · '}{formatCurrency(baseline.params.baseBudget,getLocale(),baseline.params.currency)} · {t('plan.' + baseline.params.fundingMode)}</h2>
            <p className="hint mt-1">{baseline.results[0].timeSeries[0].date} – {baseline.results[0].timeSeries.at(-1)!.date}</p>
            {baseline.results === results ? <p className="mt-2">{t('plan.pinNote')}</p> :
                <div className="overflow-x-auto mt-2 ledger">
                    <table className="w-full text-right whitespace-nowrap">
                        <thead><tr>
                            {['strategy','deposits','value','netProfit','totalCosts'].map(k => <th key={k}>{t('plan.' + k)}</th>)}
                            <th>ROI</th>
                        </tr></thead>
                        <tbody>{results.map((r,i) => [baseline.results.find(b => b.strategyName === r.strategyName), r].map((row,j) => row &&
                            <tr key={i + '-' + j} className={j ? 'bg-primary/10' : ''}>
                                <td>{t('strategies.' + r.strategyName)} · {t(j ? 'plan.current' : 'plan.baseline')}</td>
                                {[row.metrics.totalUsdInvested, row.metrics.finalPortfolioValue, row.metrics.netProfit, row.metrics.totalCosts]
                                    .map((v,k) => <td key={k}>{formatCurrency(v, getLocale(), row.currency)}</td>)}
                                <td>{formatPercentage(row.metrics.roiPercentage)}</td>
                            </tr>))}</tbody>
                    </table>
                </div>}
        </div>}
        <section className="panel overview no-print">
            <div className="strategy-strip">
                {results.map(({ strategyName, metrics: m }, i) => <div key={strategyName}>
                    <h3><span style={{ background: CHART_COLORS[i].stroke }} />{t('strategies.' + strategyName)}</h3>
                    <strong>{money(m.finalPortfolioValue)}</strong>
                    <p className="hint">{t('plan.netProfit')} {money(m.netProfit)} · {formatPercentage(m.roiPercentage)}</p>
                    <p className="hint">{t('plan.cash')} {money(m.cash)}</p>
                </div>)}
            </div>
            <div className="flex justify-between flex-wrap items-center gap-2 my-4">
                <div className="chart-picker">
                    {(Object.keys(labels) as (keyof typeof labels)[]).map(k => <button key={k}
                        aria-pressed={chart === k} onClick={() => setChart(k)}>{labels[k]}</button>)}
                </div>
                {chart !== 'periodInvestment' && chart !== 'cash' && <label className="check">
                    <input type="checkbox" checked={log} onChange={e => setLog(e.target.checked)} />
                    {t('results.charts.logScaleToggle')}</label>}
            </div>
            {chart === 'periodInvestment' ? <InvestmentChart data={results} />
                : <PortfolioChart data={results} dataKey={chart} useLogScale={log && chart !== 'cash'} />}
        </section>
        <ComparisonTable results={results} />
        <div className="no-print" key={JSON.stringify(params)}><Ledger results={results} /></div>
        <div className="print-settings">
            <h3>{t('form.title')}</h3>
            {(['commissionPct','minCommission','spreadPct','slippagePct','minOrder','fxFeePct'] as const)
                .map(key => <span key={key}>{t('plan.' + key)} {params[key]}</span>)}
            <div>
                {([params.fundingMode === 'fixed' ? 'initialCash' : 'openingInvestment','cashRate','depositLimit'] as const).map(key =>
                    <span key={key}>{t('plan.' + key)} {params[key === 'openingInvestment' ? 'initialCash' : key]}</span>)}
                <span>{t('plan.shortfallPolicy')} · {t('plan.' + params.shortfallPolicy)}</span>
            </div>
            <div>RSI · {(['ExtremeLow','Low','High','ExtremeHigh'] as const).map(k =>
                <span key={k}>{t('form.rsi' + k)} {params[`rsi${k}`]} → {money(params[`budget${k}`])}</span>)}</div>
            <div>VA · {t('form.periodGrowth')} {money(params.vaPeriodGrowth)} · {t('form.maxBuyCap')} {money(params.vaMaxBuyCap)} · {t('form.maxSellCap')} {money(params.allowSales ? params.vaMaxSellCap : 0)}</div>
            {params.extraStrategies?.map(name => <span key={name}>{t('strategies.' + name)} · {t('research.' + name)}</span>)}
            <p>{t('footer.disclaimer')}</p>
        </div>
        </>}
    </div>;
}

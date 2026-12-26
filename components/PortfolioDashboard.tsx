import { Research } from './Research';
import type { Options, Study } from '../services/research';
import React, { useState } from 'react';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useLanguage } from '../i18n/LanguageProvider';
import { csv, download, workbook } from '../services/exports';
import { portfolioReport } from '../services/portfolioExport';
import { portfolioRisk, type Portfolio } from '../services/portfolio';
import { formatCurrency, formatPercentage } from '../utils';
import type { SimulationParams } from '../types';
import { CHART_COLORS, CHART_STYLES, formatCurrencyAxis } from './chartConfig';

const pct = (n?: number | null) => n == null ? '—' : formatPercentage(n);
const color = (index: number) => CHART_COLORS[index % CHART_COLORS.length].stroke;
type View = 'overview' | 'risk' | 'orders' | Study;

export function PortfolioDashboard({ results, params, isLoading = false }: {
    results: Portfolio[]; params: SimulationParams; isLoading?: boolean;
}) {
    const [active, setActive] = useState(0);
    const [controls, setControls] = useState<Partial<Record<Study, Options>>>({});
    const [compareNav, setCompareNav] = useState(false);
    const [showRequests, setShowRequests] = useState(false);
    const safeActive = active < results.length ? active : 0;
    const result = results[safeActive];
    const { t, getLocale } = useLanguage();
    const [view, setView] = useState<View>('overview');
    const [lookback, setLookback] = useState(0);
    const [target, setTarget] = useState(false);
    const [page, setPage] = useState(0);
    const [filter, setFilter] = useState('');
    const [message, setMessage] = useState('');
    const [busy, setBusy] = useState(false);
    React.useEffect(() => {
        if (active >= results.length) setActive(0);
        setPage(0);
        if (filter && !result.positions.some(p => p.asset === filter)) setFilter('');
    }, [results]);
    const { currency, points, positions, annual, metrics, benchmark, sessions } = result;
    const risk = React.useMemo(() => !metrics.finalValue && !target ? null : portfolioRisk(sessions,
        positions.map(p => (target ? p.target : p.weight)/100),annual,lookback), [result,lookback,target]);
    const money = (v: number) => formatCurrency(v,getLocale(),currency);
    const rows = result.orders.filter(o => !filter || o.asset === filter).reverse();
    const first = points[0].date, last = points.at(-1)!.date;
    const requests = points.filter(p => p.scheduled || p.deposit > 0).reverse();
    const rowCount = showRequests ? requests.length : rows.length;
    const pageSize = 15;
    function select(index: number) {
        setActive(index);
        setPage(0);
        setFilter('');
    }
    const labels = (keys: string[]) => <thead><tr>{keys.map(k => <th key={k}>{t('portfolio.'+k)}</th>)}</tr></thead>;
    const chart = React.useMemo(() => points.map((p,i) => ({
        date:p.date, total:p.portfolioValue, deposits:p.deposits, baseline:benchmark.points[i].portfolioValue,
        ...Object.fromEntries(results.map(r => [r.strategyName,
            r.points[i].deposits > 0 ? (r.points[i].nav - 1) * 100 : null])),
    })), [result]);

    async function save(kind: string) {
        setBusy(true);
        setMessage('');
        try {
            const report = portfolioReport(result, params, risk, target, results);
            const excel = kind === 'xlsx';
            const file = excel ? await workbook(report) : new Blob([csv(report[kind])], {type:'text/csv;charset=utf-8'});
            download(`Portfolio-${currency}-${result.strategyName}-${first}-${last}-${excel ? 'report.xlsx' : kind + '.csv'}`,file);
        } catch { setMessage('plan.exportError'); }
        finally { setBusy(false); }
    }

    return <div className="report portfolio space-y-5">
        {isLoading && <div className="panel py-6 text-center no-print" role="status">{t('results.loading')}</div>}
        <nav className="study-nav no-print">
            {(['overview','risk','orders'] as const).map(k => <button key={k} aria-pressed={view === k}
                onClick={() => setView(k)}>{t('portfolio.'+k)}</button>)}
            {(['rolling','stress','sensitivity'] as const).map(k => <button key={k} aria-pressed={view === k}
                onClick={() => setView(k)}>{t('research.'+k)}</button>)}
        </nav>
        {view === 'rolling' || view === 'stress' || view === 'sensitivity' ?
            <div key={JSON.stringify(params) + view}><Research params={params} mode={view} previous={controls[view]}
                remember={options => setControls(prev => ({ ...prev, [view]: options }))} /></div> : <>
        <div>
            <div className="flex items-center justify-between flex-wrap gap-3">
                <h2 className="font-semibold text-xl">{t('portfolio.title')} · {currency} · {t('portfolio.' + params.rebalance)}</h2>
                <select className="strategy-choice no-print" aria-label={t('plan.strategy')} value={safeActive}
                    onChange={e => select(Number(e.target.value))}>
                    {results.map((r,i) => <option key={r.strategyName} value={i}>{t('strategies.'+r.strategyName)}</option>)}
                </select>
                <strong className="print-only">{t('strategies.' + result.strategyName)}</strong>
            </div>
            <p className="mt-1 text-sm">{first} – {last} · {points.length} {t('portfolio.sessions')} · {t('plan.'+params.frequency)} · {money(params.baseBudget)}</p>
            {(params.startDate < first || params.endDate > last) &&
                <p className="hint">{t('plan.requestedRange')} {params.startDate} – {params.endDate}</p>}
            <p className="hint mt-1">{t('plan.'+params.fundingMode)} · {t('portfolio.commonNote')}</p>
            {result.strategyName === 'dynamicDca' && requests.some(p => p.scheduled && p.signalRsi == null) &&
                <p className="hint">{t('results.rsiFallback')} {requests.filter(p => p.scheduled && p.signalRsi == null).length}</p>}
            <div className="mt-3 flex flex-wrap gap-2 no-print">
                {['xlsx','comparisonCsv','allocation','daily','ledger','correlation'].map(k =>
                    <button key={k} className="action" disabled={busy} onClick={() => save(k === 'comparisonCsv' ? 'comparison' : k)}>{t('portfolio.'+k)}</button>)}
                <button className="action" onClick={() => window.print()}>{t('plan.print')}</button>
            </div>
            {message && <p role="alert">{t(message)}</p>}
        </div>

        <section className={'panel space-y-4 ' + (view === 'overview' ? '' : 'print-only')}>
            <h2>{t('portfolio.strategyTable')}</h2>
            <div className="scroll-table"><table className="portfolio-strategies">
                {labels(['strategy','deposits','value','netProfit','xirr','drawdown','fees','shortfallCount'])}
                <tbody>{results.map(({strategyName, metrics:m},i) =>
                    <tr key={strategyName} className={safeActive === i ? 'bg-primary/10' : ''}>
                        <th><button className="hover:underline cursor-pointer" aria-pressed={safeActive === i} onClick={() => select(i)}>
                            {t('strategies.'+strategyName)}
                        </button></th>
                        <td>{money(m.deposits)}</td><td>{money(m.finalValue)}</td><td>{money(m.netProfit)}</td>
                        <td>{pct(m.xirr)}</td><td>{m.deposits ? pct(m.drawdown) : '—'}</td>
                        <td>{money(m.fees)}</td><td>{m.shortfallCount}</td>
                    </tr>)}</tbody>
            </table></div>
            <p className="hint">{t('portfolio.signals')} {params.fundingMode !== 'fixed' && t('portfolio.compareNote')}</p>
            <h2>{t('strategies.'+result.strategyName)}</h2>
            <div className="folio-totals">
                {Object.entries({value:money(metrics.finalValue),profit:money(metrics.netProfit),
                    xirr:pct(metrics.xirr),dd:metrics.deposits ? pct(metrics.drawdown) : '—'}).map(([k,v]) =>
                    <div key={k}><p className="hint">{t('portfolio.'+k)}</p><strong>{v}</strong></div>)}
            </div>
            {view === 'overview' && <div className="chart-picker no-print">
                <button aria-pressed={!compareNav} onClick={() => setCompareNav(false)}>{t('portfolio.value')}</button>
                <button aria-pressed={compareNav} onClick={() => setCompareNav(true)}>{t('portfolio.compareTwr')}</button>
            </div>}
            {view === 'overview' && <div className="h-[310px] no-print">
                <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={chart} margin={{top:8,left:0,right:12,bottom:0}}>
                        <CartesianGrid {...CHART_STYLES.grid} />
                        <XAxis dataKey="date" {...CHART_STYLES.xAxis} minTickGap={26} tickFormatter={d => d.slice(0,7)} />
                        <YAxis width={88} {...CHART_STYLES.yAxis} tickFormatter={v => compareNav ? Number(Number(v).toFixed(1)) + '%' : formatCurrencyAxis(v,currency)} />
                        <Tooltip {...CHART_STYLES.tooltip} formatter={compareNav ? pct : money} />
                        <Legend {...CHART_STYLES.legend} />
                        {compareNav ? results.map((r,i) =>
                            <Line key={r.strategyName} dataKey={r.strategyName} name={t('strategies.'+r.strategyName)}
                                stroke={color(i)} strokeWidth={i === safeActive ? 2.8 : 1.6} dot={false} isAnimationActive={false} />
                        ) : ['deposits','baseline','total'].map((k,i) => <Line key={k} dataKey={k}
                            name={t('portfolio.'+k)} stroke={['#94a3b8','#e7a234','#3984fa'][i]}
                            dot={false} strokeWidth={i === 2 ? 2.5 : 1.7} strokeDasharray={i === 2 ? undefined : '5 4'}
                            isAnimationActive={false} />)}
                    </LineChart>
                </ResponsiveContainer>
            </div>}
            <h2>{t('portfolio.weights')}</h2>
            <div className="mix-bar">{positions.map((p,i) => <span title={p.asset+' '+pct(p.weight)}
                key={p.asset} style={{ width: p.weight+'%', background: color(i) }} />)}</div>
            <div className="scroll-table"><table>
                {labels(['asset','target','closing','deviation','amount','units','gain'])}
                <tbody>{positions.map((p,i) => <tr key={p.asset}>
                    <th><i style={{background:color(i)}} />{p.asset}</th>
                    <td>{pct(p.target)}</td><td>{pct(metrics.finalValue ? p.weight : null)}</td>
                    <td>{metrics.finalValue ? (p.weight - p.target).toFixed(2) : '—'}</td><td>{money(p.amount)}</td>
                    <td>{p.units.toLocaleString(getLocale(),{maximumFractionDigits:8})}</td>
                    <td>{money(p.realized+p.unrealized)}</td>
                </tr>)}
                <tr><th>{t('plan.cash')}</th><td>—</td><td>{pct(metrics.finalValue ? 100*metrics.cash/metrics.finalValue : null)}</td>
                    <td>—</td><td>{money(metrics.cash)}</td><td>—</td><td>{money(metrics.interest)}</td></tr></tbody>
            </table></div>
            <h2>{t('portfolio.comparison')}</h2>
            <div className="scroll-table"><table>
                {labels(['metric','total','baseline'])}
                <tbody>{(['finalValue','deposits','netProfit','roi','xirr','twr','drawdown','sharpeRatio','fees','purchases','sales',
                    'cash','interest','rebalances','tradeCount','shortfallCount','shortfallUsd'] as const).map(key =>
                    <tr key={key}><th>{t('portfolio.' + key)}</th>
                        {[metrics,benchmark.metrics].map((m,i) => <td key={i}>
                            {key === 'sharpeRatio' ? m.sharpeRatio?.toFixed(2) ?? '—' :
                                ['roi','xirr','twr','drawdown'].includes(key) ? pct(m[key]) :
                                ['rebalances','tradeCount','shortfallCount'].includes(key) ? m[key] : money(m[key]!)}
                        </td>)}
                    </tr>)}</tbody>
            </table></div>
            <p className="hint">{t('results.table.notes')}</p>
        </section>

        <section className={'panel space-y-4 ' + (view === 'risk' ? '' : 'print-only')}>
            <div className="flex items-center flex-wrap gap-3 justify-between">
                <h2>{t('portfolio.risk')}</h2>
                <div className="flex flex-wrap gap-2 no-print">
                    <select aria-label={t('portfolio.lookback')} value={lookback} onChange={e => setLookback(+e.target.value)}>
                        {[0,30,90,252].map(n => <option key={n} value={n}>{n ? n+' '+t('portfolio.returns') : t('plan.max')}</option>)}
                    </select>
                    <select aria-label={t('portfolio.weights')} value={target ? 'target' : 'closing'}
                        onChange={e => setTarget(e.target.value === 'target')}>
                        <option value="closing">{t('portfolio.closing')}</option>
                        <option value="target">{t('portfolio.target')}</option>
                    </select>
                </div>
            </div>
            {!risk ? <p role="status">{t(!metrics.finalValue && !target ? 'portfolio.noBalance' : 'portfolio.short')}</p> : <>
                <p className="hint">{risk.start} – {risk.end} · {risk.n} {t('portfolio.returns')} · {annual} {t('portfolio.annual')}</p>
                <h3>{t('portfolio.volatility')} · {t(target ? 'portfolio.target' : 'portfolio.closing')} · {pct(risk.volatility)}</h3>
                <div className="scroll-table"><table>
                    {labels(['asset','weight','volatility','component','riskShare'])}
                    <tbody>{positions.map((p,i) => {
                        const share = risk.contributions[i];
                        return <tr key={p.asset}>
                            <th><i style={{background:color(i)}} />{p.asset}</th>
                            <td>{pct(target ? p.target : p.weight)}</td><td>{pct(risk.assetVolatility[i])}</td>
                            <td>{risk.componentVolatility[i]?.toFixed(2) ?? '—'}</td>
                            <td className="risk-share">{pct(share)}
                                <div style={{width: Math.min(100,Math.abs(share ?? 0))+'%', background:share != null && share < 0 ? '#ec8748' : color(i)}} />
                            </td></tr>;
                    })}</tbody>
                </table></div>
                <p className="hint">{t('portfolio.riskNote')}</p>
                <h2>{t('portfolio.matrix')}</h2>
                <div className="scroll-table"><table className="matrix">
                    <thead><tr><th></th>{positions.map(p => <th key={p.asset}>{p.asset}</th>)}</tr></thead>
                    <tbody>{risk.correlation.map((row,i) => <tr key={i}><th>{positions[i].asset}</th>
                        {row.map((r,j) => <td key={j} title={positions[i].asset+' / '+positions[j].asset}
                            style={{background:r == null ? undefined : `rgba(${r < 0 ? '223,119,52' : '33,145,183'},${0.06+0.49*Math.abs(r)})`}}>
                            {r?.toFixed(2) ?? '—'}
                        </td>)}</tr>)}</tbody>
                </table></div>
                <p className="hint">{t('portfolio.correlationNote')}</p>
            </>}
        </section>
        {view === 'orders' && <section className="panel space-y-4 no-print">
            <div className="flex flex-wrap justify-between items-center gap-2">
                <div className="chart-picker">
                    <button aria-pressed={!showRequests} onClick={() => { setShowRequests(false); setPage(0); }}>{t('portfolio.orders')}</button>
                    <button aria-pressed={showRequests} onClick={() => { setShowRequests(true); setPage(0); }}>{t('portfolio.requests')}</button>
                </div>
                {!showRequests &&
                <select aria-label={t('portfolio.asset')} value={filter}
                    onChange={e => {setPage(0); setFilter(e.target.value);}}>
                    <option value="">{t('plan.all')}</option>
                    {positions.map(p => <option key={p.asset}>{p.asset}</option>)}
                </select>}
            </div>
            {showRequests ? <div className="scroll-table"><table>
                {labels(['date','priorRsi','requested','budget','deposit','shortfallUsd','cash'])}
                <tbody>{requests.slice(page*pageSize,(page+1)*pageSize).map(row =>
                    <tr key={row.date}>
                        <th>{row.date}</th><td>{row.signalRsi?.toFixed(2) ?? '—'}</td>
                        {[row.requested,row.budget,row.deposit,row.shortfall,row.cash].map((n,i) => <td key={i}>{money(n)}</td>)}
                    </tr>)}</tbody>
            </table></div> : <div className="scroll-table"><table>
                {labels(['date','asset','reason','status','gross','cost','units','cash'])}
                <tbody>{rows.slice(page*pageSize,(page+1)*pageSize).map((row,i) =>
                    <tr key={i}><th>{row.date}</th><td>{row.asset}</td><td>{t('portfolio.'+row.reason)}</td>
                        <td>{t('plan.'+row.status)}</td><td>{money(row.periodInvestment)}</td>
                        <td>{money(row.commission + row.fxFee + row.executionLoss)}</td>
                        <td>{row.units.toLocaleString(getLocale(),{maximumFractionDigits:8})}</td>
                        <td>{money(row.cash)}</td></tr>)}</tbody>
            </table></div>}
            <div className="flex items-center justify-between">
                <span>{rowCount ? `${page*pageSize+1}–${Math.min(rowCount,(page+1)*pageSize)} / ${rowCount}` : t('plan.empty')}</span>
                <div className="flex gap-2">
                    <button className="action" disabled={page === 0} onClick={() => setPage(page-1)}>{t('plan.prev')}</button>
                    <button className="action" disabled={(page+1)*pageSize >= rowCount} onClick={() => setPage(page+1)}>{t('plan.next')}</button>
                </div>
            </div>
        </section>}
        </>}
    </div>;
}

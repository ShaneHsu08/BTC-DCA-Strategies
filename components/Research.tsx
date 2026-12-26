import { currencyLabel } from '../services/currency';
import React, { useState } from 'react';
import { portfolioHistory, priceHistory } from '../services/apiService';
import { studyDefaults, studyTable, type Study, type Options, type StudyResult } from '../services/research';
import { csv, download } from '../services/exports';
import { formatCurrency, formatPercentage } from '../utils';
import { useLanguage } from '../i18n/LanguageProvider';
import type { SimulationParams } from '../types';

type Result<K extends Study> = Extract<StudyResult, { study: K }>;
const pct = (n?: number | null) => n == null ? '—' : formatPercentage(n);

function tint(n: number | null, scale: number) {
    if (n == null) return 'transparent';
    return `rgba(${n >= 0 ? '18,165,120' : '228,100,65'},${0.09 + 0.37 * Math.min(1, Math.abs(n) / scale)})`;
}

function Rolling({ data }: { data: Result<'rolling'> }) {
    const { t } = useLanguage();
    const [strategy, setStrategy] = useState(data.summary[0].strategy);
    const [start, setStart] = useState('');
    const windows = data.windows.filter(w => w.strategy === strategy);
    const selected = windows.find(w => w.start === start) ?? windows[0];
    const years = [...new Set(windows.map(w => w.start.slice(0,4)))];
    const months = Array.from({ length: 12 }, (_,i) => String(i+1).padStart(2,'0'));
    const scale = Math.max(1, ...windows.map(w => Math.abs(w.xirrPercentage ?? 0)));
    return <>
        <h3>{data.count} {t('research.windows')} · {data.omitted} {t('research.omitted')}</h3>
        <div className="scroll-table">
            <table><thead><tr>{['strategy','profit','median','win','dd50','dd90','worst','best'].map(k =>
                <th key={k}>{t('research.' + k)}</th>)}</tr></thead>
                <tbody>{data.summary.map(s => <tr key={s.strategy} className={strategy === s.strategy ? 'selected' : ''}>
                    <th><button onClick={() => setStrategy(s.strategy)}>{t('strategies.' + s.strategy)}</button></th>
                    <td>{pct(s.profitRate)}<small>n = {s.count}</small></td>
                    <td>{pct(s.median)}<small>n = {s.validXirr}</small></td>
                    <td>{pct(s.winRate)}<small>n = {s.ranked}</small></td>
                    <td>{pct(s.medianDrawdown)}</td><td>{pct(s.p90Drawdown)}</td>
                    {[s.worst,s.best].map((w,i) => <td key={i}>{pct(w?.xirrPercentage)}<small>{w?.start}</small></td>)}
                </tr>)}</tbody>
            </table>
        </div>
        <p className="hint">{t('research.rankNote')}</p>
        <div className="flex flex-wrap items-center justify-between gap-2">
            <h3>{t('research.heat')}</h3>
            <select aria-label={t('plan.strategy')} value={strategy} onChange={e => setStrategy(e.target.value as typeof strategy)}>
                {data.summary.map(s => <option value={s.strategy} key={s.strategy}>{t('strategies.' + s.strategy)}</option>)}
            </select>
        </div>
        <div className="scroll-table">
            <table className="heat"><thead><tr><th>XIRR</th>{months.map(m => <th key={m}>{m}</th>)}</tr></thead>
                <tbody>{years.map(y => <tr key={y}><th>{y}</th>{months.map(m => {
                    const w = windows.find(row => row.start.startsWith(y + '-' + m));
                    return <td key={m}>{w && <button aria-pressed={w === selected} title={w.first + ' – ' + w.last}
                        style={{ background: tint(w.xirrPercentage, scale) }} onClick={() => setStart(w.start)}>
                        {w.xirrPercentage == null ? '—' : w.xirrPercentage.toFixed(1) + '%'}
                    </button>}</td>;
                })}</tr>)}</tbody>
            </table>
        </div>
        <div className="readout">
            <strong>{selected.first} – {selected.last}</strong>
            <span>XIRR {pct(selected.xirrPercentage)}</span>
            <span>ROI {selected.tradeCount ? pct(selected.roiPercentage) : '—'}</span>
            <span>{t('results.table.maxDrawdown')} {selected.tradeCount ? pct(selected.maxDrawdown) : '—'}</span>
        </div>
    </>;
}

function Stress({ data }: { data: Result<'stress'> }) {
    const { t, getLocale } = useLanguage();
    const money = (n: number) => formatCurrency(n, getLocale(), data.currency);
    const max = Math.max(1, ...data.rows.map(r => r.extraReserve));
    return <>
        <h3>{currencyLabel(t('plan.recurringDeposit'), data.currency)} {money(data.amount)} → {money(data.reduced)}</h3>
        <p className="hint">{t('research.reserveNote')}</p>
        {data.rows.map(r => <div key={r.strategy} className="reserve">
            <span>{t('strategies.' + r.strategy)}</span>
            <div><div style={{width: 100*r.extraReserve/max + '%'}} /></div>
            <strong>{money(r.extraReserve)}</strong>
        </div>)}
        <h3>{t('research.funding')}</h3>
        <div className="scroll-table"><table>
            <thead><tr>{['strategy','peakBuy','peakRequest','monthDemand','streak','gaps','gapSum','firstGap'].map(k =>
                <th key={k}>{t('research.' + k)}</th>)}</tr></thead>
            <tbody>{data.rows.map(r => <tr key={r.strategy}>
                <th>{t('strategies.' + r.strategy)}</th><td>{money(r.peakBuy)}</td><td>{money(r.peakRequest)}</td>
                <td>{money(r.monthDemand)}<small>{r.peakMonth}</small></td><td>{r.longestStreak}</td>
                <td>{r.normalGaps} → {r.shortfallCount}</td><td>{money(r.shortfallUsd)}</td><td>{r.firstGap || '—'}</td>
            </tr>)}</tbody>
        </table></div>
        <h3>{t('research.loss')}</h3>
        <div className="scroll-table"><table>
            <thead><tr>{['strategy','normalProfit','stressProfit','lossDays','recovery','dd'].map(k =>
                <th key={k}>{t('research.' + k)}</th>)}</tr></thead>
            <tbody>{data.rows.map(r => <tr key={r.strategy}>
                <th>{t('strategies.' + r.strategy)}</th><td>{money(r.normalProfit)}</td>
                <td>{money(r.netProfit)}</td><td>{r.longestLoss}</td>
                <td>{!r.totalUsdInvested ? '—' : t(r.unrecovered ? 'research.openLoss' : 'research.covered')}</td>
                <td>{r.totalUsdInvested ? pct(r.maxDrawdown) : '—'}</td>
            </tr>)}</tbody>
        </table></div>
        <p className="hint">{t('research.lossNote')}</p>
    </>;
}

function Sensitivity({ data, grid }: { data: Result<'sensitivity'>; grid: Options['grid'] }) {
    const { t, getLocale } = useLanguage();
    const [index, setIndex] = useState(data.cells.findIndex(c => c.train?.xirrPercentage === data.top));
    const [metric, setMetric] = useState<'xirrPercentage' | 'maxDrawdown' | 'totalUsdInvested'>('xirrPercentage');
    const cell = data.cells[index];
    const money = (n: number) => formatCurrency(n, getLocale(), data.currency);
    function colors(sample: 'train' | 'test') {
        const values = data.cells.flatMap(c => c[sample]?.[metric] == null ? [] : [c[sample]![metric]!]);
        const magnitudes = values.map(Math.abs);
        const min = Math.min(...magnitudes);
        const span = Math.max(...magnitudes) - min;
        return (value: number | null) => {
            if (value == null) return 'transparent';
            const channel = metric === 'totalUsdInvested' ? '65,130,226' :
                metric === 'maxDrawdown' || value < 0 ? '218,100,65' : '18,165,120';
            const relative = span ? (Math.abs(value) - min) / span : 0.5;
            return `rgba(${channel},${0.07 + 0.43 * relative})`;
        };
    }
    const backgrounds = { train: colors('train'), test: colors('test') };
    return <>
        <div className="flex flex-wrap items-center justify-between gap-2">
            <h3>{t('research.' + grid + 'Axes')}</h3>
            <select value={metric} aria-label={t('results.table.metric')} onChange={e => setMetric(e.target.value as typeof metric)}>
                <option value="xirrPercentage">XIRR</option>
                <option value="maxDrawdown">{t('results.table.maxDrawdown')}</option>
                <option value="totalUsdInvested">{t('plan.deposits')}</option>
            </select>
        </div>
        <p className="hint">{t('research.splitNote')} {t('research.colorNote')}</p>
        <div className="readout">
            <span>{t('research.near')} <strong>{data.nearCount} / {data.scoredCount}</strong></span>
            <span>{t('research.validation')} <strong>{pct(data.validationMin)} – {pct(data.validationMax)}</strong> (n = {data.validationCount})</span>
        </div>
        <div className="grid grid-cols-1 2xl:grid-cols-2 gap-4">
            {(['train','test'] as const).map(sample => <div key={sample} className="min-w-0">
                <h4>{t('research.' + sample)} · {sample === 'train' ? data.startDate + ' – ' + data.trainEnd : data.testStart + ' – ' + data.endDate}</h4>
                <div className="scroll-table"><table className="heat">
                    <thead><tr><th>Y / X</th>{data.xs.map(x => <th key={x}>{x}</th>)}</tr></thead>
                    <tbody>{data.ys.map((y,j) => <tr key={y}><th>{y}</th>{data.xs.map((x,i) => {
                        const n = j * data.xs.length + i;
                        const value = data.cells[n][sample]?.[metric] ?? null;
                        return <td key={x}><button aria-pressed={n === index} disabled={!data.cells[n][sample]}
                            style={{ background: backgrounds[sample](value) }} onClick={() => setIndex(n)}>
                            {value == null ? '—' : metric === 'totalUsdInvested' ? value.toFixed(0) : value.toFixed(2) + '%'}
                        </button></td>;
                    })}</tr>)}</tbody>
                </table></div>
            </div>)}
        </div>
        <div className="readout"><strong>X = {cell.x} · Y = {cell.y}</strong>
            {(['train','test'] as const).map(k => <span key={k}>
                {t('research.' + k)} · XIRR {pct(cell[k]?.xirrPercentage)} · {t('research.dd')} {pct(cell[k]?.maxDrawdown)}
                {' · '}{t('plan.deposits')} {cell[k] ? money(cell[k]!.totalUsdInvested) : '—'}
            </span>)}
        </div>
    </>;
}

interface ResearchProps {
    params: SimulationParams;
    mode: Study;
    previous?: Options;
    remember: (options: Options) => void;
}

export function Research({ params, mode, previous, remember }: ResearchProps) {
    const { t } = useLanguage();
    const [options, setOptions] = useState<Options>(previous ?? { ...studyDefaults, study: mode, fullHistory: mode !== 'stress' });
    const [result, setResult] = useState<StudyResult | null>(null);
    const [progress, setProgress] = useState(0);
    const [error, setError] = useState('');
    function update(patch: Partial<Options>) {
        setResult(null);
        setProgress(0);
        setError('');
        const next = { ...options, ...patch };
        setOptions(next);
        remember(next);
    }
    React.useEffect(() => {
        let active = true;
        let worker: Worker | undefined;
        const request = params.portfolio ? portfolioHistory(params) : priceHistory(params.selectedAsset, params.currency);
        request.then(history => {
            if (!active) return;
            const job = new Worker(new URL('../services/research.worker.ts', import.meta.url), { type: 'module' });
            worker = job;
            job.onmessage = ({ data }) => {
                if (!active) return;
                if (data.progress != null) { setProgress(data.progress); return; }
                job.terminate();
                if (data.error) setError(data.error === 'short' ? 'research.short' :
                    data.error === 'Missing FX rate' ? 'error.missingFx' : 'research.failure');
                else setResult(data.result);
            };
            job.onerror = () => { if (active) setError('research.failure'); job.terminate(); };
            job.postMessage({ params, options, history });
        }).catch(e => {
            if (!active) return;
            const msg = e instanceof Error ? e.message : '';
            setError(msg === 'Missing FX rate' ? 'error.missingFx'
                : msg.startsWith('Invalid price history') ? 'error.invalidHistory' : 'research.failure');
        });
        return () => { active = false; worker?.terminate(); };
    }, [params, options]);

    return <section className="panel research">
        <div className="flex flex-wrap justify-between items-center gap-3">
            <div>
                <h2>{params.portfolio ? t('portfolio.title') : params.selectedAsset} · {t('research.' + mode)}</h2>
                <p className="hint">{t('plan.' + params.frequency)} · {params.currency} {params.baseBudget} · {t('plan.' + (mode === 'stress' ? 'fixed' : params.fundingMode))}
                    {result && ' · ' + result.startDate + ' – ' + result.endDate}</p>
            </div>
            {result && <button className="action" onClick={() => download(
                `${params.portfolio ? 'Portfolio-' + params.currency : params.selectedAsset}-${mode}-${result.startDate}-${result.endDate}.csv`,
                new Blob([csv(studyTable(result, options, params))], {type:'text/csv;charset=utf-8'}))}>
                {t('research.export')}
            </button>}
        </div>
        {params.portfolio && <p className="hint">
            {params.allocations!.map(a => a.asset + ' ' + a.weight + '%').join(' · ')} · {t('portfolio.' + params.rebalance)}
            <br />{t('portfolio.signals')}
        </p>}
        <div className="study-controls">
            <label>{t('research.scope')}
                <select value={options.fullHistory ? 'all' : 'range'} onChange={e => update({ fullHistory:e.target.value === 'all' })}>
                    <option value="range">{t('research.range')}</option>
                    <option value="all">{t('plan.max')}</option>
                </select>
            </label>
            {mode === 'rolling' && <>
                <label>{t('research.years')}<select value={options.years} onChange={e => update({years: +e.target.value})}>
                    {[1,3,5,10].map(n => <option key={n}>{n}</option>)}
                </select></label>
                <label>{t('research.step')}<select value={options.stepMonths} onChange={e => update({stepMonths: +e.target.value})}>
                    {[1,3,6,12].map(n => <option key={n}>{n}</option>)}
                </select></label>
            </>}
            {mode === 'stress' && <label>{t('research.cut')}
                <select value={options.cutPct} onChange={e => update({cutPct:+e.target.value})}>
                    {[0,10,25,50,75,100].map(n => <option key={n} value={n}>{n}%</option>)}
                </select>
            </label>}
            {mode === 'sensitivity' && <label>{t('plan.strategy')}
                <select value={options.grid} onChange={e => update({grid:e.target.value as Options['grid']})}>
                    <option value="rsi">{t('strategies.dynamicDca')}</option>
                    <option value="va">{t('strategies.valueAveraging')}</option>
                </select>
            </label>}
        </div>
        {mode === 'stress' && <p className="hint">
            {t('plan.' + (params.fundingFrequency ?? 'scheduled'))} · {currencyLabel(t('plan.initialCash'),params.currency)} {params.initialCash ?? 0}
            {' · '}{currencyLabel(t('plan.depositLimit'),params.currency)} {params.depositLimit || '∞'} · {t('plan.cashRate')} {params.cashRate ?? 0}
            {' · '}{t('plan.' + (params.shortfallPolicy ?? 'partial'))}
        </p>}
        {error ? <p role="alert">{t(error)}</p> : !result ? <div role="status">
            {t('results.loading')} {progress}% <progress className="w-full" max="100" value={progress} />
        </div> : result.study === 'rolling' ? <Rolling data={result} /> :
            result.study === 'stress' ? <Stress data={result} /> : <Sensitivity data={result} grid={options.grid} />}
    </section>;
}

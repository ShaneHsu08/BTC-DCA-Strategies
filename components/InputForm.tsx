import { AllocationEditor } from './AllocationEditor';
import { currencies, currencyLabel } from '../services/currency';
import { commonDates } from '../services/portfolio';
import { extras } from '../services/simulationService';
import React from 'react';
import type { SimulationParams } from '../types';
import { useLanguage } from '../i18n/LanguageProvider';
import { getAssetsByCategory, getAssetById } from '../data/assetRegistry';
import { priceHistory } from '../services/apiService';
import { defaults, historyRange, withBudget } from '../services/plans';
import { PlanLibrary } from './PlanLibrary';
import { Button } from './ui/Button';

interface Props {
    params: SimulationParams;
    setParams: React.Dispatch<React.SetStateAction<SimulationParams>>;
    onRunSimulation: () => void;
    isLoading: boolean;
}

export function InputForm({ params: p, setParams, onRunSimulation, isLoading }: Props) {
    const { t, getLocale } = useLanguage();
    const ids = p.portfolio ? p.allocations!.map(r => r.asset) : [p.selectedAsset];
    const invalidAllocation = p.portfolio && (p.allocations!.some(a => !Number.isFinite(a.weight) || a.weight <= 0) ||
        Math.abs(p.allocations!.reduce((s,a) => s + (Number.isFinite(a.weight) ? a.weight : 0), 0)-100) > 1e-7);

    const [range, setRange] = React.useState<{ first: string; last: string } | null>(null);
    React.useEffect(() => {
        let current = true;
        setRange(null);
        Promise.all(ids.map(async id => [id, await priceHistory(id)] as const)).then(entries => {
            const dates = commonDates(Object.fromEntries(entries));
            if (current && dates.length) setRange({ first:dates[0], last:dates.at(-1)! });
        }).catch(() => { /* The run action reports API errors and can retry. */ });
        return () => { current = false; };
    }, [ids.join(',')]);

    const selected = p.extraStrategies ?? [];
    const fixed = p.fundingMode === 'fixed';
    const patch = (values: Partial<SimulationParams>) => setParams(prev => ({ ...prev, ...values }));
    const notOrdered = !(p.rsiExtremeLow < p.rsiLow && p.rsiLow < p.rsiHigh && p.rsiHigh < p.rsiExtremeHigh);

    function amount(key: keyof SimulationParams, label = 'plan.' + key, custom = false) {
        const rate = key.startsWith('rsi') || key.endsWith('Pct') || key === 'cashRate';
        return <label key={key}>
            <span>{currencyLabel(t(label),p.currency)}</span>
            <input type="number" name={key} value={p[key] as number ?? ''}
                required={key !== 'recurringDeposit'} step={key === 'maSessions' ? 1 : 'any'}
                min={key === 'maSessions' ? 2 : key === 'baseBudget' || key === 'drawdownStep' ? 0.01 : 0}
                max={key === 'maSessions' ? 1000 : rate || key === 'annualIncrease' || key === 'drawdownStep' ? 100 : undefined} placeholder={key === 'recurringDeposit' ? String(p.baseBudget) : ''}
                onChange={e => {
                    const value = e.target.valueAsNumber;
                    if (!Number.isFinite(value)) {
                        patch({ [key]: key === 'recurringDeposit' ? undefined : '' });
                    } else if (key === 'baseBudget') {
                        setParams(prev => withBudget(prev, value));
                    } else {
                        patch({ [key]: value, ...(custom ? { linkBudgets: false } : {}) });
                    }
                }} />
        </label>;
    }
    function check(key: 'allowSales' | 'wholeShares' | 'linkBudgets') {
        return <label className="check">
            <input type="checkbox" name={key} checked={!!p[key]} onChange={e => {
                const checked = e.target.checked;
                if (key === 'linkBudgets' && checked) {
                    setParams(prev => Number.isFinite(prev.baseBudget) && prev.baseBudget > 0
                        ? withBudget({ ...prev, linkBudgets: true }, prev.baseBudget)
                        : { ...prev, linkBudgets: true });
                } else patch({ [key]: checked });
            }} />{t('plan.' + key)}
        </label>;
    }

    const validThreshold = Number.isFinite(p.thresholdPct) && p.thresholdPct! > 0 && p.thresholdPct! <= 100;
    const validFx = Number.isFinite(p.fxFeePct) && p.fxFeePct! >= 0 && p.fxFeePct! <= 100;
    const sanitizeFx = (nextIds: string[], nextCurrency: SimulationParams['currency']) => {
        const hasForeign = nextIds.some(id => getAssetById(id)?.quoteCurrency !== nextCurrency);
        return !hasForeign && !validFx ? { fxFeePct: 0 } : {};
    };

    return <section className="editor">
        <div className="flex items-baseline justify-between gap-2">
            <h2 className="font-semibold text-lg">{t('form.title')}</h2>
            <select aria-label={t('portfolio.currency')} className="!w-auto" value={p.currency}
                onChange={e => {
                    const currency = e.target.value as SimulationParams['currency'];
                    patch({ currency, ...sanitizeFx(ids, currency) });
                }}>
                {currencies.map(c => <option key={c}>{c}</option>)}
            </select>
        </div>
        <PlanLibrary params={p} load={setParams} />
        <form onInvalidCapture={e => { (e.target as HTMLElement).closest('details')?.setAttribute('open', ''); }}
            onSubmit={e => { e.preventDefault(); onRunSimulation(); }}>
            <div className="mode-switch">
                <button type="button" aria-pressed={!p.portfolio} onClick={() => patch({
                    portfolio:false, ...(invalidAllocation ? { allocations: defaults.allocations } : {}),
                    thresholdPct: validThreshold ? p.thresholdPct : 5,
                    ...sanitizeFx([p.selectedAsset], p.currency),
                })}>{t('portfolio.single')}</button>
                <button type="button" aria-pressed={!!p.portfolio} onClick={() => patch({portfolio:true})}>{t('portfolio.title')}</button>
            </div>
            <p className="hint">{t('portfolio.currencyNote')}</p>
            {p.portfolio ? <AllocationEditor params={p} patch={patch} /> : <>
            <label>
                <span>{t('form.selectAsset')}</span>
                <select name="selectedAsset" value={p.selectedAsset} onChange={e => patch({
                    selectedAsset: e.target.value, ...sanitizeFx([e.target.value], p.currency),
                })}>
                    {Object.entries(getAssetsByCategory()).map(([category, listings]) =>
                        <optgroup key={category} label={t('plan.' + category)}>
                            {listings.map(a => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
                        </optgroup>)}
                </select>
            </label>
            </>}
            <div className="mode-switch">
                {(['flexible','fixed'] as const).map(mode => <button key={mode} type="button"
                    aria-pressed={p.fundingMode === mode} onClick={() => patch({ fundingMode: mode })}>
                    {t('plan.' + mode)}
                </button>)}
            </div>
            <p className="hint">{t(fixed ? 'plan.fixedNote' : 'plan.flexibleNote')}</p>
            <div className="field-grid">
                {amount('baseBudget', 'form.baseBudget')}
                <label><span>{t('form.frequency')}</span>
                    <select name="frequency" value={p.frequency} onChange={e => patch({ frequency: e.target.value as SimulationParams['frequency'] })}>
                        {['daily','weekly','monthly'].map(f => <option key={f} value={f}>{t('plan.' + f)}</option>)}
                    </select>
                </label>
                {(['startDate','endDate'] as const).map(key => <label key={key}><span>{t('form.' + key)}</span>
                    <input type="date" name={key} required value={p[key]} onChange={e => patch({ [key]: e.target.value })} />
                </label>)}
            </div>
            {range && <div className="space-y-1.5">
                <p className="hint">{t('plan.available')} · {range.first} – {range.last}</p>
                <div className="flex flex-wrap gap-1.5">
                    {([['year',1],['three',3],['max',0]] as const).map(([key, years]) =>
                        <button type="button" className="action" key={key}
                            onClick={() => patch(historyRange(range.first, range.last, years))}>{t('plan.' + key)}</button>)}
                </div>
            </div>}
            {p.frequency !== 'daily' && <label>
                <span>{t('form.schedule')}</span>
                <select name="schedule" value={(p.frequency === 'weekly' ? p.weekday : p.monthDay) ?? ''}
                    onChange={e => patch({ [p.frequency === 'weekly' ? 'weekday' : 'monthDay']:
                        e.target.value === '' ? undefined : Number(e.target.value) })}>
                    <option value="">{t('form.startAnchor')}</option>
                    {p.frequency === 'weekly' ? [1,2,3,4,5,6,0].map(day =>
                        <option key={day} value={day}>{new Date(Date.UTC(2024,0,7+day)).toLocaleDateString(
                            getLocale(), { weekday: 'long', timeZone: 'UTC' })}</option>)
                        : Array.from({ length: 32 }, (_, i) => <option key={i} value={i}>{i || t('form.monthEnd')}</option>)}
                </select>
                <small className="hint">{t('form.rollForward')}</small>
            </label>}

            <div className="field-grid funding">
                {fixed && <>
                    {amount('recurringDeposit')}
                    <label><span>{t('plan.fundingFrequency')}</span>
                        <select value={p.fundingFrequency} onChange={e => patch({ fundingFrequency: e.target.value as SimulationParams['fundingFrequency'] })}>
                            <option value="scheduled">{t('plan.scheduled')}</option>
                            <option value="monthly">{t('plan.monthly')}</option>
                        </select>
                    </label>
                </>}
                {amount('initialCash',fixed ? 'plan.initialCash' : 'plan.openingInvestment')}
                {amount('cashRate')}{amount('depositLimit')}
                <label><span>{t('plan.shortfallPolicy')}</span>
                    <select value={p.shortfallPolicy} onChange={e => patch({ shortfallPolicy: e.target.value as SimulationParams['shortfallPolicy'] })}>
                        <option value="partial">{t('plan.partial')}</option>
                        <option value="skip">{t('plan.skip')}</option>
                    </select>
                </label>
                <p className="hint col-span-2">{t(fixed ? 'plan.limitNote' : 'portfolio.depositNote')}</p>
            </div>
            <details className="fold">
                <summary>{t('research.extras')} · {selected.length + 3}</summary>
                <div className="space-y-3 pt-3">
                    <p className="hint">{t('research.core')}</p>
                    {p.portfolio && <p className="hint">{t('portfolio.signals')}</p>}
                    {extras.map(name => <div key={name}>
                        <label className="check">
                            <input type="checkbox" checked={selected.includes(name)} onChange={e => {
                                const on = e.target.checked;
                                const reset: Partial<SimulationParams> = {};
                                if (!on && name === 'movingAverage' && (!Number.isInteger(p.maSessions) || p.maSessions! < 2 || p.maSessions! > 1000)) reset.maSessions = defaults.maSessions;
                                if (!on && name === 'drawdownDca' && (!Number.isFinite(p.drawdownStep) || p.drawdownStep! <= 0 || p.drawdownStep! > 100)) reset.drawdownStep = defaults.drawdownStep;
                                if (!on && name === 'stepUp' && (!Number.isFinite(p.annualIncrease) || p.annualIncrease! < 0 || p.annualIncrease! > 100)) reset.annualIncrease = defaults.annualIncrease;
                                patch({ extraStrategies: on ? [...selected, name] : selected.filter(s => s !== name), ...reset });
                            }} />
                            {t('strategies.' + name)}
                        </label>
                        {selected.includes(name) && <div className="space-y-2 mt-1">
                            <p className="hint">{t('research.' + name)}</p>
                            {name === 'movingAverage' && amount('maSessions', 'research.maSessions')}
                            {name === 'drawdownDca' && amount('drawdownStep', 'research.drawdownStep')}
                            {name === 'stepUp' && amount('annualIncrease', 'research.annualIncrease')}
                        </div>}
                    </div>)}
                </div>
            </details>
            <details className="fold">
                <summary>{t('plan.costs')}</summary>
                <div className="field-grid py-3">
                    {amount('commissionPct')}{amount('minCommission')}
                    {amount('spreadPct')}{amount('slippagePct')}{amount('minOrder')}
                    {ids.some(id => getAssetById(id)?.quoteCurrency !== p.currency) && amount('fxFeePct')}
                </div>
                {ids.some(id => getAssetById(id)?.unit === 'shares') && check('wholeShares')}
                <p className="hint mt-2">{t('plan.costNote')}</p>
            </details>
            <details className="fold">
                <summary>{t('plan.strategies')}</summary>
                <div className="space-y-3 pt-3">
                    {check('linkBudgets')}
                    <h3>{t('form.dynamicDcaTitle')}</h3>
                    <p className="hint">{t('form.dynamicDcaTooltip')}</p>
                    <div className="field-grid">
                        {(['ExtremeLow','Low','High','ExtremeHigh'] as const).map(tier =>
                            <React.Fragment key={tier}>
                                {amount(`rsi${tier}`, 'form.rsi' + tier)}
                                {amount(`budget${tier}`, 'plan.budget' + tier, true)}
                            </React.Fragment>)}
                    </div>
                    <h3>{t('form.valueAveragingTitle')}</h3>
                    <p className="hint">{t('form.valueAveragingTooltip')}</p>
                    <div className="field-grid">
                        {amount('vaPeriodGrowth','form.periodGrowth',true)}
                        {amount('vaMaxBuyCap','form.maxBuyCap',true)}
                        {amount('vaMaxSellCap','form.maxSellCap',true)}
                        {check('allowSales')}
                    </div>
                </div>
            </details>
            {invalidAllocation && <p className="text-destructive" role="alert">{t('portfolio.invalid')}</p>}
            {notOrdered && <p className="text-destructive" role="alert">{t('plan.orderError')}</p>}
            <Button type="submit" aria-busy={isLoading} disabled={isLoading || notOrdered || invalidAllocation} className="w-full">
                {isLoading ? t('form.simulatingButton') : t('form.runButton')}
            </Button>
        </form>
    </section>;
}

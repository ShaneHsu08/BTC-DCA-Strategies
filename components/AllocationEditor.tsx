import React from 'react';
import { assetRegistry } from '../data/assetRegistry';
import { useLanguage } from '../i18n/LanguageProvider';
import type { Allocation, SimulationParams } from '../types';
import { CHART_COLORS } from './chartConfig';

export function AllocationEditor({ params, patch }: {
    params: SimulationParams; patch: (values: Partial<SimulationParams>) => void;
}) {
    const { t } = useLanguage();
    const items = params.allocations!;
    const total = items.reduce((s,r) => s+r.weight,0);
    const available = assetRegistry.filter(a => !items.some(row => row.asset === a.id));
    function equal(rows: Allocation[]) {
        const share = Math.floor(10000 / rows.length);
        patch({ allocations: rows.map((r,i) => ({ asset:r.asset, weight:(share + Number(i < 10000 % rows.length))/100 })) });
    }

    return <div className="space-y-3 allocation-editor">
        <div className="flex items-center justify-between">
            <h3 className="font-semibold">{t('portfolio.targets')}</h3>
            <button type="button" className="action" onClick={() => equal(items)}>{t('portfolio.equal')}</button>
        </div>
        {items.map((r,i) => <div className="allocation" key={r.asset}>
            <i style={{background:CHART_COLORS[i % CHART_COLORS.length].stroke}} />
            <select aria-label={t('form.selectAsset') + ' ' + (i+1)} value={r.asset}
                onChange={e => patch({ allocations:items.map((a,k) => k === i ? { ...a, asset:e.target.value } : a) })}>
                {assetRegistry.filter(a => a.id === r.asset || available.includes(a)).map(a =>
                    <option key={a.id} value={a.id}>{a.id} · {a.name}</option>)}
            </select>
            <input type="number" step="0.01" required min="0.01" max="100" value={r.weight || ''}
                aria-label={r.asset + ' %'} onChange={e => patch({ allocations:items.map((a,k) =>
                    k === i ? { ...a, weight:e.target.valueAsNumber || 0 } : a) })} />
            <span>%</span>
            <button type="button" disabled={items.length <= 2} aria-label={t('portfolio.remove') + ' ' + r.asset}
                onClick={() => equal(items.filter(a => a !== r))}>×</button>
        </div>)}
        <div className="flex items-center justify-between">
            <button type="button" className="action" disabled={!available.length}
                onClick={() => equal([...items,{ asset:available[0].id, weight:0 }])}>+ {t('portfolio.add')}</button>
            <strong className={Math.abs(total-100)>1e-7 ? 'text-amber-600' : ''}>{total.toFixed(2)} / 100%</strong>
        </div>
        <p className="hint">{t('portfolio.equalNote')}</p>
        <label><span>{t('portfolio.policy')}</span>
            <select value={params.rebalance} onChange={e => patch({rebalance:e.target.value as SimulationParams['rebalance']})}>
                {['none','monthly','quarterly','yearly','threshold','contributions'].map(k =>
                    <option key={k} value={k}>{t('portfolio.' + k)}</option>)}
            </select>
        </label>
        {params.rebalance === 'threshold' && <label><span>{t('portfolio.band')}</span>
            <input type="number" step="any" min="0.01" max="100" required value={params.thresholdPct || ''}
                onChange={e => patch({ thresholdPct:e.target.valueAsNumber || 0 })} /></label>}
        <p className="hint">{t('portfolio.calendar')}</p>
    </div>;
}

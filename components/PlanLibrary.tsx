import React, { useState } from 'react';
import { useLanguage } from '../i18n/LanguageProvider';
import type { SimulationParams } from '../types';
import { checkedParams, defaults, planLink, readPlans, writePlans, type Plan } from '../services/plans';

interface Props {
    params: SimulationParams;
    load: (params: SimulationParams) => void;
}

export function PlanLibrary({ params, load }: Props) {
    const { t } = useLanguage();
    const [name, setName] = useState('');
    const [message, setMessage] = useState('');
    const [link, setLink] = useState('');
    const [plans, setPlans] = useState<Plan[] | null>(() => {
        try { return readPlans(localStorage); } catch { return null; }
    });

    React.useEffect(() => {
        setLink('');
        setMessage(m => m === 'shareNote' ? '' : m);
    }, [params]);

    function update(next: Plan[]) {
        try {
            writePlans(localStorage, next);
            setPlans(next);
            setName('');
            setMessage('saved');
        } catch { setMessage('storageError'); }
    }

    function save() {
        try { checkedParams(params); } catch { setMessage('invalid'); return; }
        if (!plans || !name.trim()) return;
        if (plans.some(p => p.name === name.trim()) && !window.confirm(t('plan.replace'))) return;
        update([{ name: name.trim(), params }, ...plans.filter(p => p.name !== name.trim())]);
    }

    return <details className="fold">
        <summary>{t('plan.title')} ({plans?.length ?? 0})</summary>
        <div className="space-y-3 pt-3">
            <div className="flex gap-2">
                <input placeholder={t('plan.name')} aria-label={t('plan.name')} value={name}
                    maxLength={60} onChange={e => { setName(e.target.value); setMessage(''); }} />
                <button className="action" type="button" disabled={!plans || !name.trim()} onClick={save}>{t('plan.save')}</button>
            </div>
            {plans?.map(p => <div key={p.name} className="flex items-center gap-2">
                <button type="button" className="min-w-0 flex-1 text-left cursor-pointer hover:text-primary"
                    onClick={() => { load(p.params); setName(p.name); setMessage('loaded'); setLink(''); }}>
                    <span className="block truncate font-semibold">{p.name}</span>
                    <span className="text-xs text-muted-foreground">{p.params.portfolio ? t('portfolio.title') : p.params.selectedAsset} · {p.params.currency} {p.params.baseBudget} · {t(p.params.portfolio ? 'portfolio.' + p.params.rebalance : 'plan.' + p.params.fundingMode)}</span>
                </button>
                <button type="button" className="action" onClick={() => {
                    if (window.confirm(t('plan.confirmDelete') + ' ' + p.name + '?')) update(plans.filter(row => row !== p));
                }}>{t('plan.delete')}</button>
            </div>)}
            <div className="flex flex-wrap gap-2">
                <button type="button" className="action" onClick={() => { load(defaults); setLink(''); setName(''); setMessage('loaded'); }}>{t('plan.reset')}</button>
                {!plans && <button type="button" className="action" onClick={() => update([])}>{t('plan.delete')}</button>}
                <button type="button" className="action" onClick={() => {
                    try { setLink(planLink(location.href, params)); setMessage('shareNote'); }
                    catch { setMessage('invalid'); setLink(''); }
                }}>{t('plan.share')}</button>
            </div>
            {link && <input readOnly value={link} aria-label={t('plan.share')} onFocus={e => e.target.select()} />}
            <p role="status" className="text-xs text-muted-foreground">{t('plan.' + (!plans ? 'storageError' : message || 'local'))}</p>
        </div>
    </details>;
}

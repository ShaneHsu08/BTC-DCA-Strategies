import type { SimulationParams } from '../types';
import { validateSimulationParams } from './simulationService.ts';

export const defaults: SimulationParams = {
    currency: 'USD', portfolio: false, rebalance: 'quarterly', thresholdPct: 5,
    allocations: [
        { asset: 'BTC', weight: 30 }, { asset: 'VT', weight: 50 },
        { asset: 'BND', weight: 10 }, { asset: 'GLD', weight: 10 },
    ],
    extraStrategies: [], maSessions: 200, drawdownStep: 10, annualIncrease: 5,
    selectedAsset: 'BTC',
    frequency: 'weekly',
    baseBudget: 500,
    startDate: '2024-09-20',
    endDate: '2025-09-20',

    // Dynamic DCA Defaults
    rsiExtremeLow: 30,
    budgetExtremeLow: 1000,
    rsiLow: 40,
    budgetLow: 750,
    rsiHigh: 70,
    budgetHigh: 375,
    rsiExtremeHigh: 80,
    budgetExtremeHigh: 250,

    vaMaxBuyCap: 1500,
    vaMaxSellCap: 500,
    vaPeriodGrowth: 500,
    fundingMode: 'flexible', fundingFrequency: 'scheduled',
    initialCash: 0, cashRate: 0, depositLimit: 0, shortfallPolicy: 'partial',
    allowSales: true, wholeShares: false, linkBudgets: true,
    commissionPct: 0, minCommission: 0, minOrder: 0,
    spreadPct: 0, slippagePct: 0, fxFeePct: 0,
};

export function withBudget(params: SimulationParams, value: number): SimulationParams {
    const baseBudget = value;
    if (!params.linkBudgets) return { ...params, baseBudget };
    const amount = (factor: number) => Math.round(value * factor * 100) / 100;
    return {
        ...params, baseBudget, budgetExtremeLow: amount(2), budgetLow: amount(1.5),
        budgetHigh: amount(0.75), budgetExtremeHigh: amount(0.5),
        vaMaxBuyCap: amount(3), vaMaxSellCap: value, vaPeriodGrowth: value,
    };
}

export interface Plan { name: string; params: SimulationParams }
export const planKey = 'dca.plans.v1.2';

export function checkedParams(value: unknown): SimulationParams {
    const keys = [...Object.keys(defaults), 'weekday', 'monthDay', 'recurringDeposit'];
    if (!value || typeof value !== 'object' ||
        Object.entries(value).some(([k, v]) => !keys.includes(k) || v === null) ||
        !Object.keys(defaults).every(k => Object.hasOwn(value, k) || ['currency','portfolio','allocations','rebalance','thresholdPct','extraStrategies','maSessions','drawdownStep','annualIncrease'].includes(k))) throw new Error('Invalid settings');
    const params = { ...defaults, ...value } as SimulationParams;
    validateSimulationParams(params);
    if (params.baseBudget <= 0) throw new Error('Invalid budget');
    return params;
}

export function readPlans(storage: Pick<Storage, 'getItem'>): Plan[] {
    const data: unknown = JSON.parse(storage.getItem(planKey) ?? '[]');
    if (!Array.isArray(data)) throw new Error('Invalid saved plans');
    return data.map(p => {
        if (!p || typeof p.name !== 'string' || !p.name.trim()) throw new Error('Invalid plan name');
        return { name: p.name, params: checkedParams(p.params) };
    });
}

export function writePlans(storage: Pick<Storage, 'setItem'>, plans: Plan[]) {
    plans.forEach(p => {
        if (!p || typeof p.name !== 'string' || !p.name.trim()) throw new Error('Invalid plan name');
        checkedParams(p.params);
    });
    storage.setItem(planKey, JSON.stringify(plans));
}

export function planLink(base: string, params: SimulationParams) {
    return base.split('#')[0] + '#plan=' + encodeURIComponent(JSON.stringify(checkedParams(params)));
}

export function linkedParams(hash: string): SimulationParams {
    if (!hash.startsWith('#plan=')) return defaults;
    return checkedParams(JSON.parse(decodeURIComponent(hash.slice(6))));
}

export function historyRange(first: string, last: string, years: number) {
    const start = new Date(last);
    if (years) {
        const month = start.getUTCMonth();
        start.setUTCFullYear(start.getUTCFullYear() - years);
        if (month !== start.getUTCMonth()) start.setUTCDate(0);
    }
    const date = start.toISOString().slice(0, 10);
    return { startDate: years && date > first ? date : first, endDate: last };
}

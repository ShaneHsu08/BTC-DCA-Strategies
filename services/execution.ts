import type { SimulationParams, TimeSeriesPoint } from '../types';

type Fill = Pick<TimeSeriesPoint, 'periodInvestment' | 'commission' | 'fxFee' | 'executionLoss'
    | 'unitsTraded' | 'status' | 'shortfall' | 'fillPrice'>;

export function executionRules(params: SimulationParams, foreign: boolean, etf: boolean) {
    const commissionRate = (params.commissionPct ?? 0) / 100;
    const fxRate = foreign ? (params.fxFeePct ?? 0) / 100 : 0;
    const floor = params.minCommission ?? 0;
    const minimum = params.minOrder ?? 0;
    const impact = ((params.spreadPct ?? 0) / 2 + (params.slippagePct ?? 0)) / 100;
    const whole = etf && params.wholeShares;
    function round(units: number) {
        if (!whole) return units;
        // Preserve an integer boundary lost to binary division (0.30 / 0.10).
        const nearest = Math.round(units);
        return Math.abs(nearest - units) <= 4 * Number.EPSILON * Math.abs(units)
            ? nearest : Math.floor(units);
    }
    const commission = (gross: number) => Math.max(floor, gross * commissionRate);

    // A buy request is an all-in cash limit. A sale is expressed in gross proceeds.
    function execute(requested: number, price: number, available: number, held: number): Fill {
        if (!Number.isFinite(requested) || !Number.isFinite(price) || price <= 0 ||
            !Number.isFinite(held) || held < 0 || !(available >= 0)) throw new Error('Invalid order.');
        const skip = (status: Fill['status'], shortfall = 0): Fill => ({
            periodInvestment: 0, commission: 0, fxFee: 0, executionLoss: 0,
            unitsTraded: 0, shortfall, status, fillPrice: null,
        });
        if (!requested) return skip('hold');
        const buy = requested > 0;
        if (!buy && params.allowSales === false) return skip('disabled');
        const fillPrice = price * (buy ? 1 + impact : 1 - impact);
        if (!Number.isFinite(fillPrice) || fillPrice <= 0) throw new Error('Invalid execution price.');
        // Solve gross + max(minimum commission, gross * rate) + FX <= budget.
        const affordable = (budget: number) => round(Math.min((budget - floor) / (1 + fxRate),
            budget / (1 + commissionRate + fxRate)) / fillPrice);
        const eligible = (units: number) => units > 0 && units * fillPrice + 1e-9 >= minimum;
        const full = buy ? affordable(requested) : round(Math.min(held, -requested / fillPrice));
        // More cash cannot fix an order that fails the venue's minimums.
        if (!eligible(full)) return skip('minimum');
        const shortfall = requested - available > 1e-9 ? requested - available : 0;
        if (shortfall > 0 && (params.shortfallPolicy === 'skip' || available === 0)) {
            return skip('insufficient', shortfall);
        }
        const quantity = shortfall > 0 ? affordable(available) : full;
        if (!eligible(quantity)) return skip('insufficient', shortfall);
        const gross = quantity * fillPrice;
        if (!Number.isFinite(gross) || !Number.isFinite(quantity) || (whole && !Number.isSafeInteger(quantity))) {
            throw new Error('Order exceeds the supported range.');
        }
        const fee = commission(gross);
        const fxFee = gross * fxRate;
        if (!buy && fee + fxFee >= gross) return skip('minimum');
        return {
            status: buy ? shortfall > 0 ? 'partial' : 'buy' : 'sell',
            unitsTraded: buy ? quantity : -quantity,
            periodInvestment: buy ? gross : -gross,
            commission: fee, fxFee, fillPrice, shortfall,
            executionLoss: Math.abs(fillPrice - price) * quantity,
        };
    }

    // Cost to add a marked position of this size, before any account-level cap.
    function buyCost(mark: number) {
        if (mark <= 0) return 0;
        const gross = mark * (1 + impact);
        return gross * (1 + fxRate) + commission(gross);
    }

    function targetOrder(gap: number): number {
        if (Math.abs(gap) < 1e-9) return 0;
        if (gap < 0) return Math.max(-params.vaMaxSellCap, gap * (1 - impact));
        return Math.min(params.vaMaxBuyCap, buyCost(gap));
    }
    return { execute, targetOrder, buyCost };
}

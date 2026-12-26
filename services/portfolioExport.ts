import type { SimulationParams } from '../types';
import type { Portfolio, portfolioRisk } from './portfolio';
import type { Table } from './exports';

export function portfolioReport(result: Portfolio, params: SimulationParams,
    risk: ReturnType<typeof portfolioRisk>, target: boolean, results: Portfolio[] = [result]): Record<string, Table> {
    const { currency, positions, orders, points, benchmark, metrics } = result;
    const ids = positions.map(p => p.asset);
    const keys = Object.keys(metrics) as (keyof typeof metrics)[];
    const summary = [
        ['Metric (' + currency + ', percentages in points)', params.rebalance, 'Same strategy without rebalancing'],
        ...keys.map(k => [k.replace('Usd', currency),metrics[k],benchmark.metrics[k]]),
    ];
    const settings = [
        ['Parameter','Value'], ['Version','3.1.0'],['Strategy',result.strategyName], ['Currency', currency],
        ['Requested start',params.startDate],['Requested end',params.endDate],
        ['First common session',points[0].date],['Last common session',points.at(-1)!.date],
        ...(['frequency','baseBudget','fundingMode','fundingFrequency','recurringDeposit','shortfallPolicy',
            'rsiExtremeLow','budgetExtremeLow','rsiLow','budgetLow','rsiHigh','budgetHigh','rsiExtremeHigh',
            'budgetExtremeHigh','vaPeriodGrowth','vaMaxBuyCap','vaMaxSellCap','allowSales','maSessions','drawdownStep','annualIncrease','weekday','monthDay','initialCash','cashRate','depositLimit',
            'rebalance','thresholdPct','commissionPct','minCommission','slippagePct','spreadPct','minOrder',
            'fxFeePct','wholeShares'] as const).map(k => [k,params[k]]),
        ['Risk weights',target ? 'Target' : 'Closing'],['Returns',risk?.n],['Annualization',result.annual],
        ['Risk start',risk?.start],['Risk end',risk?.end],['Annualized volatility (%)',risk?.volatility],
    ];
    const allocation = [
        ['Asset','Target %','Closing %','Units','Close','Value','Average cost','Realized','Unrealized',
            'Costs','Annual volatility %','Relative risk %','Volatility contribution (pp)','Currency'],
        ...positions.map((p,i) => [p.asset,p.target,metrics.finalValue ? p.weight : null,p.units,p.price,p.amount,p.units ? p.averageCost : null,p.realized,
            p.unrealized,p.fees,risk?.assetVolatility[i],risk?.contributions[i],risk?.componentVolatility[i],currency]),
    ];
    const ledger = [
        ['Date','Reason','Asset','Status','Request','Close','Fill price','Units traded','Gross trade',
            'Commission','FX fee','Spread + slippage','Cash after fill','Units held','Average cost','Realized','Currency'],
        ...orders.map(o => [o.date,o.reason,o.asset,o.status,o.requested,o.price,o.fillPrice,o.unitsTraded,
            o.periodInvestment,o.commission,o.fxFee,o.executionLoss,o.cash,o.units,o.units ? o.averageCost : null,o.realized,currency]),
    ];
    const daily = [
        ['Date','Currency','Deposit','Cumulative deposits','Interest','Cash','Total','Baseline','NAV','Rebalanced',
            'Drift before orders (pp)','Strategy','Scheduled','Prior index RSI','Requested','Buy budget','Shortfall', ...ids],
        ...points.map((p,i) => [p.date,currency,p.deposit,p.deposits,p.interest,p.cash,p.portfolioValue,
            benchmark.points[i].portfolioValue,p.nav,p.rebalanced,p.driftPct,result.strategyName,p.scheduled,p.signalRsi,p.requested,p.budget,p.shortfall,...p.amounts]),
    ];
    const correlation = [['Asset', ...ids], ...ids.map((id,i) => [id,...(risk?.correlation[i] ?? ids.map(() => null))])];
    const comparison = [
        ['Strategy','Currency',...keys.map(k => k.replace('Usd', currency))],
        ...results.map(r => [r.strategyName,currency,...keys.map(k => r.metrics[k])]),
    ];
    return { summary, settings, allocation, daily, ledger, correlation, comparison };
}

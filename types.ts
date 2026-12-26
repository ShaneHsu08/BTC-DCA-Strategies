export type Currency = 'USD' | 'EUR' | 'GBP' | 'CNY' | 'HKD' | 'JPY';
export type Rebalancing = 'none' | 'monthly' | 'quarterly' | 'yearly' | 'threshold' | 'contributions';
export interface Allocation { asset: string; weight: number }

export type InvestmentFrequency = 'daily' | 'weekly' | 'monthly';

export interface PriceDataPoint {
    date: string;
    close: number;
    rsi?: number;
    usdRate?: number;
    usdPerBase?: number;
    rateCurrency?: Currency;
}

export type ExtraStrategy = 'lumpSum' | 'movingAverage' | 'drawdownDca' | 'buyOnlyVa' | 'stepUp';
export type StrategyName = 'standardDca' | 'dynamicDca' | 'valueAveraging' | ExtraStrategy;

export interface SimulationParams {
    currency?: Currency;
    portfolio?: boolean;
    allocations?: Allocation[];
    rebalance?: Rebalancing;
    thresholdPct?: number;
    extraStrategies?: ExtraStrategy[];
    maSessions?: number;
    drawdownStep?: number;
    annualIncrease?: number;
    selectedAsset: string;
    frequency: InvestmentFrequency;
    weekday?: number; // Sunday = 0, defaults to the start weekday
    monthDay?: number; // 0 = month end, defaults to the start day
    baseBudget: number;
    startDate: string;
    endDate: string;

    fundingMode?: 'flexible' | 'fixed';
    fundingFrequency?: 'scheduled' | 'monthly';
    initialCash?: number;
    recurringDeposit?: number; // Defaults to baseBudget
    depositLimit?: number; // Zero means unlimited
    cashRate?: number;
    shortfallPolicy?: 'partial' | 'skip';
    allowSales?: boolean;
    commissionPct?: number;
    minCommission?: number;
    minOrder?: number;
    spreadPct?: number;
    slippagePct?: number;
    fxFeePct?: number;
    wholeShares?: boolean;
    linkBudgets?: boolean;

    // Dynamic DCA
    rsiExtremeLow: number;
    budgetExtremeLow: number;
    rsiLow: number;
    budgetLow: number;
    rsiHigh: number;
    budgetHigh: number;
    rsiExtremeHigh: number;
    budgetExtremeHigh: number;

    // Value Averaging
    vaMaxBuyCap: number;
    vaMaxSellCap: number;
    vaPeriodGrowth: number;
}

export interface TimeSeriesPoint {
    date: string;
    price: number;
    assetAccumulated: number;
    portfolioValue: number;
    averageCostBasis: number;
    usdInvested: number;
    scheduled: boolean;
    periodInvestment: number; // Signed gross execution value
    requested: number;
    fillPrice: number | null;
    unitsTraded: number;
    commission: number;
    fxFee: number;
    executionLoss: number;
    interest: number;
    shortfall: number;
    status: 'buy' | 'sell' | 'partial' | 'insufficient' | 'minimum' | 'disabled' | 'hold';
    deposit: number;
    cash: number;
    realizedProfit: number;
    unrealizedProfit: number;
    signalRsi?: number;
}

export interface Metrics {
    totalUsdInvested: number;
    totalAssetAccumulated: number;
    finalPortfolioValue: number;
    averageCostBasis: number | null;
    roiPercentage: number | null;
    maxDrawdown: number | null;
    sharpeRatio: number | null;
    twrPercentage: number | null;
    xirrPercentage: number | null;
    maxUnrealizedLoss: number;
    totalPurchases: number;
    totalSales: number;
    cash: number;
    realizedProfit: number;
    unrealizedProfit: number;
    tradeCount: number;
    netProfit: number;
    totalCosts: number;
    totalCommission: number;
    totalFxFees: number;
    totalExecutionLoss: number;
    totalInterest: number;
    shortfallCount: number;
    shortfallUsd: number;
    skippedCount: number;
}

export interface StrategyResult {
    currency?: Currency;
    assetId: string;
    strategyName: StrategyName;
    metrics: Metrics;
    timeSeries: TimeSeriesPoint[];
}

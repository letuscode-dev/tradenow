import { parseCurrencyUnits, parsePayoutRate, RiskSettings, validateRiskSettings } from './trading-risk';

export type Parameters = {
    stake: string; payout: string; stopLoss: string; takeProfit: string; threshold: string; maxStake: string; maxRecovery: string;
};

export const defaults: Parameters = {
    stake: '1.00', payout: '39', stopLoss: '25.00', takeProfit: '10.00', threshold: '10', maxStake: '15.00', maxRecovery: '2',
};

export function parseTradingParameters(parameters: Parameters, precision: number): RiskSettings {
    const threshold = Number(parameters.threshold);
    if (!parameters.threshold.trim() || !Number.isFinite(threshold) || threshold < 0 || threshold > 100) throw new Error('Entry threshold must be between 0 and 100%.');
    if (!/^\d+$/.test(parameters.maxRecovery)) throw new Error('Maximum recovery steps must be a whole number.');
    const settings: RiskSettings = {
        initialStake: parseCurrencyUnits(parameters.stake, precision), maxStake: parseCurrencyUnits(parameters.maxStake, precision),
        stopLoss: parseCurrencyUnits(parameters.stopLoss, precision), takeProfit: parseCurrencyUnits(parameters.takeProfit, precision),
        maxRecoverySteps: Number(parameters.maxRecovery), payoutRate: parsePayoutRate(parameters.payout),
    };
    validateRiskSettings(settings);
    return settings;
}

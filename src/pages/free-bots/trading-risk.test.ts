import { formatCurrencyUnits, nextStake, parseApiCurrencyUnits, parseCurrencyUnits, parsePayoutRate, proposalCoversRecovery, RecoveryState, riskLimitReason, RiskSettings, settleRecovery } from './trading-risk';

const settings: RiskSettings = {
    initialStake: 100n, maxStake: 1500n, stopLoss: 2500n, takeProfit: 1000n,
    maxRecoverySteps: 2, payoutRate: parsePayoutRate('39'),
};
const initial: RecoveryState = { sessionProfit: 0n, cycleProfit: 0n, recoverySteps: 0 };

describe('global trading risk and recovery', () => {
    it('uses exact currency units and rejects excessive precision', () => {
        expect(parseCurrencyUnits('12.72', 2)).toBe(1272n);
        expect(parseCurrencyUnits('-0.00000001', 8)).toBe(-1n);
        expect(parseApiCurrencyUnits(-0.00000001, 8)).toBe(-1n);
        expect(formatCurrencyUnits(1272n, 2)).toBe('12.72');
        expect(formatCurrencyUnits(5n, 0)).toBe('5');
        expect(() => parseCurrencyUnits('1.001', 2)).toThrow();
        expect(() => parsePayoutRate('0')).toThrow();
    });

    it('calculates the specified payout-based cross-market recovery stakes with upward rounding', () => {
        const firstLoss = settleRecovery(settings, initial, -100n, false);
        expect(nextStake(settings, firstLoss)).toBe(357n);
        const secondLoss = settleRecovery(settings, firstLoss, -357n, true);
        expect(nextStake(settings, secondLoss)).toBe(1272n);
        expect(secondLoss.recoverySteps).toBe(1);
        const recovered = settleRecovery(settings, secondLoss, 496n, true);
        expect(recovered).toEqual({ sessionProfit: 39n, cycleProfit: 0n, recoverySteps: 0 });
        expect(nextStake(settings, recovered)).toBe(100n);
    });

    it('retains recovery when a winning contract does not cover the loss and target', () => {
        const afterLoss = settleRecovery(settings, initial, -100n, false);
        const partialWin = settleRecovery(settings, afterLoss, 50n, true);
        expect(partialWin).toEqual({ sessionProfit: -50n, cycleProfit: -50n, recoverySteps: 1 });
        expect(nextStake(settings, partialWin)).toBe(229n);
        const breakEven = settleRecovery(settings, afterLoss, 100n, true);
        expect(breakEven).toEqual({ sessionProfit: 0n, cycleProfit: 0n, recoverySteps: 1 });
        expect(riskLimitReason(settings, breakEven, nextStake(settings, breakEven), true)).toBeNull();
    });

    it('rejects quotes that do not cover the target with actual payout and price', () => {
        const state = settleRecovery(settings, initial, -100n, false);
        expect(proposalCoversRecovery(settings, state, 357n, 357n, 496n)).toBe(true);
        expect(proposalCoversRecovery(settings, state, 357n, 357n, 495n)).toBe(false);
        expect(proposalCoversRecovery(settings, state, 357n, 358n, 497n)).toBe(false);
    });

    it('enforces take profit, stop loss, maximum stake and recovery steps globally', () => {
        expect(riskLimitReason(settings, { ...initial, sessionProfit: 1000n }, 100n, false)).toMatch(/take profit/i);
        expect(riskLimitReason(settings, { ...initial, sessionProfit: -2500n }, 100n, false)).toMatch(/stop loss/i);
        expect(riskLimitReason(settings, { ...initial, sessionProfit: -2450n }, 100n, false)).toMatch(/stop-loss allowance/i);
        expect(riskLimitReason(settings, initial, 1501n, false)).toMatch(/maximum stake/i);
        expect(riskLimitReason(settings, { ...initial, recoverySteps: 2 }, 100n, true)).toMatch(/recovery steps/i);
        expect(riskLimitReason(settings, { ...initial, recoverySteps: 1 }, 100n, true)).toBeNull();
        expect(riskLimitReason(settings, { ...initial, sessionProfit: -2400n }, 100n, false)).toBeNull();
    });
});

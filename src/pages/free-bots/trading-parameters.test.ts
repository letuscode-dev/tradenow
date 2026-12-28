import { defaults, parseTradingParameters } from './trading-parameters';

describe('trading parameters', () => {
    it('validates the actual input values in the account currency', () => {
        expect(parseTradingParameters(defaults, 2)).toMatchObject({ initialStake: 100n, maxStake: 1500n, stopLoss: 2500n, takeProfit: 1000n, maxRecoverySteps: 2 });
        expect(() => parseTradingParameters({ ...defaults, threshold: '' }, 2)).toThrow(/threshold/i);
        expect(() => parseTradingParameters({ ...defaults, maxRecovery: '1.5' }, 2)).toThrow(/whole number/i);
        expect(() => parseTradingParameters({ ...defaults, stake: '0.001' }, 2)).toThrow(/precision/i);
        expect(() => parseTradingParameters({ ...defaults, maxStake: '0.50' }, 2)).toThrow(/maximum stake/i);
    });
});

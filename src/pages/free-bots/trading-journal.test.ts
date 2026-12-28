import { PendingTrade, TradingJournal } from './trading-journal';
import { parsePayoutRate, RiskSettings } from './trading-risk';

const settings: RiskSettings = { initialStake: 100n, maxStake: 1500n, stopLoss: 2500n, takeProfit: 1000n, maxRecoverySteps: 2, payoutRate: parsePayoutRate('39') };
const pending: PendingTrade = { phase: 'buying', proposalId: 'proposal-1', symbol: '1HZ10V', contractType: 'DIGITUNDER', stake: '100', payout: '139', entryDigit: 1, entryPercentage: 11.2, dominantGroup: 'A', recoveryStep: 0, startedAt: 1700000000000 };
const createStorage = () => {
    const values = new Map<string, string>();
    return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, values };
};

describe('persistent trading journal', () => {
    it('persists an unresolved buy and prevents a second reservation after refresh', () => {
        const storage = createStorage();
        const journal = new TradingJournal(storage, 'VRT123', 'USD', 2, settings);
        journal.reserve(pending);
        const restored = new TradingJournal(storage, 'VRT123', 'USD', 2, settings);
        expect(restored.snapshot().pending).toEqual(pending);
        expect(() => restored.reserve({ ...pending, proposalId: 'another' })).toThrow(/already pending/i);
        expect(() => restored.updateSettings(settings)).toThrow(/unresolved/i);
    });
    it('persists settlement and recovery exactly once across reloads', () => {
        const storage = createStorage();
        const journal = new TradingJournal(storage, 'VRT123', 'USD', 2, settings);
        journal.reserve(pending);
        journal.confirm(123);
        expect(journal.settle(123, -100n, 1700000001000)).toBe(true);
        const restored = new TradingJournal(storage, 'VRT123', 'USD', 2, settings);
        expect(restored.recovery()).toEqual({ sessionProfit: -100n, cycleProfit: -100n, recoverySteps: 0 });
        expect(restored.settle(123, -100n, 1700000001000)).toBe(false);
        expect(restored.snapshot().history).toHaveLength(1);
        expect(restored.snapshot().history[0].settledPayout).toBe('0');
        expect(() => restored.updateSettings(settings)).toThrow(/recovery/i);
    });
    it('only clears a confirmed rejection for the same unresolved proposal', () => {
        const storage = createStorage();
        const journal = new TradingJournal(storage, 'VRT123', 'USD', 2, settings);
        journal.reserve(pending);
        expect(() => journal.rejectConfirmedPurchase('different')).toThrow();
        journal.rejectConfirmedPurchase('proposal-1');
        expect(journal.snapshot().pending).toBeNull();
    });
    it('never makes a pending buy visible in memory if persistence fails', () => {
        const storage = createStorage();
        const journal = new TradingJournal(storage, 'VRT123', 'USD', 2, settings);
        storage.setItem = () => { throw new Error('Storage unavailable'); };
        expect(() => journal.reserve(pending)).toThrow(/storage unavailable/i);
        expect(journal.snapshot().pending).toBeNull();
    });
    it('fails closed on a corrupt or mismatched saved state', () => {
        const storage = createStorage();
        const journal = new TradingJournal(storage, 'VRT123', 'USD', 2, settings);
        journal.reserve(pending);
        expect(() => new TradingJournal(storage, 'VRT123', 'EUR', 2, settings)).toThrow(/does not match/i);
        storage.values.set('free-bots:digit-dominance:v1:VRT123', '{bad json');
        expect(() => new TradingJournal(storage, 'VRT123', 'USD', 2, settings)).toThrow(/suspended/i);
    });
});

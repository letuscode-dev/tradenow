import { PendingTrade, TradingJournal } from './trading-journal';
import { parsePayoutRate } from './trading-risk';
import { getTradingStatistics } from './trading-statistics';

describe('trading statistics', () => {
    it('uses settled contracts and the global recovery journal', () => {
        const data = new Map<string, string>();
        const journal = new TradingJournal({ getItem: key => data.get(key) ?? null, setItem: (key, value) => { data.set(key, value); } }, 'VRT123', 'USD', 2,
            { initialStake: 100n, maxStake: 1500n, stopLoss: 2500n, takeProfit: 1000n, maxRecoverySteps: 2, payoutRate: parsePayoutRate('39') });
        const trade: PendingTrade = { phase: 'buying', proposalId: 'p1', symbol: '1HZ10V', contractType: 'DIGITUNDER', stake: '100', payout: '139', entryDigit: 1, entryPercentage: 12, dominantGroup: 'A', recoveryStep: 0, startedAt: 1700000000000 };
        journal.reserve(trade);
        expect(getTradingStatistics(journal, 8)).toMatchObject({ marketsScanned: 8, activeMarket: '1HZ10V', trades: 0, currentStake: 100n });
        journal.confirm(123);
        journal.settle(123, -100n, 1700000001000);
        expect(getTradingStatistics(journal, 8)).toMatchObject({ activeMarket: null, trades: 1, wins: 0, losses: 1, sessionProfit: -100n, unrecoveredLoss: 100n, nextStake: 357n });
    });
});

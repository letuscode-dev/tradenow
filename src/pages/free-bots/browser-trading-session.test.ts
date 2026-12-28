import { api_base } from '@/external/bot-skeleton';
import { authData$, connectionStatus$, isAuthorized$ } from '@/external/bot-skeleton/services/api/observables/connection-status-stream';
import { createBrowserTradingSession } from './browser-trading-session';
import { parsePayoutRate } from './trading-risk';
import { MarketView } from './use-market-scanner';

const mockSend = jest.fn();
jest.mock('@/external/bot-skeleton', () => ({ api_base: { api: { send: (...args: unknown[]) => mockSend(...args), connection: { readyState: 1 }, onMessage: () => ({ subscribe: () => ({ unsubscribe: jest.fn() }) }) }, account_info: { loginid: 'CR123' } } }));

describe('browser account isolation', () => {
    beforeEach(() => {
        window.localStorage.clear();
        mockSend.mockReset();
        (api_base.account_info as { loginid: string }).loginid = 'CR123';
        connectionStatus$.next('opened');
        isAuthorized$.next(true);
        Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: async (_name: string, _options: unknown, callback: (lock: object) => Promise<void>) => callback({}) } });
    });
    it('accepts a real account when the authenticated connection matches', async () => {
        authData$.next({ loginid: 'CR123', currency: 'USD', is_virtual: 0, account_list: [], balance: 0 } as never);
        mockSend.mockResolvedValue({ balance: { loginid: 'CR123', currency: 'USD' } });
        const session = createBrowserTradingSession({ accountId: 'CR123', currency: 'USD', precision: 2, appId: '1089', getBestMarket: () => null, getMarket: () => null, onState: jest.fn() });
        expect(await session.start({ initialStake: 100n, maxStake: 1500n, stopLoss: 2500n, takeProfit: 1000n, maxRecoverySteps: 2, payoutRate: parsePayoutRate('39') })).toBe(true);
        expect(mockSend).toHaveBeenCalledWith({ balance: 1 });
        expect(mockSend.mock.calls.some(([request]) => request.buy || request.proposal)).toBe(false);
        session.dispose();
    });
    it('uses the selected real account for a simulated qualifying purchase', async () => {
        authData$.next({ loginid: 'CR123', currency: 'USD', is_virtual: 0, account_list: [], balance: 0 } as never);
        const now = Date.now();
        const candidate: MarketView = { symbol: '1HZ50V', name: 'Volatility 50 (1s) Index', precision: 2,
            price: 100, size: 1000, connected: true, error: '', status: 'Analyzing', lastTickEpoch: Math.floor(now / 1000), lastTickReceivedAt: now,
            analysis: { counts: Array(10).fill(100), digit: 2, groupA: 4, groupB: 1, percentage: 12, signal: 'UNDER 7' } };
        mockSend.mockImplementation(async (request: Record<string, unknown>) => {
            if (request.balance) return { balance: { loginid: 'CR123', currency: 'USD' } };
            if (request.contracts_for) return { contracts_for: { available: [{ contract_type: 'DIGITUNDER', underlying_symbol: '1HZ50V', min_contract_duration: '1t', max_contract_duration: '10t', last_digit_range: [2, 7] }] } };
            if (request.proposal) return { proposal: { id: 'simulated-proposal', ask_price: 1, payout: 1.39 } };
            if (request.buy) return { buy: { contract_id: 123 } };
            if (request.proposal_open_contract) return { subscription: { id: 'simulated-contract' }, proposal_open_contract: { contract_id: 123, is_sold: 0 } };
            return {};
        });
        const session = createBrowserTradingSession({ accountId: 'CR123', currency: 'USD', precision: 2, appId: '1089', getBestMarket: () => candidate, getMarket: () => candidate, onState: jest.fn() });
        expect(await session.start({ initialStake: 100n, maxStake: 1500n, stopLoss: 2500n, takeProfit: 1000n, maxRecoverySteps: 2, payoutRate: parsePayoutRate('39') })).toBe(true);
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(mockSend.mock.calls.map(([request]) => request).find(request => request.proposal)).toMatchObject({ underlying_symbol: '1HZ50V', contract_type: 'DIGITUNDER' });
        expect(mockSend.mock.calls.filter(([request]) => request.buy)).toEqual([[{ buy: 'simulated-proposal', price: 1 }]]);
        session.dispose();
    });
    it('does not trust demo metadata if the authenticated connection belongs to another account', async () => {
        authData$.next({ loginid: 'VRT123', currency: 'USD', is_virtual: 1, account_list: [], balance: 0 } as never);
        const session = createBrowserTradingSession({ accountId: 'VRT123', currency: 'USD', precision: 2, appId: '1089', getBestMarket: () => null, getMarket: () => null, onState: jest.fn() });
        expect(await session.start({ initialStake: 100n, maxStake: 1500n, stopLoss: 2500n, takeProfit: 1000n, maxRecoverySteps: 2, payoutRate: parsePayoutRate('39') })).toBe(false);
        expect(mockSend).not.toHaveBeenCalled();
        session.dispose();
    });
    it('checks the account returned by the actual connection before allowing a session', async () => {
        authData$.next({ loginid: 'VRT123', currency: 'USD', is_virtual: 1, account_list: [], balance: 0 } as never);
        (api_base.account_info as { loginid: string }).loginid = 'VRT123';
        mockSend.mockResolvedValue({ balance: { loginid: 'CR999', currency: 'USD' } });
        const session = createBrowserTradingSession({ accountId: 'VRT123', currency: 'USD', precision: 2, appId: '1089', getBestMarket: () => null, getMarket: () => null, onState: jest.fn() });
        expect(await session.start({ initialStake: 100n, maxStake: 1500n, stopLoss: 2500n, takeProfit: 1000n, maxRecoverySteps: 2, payoutRate: parsePayoutRate('39') })).toBe(false);
        expect(mockSend).toHaveBeenCalledWith({ balance: 1 });
        expect(mockSend.mock.calls.some(([request]) => request.buy || request.proposal)).toBe(false);
        session.dispose();
    });
});

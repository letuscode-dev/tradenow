import { api_base } from '@/external/bot-skeleton';
import { authData$, connectionStatus$, isAuthorized$ } from '@/external/bot-skeleton/services/api/observables/connection-status-stream';
import { createBrowserTradingSession } from './browser-trading-session';
import { parsePayoutRate } from './trading-risk';

const mockSend = jest.fn();
jest.mock('@/external/bot-skeleton', () => ({ api_base: { api: { send: (...args: unknown[]) => mockSend(...args), connection: { readyState: 1 } }, account_info: { loginid: 'CR123' } } }));

describe('browser account isolation', () => {
    beforeEach(() => {
        window.localStorage.clear();
        mockSend.mockReset();
        (api_base.account_info as { loginid: string }).loginid = 'CR123';
        connectionStatus$.next('opened');
        isAuthorized$.next(true);
        Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: async (_name: string, _options: unknown, callback: (lock: object) => Promise<void>) => callback({}) } });
    });
    it('does not send requests for a real account', async () => {
        authData$.next({ loginid: 'CR123', currency: 'USD', is_virtual: 0, account_list: [], balance: 0 } as never);
        const session = createBrowserTradingSession({ accountId: 'CR123', currency: 'USD', precision: 2, appId: '1089', getBestMarket: () => null, getMarket: () => null, onState: jest.fn() });
        expect(await session.start({ initialStake: 100n, maxStake: 1500n, stopLoss: 2500n, takeProfit: 1000n, maxRecoverySteps: 2, payoutRate: parsePayoutRate('39') })).toBe(false);
        expect(mockSend).not.toHaveBeenCalled();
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

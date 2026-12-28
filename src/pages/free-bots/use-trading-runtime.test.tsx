import { act, renderHook } from '@testing-library/react';
import { defaults } from './trading-parameters';
import { useTradingRuntime } from './use-trading-runtime';

const mockAuth = { loginid: 'VRT123', currency: 'USD', is_virtual: 1 };
const mockSession = { start: jest.fn(async () => true), stop: jest.fn(), dispose: jest.fn(), reconnect: jest.fn(), onMarket: jest.fn(), hasPending: jest.fn(() => false), hasObligations: jest.fn(() => false), statistics: jest.fn(() => null) };
const mockCreate = jest.fn((options: unknown) => { void options; return mockSession; });
jest.mock('@/hooks/useApiBase', () => ({ useApiBase: () => ({ authData: mockAuth, isAuthorized: true, connectionStatus: 'opened' }) }));
jest.mock('@/external/bot-skeleton', () => ({ api_base: { api: {} } }));
jest.mock('./browser-trading-session', () => ({ createBrowserTradingSession: (options: unknown) => mockCreate(options) }));

const scanner = { getBestMarket: () => null, getMarket: () => null };

describe('trading runtime account selection', () => {
    beforeEach(() => {
        window.localStorage.clear();
        jest.clearAllMocks();
        mockAuth.loginid = 'VRT123'; mockAuth.currency = 'USD'; mockAuth.is_virtual = 1;
        process.env.NEXT_PUBLIC_DERIV_APP_ID = '1089';
        Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: jest.fn() } });
    });
    it('starts a session for the selected real account', async () => {
        mockAuth.loginid = 'CR123'; mockAuth.is_virtual = 0;
        const { result } = renderHook(() => useTradingRuntime(defaults, scanner));
        expect(result.current.canStart).toBe(true);
        await act(async () => { await result.current.start(); });
        expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ accountId: 'CR123', currency: 'USD', precision: 2 }));
        expect(mockSession.start).toHaveBeenCalledTimes(1);
    });
    it('uses the selected currency precision for parameters and the session', async () => {
        mockAuth.currency = 'BTC';
        const { result } = renderHook(() => useTradingRuntime(defaults, scanner));
        await act(async () => { await result.current.start(); });
        expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ currency: 'BTC', precision: 8 }));
        expect(mockSession.start).toHaveBeenCalledWith(expect.objectContaining({ initialStake: 100000000n }));
    });
    it('wires a demo session to start, signal and stop handlers', async () => {
        const { result, unmount } = renderHook(() => useTradingRuntime(defaults, scanner));
        expect(result.current.canStart).toBe(true);
        await act(async () => { await result.current.start(); });
        expect(mockCreate).toHaveBeenCalledTimes(1);
        expect(mockSession.start).toHaveBeenCalledTimes(1);
        act(() => { result.current.stop(); });
        expect(mockSession.stop).toHaveBeenCalledTimes(1);
        unmount();
        expect(mockSession.dispose).toHaveBeenCalled();
    });
    it('does not start a second session on repeated clicks while starting', async () => {
        let finish!: (started: boolean) => void;
        mockSession.start.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
        const { result } = renderHook(() => useTradingRuntime(defaults, scanner));
        let first!: Promise<void>;
        let second!: Promise<void>;
        act(() => { first = result.current.start(); second = result.current.start(); });
        expect(mockSession.start).toHaveBeenCalledTimes(1);
        await act(async () => { finish(true); await Promise.all([first, second]); });
        expect(result.current.intent).toBe(true);
        act(() => { result.current.stop(); });
        expect(result.current.intent).toBe(false);
    });
    it('does not start without an authenticated account', async () => {
        mockAuth.loginid = '';
        const { result } = renderHook(() => useTradingRuntime(defaults, scanner));
        expect(result.current.canStart).toBe(false);
        await act(async () => { await result.current.start(); });
        expect(mockCreate).not.toHaveBeenCalled();
    });
    it('disposes the old session when the selected account changes', async () => {
        const { result, rerender } = renderHook(() => useTradingRuntime(defaults, scanner));
        await act(async () => { await result.current.start(); });
        mockAuth.loginid = 'CR123'; mockAuth.is_virtual = 0;
        rerender();
        expect(mockSession.dispose).toHaveBeenCalledTimes(1);
        expect(result.current.intent).toBe(false);
    });
});

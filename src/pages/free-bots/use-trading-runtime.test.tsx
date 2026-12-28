import { act, renderHook } from '@testing-library/react';
import { defaults } from './trading-parameters';
import { useTradingRuntime } from './use-trading-runtime';

const mockAuth = { loginid: 'VRT123', currency: 'USD', is_virtual: 1 };
const mockSession = { start: jest.fn(async () => true), stop: jest.fn(), dispose: jest.fn(), reconnect: jest.fn(), onMarket: jest.fn(), hasPending: jest.fn(() => false), hasObligations: jest.fn(() => false), statistics: jest.fn(() => null) };
const mockCreate = jest.fn(() => mockSession);
jest.mock('@/hooks/useApiBase', () => ({ useApiBase: () => ({ authData: mockAuth, isAuthorized: true, connectionStatus: 'opened' }) }));
jest.mock('@/external/bot-skeleton', () => ({ api_base: { api: {} } }));
jest.mock('./browser-trading-session', () => ({ createBrowserTradingSession: () => mockCreate() }));

const scanner = { getBestMarket: () => null, getMarket: () => null };

describe('trading runtime safety gate', () => {
    beforeEach(() => {
        window.localStorage.clear();
        jest.clearAllMocks();
        mockAuth.loginid = 'VRT123'; mockAuth.currency = 'USD'; mockAuth.is_virtual = 1;
        process.env.NEXT_PUBLIC_DERIV_APP_ID = '1089';
        Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: jest.fn() } });
    });
    it('cannot construct a purchase session while demo verification is disabled', async () => {
        const { result } = renderHook(() => useTradingRuntime(defaults, scanner, false));
        expect(result.current.canStart).toBe(false);
        await act(async () => { await result.current.start(); });
        expect(mockCreate).not.toHaveBeenCalled();
        expect(result.current.notice).toMatch(/disabled.*demo/i);
    });
    it('keeps real accounts disabled even if the verification switch is on', async () => {
        mockAuth.loginid = 'CR123'; mockAuth.is_virtual = 0;
        const { result } = renderHook(() => useTradingRuntime(defaults, scanner, true));
        expect(result.current.canStart).toBe(false);
        await act(async () => { await result.current.start(); });
        expect(mockCreate).not.toHaveBeenCalled();
    });
    it('wires a verified demo session to start, signal and stop handlers', async () => {
        const { result, unmount } = renderHook(() => useTradingRuntime(defaults, scanner, true));
        expect(result.current.canStart).toBe(true);
        await act(async () => { await result.current.start(); });
        expect(mockCreate).toHaveBeenCalledTimes(1);
        expect(mockSession.start).toHaveBeenCalledTimes(1);
        act(() => { result.current.stop(); });
        expect(mockSession.stop).toHaveBeenCalledTimes(1);
        unmount();
        expect(mockSession.dispose).toHaveBeenCalled();
    });
});

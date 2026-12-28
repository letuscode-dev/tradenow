import { act, renderHook, waitFor } from '@testing-library/react';
import { useMarketScanner, VOLATILITY_1S_MARKETS } from './use-market-scanner';

const mockSend = jest.fn();
const mockUnsubscribe = jest.fn();
let mockMessage: (message: { data: unknown }) => void;
let mockStatus = 'opened';
jest.mock('@/external/bot-skeleton', () => ({ api_base: { api: { send: (...args: unknown[]) => mockSend(...args), onMessage: () => ({ subscribe: (handler: typeof mockMessage) => { mockMessage = handler; return { unsubscribe: mockUnsubscribe }; } }) }, pip_sizes: {} } }));
jest.mock('@/hooks/useApiBase', () => ({ useApiBase: () => ({ connectionStatus: mockStatus }) }));

const history = (id: string, price: number, epoch: number) => ({ subscription: { id }, pip_size: 2, history: { prices: Array(1000).fill(price), times: Array(1000).fill(epoch - 1) } });
const tick = (symbol: string, id: string, quote: number, epoch: number) => ({ data: { msg_type: 'tick', subscription: { id }, tick: { symbol, quote, epoch, pip_size: 2 } } });

describe('direct multi-market scanner', () => {
    beforeEach(() => { mockSend.mockReset(); mockUnsubscribe.mockReset(); mockStatus = 'opened'; });

    it('displays all eight symbols immediately without a connection', () => {
        mockStatus = 'closed';
        const { result } = renderHook(() => useMarketScanner(10));
        expect(result.current.markets.map(market => market.symbol)).toEqual(VOLATILITY_1S_MARKETS.map(market => market.symbol));
        expect(result.current.markets.every(market => market.status === 'Connecting')).toBe(true);
        expect(mockSend).not.toHaveBeenCalled();
    });

    it('subscribes to all eight markets concurrently and synchronizes independent histories and ticks', async () => {
        const resolvers: Record<string, (value: unknown) => void> = {};
        mockSend.mockImplementation(request => {
            if (request.active_symbols) throw new Error('Market discovery must not be called');
            if (request.ticks_history) return new Promise(resolve => { resolvers[request.ticks_history] = resolve; });
            return Promise.resolve({});
        });
        const { result, unmount } = renderHook(() => useMarketScanner(10));
        await waitFor(() => expect(Object.keys(resolvers)).toHaveLength(8));
        expect(mockSend.mock.calls.filter(([request]) => request.ticks_history).map(([request]) => request.ticks_history)).toEqual(VOLATILITY_1S_MARKETS.map(market => market.symbol));
        expect(mockSend).not.toHaveBeenCalledWith(expect.objectContaining({ active_symbols: expect.anything() }));
        expect(mockSend.mock.calls.filter(([request]) => request.ticks_history).every(([request]) => request.subscribe === 1 && request.count === 1000)).toBe(true);
        const epoch = Math.floor(Date.now() / 1000);
        act(() => { mockMessage(tick('1HZ10V', 'ten', 100.03, epoch)); });
        await act(async () => {
            resolvers['1HZ10V'](history('ten', 100.01, epoch));
            resolvers['1HZ25V'](history('twenty-five', 100.02, epoch));
        });
        act(() => {
            mockMessage(tick('1HZ10V', 'ten', 100.03, epoch));
            mockMessage(tick('1HZ25V', 'twenty-five', 100.04, epoch));
        });
        await waitFor(() => expect(result.current.markets.filter(market => market.connected)).toHaveLength(2));
        const first = result.current.markets.find(market => market.symbol === '1HZ10V')!;
        const second = result.current.markets.find(market => market.symbol === '1HZ25V')!;
        expect(first.size).toBe(1000);
        expect(first.analysis.counts[1]).toBe(999);
        expect(first.analysis.counts[3]).toBe(1);
        expect(second.analysis.counts[2]).toBe(999);
        expect(second.analysis.counts[4]).toBe(1);
        expect(mockSend).not.toHaveBeenCalledWith(expect.objectContaining({ buy: expect.anything() }));
        unmount();
        expect(mockUnsubscribe).toHaveBeenCalledTimes(1);
        expect(mockSend).toHaveBeenCalledWith({ forget: 'ten' });
        expect(mockSend).toHaveBeenCalledWith({ forget: 'twenty-five' });
    });

    it('retries one failed subscription while the other seven keep working', async () => {
        const epoch = Math.floor(Date.now() / 1000);
        let attempts = 0;
        mockSend.mockImplementation(request => {
            if (request.ticks_history === '1HZ10V' && ++attempts === 1) return Promise.reject({ error: { code: 'RateLimit', message: 'Temporary error' } });
            if (request.ticks_history) return Promise.resolve(history(request.ticks_history, 100.01, epoch));
            return Promise.resolve({});
        });
        const { result, unmount } = renderHook(() => useMarketScanner(10));
        await waitFor(() => expect(result.current.markets.find(market => market.symbol === '1HZ10V')?.status).toBe('Unavailable'));
        expect(result.current.markets.find(market => market.symbol === '1HZ10V')?.error).toBe('RateLimit: Temporary error');
        act(() => VOLATILITY_1S_MARKETS.slice(1).forEach(market => mockMessage(tick(market.symbol, market.symbol, 100.02, epoch))));
        await waitFor(() => expect(result.current.markets.filter(market => market.connected)).toHaveLength(7));
        await waitFor(() => expect(attempts).toBe(2), { timeout: 3000 });
        act(() => { mockMessage(tick('1HZ10V', '1HZ10V', 100.03, epoch)); });
        await waitFor(() => expect(result.current.markets.filter(market => market.connected)).toHaveLength(8));
        expect(mockSend.mock.calls.filter(([request]) => request.ticks_history && request.ticks_history !== '1HZ10V')).toHaveLength(7);
        unmount();
    });

    it('selects directly from current ticks without waiting for a display update', async () => {
        const epoch = Math.floor(Date.now() / 1000);
        const prices = (counts: number[]) => counts.flatMap((count, digit) => Array(count).fill(100 + digit / 100));
        const onSignal = jest.fn();
        mockSend.mockImplementation(request => {
            if (request.ticks_history) {
                const result = history(request.ticks_history, 100, epoch);
                if (request.ticks_history === '1HZ10V') result.history.prices = prices([120, 120, 110, 90, 90, 110, 100, 90, 90, 80]);
                if (request.ticks_history === '1HZ25V') result.history.prices = prices([130, 130, 110, 105, 70, 95, 95, 90, 90, 85]);
                return Promise.resolve(result);
            }
            return Promise.resolve({});
        });
        const { result, rerender, unmount } = renderHook(({ threshold }) => useMarketScanner(threshold, onSignal), { initialProps: { threshold: 10 } });
        await waitFor(() => expect(result.current.markets.find(market => market.symbol === '1HZ25V')?.status).toBe('Connected'));
        let best: string | undefined;
        act(() => {
            mockMessage(tick('1HZ10V', '1HZ10V', 100, epoch));
            mockMessage(tick('1HZ25V', '1HZ25V', 100, epoch));
            best = result.current.getBestMarket()?.symbol;
        });
        expect(best).toBe('1HZ25V');
        expect(onSignal.mock.calls.map(([market]) => market.symbol)).toEqual(['1HZ10V', '1HZ25V']);
        rerender({ threshold: 15 });
        expect(result.current.getBestMarket()).toBeNull();
        unmount();
    });

    it('forgets a subscription ID returned inside an API error before retrying', async () => {
        let attempts = 0;
        mockSend.mockImplementation(request => {
            if (request.ticks_history === '1HZ10V' && ++attempts === 1) return Promise.reject({ error: { code: 'RateLimit', message: 'Slow down', subscription: { id: 'failed-stream' } } });
            if (request.ticks_history) return Promise.resolve(history(request.ticks_history, 100.01, Math.floor(Date.now() / 1000)));
            return Promise.resolve({});
        });
        const { result, unmount } = renderHook(() => useMarketScanner(10));
        await waitFor(() => expect(mockSend).toHaveBeenCalledWith({ forget: 'failed-stream' }));
        await waitFor(() => expect(result.current.markets.find(market => market.symbol === '1HZ10V')?.error).toBe('RateLimit: Slow down'));
        await waitFor(() => expect(attempts).toBe(2), { timeout: 3000 });
        unmount();
    });

    it('does not associate a history response with the wrong market', async () => {
        const epoch = Math.floor(Date.now() / 1000);
        mockSend.mockImplementation(request => {
            if (request.ticks_history === '1HZ10V') return Promise.resolve({ ...history('wrong-response', 100.01, epoch), echo_req: { ticks_history: '1HZ25V' } });
            if (request.ticks_history) return Promise.resolve(history(request.ticks_history, 100.01, epoch));
            return Promise.resolve({});
        });
        const { result, unmount } = renderHook(() => useMarketScanner(10));
        await waitFor(() => expect(mockSend).toHaveBeenCalledWith({ forget: 'wrong-response' }));
        await waitFor(() => expect(result.current.markets.find(market => market.symbol === '1HZ10V')?.error).toBe('Received history for a different market'));
        expect(result.current.markets.find(market => market.symbol === '1HZ10V')?.size).toBe(0);
        unmount();
    });

    it('forgets late subscriptions after disconnect and requests fresh histories on reconnect', async () => {
        const resolvers: Record<string, ((value: unknown) => void)[]> = {};
        mockSend.mockImplementation(request => {
            if (request.ticks_history) return new Promise(resolve => { (resolvers[request.ticks_history] ||= []).push(resolve); });
            return Promise.resolve({});
        });
        const { result, rerender, unmount } = renderHook(() => useMarketScanner(10));
        await waitFor(() => expect(resolvers['1HZ10V']).toHaveLength(1));
        mockStatus = 'closed';
        rerender();
        expect(result.current.markets.every(market => market.status === 'Reconnecting')).toBe(true);
        await act(async () => { resolvers['1HZ10V'][0](history('old', 100.01, 100)); });
        expect(mockSend).toHaveBeenCalledWith({ forget: 'old' });
        mockStatus = 'opened';
        rerender();
        await waitFor(() => expect(resolvers['1HZ10V']).toHaveLength(2));
        await act(async () => { resolvers['1HZ10V'][1](history('new', 100.01, 100)); });
        unmount();
        expect(mockSend).toHaveBeenCalledWith({ forget: 'new' });
    });

    it('waits for an old stream to be forgotten before retrying after a precision change', async () => {
        const epoch = Math.floor(Date.now() / 1000);
        let historyCalls = 0;
        let forgetCalls = 0;
        mockSend.mockImplementation(request => {
            if (request.ticks_history === '1HZ10V') {
                historyCalls += 1;
                return Promise.resolve(history(historyCalls === 1 ? 'old' : 'new', 100.01, epoch));
            }
            if (request.ticks_history) return Promise.resolve(history(request.ticks_history, 100.01, epoch));
            if (request.forget === 'old' && ++forgetCalls === 1) return Promise.resolve({ error: { message: 'Temporary error' } });
            return Promise.resolve({});
        });
        const { result, unmount } = renderHook(() => useMarketScanner(10));
        await waitFor(() => expect(result.current.markets.find(market => market.symbol === '1HZ10V')?.status).toBe('Connected'));
        act(() => mockMessage({ data: { msg_type: 'tick', subscription: { id: 'old' }, tick: { symbol: '1HZ10V', quote: 100.003, epoch, pip_size: 3 } } }));
        await waitFor(() => expect(forgetCalls).toBe(1));
        expect(historyCalls).toBe(1);
        await waitFor(() => expect(historyCalls).toBe(2), { timeout: 5000 });
        expect(forgetCalls).toBe(2);
        unmount();
    });
});

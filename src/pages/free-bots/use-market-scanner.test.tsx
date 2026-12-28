import { act, renderHook, waitFor } from '@testing-library/react';
import { useMarketScanner } from './use-market-scanner';

const mockSend = jest.fn();
const mockUnsubscribe = jest.fn();
let mockMessage: (message: { data: unknown }) => void;
let mockStatus = 'opened';
jest.mock('@/external/bot-skeleton', () => ({ api_base: { api: { send: (...args: unknown[]) => mockSend(...args), onMessage: () => ({ subscribe: (handler: typeof mockMessage) => { mockMessage = handler; return { unsubscribe: mockUnsubscribe }; } }) }, pip_sizes: {} } }));
jest.mock('@/hooks/useApiBase', () => ({ useApiBase: () => ({ connectionStatus: mockStatus }) }));

describe('multi-market scanner', () => {
    beforeEach(() => { mockSend.mockReset(); mockUnsubscribe.mockReset(); mockStatus = 'opened'; });
    it('starts all market subscriptions before waiting for history and keeps histories separate', async () => {
        const resolvers: Record<string, (value: unknown) => void> = {};
        mockSend.mockImplementation(request => {
            if (request.active_symbols) return Promise.resolve({ active_symbols: [
                { symbol: '1HZ10V', display_name: 'Volatility 10 (1s) Index', pip: 0.01 },
                { symbol: '1HZ25V', display_name: 'Volatility 25 (1s) Index', pip: 0.01 },
                { symbol: 'R_100', display_name: 'Volatility 100 Index', pip: 0.01 },
            ] });
            if (request.ticks_history) return new Promise(resolve => { resolvers[request.ticks_history] = resolve; });
            return Promise.resolve({});
        });
        const { result, unmount } = renderHook(() => useMarketScanner(10));
        await waitFor(() => expect(Object.keys(resolvers)).toHaveLength(2));
        const epoch = Math.floor(Date.now() / 1000);
        await act(async () => {
            resolvers['1HZ10V']({ subscription: { id: 'ten' }, history: { prices: Array(1000).fill(100.01), times: Array(1000).fill(epoch - 1) } });
            resolvers['1HZ25V']({ subscription: { id: 'twenty-five' }, history: { prices: Array(1000).fill(100.02), times: Array(1000).fill(epoch - 1) } });
        });
        act(() => {
            mockMessage({ data: { msg_type: 'tick', subscription: { id: 'ten' }, tick: { symbol: '1HZ10V', quote: 100.03, epoch, pip_size: 2 } } });
            mockMessage({ data: { msg_type: 'tick', subscription: { id: 'ten' }, tick: { symbol: '1HZ10V', quote: 100.03, epoch, pip_size: 2 } } });
            mockMessage({ data: { msg_type: 'tick', subscription: { id: 'twenty-five' }, tick: { symbol: '1HZ25V', quote: 100.04, epoch, pip_size: 2 } } });
        });
        await waitFor(() => expect(result.current.markets.filter(m => m.connected)).toHaveLength(2));
        expect(result.current.markets[0].analysis.counts[1]).toBe(999);
        expect(result.current.markets[0].analysis.counts[3]).toBe(1);
        expect(result.current.markets[1].analysis.counts[2]).toBe(999);
        expect(result.current.markets[1].analysis.counts[4]).toBe(1);
        unmount();
        expect(mockUnsubscribe).toHaveBeenCalledTimes(1);
        expect(mockSend).toHaveBeenCalledWith({ forget: 'ten' });
        expect(mockSend).toHaveBeenCalledWith({ forget: 'twenty-five' });
    });
    it('forgets a late subscription after disconnect and requests fresh history on reconnect', async () => {
        const resolvers: ((value: unknown) => void)[] = [];
        mockSend.mockImplementation(request => {
            if (request.active_symbols) return Promise.resolve({ active_symbols: [{ symbol: '1HZ10V', display_name: 'Volatility 10 (1s) Index', pip: 0.01 }] });
            if (request.ticks_history) return new Promise(resolve => { resolvers.push(resolve); });
            return Promise.resolve({});
        });
        const { rerender, unmount } = renderHook(() => useMarketScanner(10));
        await waitFor(() => expect(resolvers).toHaveLength(1));
        mockStatus = 'closed';
        rerender();
        await act(async () => { resolvers[0]({ subscription: { id: 'old' }, history: { prices: [], times: [] } }); });
        expect(mockSend).toHaveBeenCalledWith({ forget: 'old' });
        mockStatus = 'opened';
        rerender();
        await waitFor(() => expect(resolvers).toHaveLength(2));
        await act(async () => { resolvers[1]({ subscription: { id: 'new' }, history: { prices: [], times: [] } }); });
        unmount();
        expect(mockSend).toHaveBeenCalledWith({ forget: 'new' });
    });
});

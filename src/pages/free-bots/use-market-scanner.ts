import { useEffect, useRef, useState } from 'react';
import { api_base } from '@/external/bot-skeleton';
import { CONNECTION_STATUS } from '@/external/bot-skeleton/services/api/observables/connection-status-stream';
import { useApiBase } from '@/hooks/useApiBase';
import { analyzeDigits, HISTORY_SIZE, lastDigit, rollDigits } from './digit-analysis';

export const VOLATILITY_1S_MARKETS = [
    { symbol: '1HZ10V', name: 'Volatility 10 (1s) Index' },
    { symbol: '1HZ15V', name: 'Volatility 15 (1s) Index' },
    { symbol: '1HZ25V', name: 'Volatility 25 (1s) Index' },
    { symbol: '1HZ30V', name: 'Volatility 30 (1s) Index' },
    { symbol: '1HZ50V', name: 'Volatility 50 (1s) Index' },
    { symbol: '1HZ75V', name: 'Volatility 75 (1s) Index' },
    { symbol: '1HZ90V', name: 'Volatility 90 (1s) Index' },
    { symbol: '1HZ100V', name: 'Volatility 100 (1s) Index' },
];

type MarketStatus = 'Connecting' | 'Loading History' | 'Connected' | 'Analyzing' | 'Waiting' | 'Reconnecting' | 'Unavailable';
type Tick = { symbol: string; quote: number; epoch: number; pip_size?: number };
type Response = { error?: { message: string }; history?: { prices: number[]; times: number[] }; pip_size?: number; subscription?: { id: string }; tick?: Tick; msg_type?: string };
type Api = { send: (request: Record<string, unknown>) => Promise<Response>; onMessage: () => { subscribe: (handler: (message: { data: Response }) => void) => { unsubscribe: () => void } } };
type InternalMarket = { symbol: string; name: string; precision: number | null; digits: number[]; price: number | null; lastEpoch: number; updated: number; id: string; error: string; status: MarketStatus; buffer: { tick: Tick; id: string }[]; bufferOverflow: boolean; retryCount: number; retryTimer?: ReturnType<typeof setTimeout>; busy: boolean; started: number };
export type MarketView = { symbol: string; name: string; precision: number | null; price: number | null; size: number; connected: boolean; error: string; status: MarketStatus; analysis: ReturnType<typeof analyzeDigits> };

const emptyMarkets = (status: MarketStatus): MarketView[] => VOLATILITY_1S_MARKETS.map(market => ({
    ...market, precision: null, price: null, size: 0, connected: false, error: '', status,
    analysis: analyzeDigits([], 10),
}));

export function useMarketScanner(threshold: number) {
    const { connectionStatus } = useApiBase();
    const [markets, setMarkets] = useState<MarketView[]>(() => emptyMarkets('Connecting'));
    const [loading, setLoading] = useState(true);
    const thresholdRef = useRef(threshold);
    const hadConnection = useRef(false);
    thresholdRef.current = threshold;

    useEffect(() => {
        if (connectionStatus !== CONNECTION_STATUS.OPENED || !api_base.api) {
            setMarkets(emptyMarkets(hadConnection.current ? 'Reconnecting' : 'Connecting'));
            setLoading(true);
            return undefined;
        }
        hadConnection.current = true;
        setLoading(false);
        const api = api_base.api as unknown as Api;
        const state = new Map<string, InternalMarket>(VOLATILITY_1S_MARKETS.map(market => [market.symbol, {
            ...market, precision: null, digits: [], price: null, lastEpoch: 0, updated: 0, id: '',
            error: '', status: 'Connecting', buffer: [], bufferOverflow: false, retryCount: 0, busy: false, started: 0,
        }]));
        let cancelled = false;
        let pendingRender: ReturnType<typeof setTimeout> | undefined;

        const render = () => {
            if (cancelled) return;
            setMarkets([...state.values()].map(item => {
                const connected = !!item.id && !!item.updated && Date.now() - item.updated < 10000 && !item.error;
                let status = item.status;
                if (connected) status = item.digits.length === HISTORY_SIZE ? 'Analyzing' : 'Waiting';
                else if (item.id && item.updated && !item.error) status = 'Reconnecting';
                return { symbol: item.symbol, name: item.name, precision: item.precision, price: item.price,
                    size: item.digits.length, connected, error: item.error, status,
                    analysis: analyzeDigits(item.digits, thresholdRef.current) };
            }));
        };
        const scheduleRender = () => {
            if (!pendingRender) pendingRender = setTimeout(() => { pendingRender = undefined; render(); }, 150);
        };
        const forget = async (id: string) => {
            const response = await api.send({ forget: id });
            if (response.error) throw new Error(response.error.message);
        };
        const scheduleRetry = (item: InternalMarket, message: string) => {
            if (cancelled) return;
            item.error = message;
            item.status = 'Unavailable';
            item.busy = false;
            item.retryCount += 1;
            const delay = Math.min(30000, 1000 * 2 ** Math.min(item.retryCount - 1, 5));
            item.retryTimer = setTimeout(() => { item.retryTimer = undefined; void start(item); }, delay);
            scheduleRender();
        };
        const applyTick = (item: InternalMarket, tick: Tick) => {
            if (!Number.isFinite(tick.epoch) || tick.epoch <= item.lastEpoch || item.precision === null) return;
            if (Number.isInteger(tick.pip_size) && tick.pip_size !== item.precision) {
                void restart(item, 'Market precision changed');
                return;
            }
            const digit = lastDigit(tick.quote, item.precision);
            if (digit === null) return;
            item.digits = rollDigits(item.digits, digit);
            item.price = tick.quote;
            item.lastEpoch = tick.epoch;
            item.updated = Math.abs(Date.now() / 1000 - tick.epoch) < 30 ? Date.now() : 0;
        };
        const subscription = api.onMessage().subscribe(({ data }) => {
            if (cancelled || data.msg_type !== 'tick' || !data.tick || !data.subscription?.id) return;
            const item = state.get(data.tick.symbol);
            if (!item || !item.busy) return;
            if (!item.id) {
                if (item.buffer.length >= HISTORY_SIZE) item.bufferOverflow = true;
                item.buffer = [...item.buffer.slice(-(HISTORY_SIZE - 1)), { tick: data.tick, id: data.subscription.id }];
            } else if (item.id === data.subscription.id) applyTick(item, data.tick);
            scheduleRender();
        });
        // Forget the old stream before retrying; otherwise two subscriptions could coexist.
        const restart = async (item: InternalMarket, reason: string) => {
            if (!item.id || item.status === 'Reconnecting') return;
            const id = item.id;
            item.status = 'Reconnecting';
            item.updated = 0;
            item.error = reason;
            scheduleRender();
            try {
                await forget(id);
                if (cancelled) return;
                item.id = '';
                item.busy = false;
                scheduleRetry(item, reason);
            } catch {
                if (cancelled) return;
                // Retry the unsubscribe, but never open a second stream while the old ID is unresolved.
                item.status = 'Unavailable';
                item.error = 'Unable to close the previous subscription; retrying.';
                item.retryCount += 1;
                const delay = Math.min(30000, 1000 * 2 ** Math.min(item.retryCount - 1, 5));
                item.retryTimer = setTimeout(() => { item.retryTimer = undefined; void restart(item, reason); }, delay);
                scheduleRender();
            }
        };
        const start = async (item: InternalMarket) => {
            if (cancelled || item.busy || item.id) return;
            item.busy = true;
            item.buffer = [];
            item.bufferOverflow = false;
            item.error = '';
            item.status = 'Loading History';
            item.started = Date.now();
            scheduleRender();
            let id = '';
            try {
                // A subscribed history request provides one snapshot followed by its live stream.
                const response = await api.send({ ticks_history: item.symbol, adjust_start_time: 1, end: 'latest', count: HISTORY_SIZE, style: 'ticks', subscribe: 1 });
                id = response.subscription?.id || '';
                if (cancelled) { if (id) void forget(id).catch(() => undefined); return; }
                if (response.error || !id || !response.history) throw new Error(response.error?.message || 'Tick history unavailable');
                const { prices, times } = response.history;
                if (!Array.isArray(prices) || !Array.isArray(times) || !prices.length || prices.length !== times.length || !times.every((time, index) => Number.isFinite(time) && (!index || time >= times[index - 1]))) throw new Error('Invalid tick history');
                if (item.bufferOverflow) throw new Error('Tick buffer overflow; refreshing history');
                const precision = response.pip_size ?? item.buffer.find(event => event.id === id)?.tick.pip_size ?? (api_base.pip_sizes as Record<string, number>)[item.symbol];
                if (!Number.isInteger(precision) || precision < 0 || precision > 20) throw new Error('Market precision unavailable');
                item.precision = precision;
                const digits = prices.slice(-HISTORY_SIZE).map(price => lastDigit(price, precision));
                if (digits.some(digit => digit === null)) throw new Error('Invalid tick price');
                item.digits = digits as number[];
                item.price = prices[prices.length - 1];
                item.lastEpoch = times[times.length - 1];
                item.id = id;
                item.status = 'Connected';
                item.retryCount = 0;
                item.buffer.filter(event => event.id === id).forEach(event => applyTick(item, event.tick));
                item.buffer = [];
                scheduleRender();
            } catch (cause) {
                if (cancelled) return;
                const message = cause instanceof Error ? cause.message : 'Could not subscribe to market';
                if (id) {
                    item.id = id;
                    await restart(item, message);
                } else scheduleRetry(item, message);
            }
        };
        render();
        state.forEach(item => { void start(item); });
        const clock = setInterval(() => {
            state.forEach(item => {
                if (item.id && item.status !== 'Reconnecting' && item.status !== 'Unavailable' && Date.now() - (item.updated || item.started) > 15000) {
                    void restart(item, 'Live ticks stopped');
                }
            });
            render();
        }, 1000);
        return () => {
            cancelled = true;
            subscription.unsubscribe();
            clearInterval(clock);
            if (pendingRender) clearTimeout(pendingRender);
            state.forEach(item => {
                if (item.retryTimer) clearTimeout(item.retryTimer);
                if (item.id) void forget(item.id).catch(() => undefined);
            });
        };
    }, [connectionStatus]);
    return { markets, error: '', loading };
}

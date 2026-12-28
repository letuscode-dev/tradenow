import { useEffect, useRef, useState } from 'react';
import { api_base } from '@/external/bot-skeleton';
import { CONNECTION_STATUS } from '@/external/bot-skeleton/services/api/observables/connection-status-stream';
import { useApiBase } from '@/hooks/useApiBase';
import { analyzeDigits, HISTORY_SIZE, lastDigit, precisionFromPip, rollDigits } from './digit-analysis';

type Market = { symbol: string; display_name: string; pip?: number; is_trading_suspended?: number };
type Tick = { symbol: string; quote: number; epoch: number; pip_size?: number };
type Response = { error?: { message: string }; active_symbols?: Market[]; history?: { prices: number[]; times: number[] }; subscription?: { id: string }; tick?: Tick; msg_type?: string };
type Api = { send: (request: Record<string, unknown>) => Promise<Response>; onMessage: () => { subscribe: (handler: (message: { data: Response }) => void) => { unsubscribe: () => void } } };
type InternalMarket = { market: Market; precision: number | null; digits: number[]; price: number | null; lastEpoch: number; updated: number; id: string; error: string; buffer: { tick: Tick; id: string }[] };
export type MarketView = { symbol: string; name: string; precision: number | null; price: number | null; size: number; connected: boolean; error: string; analysis: ReturnType<typeof analyzeDigits> };

export function isVolatilityOneSecond(market: Market): boolean {
    return /^1HZ\d+V$/i.test(market.symbol) || /^volatility\s+\d+\s*\(1s\)\s+index$/i.test(market.display_name);
}

export function useMarketScanner(threshold: number) {
    const { connectionStatus } = useApiBase();
    const [markets, setMarkets] = useState<MarketView[]>([]);
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(true);
    const thresholdRef = useRef(threshold);
    thresholdRef.current = threshold;

    useEffect(() => {
        setMarkets([]);
        setError('');
        if (connectionStatus !== CONNECTION_STATUS.OPENED || !api_base.api) {
            setLoading(true);
            return undefined;
        }
        const api = api_base.api as unknown as Api;
        const forget = (id: string) => { void api.send({ forget: id }).catch(() => undefined); };
        const state = new Map<string, InternalMarket>();
        let cancelled = false;
        let pendingRender: ReturnType<typeof setTimeout> | undefined;
        const render = () => {
            if (cancelled) return;
            setMarkets([...state.values()].map(item => ({
                symbol: item.market.symbol, name: item.market.display_name, precision: item.precision,
                price: item.price, size: item.digits.length, connected: !!item.id && Date.now() - item.updated < 10000,
                error: item.error, analysis: analyzeDigits(item.digits, thresholdRef.current),
            })));
        };
        const scheduleRender = () => {
            if (!pendingRender) pendingRender = setTimeout(() => { pendingRender = undefined; render(); }, 150);
        };
        const applyTick = (item: InternalMarket, tick: Tick) => {
            if (!Number.isFinite(tick.epoch) || tick.epoch <= item.lastEpoch) return;
            if (Number.isInteger(tick.pip_size) && tick.pip_size !== item.precision) {
                // A precision change invalidates the existing history; wait for a fresh snapshot.
                item.error = 'Market precision changed; reconnect to reload history.';
                item.digits = [];
                return;
            }
            if (item.precision === null) return;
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
            if (!item) return;
            if (!item.id) item.buffer = [...item.buffer.slice(-1000), { tick: data.tick, id: data.subscription.id }];
            else if (item.id === data.subscription.id) applyTick(item, data.tick);
            scheduleRender();
        });
        const load = async () => {
            try {
                const response = await api.send({ active_symbols: 'brief' });
                if (cancelled) return;
                if (response.error) throw new Error(response.error.message);
                const available = (response.active_symbols || []).filter(market => isVolatilityOneSecond(market) && !market.is_trading_suspended);
                available.sort((a, b) => a.display_name.localeCompare(b.display_name, undefined, { numeric: true }));
                available.forEach(market => state.set(market.symbol, { market, precision: precisionFromPip(Number(market.pip)), digits: [], price: null, lastEpoch: 0, updated: 0, id: '', error: '', buffer: [] }));
                render();
                if (!available.length) setError('No available Volatility (1s) markets were returned.');
                setLoading(false);
                await Promise.all(available.map(async market => {
                    const item = state.get(market.symbol)!;
                    try {
                        const history = await api.send({ ticks_history: market.symbol, end: 'latest', count: HISTORY_SIZE, style: 'ticks', subscribe: 1 });
                        const id = history.subscription?.id;
                        if (cancelled) { if (id) forget(id); return; }
                        if (history.error || !id || !history.history) throw new Error(history.error?.message || 'Tick history unavailable');
                        item.id = id;
                        if (item.precision === null) {
                            const precision = item.buffer.find(event => event.id === id)?.tick.pip_size ?? (api_base.pip_sizes as Record<string, number>)[market.symbol];
                            if (Number.isInteger(precision)) item.precision = precision;
                        }
                        if (item.precision === null) throw new Error('Market precision unavailable');
                        const prices = history.history.prices.slice(-HISTORY_SIZE);
                        item.digits = prices.map(price => lastDigit(price, item.precision!)).filter((digit): digit is number => digit !== null);
                        item.price = prices.length ? prices[prices.length - 1] : null;
                        item.lastEpoch = history.history.times[history.history.times.length - 1] || 0;
                        item.buffer.filter(event => event.id === id).forEach(event => applyTick(item, event.tick));
                        item.buffer = [];
                        scheduleRender();
                    } catch (cause) {
                        item.error = cause instanceof Error ? cause.message : 'Could not subscribe to market';
                        scheduleRender();
                    }
                }));
            } catch (cause) {
                if (!cancelled) { setError(cause instanceof Error ? cause.message : 'Unable to discover markets'); setLoading(false); }
            }
        };
        void load();
        const clock = setInterval(render, 1000);
        return () => {
            cancelled = true;
            subscription.unsubscribe();
            clearInterval(clock);
            if (pendingRender) clearTimeout(pendingRender);
            state.forEach(item => { if (item.id) forget(item.id); });
        };
    }, [connectionStatus]);
    return { markets, error, loading };
}

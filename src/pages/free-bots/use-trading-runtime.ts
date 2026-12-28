import { useCallback, useEffect, useRef, useState } from 'react';
import { api_base } from '@/external/bot-skeleton';
import { CONNECTION_STATUS } from '@/external/bot-skeleton/services/api/observables/connection-status-stream';
import { useApiBase } from '@/hooks/useApiBase';
import { createBrowserTradingSession } from './browser-trading-session';
import { ControllerState, TradeApi } from './trade-controller';
import { Parameters, parseTradingParameters } from './trading-parameters';
import { TradingSession } from './trading-session';
import { MarketView } from './use-market-scanner';

type ScannerAccess = { getBestMarket: () => MarketView | null; getMarket: (symbol: string) => MarketView | null };

/** Production passes false until an authenticated demo has verified the complete flow. */
export function useTradingRuntime(parameters: Parameters, scanner: ScannerAccess, executionVerified: boolean) {
    const { authData, isAuthorized, connectionStatus } = useApiBase();
    const session = useRef<TradingSession | null>(null);
    const sessionAccount = useRef('');
    const [state, setState] = useState<ControllerState>({ status: 'stopped', reason: '' });
    const [intent, setIntent] = useState(false);
    const [obligations, setObligations] = useState(false);
    const [statistics, setStatistics] = useState<ReturnType<TradingSession['statistics']>>(null);
    const accountId = authData?.loginid || '';
    const currency = authData?.currency || '';
    const appId = process.env.NEXT_PUBLIC_DERIV_APP_ID || '';
    // Only USD is enabled in the verification adapter until other currency precisions are confirmed.
    const demoReady = /^VRT/i.test(accountId) && authData?.is_virtual === 1 && currency === 'USD' && isAuthorized &&
        connectionStatus === CONNECTION_STATUS.OPENED && !!appId && typeof navigator !== 'undefined' && !!navigator.locks;
    let inputError = '';
    try { parseTradingParameters(parameters, 2); } catch (cause) { inputError = cause instanceof Error ? cause.message : 'Invalid trading parameters.'; }

    const refreshObligations = useCallback(() => {
        try {
            if (session.current?.hasObligations()) { setObligations(true); return; }
            if (!accountId) { setObligations(false); return; }
            const raw = window.localStorage.getItem(`free-bots:digit-dominance:v1:${accountId}`);
            if (!raw) { setObligations(false); return; }
            const saved = JSON.parse(raw) as { pending?: unknown; cycleProfit?: string; recoverySteps?: number };
            setObligations(!saved || !('pending' in saved) || !!saved.pending || saved.cycleProfit !== '0' || saved.recoverySteps !== 0);
        } catch { setObligations(true); }
    }, [accountId]);

    useEffect(() => { refreshObligations(); }, [refreshObligations, state]);
    useEffect(() => () => { session.current?.dispose(); session.current = null; }, []);
    useEffect(() => {
        if (accountId && sessionAccount.current && accountId !== sessionAccount.current) {
            session.current?.dispose();
            session.current = null;
            sessionAccount.current = '';
            setIntent(false);
            setStatistics(null);
            setState({ status: 'stopped', reason: 'Account changed. Any pending contract remains saved for reconciliation.' });
        }
    }, [accountId]);
    useEffect(() => {
        if (connectionStatus === CONNECTION_STATUS.OPENED && isAuthorized && session.current && accountId === sessionAccount.current && api_base.api) {
            void session.current.reconnect(api_base.api as unknown as TradeApi);
        }
    }, [connectionStatus, isAuthorized, accountId, currency]);

    const onMarket = useCallback((market: MarketView) => { session.current?.onMarket(market); }, []);
    const start = useCallback(async () => {
        if (!executionVerified || !demoReady || inputError || intent) return;
        try {
            const settings = parseTradingParameters(parameters, 2);
            if (!session.current) {
                session.current = createBrowserTradingSession({ accountId, currency, precision: 2, appId,
                    getBestMarket: scanner.getBestMarket, getMarket: scanner.getMarket,
                    onState: next => {
                        setState(next);
                        setStatistics(session.current?.statistics(8) ?? null);
                        if (next.status === 'error' || (next.status === 'stopped' && !!next.reason)) setIntent(false);
                    } });
                sessionAccount.current = accountId;
            }
            setIntent(true);
            const started = await session.current.start(settings);
            if (!started && !session.current?.hasPending()) setIntent(false);
            refreshObligations();
        } catch (cause) {
            setIntent(false);
            setState({ status: 'error', reason: cause instanceof Error ? cause.message : 'Unable to initialize trading.' });
        }
    }, [executionVerified, demoReady, inputError, intent, parameters, accountId, currency, appId, scanner.getBestMarket, scanner.getMarket, refreshObligations]);

    const stop = useCallback(() => { setIntent(false); session.current?.stop(); refreshObligations(); }, [refreshObligations]);
    const canStart = executionVerified && demoReady && !inputError && !session.current?.hasPending();
    const notice = !executionVerified ? 'Trading remains disabled until the execution flow is verified with an authenticated demo account.' :
        !demoReady ? 'Connect a USD demo account with browser lock support to use this bot.' : inputError || state.reason;
    return { state, intent, obligations, canStart, canReset: !intent && !obligations, notice, onMarket, start, stop, statistics };
}

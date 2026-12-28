import { useCallback, useEffect, useRef, useState } from 'react';
import { getDecimalPlaces } from '@/components/shared/utils/currency/currency';
import { api_base } from '@/external/bot-skeleton';
import { CONNECTION_STATUS } from '@/external/bot-skeleton/services/api/observables/connection-status-stream';
import { useApiBase } from '@/hooks/useApiBase';
import { createBrowserTradingSession } from './browser-trading-session';
import { ControllerState, TradeApi } from './trade-controller';
import { Parameters, parseTradingParameters } from './trading-parameters';
import { TradingSession } from './trading-session';
import { MarketView } from './use-market-scanner';

type ScannerAccess = { getBestMarket: () => MarketView | null; getMarket: (symbol: string) => MarketView | null };

export function useTradingRuntime(parameters: Parameters, scanner: ScannerAccess) {
    const { authData, isAuthorized, connectionStatus } = useApiBase();
    const session = useRef<TradingSession | null>(null);
    const sessionAccount = useRef('');
    const sessionCurrency = useRef('');
    const intentRef = useRef(false);
    const startGeneration = useRef(0);
    const [state, setState] = useState<ControllerState>({ status: 'stopped', reason: '' });
    const [intent, setIntent] = useState(false);
    const [obligations, setObligations] = useState(false);
    const [statistics, setStatistics] = useState<ReturnType<TradingSession['statistics']>>(null);
    const accountId = authData?.loginid || '';
    const currency = authData?.currency || '';
    const appId = process.env.NEXT_PUBLIC_DERIV_APP_ID || '';
    const precision = currency ? getDecimalPlaces(currency) : 2;
    const accountReady = !!accountId && !!currency && Number.isInteger(precision) && precision >= 0 && precision <= 8 && isAuthorized &&
        connectionStatus === CONNECTION_STATUS.OPENED && !!appId && typeof navigator !== 'undefined' && !!navigator.locks;
    let inputError = '';
    try { parseTradingParameters(parameters, precision); } catch (cause) { inputError = cause instanceof Error ? cause.message : 'Invalid trading parameters.'; }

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
        if (sessionAccount.current && (accountId !== sessionAccount.current || currency !== sessionCurrency.current)) {
            startGeneration.current += 1;
            intentRef.current = false;
            session.current?.dispose();
            session.current = null;
            sessionAccount.current = '';
            sessionCurrency.current = '';
            setIntent(false);
            setStatistics(null);
            setState({ status: 'stopped', reason: 'Account changed. Any pending contract remains saved for reconciliation.' });
        }
    }, [accountId, currency]);
    useEffect(() => {
        if (connectionStatus === CONNECTION_STATUS.OPENED && isAuthorized && session.current && accountId === sessionAccount.current && api_base.api) {
            void session.current.reconnect(api_base.api as unknown as TradeApi);
        }
    }, [connectionStatus, isAuthorized, accountId, currency]);

    const onMarket = useCallback((market: MarketView) => { session.current?.onMarket(market); }, []);
    const start = useCallback(async () => {
        if (!accountReady || inputError || intentRef.current) return;
        const generation = ++startGeneration.current;
        intentRef.current = true;
        try {
            const settings = parseTradingParameters(parameters, precision);
            if (!session.current) {
                session.current = createBrowserTradingSession({ accountId, currency, precision, appId,
                    getBestMarket: scanner.getBestMarket, getMarket: scanner.getMarket,
                    onState: next => {
                        setState(next);
                        setStatistics(session.current?.statistics(8) ?? null);
                        if (next.status === 'error' || (next.status === 'stopped' && !!next.reason)) { intentRef.current = false; setIntent(false); }
                    } });
                sessionAccount.current = accountId;
                sessionCurrency.current = currency;
            }
            setIntent(true);
            const started = await session.current.start(settings);
            if (generation === startGeneration.current && !started && !session.current?.hasPending()) { intentRef.current = false; setIntent(false); }
            if (generation === startGeneration.current) refreshObligations();
        } catch (cause) {
            if (generation !== startGeneration.current) return;
            intentRef.current = false;
            setIntent(false);
            setState({ status: 'error', reason: cause instanceof Error ? cause.message : 'Unable to initialize trading.' });
        }
    }, [accountReady, inputError, parameters, accountId, currency, precision, appId, scanner.getBestMarket, scanner.getMarket, refreshObligations]);

    const stop = useCallback(() => { startGeneration.current += 1; intentRef.current = false; setIntent(false); session.current?.stop(); refreshObligations(); }, [refreshObligations]);
    const canStart = accountReady && !inputError && !session.current?.hasPending();
    const notice = !accountReady ? 'Connect an account and use a browser that supports exclusive trading locks.' : inputError || state.reason;
    return { state, intent, obligations, canStart, canReset: !intent && !obligations, notice, onMarket, start, stop, statistics, currency };
}

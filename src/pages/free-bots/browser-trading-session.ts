import { api_base } from '@/external/bot-skeleton';
import { authData$, CONNECTION_STATUS, connectionStatus$, isAuthorized$ } from '@/external/bot-skeleton/services/api/observables/connection-status-stream';
import { ControllerState, TradeApi } from './trade-controller';
import { ExclusiveLockProvider } from './trading-lease';
import { TradingSession } from './trading-session';
import { MarketView } from './use-market-scanner';

type BrowserSessionOptions = {
    accountId: string;
    currency: string;
    precision: number;
    appId: string;
    getBestMarket: () => MarketView | null;
    getMarket: (symbol: string) => MarketView | null;
    onState: (state: ControllerState) => void;
};

/** Adapts the app's authenticated connection without accessing or persisting tokens. */
export function createBrowserTradingSession(options: BrowserSessionOptions): TradingSession {
    const locks = typeof navigator !== 'undefined' ? navigator.locks as unknown as ExclusiveLockProvider | undefined : undefined;
    const isVerifiedDemoAccount = () => /^VRT/i.test(options.accountId) && authData$.value?.is_virtual === 1 &&
        authData$.value?.loginid === options.accountId && (api_base.account_info as { loginid?: string })?.loginid === options.accountId;
    return new TradingSession({
        ...options,
        storage: window.localStorage,
        locks,
        currentAccount: () => authData$.value?.loginid ?? null,
        isConnected: () => connectionStatus$.value === CONNECTION_STATUS.OPENED && isAuthorized$.value &&
            isVerifiedDemoAccount() && authData$.value?.currency === options.currency && api_base.api?.connection?.readyState === 1,
        currentApi: () => api_base.api as unknown as TradeApi | null,
        verifyAccount: async api => {
            const response = await api.send({ balance: 1 });
            const balance = response.balance as { loginid?: string; currency?: string } | undefined;
            return !response.error && !!balance && /^VRT/i.test(balance.loginid || '') &&
                balance.loginid === options.accountId && balance.currency === options.currency;
        },
        now: Date.now,
    });
}

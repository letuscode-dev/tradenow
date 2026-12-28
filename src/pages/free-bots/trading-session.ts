import { ContractEligibility } from './contract-eligibility';
import { selectBestMarket } from './market-selection';
import { ControllerState, TradeApi, TradeController, TradeSignal } from './trade-controller';
import { JournalStorage, TradingJournal } from './trading-journal';
import { ExclusiveLockProvider, TradingLease } from './trading-lease';
import { RiskSettings } from './trading-risk';
import { getTradingStatistics } from './trading-statistics';
import { MarketView } from './use-market-scanner';

export interface IndexedJournalStorage extends JournalStorage {
    readonly length: number;
    key(index: number): string | null;
}

export type SessionDependencies = {
    accountId: string;
    currency: string;
    precision: number;
    appId: string;
    storage: IndexedJournalStorage;
    locks?: ExclusiveLockProvider;
    currentAccount: () => string | null;
    isConnected: () => boolean;
    currentApi: () => TradeApi | null;
    verifyAccount: (api: TradeApi) => Promise<boolean>;
    getBestMarket: () => MarketView | null;
    getMarket: (symbol: string) => MarketView | null;
    now: () => number;
    onState: (state: ControllerState) => void;
};

const sameSettings = (left: RiskSettings, right: RiskSettings) =>
    left.initialStake === right.initialStake && left.maxStake === right.maxStake && left.stopLoss === right.stopLoss &&
    left.takeProfit === right.takeProfit && left.maxRecoverySteps === right.maxRecoverySteps &&
    left.payoutRate.numerator * right.payoutRate.denominator === right.payoutRate.numerator * left.payoutRate.denominator;

const toSignal = (market: MarketView): TradeSignal | null => {
    const { signal, digit, percentage } = market.analysis;
    if (!signal || digit === null || percentage === null) return null;
    return { symbol: market.symbol, contractType: signal === 'UNDER 7' ? 'DIGITUNDER' : 'DIGITOVER', digit, percentage,
        dominantGroup: signal === 'UNDER 7' ? 'A' : 'B', tickEpoch: market.lastTickEpoch, receivedAt: market.lastTickReceivedAt };
};

/** Check every bot journal while holding the origin-wide lease. */
export function assertNoOtherPendingAccount(storage: IndexedJournalStorage, accountId: string): void {
    const prefix = 'free-bots:digit-dominance:v1:';
    for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index);
        if (!key?.startsWith(prefix)) continue;
        const raw = storage.getItem(key);
        if (raw === null) throw new Error('A saved trading session could not be read safely.');
        let saved: { version?: number; accountId?: string; pending?: unknown };
        try { saved = JSON.parse(raw) as typeof saved; } catch { throw new Error('A saved trading session is unreadable; trading is suspended.'); }
        if (!saved || saved.version !== 1 || typeof saved.accountId !== 'string' || key !== `${prefix}${saved.accountId}` || !('pending' in saved)) throw new Error('A saved trading session is invalid; trading is suspended.');
        if (saved.pending && saved.accountId !== accountId) throw new Error('A purchase on another account must be reconciled first.');
    }
}

/** Coordinates an account, browser lease, journal, scanner, and independent controller. */
export class TradingSession {
    private readonly lease: TradingLease;
    private controller: TradeController | null = null;
    private journal: TradingJournal | null = null;
    private eligibility: ContractEligibility | null = null;
    private api: TradeApi | null = null;
    private verifiedApi: TradeApi | null = null;
    private shouldRun = false;
    private disposed = false;
    private generation = 0;
    private reconnecting = false;

    constructor(private readonly dependencies: SessionDependencies) { this.lease = new TradingLease(dependencies.locks); }

    private mayTrade = () => !this.disposed && this.lease.isHeld() && this.dependencies.isConnected() &&
        this.dependencies.currentAccount() === this.dependencies.accountId && !!this.api && this.verifiedApi === this.api && this.dependencies.currentApi() === this.api;

    private currentSignal = (signal: TradeSignal): boolean => {
        const market = this.dependencies.getMarket(signal.symbol);
        if (!market || !selectBestMarket([market], this.dependencies.now())) return false;
        const current = toSignal(market);
        return !!current && current.contractType === signal.contractType && current.tickEpoch === signal.tickEpoch &&
            current.receivedAt === signal.receivedAt && current.digit === signal.digit && current.percentage === signal.percentage && current.dominantGroup === signal.dominantGroup;
    };

    private onControllerState = (state: ControllerState) => {
        this.dependencies.onState(state);
        if (this.disposed || !this.journal || !this.controller) return;
        if ((state.status === 'stopped' && state.reason) || state.status === 'error') this.shouldRun = false;
        if (state.status === 'stopped' && !state.reason && this.shouldRun && !this.journal.snapshot().pending && this.mayTrade()) {
            // A reconciled contract settled: wait for the next fresh market tick.
            this.controller.start();
        } else if ((state.status === 'stopped' || state.status === 'error') && !this.shouldRun && !this.journal.snapshot().pending) {
            this.controller.dispose();
            this.controller = null;
            this.lease.release();
        }
    };

    async start(settings: RiskSettings): Promise<boolean> {
        if (this.disposed || this.shouldRun || this.controller) return false;
        this.shouldRun = true;
        const generation = ++this.generation;
        if (!await this.lease.acquire()) {
            if (!this.disposed && generation === this.generation && this.shouldRun) {
                this.shouldRun = false;
                this.dependencies.onState({ status: 'error', reason: 'An exclusive browser trading session is unavailable.' });
            }
            return false;
        }
        if (this.disposed || generation !== this.generation || !this.shouldRun) { this.lease.release(); return false; }
        try {
            const api = this.dependencies.currentApi();
            if (!api || !this.dependencies.appId || !this.dependencies.isConnected() || this.dependencies.currentAccount() !== this.dependencies.accountId) throw new Error('Connect the same authenticated account and application before starting.');
            if (!await this.dependencies.verifyAccount(api)) throw new Error('The connected account could not be verified.');
            if (this.disposed || generation !== this.generation || !this.shouldRun) { this.lease.release(); return false; }
            if (this.dependencies.currentApi() !== api || !this.dependencies.isConnected() || this.dependencies.currentAccount() !== this.dependencies.accountId) throw new Error('The authenticated account changed during verification.');
            assertNoOtherPendingAccount(this.dependencies.storage, this.dependencies.accountId);
            const journal = new TradingJournal(this.dependencies.storage, this.dependencies.accountId, this.dependencies.currency, this.dependencies.precision, settings);
            const settingsDiffer = !sameSettings(journal.settings(), settings);
            const recovery = journal.recovery();
            const hasObligation = !!journal.snapshot().pending || recovery.cycleProfit !== 0n || recovery.recoverySteps !== 0;
            if (settingsDiffer && !hasObligation) journal.updateSettings(settings);
            if (settingsDiffer && hasObligation && !journal.snapshot().pending) throw new Error('Restore the previous settings to continue the outstanding recovery.');
            this.api = api;
            this.verifiedApi = api;
            this.journal = journal;
            this.eligibility = new ContractEligibility(api, this.dependencies.now);
            const controller = new TradeController(api, journal, {
                accountId: this.dependencies.accountId, currency: this.dependencies.currency, precision: this.dependencies.precision,
                appId: this.dependencies.appId, now: this.dependencies.now, mayTrade: this.mayTrade,
                isContractEligible: signal => this.eligibility!.allows(signal.symbol, signal.contractType), isCurrentSignal: this.currentSignal,
            }, this.onControllerState);
            this.controller = controller;
            if (journal.snapshot().pending) {
                // Reconciliation always uses the persisted settings, even if the form has changed.
                if (settingsDiffer) this.shouldRun = false;
                const resolved = await controller.reconcile(api);
                if (this.disposed || generation !== this.generation) return false;
                if (settingsDiffer) {
                    if (resolved) {
                        controller.dispose(); this.controller = null; this.lease.release();
                        this.dependencies.onState({ status: 'stopped', reason: 'Restore the previous settings to continue any outstanding recovery.' });
                    }
                    return false;
                }
                if (!this.shouldRun) return false;
                if (!resolved) return false;
            }
            if (!controller.start()) { this.shouldRun = false; if (!journal.snapshot().pending) { controller.dispose(); this.controller = null; this.lease.release(); } return false; }
            const best = this.dependencies.getBestMarket();
            if (best) this.onMarket(best);
            return true;
        } catch (cause) {
            this.shouldRun = false;
            this.controller?.dispose();
            this.controller = null;
            this.lease.release();
            this.dependencies.onState({ status: 'error', reason: cause instanceof Error ? cause.message : 'Unable to initialize the trading session.' });
            return false;
        }
    }

    onMarket(market: MarketView): void {
        if (!this.shouldRun || !this.controller || !this.mayTrade() || !selectBestMarket([market], this.dependencies.now())) return;
        const signal = toSignal(market);
        if (signal) {
            const controller = this.controller;
            void controller.signal(signal).catch(() => {
                this.shouldRun = false;
                controller.stop();
                if (!this.disposed) this.dependencies.onState({ status: 'error', reason: 'The trading session stopped after an unexpected error.' });
            });
        }
    }

    statistics(marketsScanned: number) { return this.journal ? getTradingStatistics(this.journal, marketsScanned) : null; }

    hasObligations(): boolean {
        if (!this.journal) return false;
        const recovery = this.journal.recovery();
        return !!this.journal.snapshot().pending || recovery.cycleProfit !== 0n || recovery.recoverySteps !== 0;
    }

    hasPending(): boolean { return !!this.journal?.snapshot().pending; }

    async reconnect(api: TradeApi): Promise<boolean> {
        if (this.reconnecting || !this.controller || !this.journal || this.disposed || !this.lease.isHeld() || this.dependencies.currentAccount() !== this.dependencies.accountId || this.dependencies.currentApi() !== api) return false;
        this.reconnecting = true;
        const controller = this.controller;
        this.verifiedApi = null;
        try {
            if (!await this.dependencies.verifyAccount(api) || this.disposed || !this.dependencies.isConnected() || this.dependencies.currentAccount() !== this.dependencies.accountId || this.dependencies.currentApi() !== api) throw new Error('The connected account could not be verified.');
            if (this.controller !== controller || !this.lease.isHeld()) return false;
            this.api = api;
            this.verifiedApi = api;
            this.eligibility = new ContractEligibility(api, this.dependencies.now);
            return await controller.reconcile(api);
        } catch {
            if (!this.disposed) this.dependencies.onState({ status: 'reconciling', reason: 'Reconnect to the same verified account before continuing.' });
            return false;
        } finally {
            this.reconnecting = false;
        }
    }

    stop(): void {
        this.shouldRun = false;
        this.generation += 1;
        if (!this.controller) { this.lease.release(); return; }
        this.controller.stop();
        if (!this.journal?.snapshot().pending) { this.controller?.dispose(); this.controller = null; this.lease.release(); }
    }

    dispose(): void {
        this.shouldRun = false;
        this.disposed = true;
        this.generation += 1;
        this.controller?.dispose();
        this.controller = null;
        this.verifiedApi = null;
        this.lease.release();
    }
}

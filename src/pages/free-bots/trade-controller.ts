import { reconcilePurchase, StatementEntry } from './contract-reconciliation';
import { MAX_SIGNAL_AGE_MS } from './market-selection';
import { PendingTrade, TradingJournal } from './trading-journal';
import { formatCurrencyUnits, nextStake, parseApiCurrencyUnits, proposalCoversRecovery, riskLimitReason } from './trading-risk';

export type TradeSignal = {
    symbol: string;
    contractType: 'DIGITUNDER' | 'DIGITOVER';
    digit: number;
    percentage: number;
    dominantGroup: 'A' | 'B';
    tickEpoch: number;
    receivedAt: number;
};

export type TradeApi = {
    send: (request: Record<string, unknown>) => Promise<Record<string, unknown>>;
    onMessage: () => { subscribe: (handler: (event: { data: Record<string, unknown> }) => void) => { unsubscribe: () => void } };
};

export type TradeEnvironment = {
    accountId: string;
    currency: string;
    precision: number;
    appId: string;
    now: () => number;
    /** Must verify the authenticated account, connection, and exclusive account lease. */
    mayTrade: () => boolean;
    isContractEligible: (signal: TradeSignal) => Promise<boolean>;
    /** Must re-read the live market rather than trusting a stored or queued signal. */
    isCurrentSignal: (signal: TradeSignal) => boolean;
};

export type ControllerStatus = 'stopped' | 'running' | 'proposing' | 'buying' | 'open' | 'reconciling' | 'error';
export type ControllerState = { status: ControllerStatus; reason: string };

type Proposal = { id?: string; ask_price?: string | number; payout?: string | number; shortcode?: string; contract_details?: { barrier?: string | number } };
type BuyResponse = { contract_id?: number };
type OpenContract = { contract_id?: number | string; is_sold?: number | boolean; profit?: string | number; buy_price?: string | number; currency?: string };

const apiAmount = (value: bigint, precision: number): number => {
    if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < 0n) throw new Error('Stake is outside the supported range');
    const amount = Number(formatCurrencyUnits(value, precision));
    if (!Number.isFinite(amount) || parseApiCurrencyUnits(amount, precision) !== value) throw new Error('Stake cannot be represented safely');
    return amount;
};

const serverRejection = (cause: unknown, proposalId: string): boolean => {
    if (!cause || typeof cause !== 'object') return false;
    const response = cause as { msg_type?: string; error?: { code?: string }; echo_req?: { buy?: unknown } };
    return response.msg_type === 'buy' && response.echo_req?.buy === proposalId && !!response.error?.code &&
        !['DisconnectError', 'ConnectionError', 'Timeout'].includes(response.error.code);
};

const errorMessage = (cause: unknown): string => {
    if (cause instanceof Error) return cause.message;
    if (cause && typeof cause === 'object') {
        const error = (cause as { error?: { code?: string; message?: string } }).error;
        if (error?.message) return error.code ? `${error.code}: ${error.message}` : error.message;
    }
    return 'The request could not be confirmed.';
};

const errorCode = (cause: unknown): string => {
    if (!cause || typeof cause !== 'object') return '';
    const code = (cause as { error?: { code?: unknown } }).error?.code;
    return typeof code === 'string' ? code : '';
};

const validSignal = (signal: TradeSignal, now: number): boolean => {
    if (!/^1HZ(?:10|15|25|30|50|75|90|100)V$/.test(signal.symbol) || !Number.isInteger(signal.digit) || signal.digit < 0 || signal.digit > 9 || !Number.isFinite(signal.percentage) || signal.percentage <= 10 || signal.percentage > 100) return false;
    if (!Number.isFinite(signal.receivedAt) || !Number.isFinite(signal.tickEpoch) || now - signal.receivedAt < 0 || now - signal.receivedAt > MAX_SIGNAL_AGE_MS || now - signal.tickEpoch * 1000 < -1000 || now - signal.tickEpoch * 1000 > MAX_SIGNAL_AGE_MS + 1000) return false;
    return signal.contractType === 'DIGITUNDER' ? signal.dominantGroup === 'A' && signal.digit < 5 :
        signal.contractType === 'DIGITOVER' && signal.dominantGroup === 'B' && signal.digit >= 5;
};

/** Independent purchase controller; it never uses the Blockly runner or retries a buy. */
export class TradeController {
    private state: ControllerState = { status: 'stopped', reason: '' };
    private running = false;
    private locked = false;
    private disposed = false;
    private streamId = '';
    private stream: { unsubscribe: () => void } | null = null;
    private retryAfter = 0;
    private rateLimitFailures = 0;
    private reconciliationInFlight = false;

    constructor(private api: TradeApi, private readonly journal: TradingJournal, private readonly environment: TradeEnvironment, private readonly onState: (state: ControllerState) => void = () => {}) {
        const saved = journal.snapshot();
        if (saved.accountId !== environment.accountId || saved.currency !== environment.currency || saved.precision !== environment.precision) throw new Error('Trading journal does not match the authenticated account');
        this.listen();
        if (saved.pending) { this.locked = true; this.setState('reconciling', 'An earlier purchase requires reconciliation.'); }
    }

    private setState(status: ControllerStatus, reason = ''): void {
        this.state = { status, reason };
        if (!this.disposed) this.onState({ ...this.state });
    }

    snapshot(): ControllerState { return { ...this.state }; }

    start(): boolean {
        if (this.disposed || !this.environment.mayTrade()) { this.setState('error', 'An authenticated account and exclusive trading session are required.'); return false; }
        if (this.journal.snapshot().pending || this.locked) { this.setState('reconciling', 'Resolve the pending purchase before starting.'); return false; }
        const recovery = this.journal.recovery();
        const settings = this.journal.settings();
        const isRecovery = recovery.cycleProfit !== 0n || recovery.recoverySteps > 0;
        const reason = riskLimitReason(settings, recovery, nextStake(settings, recovery), isRecovery);
        if (reason) { this.setState('stopped', reason); return false; }
        this.running = true;
        this.setState('running');
        return true;
    }

    stop(): void {
        this.running = false;
        const pending = this.journal.snapshot().pending;
        if (pending) this.setState(pending.phase === 'open' ? 'open' : 'reconciling', 'Stopped; the existing purchase is still being tracked.');
        else this.setState('stopped');
    }

    async signal(signal: TradeSignal): Promise<boolean> {
        // This assignment happens before the first await, so two signals cannot acquire the lock.
        if (!this.running || this.locked || this.disposed || this.environment.now() < this.retryAfter || !this.environment.mayTrade() || !validSignal(signal, this.environment.now()) || !this.environment.isCurrentSignal(signal)) return false;
        this.locked = true;
        let reserved = false;
        let saving = false;
        let proposalId = '';
        try {
            const settings = this.journal.settings();
            const recovery = this.journal.recovery();
            const isRecovery = recovery.cycleProfit !== 0n || recovery.recoverySteps > 0;
            const stake = nextStake(settings, recovery);
            const reason = riskLimitReason(settings, recovery, stake, isRecovery);
            if (reason) { this.running = false; this.setState('stopped', reason); return false; }
            this.setState('proposing');
            if (!await this.environment.isContractEligible(signal)) throw new Error('The selected contract is not available for this market.');
            if (!this.running || this.disposed || !this.environment.mayTrade() || !validSignal(signal, this.environment.now()) || !this.environment.isCurrentSignal(signal)) return false;
            const proposalResponse = await this.api.send({ proposal: 1, amount: apiAmount(stake, this.environment.precision), basis: 'stake', contract_type: signal.contractType, currency: this.environment.currency, duration: 1, duration_unit: 't', barrier: signal.contractType === 'DIGITUNDER' ? '7' : '2', underlying_symbol: signal.symbol });
            if (proposalResponse.error) throw proposalResponse;
            const proposal = proposalResponse.proposal as Proposal | undefined;
            if (!proposal?.id) throw new Error('The contract proposal is unavailable.');
            const barrier = signal.contractType === 'DIGITUNDER' ? '7' : '2';
            const echo = proposalResponse.echo_req as { underlying_symbol?: string; contract_type?: string; barrier?: string | number } | undefined;
            if ((proposal.contract_details?.barrier !== undefined && String(proposal.contract_details.barrier) !== barrier) ||
                (echo?.underlying_symbol !== undefined && echo.underlying_symbol !== signal.symbol) ||
                (echo?.contract_type !== undefined && echo.contract_type !== signal.contractType) ||
                (echo?.barrier !== undefined && String(echo.barrier) !== barrier)) throw new Error('The proposal does not match the selected contract.');
            const ask = parseApiCurrencyUnits(proposal.ask_price, this.environment.precision);
            const payout = parseApiCurrencyUnits(proposal.payout, this.environment.precision);
            if (!proposalCoversRecovery(settings, recovery, stake, ask, payout)) throw new Error('The quoted price or payout does not cover the recovery target.');
            if (!this.running || this.disposed || !this.environment.mayTrade() || !validSignal(signal, this.environment.now()) || !this.environment.isCurrentSignal(signal)) return false;
            const pending: PendingTrade = {
                phase: 'buying', proposalId: proposal.id, symbol: signal.symbol, contractType: signal.contractType,
                stake: stake.toString(), payout: payout.toString(), entryDigit: signal.digit, entryPercentage: signal.percentage,
                dominantGroup: signal.dominantGroup, recoveryStep: isRecovery ? recovery.recoverySteps + 1 : 0,
                startedAt: this.environment.now(), ...(proposal.shortcode ? { shortcode: proposal.shortcode } : {}),
            };
            saving = true;
            this.journal.reserve(pending);
            saving = false;
            reserved = true;
            proposalId = proposal.id;
            // A synchronous stop/account change can prevent the request even after persistence.
            if (!this.running || this.disposed || !this.environment.mayTrade() || !validSignal(signal, this.environment.now()) || !this.environment.isCurrentSignal(signal)) {
                this.journal.rejectConfirmedPurchase(proposalId);
                reserved = false;
                return false;
            }
            this.setState('buying');
            // State observers may synchronously stop or dispose the controller.
            if (!this.running || this.disposed || !this.environment.mayTrade() || !validSignal(signal, this.environment.now()) || !this.environment.isCurrentSignal(signal)) {
                if (!this.disposed) { this.journal.rejectConfirmedPurchase(proposalId); reserved = false; }
                return false;
            }
            const response = await this.api.send({ buy: proposalId, price: apiAmount(ask, this.environment.precision) });
            if (this.disposed) return false;
            if (response.error) throw response;
            const contractId = (response.buy as BuyResponse | undefined)?.contract_id;
            if (!Number.isSafeInteger(contractId) || !contractId || contractId < 1) throw new Error('The purchase response did not identify a contract.');
            this.journal.confirm(contractId);
            this.rateLimitFailures = 0;
            this.retryAfter = 0;
            this.setState('open');
            if (this.disposed) return false;
            await this.track(contractId);
            return true;
        } catch (cause) {
            if (this.disposed) return false;
            const code = errorCode(cause);
            if (code === 'RateLimit') {
                this.rateLimitFailures += 1;
                this.retryAfter = this.environment.now() + Math.min(30000, 1000 * 2 ** Math.min(this.rateLimitFailures - 1, 5));
            }
            if (reserved && serverRejection(cause, proposalId)) {
                try { this.journal.rejectConfirmedPurchase(proposalId); reserved = false; } catch { /* Keep the persisted lock if saving fails. */ }
            }
            if (reserved) {
                this.running = false;
                this.setState('reconciling', `Purchase outcome requires reconciliation. ${errorMessage(cause)}`);
                if (this.journal.snapshot().pending?.phase === 'buying' && this.environment.mayTrade()) void this.reconcile(this.api).catch(() => undefined);
            } else if (saving || code === 'InsufficientBalance') {
                this.running = false;
                this.setState('stopped', errorMessage(cause));
            } else if (this.running) this.setState('running', errorMessage(cause));
            return false;
        } finally {
            if (!reserved) {
                this.locked = false;
                if (this.running && this.state.status === 'proposing') this.setState('running');
                else if (!this.running && this.state.status === 'reconciling') this.setState('stopped');
            }
        }
    }

    private listen(): void {
        this.stream?.unsubscribe();
        this.stream = this.api.onMessage().subscribe(({ data }) => {
            if (this.disposed || data.msg_type !== 'proposal_open_contract') return;
            const contract = data.proposal_open_contract as OpenContract | undefined;
            if (contract) this.consumeContract(contract);
        });
    }

    private async track(contractId: number): Promise<void> {
        if (!this.environment.mayTrade()) throw new Error('Reconnect to the same authenticated account to track the contract.');
        const response = await this.api.send({ proposal_open_contract: 1, contract_id: contractId, subscribe: 1 });
        if (this.disposed) {
            const id = (response.subscription as { id?: string } | undefined)?.id;
            if (id) void this.api.send({ forget: id }).catch(() => undefined);
            return;
        }
        if (response.error) throw response;
        if (!this.environment.mayTrade()) throw new Error('Reconnect to the same authenticated account to track the contract.');
        const subscription = response.subscription as { id?: string } | undefined;
        const id = subscription?.id || '';
        if (this.journal.snapshot().pending?.contractId !== contractId) {
            if (id) void this.api.send({ forget: id }).catch(() => undefined);
            return;
        }
        this.streamId = id;
        const contract = response.proposal_open_contract as OpenContract | undefined;
        if (contract) this.consumeContract(contract);
    }

    private consumeContract(contract: OpenContract): void {
        const pending = this.journal.snapshot().pending;
        const contractId = Number(contract.contract_id);
        if (!pending || pending.phase !== 'open' || pending.contractId !== contractId || (contract.is_sold !== 1 && contract.is_sold !== true)) return;
        if (!this.environment.mayTrade()) { this.running = false; this.setState('reconciling', 'Reconnect to the same authenticated account to verify settlement.'); return; }
        try {
            if (contract.currency !== this.environment.currency || parseApiCurrencyUnits(contract.buy_price, this.environment.precision) !== BigInt(pending.stake)) throw new Error('The settled contract details do not match the purchase.');
            const profit = parseApiCurrencyUnits(contract.profit, this.environment.precision);
            if (profit < -BigInt(pending.stake)) throw new Error('The settled profit is inconsistent with the stake.');
            this.journal.settle(contractId, profit, this.environment.now());
            if (this.streamId) { const id = this.streamId; this.streamId = ''; void this.api.send({ forget: id }).catch(() => undefined); }
            this.locked = false;
            const recovery = this.journal.recovery();
            const settings = this.journal.settings();
            const reason = riskLimitReason(settings, recovery, nextStake(settings, recovery), recovery.cycleProfit !== 0n || recovery.recoverySteps > 0);
            if (reason) { this.running = false; this.setState('stopped', reason); }
            else this.setState(this.running ? 'running' : 'stopped');
        } catch (cause) {
            this.running = false;
            this.setState('reconciling', `Settlement requires review. ${errorMessage(cause)}`);
        }
    }

    /** Reconnect the same account and resolve any persisted contract before accepting signals. */
    async reconcile(api: TradeApi): Promise<boolean> {
        if (this.disposed || this.reconciliationInFlight || !this.environment.mayTrade()) return false;
        this.reconciliationInFlight = true;
        try { return await this.reconcileOnce(api); } finally { this.reconciliationInFlight = false; }
    }

    private async reconcileOnce(api: TradeApi): Promise<boolean> {
        const sameApi = api === this.api;
        if (!sameApi && this.streamId) {
            const id = this.streamId;
            this.streamId = '';
            void this.api.send({ forget: id }).catch(() => undefined);
        }
        this.api = api;
        this.listen();
        let pending = this.journal.snapshot().pending;
        if (!pending) { this.locked = false; this.setState('stopped'); return true; }
        this.running = false;
        this.locked = true;
        if (pending.contractId && sameApi && this.streamId) {
            this.setState('open', 'Tracking the existing contract.');
            return false;
        }
        this.setState('reconciling', 'Checking the previous purchase.');
        try {
            if (!pending.contractId) {
                const rows: StatementEntry[] = [];
                let complete = false;
                for (let offset = 0; offset < 1000; offset += 100) {
                    const response = await api.send({ statement: 1, action_type: 'buy', description: 1, date_from: Math.max(0, Math.floor(pending.startedAt / 1000) - 10), limit: 100, offset });
                    if (response.error) throw response;
                    if (this.disposed || !this.environment.mayTrade()) throw new Error('Reconnect to the same authenticated account to reconcile the purchase.');
                    const page = (response.statement as { transactions?: StatementEntry[] } | undefined)?.transactions;
                    if (!Array.isArray(page)) throw new Error('The account statement is unavailable.');
                    rows.push(...page);
                    if (page.length < 100) { complete = true; break; }
                }
                if (!complete) throw new Error('The statement contains too many transactions to reconcile safely.');
                const match = reconcilePurchase({ appId: this.environment.appId, shortcode: pending.shortcode, stake: formatCurrencyUnits(BigInt(pending.stake), this.environment.precision), precision: this.environment.precision, startedAt: pending.startedAt }, rows, this.environment.now());
                if (match.status === 'ambiguous') { this.setState('reconciling', match.reason); return false; }
                this.journal.confirm(match.contractId);
                pending = this.journal.snapshot().pending!;
            }
            await this.track(pending.contractId!);
            if (this.journal.snapshot().pending) this.setState('open', 'Tracking the existing contract.');
            return !this.journal.snapshot().pending;
        } catch (cause) {
            if (!this.disposed) this.setState('reconciling', errorMessage(cause));
            return false;
        }
    }

    dispose(): void {
        this.running = false;
        this.disposed = true;
        this.stream?.unsubscribe();
        if (this.streamId) void this.api.send({ forget: this.streamId }).catch(() => undefined);
        this.streamId = '';
    }
}

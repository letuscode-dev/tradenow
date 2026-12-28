import { RecoveryState, RiskSettings, settleRecovery, validateRiskSettings } from './trading-risk';

export interface JournalStorage {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
}

export type PendingTrade = {
    phase: 'buying' | 'open';
    proposalId: string;
    symbol: string;
    contractType: 'DIGITUNDER' | 'DIGITOVER';
    stake: string;
    payout: string;
    entryDigit: number;
    entryPercentage: number;
    dominantGroup: 'A' | 'B';
    recoveryStep: number;
    startedAt: number;
    shortcode?: string;
    contractId?: number;
};

export type TradeRecord = PendingTrade & { contractId: number; settledAt: number; profit: string; settledPayout: string };

type StoredSettings = {
    initialStake: string; maxStake: string; stopLoss: string; takeProfit: string;
    maxRecoverySteps: number; payoutNumerator: string; payoutDenominator: string;
};

export type JournalSnapshot = {
    version: 1;
    accountId: string;
    currency: string;
    precision: number;
    settings: StoredSettings;
    sessionProfit: string;
    cycleProfit: string;
    recoverySteps: number;
    pending: PendingTrade | null;
    history: TradeRecord[];
};

const toStoredSettings = (settings: RiskSettings): StoredSettings => ({
    initialStake: settings.initialStake.toString(), maxStake: settings.maxStake.toString(),
    stopLoss: settings.stopLoss.toString(), takeProfit: settings.takeProfit.toString(),
    maxRecoverySteps: settings.maxRecoverySteps, payoutNumerator: settings.payoutRate.numerator.toString(),
    payoutDenominator: settings.payoutRate.denominator.toString(),
});

const parseInteger = (value: unknown): bigint => {
    if (typeof value !== 'string' || !/^-?\d+$/.test(value) || value.length > 40) throw new Error('Saved trading state is invalid');
    return BigInt(value);
};

const fromStoredSettings = (settings: StoredSettings): RiskSettings => {
    if (!settings || typeof settings !== 'object') throw new Error('Saved trading settings are invalid');
    const result: RiskSettings = {
        initialStake: parseInteger(settings.initialStake), maxStake: parseInteger(settings.maxStake),
        stopLoss: parseInteger(settings.stopLoss), takeProfit: parseInteger(settings.takeProfit),
        maxRecoverySteps: settings.maxRecoverySteps,
        payoutRate: { numerator: parseInteger(settings.payoutNumerator), denominator: parseInteger(settings.payoutDenominator) },
    };
    validateRiskSettings(result);
    return result;
};

const validContractId = (id: unknown): id is number => typeof id === 'number' && Number.isSafeInteger(id) && id > 0;

const validatePending = (trade: PendingTrade): void => {
    if (!trade || !['buying', 'open'].includes(trade.phase) || typeof trade.proposalId !== 'string' || !trade.proposalId || typeof trade.symbol !== 'string' || !/^1HZ(?:10|15|25|30|50|75|90|100)V$/.test(trade.symbol) ||
        !['DIGITUNDER', 'DIGITOVER'].includes(trade.contractType) || !Number.isInteger(trade.entryDigit) || trade.entryDigit < 0 || trade.entryDigit > 9 ||
        !Number.isFinite(trade.entryPercentage) || trade.entryPercentage <= 10 || trade.entryPercentage > 100 || !['A', 'B'].includes(trade.dominantGroup) ||
        (trade.contractType === 'DIGITUNDER' ? trade.dominantGroup !== 'A' || trade.entryDigit >= 5 : trade.dominantGroup !== 'B' || trade.entryDigit < 5) ||
        !Number.isSafeInteger(trade.recoveryStep) || trade.recoveryStep < 0 || !Number.isFinite(trade.startedAt) || trade.startedAt <= 0 ||
        (trade.phase === 'open' && !validContractId(trade.contractId)) || (trade.phase === 'buying' && trade.contractId !== undefined)) throw new Error('Saved pending trade is invalid');
    const stake = parseInteger(trade.stake);
    const payout = parseInteger(trade.payout);
    if (stake <= 0n || payout <= stake) throw new Error('Saved pending trade amounts are invalid');
};

/** One account-scoped record persists both unresolved buys and global recovery. */
export class TradingJournal {
    private state: JournalSnapshot;
    private readonly key: string;

    constructor(private readonly storage: JournalStorage, accountId: string, currency: string, precision: number, settings: RiskSettings) {
        if (!accountId || !currency || !Number.isInteger(precision) || precision < 0 || precision > 8) throw new Error('Authenticated account and currency precision are required');
        validateRiskSettings(settings);
        this.key = `free-bots:digit-dominance:v1:${accountId}`;
        const saved = storage.getItem(this.key);
        if (saved !== null) {
            let parsed: JournalSnapshot;
            try { parsed = JSON.parse(saved) as JournalSnapshot; } catch { throw new Error('Saved trading state is unreadable; trading is suspended'); }
            if (!parsed || parsed.version !== 1 || parsed.accountId !== accountId || parsed.currency !== currency || parsed.precision !== precision || !Array.isArray(parsed.history)) throw new Error('Saved trading state does not match the active account');
            fromStoredSettings(parsed.settings);
            parseInteger(parsed.sessionProfit);
            parseInteger(parsed.cycleProfit);
            if (!Number.isSafeInteger(parsed.recoverySteps) || parsed.recoverySteps < 0 || !('pending' in parsed)) throw new Error('Saved trading state is invalid');
            if (parsed.pending) validatePending(parsed.pending);
            const seen = new Set<number>();
            parsed.history.forEach(record => {
                validatePending(record);
                if (record.phase !== 'open' || !validContractId(record.contractId) || seen.has(record.contractId) || !Number.isFinite(record.settledAt)) throw new Error('Saved trade history is invalid');
                parseInteger(record.profit);
                if (parseInteger(record.settledPayout) < 0n) throw new Error('Saved trade history is invalid');
                seen.add(record.contractId);
            });
            this.state = parsed;
        } else {
            this.state = { version: 1, accountId, currency, precision, settings: toStoredSettings(settings), sessionProfit: '0', cycleProfit: '0', recoverySteps: 0, pending: null, history: [] };
            this.write(this.state);
        }
    }

    private write(next: JournalSnapshot): void {
        const serialized = JSON.stringify(next);
        this.storage.setItem(this.key, serialized);
        if (this.storage.getItem(this.key) !== serialized) throw new Error('Trading state could not be persisted; trading is suspended');
        this.state = next;
    }

    snapshot(): JournalSnapshot { return JSON.parse(JSON.stringify(this.state)) as JournalSnapshot; }
    settings(): RiskSettings { return fromStoredSettings(this.state.settings); }
    recovery(): RecoveryState { return { sessionProfit: parseInteger(this.state.sessionProfit), cycleProfit: parseInteger(this.state.cycleProfit), recoverySteps: this.state.recoverySteps }; }

    updateSettings(settings: RiskSettings): void {
        validateRiskSettings(settings);
        if (this.state.pending || parseInteger(this.state.cycleProfit) !== 0n || this.state.recoverySteps !== 0) throw new Error('Cannot change settings with an unresolved trade or recovery');
        this.write({ ...this.state, settings: toStoredSettings(settings) });
    }

    reserve(trade: PendingTrade): void {
        if (this.state.pending) throw new Error('A purchase is already pending');
        validatePending(trade);
        if (trade.phase !== 'buying') throw new Error('Invalid pending purchase');
        this.write({ ...this.state, pending: { ...trade } });
    }

    confirm(contractId: number): void {
        if (!validContractId(contractId) || !this.state.pending) throw new Error('Cannot confirm an unknown purchase');
        if (this.state.pending.contractId && this.state.pending.contractId !== contractId) throw new Error('Contract ID does not match the pending purchase');
        this.write({ ...this.state, pending: { ...this.state.pending, phase: 'open', contractId } });
    }

    rejectConfirmedPurchase(proposalId: string): void {
        if (!this.state.pending || this.state.pending.phase !== 'buying' || this.state.pending.proposalId !== proposalId) throw new Error('Cannot clear an unresolved purchase');
        this.write({ ...this.state, pending: null });
    }

    settle(contractId: number, profit: bigint, settledAt: number): boolean {
        if (this.state.history.some(record => record.contractId === contractId)) return false;
        const pending = this.state.pending;
        if (!pending || pending.phase !== 'open' || pending.contractId !== contractId || !Number.isFinite(settledAt)) throw new Error('Settlement does not match the pending contract');
        const recovery = settleRecovery(this.settings(), this.recovery(), profit, pending.recoveryStep > 0);
        const settledPayout = parseInteger(pending.stake) + profit;
        if (settledPayout < 0n) throw new Error('Settlement payout is invalid');
        const record: TradeRecord = { ...pending, contractId, settledAt, profit: profit.toString(), settledPayout: settledPayout.toString() };
        this.write({ ...this.state, sessionProfit: recovery.sessionProfit.toString(), cycleProfit: recovery.cycleProfit.toString(), recoverySteps: recovery.recoverySteps, pending: null, history: [...this.state.history, record] });
        return true;
    }
}

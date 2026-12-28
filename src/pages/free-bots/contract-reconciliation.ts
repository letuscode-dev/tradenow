import { parseApiCurrencyUnits, parseCurrencyUnits } from './trading-risk';

export type PendingPurchase = {
    appId: string;
    shortcode?: string;
    stake: string;
    precision: number;
    startedAt: number;
    contractId?: number;
};

export type StatementEntry = {
    action_type?: string;
    app_id?: string | number | null;
    shortcode?: string;
    amount?: string | number;
    transaction_time?: number;
    contract_id?: number | string;
};

export type ReconciliationResult =
    | { status: 'identified'; contractId: number }
    | { status: 'ambiguous'; reason: string };

/** Only an authoritative, unique match can identify a purchase whose response was lost. */
export function reconcilePurchase(pending: PendingPurchase, transactions: StatementEntry[], now: number): ReconciliationResult {
    if (Number.isSafeInteger(pending.contractId) && (pending.contractId ?? 0) > 0) {
        return { status: 'identified', contractId: pending.contractId! };
    }
    if (!pending.appId || !pending.shortcode) {
        return { status: 'ambiguous', reason: 'The purchase cannot be identified uniquely from the available proposal details.' };
    }
    let stake: bigint;
    try { stake = parseCurrencyUnits(pending.stake, pending.precision); } catch {
        return { status: 'ambiguous', reason: 'The saved purchase amount cannot be verified.' };
    }
    if (stake <= 0n || !Number.isFinite(pending.startedAt) || !Number.isFinite(now) || now < pending.startedAt) {
        return { status: 'ambiguous', reason: 'The saved purchase details cannot be verified.' };
    }
    const matches = transactions.filter(transaction => {
        if (transaction.action_type !== 'buy' || String(transaction.app_id ?? '') !== pending.appId || transaction.shortcode !== pending.shortcode) return false;
        const time = Number(transaction.transaction_time);
        if (!Number.isFinite(time) || time < Math.floor(pending.startedAt / 1000) - 10 || time > Math.floor(now / 1000) + 10) return false;
        const contractId = Number(transaction.contract_id);
        if (!Number.isSafeInteger(contractId) || contractId <= 0) return false;
        try {
            const amount = parseApiCurrencyUnits(transaction.amount, pending.precision);
            return amount === -stake;
        } catch { return false; }
    });
    if (matches.length !== 1) {
        return { status: 'ambiguous', reason: matches.length ? 'Multiple statement transactions match this purchase.' : 'No uniquely matching statement transaction was found.' };
    }
    return { status: 'identified', contractId: Number(matches[0].contract_id) };
}

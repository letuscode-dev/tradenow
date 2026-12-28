import { PendingPurchase, reconcilePurchase, StatementEntry } from './contract-reconciliation';

const pending: PendingPurchase = { appId: '1089', shortcode: 'DIGITUNDER_1HZ10V_7', stake: '3.57', precision: 2, startedAt: 1_700_000_000_000 };
const transaction: StatementEntry = { action_type: 'buy', app_id: 1089, shortcode: pending.shortcode, amount: '-3.57', transaction_time: 1_700_000_001, contract_id: 12345 };
const now = pending.startedAt + 3000;

describe('purchase reconciliation', () => {
    it('accepts an already known contract ID without guessing from statement rows', () => {
        expect(reconcilePurchase({ ...pending, contractId: 42 }, [], now)).toEqual({ status: 'identified', contractId: 42 });
    });
    it('requires a unique authoritative statement match', () => {
        expect(reconcilePurchase(pending, [transaction], now)).toEqual({ status: 'identified', contractId: 12345 });
        expect(reconcilePurchase(pending, [transaction, { ...transaction, contract_id: 12346 }], now).status).toBe('ambiguous');
        expect(reconcilePurchase(pending, [], now).status).toBe('ambiguous');
    });
    it('never guesses from amount and time when the proposal has no shortcode', () => {
        expect(reconcilePurchase({ ...pending, shortcode: undefined }, [transaction], now).status).toBe('ambiguous');
    });
    it('rejects rows with a different account application, contract, price, time or action', () => {
        for (const row of [
            { ...transaction, app_id: 'another' }, { ...transaction, shortcode: 'other' },
            { ...transaction, amount: '-3.56' }, { ...transaction, transaction_time: 1_699_999_980 },
            { ...transaction, action_type: 'sell' }, { ...transaction, contract_id: 0 },
        ]) expect(reconcilePurchase(pending, [row], now).status).toBe('ambiguous');
    });
});

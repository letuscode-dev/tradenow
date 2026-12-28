import { TradeApi, TradeController, TradeEnvironment, TradeSignal } from './trade-controller';
import { JournalStorage, TradingJournal } from './trading-journal';
import { parsePayoutRate, RiskSettings } from './trading-risk';

const timestamp = 1_700_000_000_500;
const settings: RiskSettings = { initialStake: 100n, maxStake: 1500n, stopLoss: 2500n, takeProfit: 1000n, maxRecoverySteps: 2, payoutRate: parsePayoutRate('39') };
const under: TradeSignal = { symbol: '1HZ10V', contractType: 'DIGITUNDER', digit: 1, percentage: 11.2, dominantGroup: 'A', tickEpoch: 1_700_000_000, receivedAt: timestamp };
const over: TradeSignal = { ...under, symbol: '1HZ25V', contractType: 'DIGITOVER', digit: 8, dominantGroup: 'B' };

const setup = () => {
    const values = new Map<string, string>();
    const storage: JournalStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value); } };
    const journal = new TradingJournal(storage, 'VRT123', 'USD', 2, settings);
    let listener: (event: { data: Record<string, unknown> }) => void = () => {};
    const send = jest.fn(async (request: Record<string, unknown>): Promise<Record<string, unknown>> => {
        if (request.proposal) return { proposal: { id: 'proposal', ask_price: request.amount, payout: Number(request.amount) * 1.39 } };
        if (request.buy) return { buy: { contract_id: 123 } };
        if (request.proposal_open_contract) return { subscription: { id: 'contract-stream' }, proposal_open_contract: { contract_id: request.contract_id, is_sold: 0 } };
        if (request.statement) return { statement: { transactions: [] } };
        return {};
    });
    const api: TradeApi = { send, onMessage: () => ({ subscribe: handler => { listener = handler; return { unsubscribe: jest.fn() }; } }) };
    const environment: TradeEnvironment = { accountId: 'VRT123', currency: 'USD', precision: 2, appId: '1089', now: () => timestamp, mayTrade: jest.fn(() => true), isContractEligible: jest.fn(async () => true), isCurrentSignal: jest.fn(() => true) };
    const controller = new TradeController(api, journal, environment);
    const emit = (contractId: number, profit: number, buyPrice: number) => listener({ data: { msg_type: 'proposal_open_contract', proposal_open_contract: { contract_id: contractId, is_sold: 1, profit, buy_price: buyPrice, currency: 'USD' } } });
    return { controller, environment, send, api, journal, storage, emit };
};

describe('independent trade controller', () => {
    it('takes a synchronous global lock and persists the pending purchase before buying', async () => {
        const { controller, send, journal, emit } = setup();
        let resolveProposal!: (value: Record<string, unknown>) => void;
        send.mockImplementationOnce(() => new Promise(resolve => { resolveProposal = resolve; }));
        expect(controller.start()).toBe(true);
        const first = controller.signal(under);
        expect(await controller.signal(over)).toBe(false);
        expect(send).toHaveBeenCalledTimes(1);
        resolveProposal({ proposal: { id: 'proposal', ask_price: 1, payout: 1.39 } });
        send.mockImplementationOnce(async request => {
            expect(request.buy).toBe('proposal');
            expect(journal.snapshot().pending?.phase).toBe('buying');
            return { buy: { contract_id: 123 } };
        });
        expect(await first).toBe(true);
        expect(journal.snapshot().pending?.contractId).toBe(123);
        expect(await controller.signal(over)).toBe(false);
        emit(123, 0.39, 1);
        emit(123, 0.39, 1);
        expect(journal.snapshot().history).toHaveLength(1);
        expect(journal.recovery().sessionProfit).toBe(39n);
        expect(controller.snapshot().status).toBe('running');
        controller.dispose();
    });

    it('stopping while a proposal is pending prevents the purchase', async () => {
        const { controller, send, journal } = setup();
        let resolveProposal!: (value: Record<string, unknown>) => void;
        send.mockImplementationOnce(() => new Promise(resolve => { resolveProposal = resolve; }));
        controller.start();
        const pending = controller.signal(under);
        await Promise.resolve();
        controller.stop();
        resolveProposal({ proposal: { id: 'proposal', ask_price: 1, payout: 1.39 } });
        expect(await pending).toBe(false);
        expect(send.mock.calls.some(([request]) => !!request.buy)).toBe(false);
        expect(journal.snapshot().pending).toBeNull();
        controller.dispose();
    });

    it('does not request a proposal when the contract is unavailable', async () => {
        const { controller, environment, send } = setup();
        (environment.isContractEligible as jest.Mock).mockResolvedValue(false);
        controller.start();
        expect(await controller.signal(under)).toBe(false);
        expect(send).not.toHaveBeenCalled();
        expect(controller.snapshot().reason).toMatch(/not available/i);
        controller.dispose();
    });

    it('honours a synchronous stop triggered by the buying status observer', async () => {
        const { controller, api, journal, environment, send } = setup();
        controller.dispose();
        const stoppedController: TradeController = new TradeController(api, journal, environment, state => {
            if (state.status === 'buying') stoppedController.stop();
        });
        stoppedController.start();
        expect(await stoppedController.signal(under)).toBe(false);
        expect(send.mock.calls.some(([request]) => !!request.buy)).toBe(false);
        expect(journal.snapshot().pending).toBeNull();
        stoppedController.dispose();
    });

    it('does not buy if the pending trade cannot be persisted', async () => {
        const { controller, send, storage } = setup();
        controller.start();
        storage.setItem = () => { throw new Error('Storage unavailable'); };
        expect(await controller.signal(under)).toBe(false);
        expect(send.mock.calls.some(([request]) => !!request.buy)).toBe(false);
        expect(controller.snapshot().status).toBe('stopped');
        controller.dispose();
    });

    it('never buys a stale signal or a proposal that fails payout validation', async () => {
        const { controller, environment, send, journal } = setup();
        controller.start();
        send.mockResolvedValueOnce({ proposal: { id: 'proposal', ask_price: 1, payout: 1.38 } });
        expect(await controller.signal(under)).toBe(false);
        expect(send.mock.calls.some(([request]) => !!request.buy)).toBe(false);
        (environment.isCurrentSignal as jest.Mock).mockReturnValueOnce(true).mockReturnValue(false);
        expect(await controller.signal(under)).toBe(false);
        expect(journal.snapshot().pending).toBeNull();
        expect(send.mock.calls.some(([request]) => !!request.buy)).toBe(false);
        controller.dispose();
    });

    it('does not buy a proposal with the wrong market, contract type or barrier', async () => {
        const { controller, send } = setup();
        controller.start();
        send.mockResolvedValueOnce({ proposal: { id: 'proposal', ask_price: 1, payout: 1.39, contract_details: { barrier: '2' } }, echo_req: { underlying_symbol: '1HZ10V', contract_type: 'DIGITUNDER', barrier: '7' } });
        expect(await controller.signal(under)).toBe(false);
        expect(send.mock.calls.some(([request]) => !!request.buy)).toBe(false);
        expect(controller.snapshot().reason).toMatch(/does not match/i);
        controller.dispose();
    });

    it('suspends a lost buy response and never retries or guesses from an ambiguous statement', async () => {
        const { controller, send, journal, api } = setup();
        controller.start();
        send.mockResolvedValueOnce({ proposal: { id: 'proposal', ask_price: 1, payout: 1.39 } });
        send.mockRejectedValueOnce(new Error('Disconnected while buying'));
        expect(await controller.signal(under)).toBe(false);
        expect(journal.snapshot().pending?.phase).toBe('buying');
        expect(controller.snapshot().status).toBe('reconciling');
        expect(send.mock.calls.some(([request]) => !!request.statement)).toBe(true);
        expect(controller.start()).toBe(false);
        expect(await controller.reconcile(api)).toBe(false);
        expect(journal.snapshot().pending?.phase).toBe('buying');
        expect(send.mock.calls.filter(([request]) => !!request.buy)).toHaveLength(1);
        controller.dispose();
    });

    it('preserves the pending purchase if the component is disposed while buying', async () => {
        const { controller, send, journal } = setup();
        let finishBuy!: (value: Record<string, unknown>) => void;
        controller.start();
        send.mockResolvedValueOnce({ proposal: { id: 'proposal', ask_price: 1, payout: 1.39 } });
        send.mockImplementationOnce(() => new Promise(resolve => { finishBuy = resolve; }));
        const attempt = controller.signal(under);
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(journal.snapshot().pending?.phase).toBe('buying');
        controller.dispose();
        finishBuy({ buy: { contract_id: 123 } });
        expect(await attempt).toBe(false);
        expect(journal.snapshot().pending?.phase).toBe('buying');
        expect(send.mock.calls.filter(([request]) => !!request.buy)).toHaveLength(1);
    });

    it('checks every statement page before identifying an uncertain purchase', async () => {
        const { controller, send, journal, api } = setup();
        journal.reserve({ phase: 'buying', proposalId: 'old', symbol: '1HZ10V', contractType: 'DIGITUNDER', stake: '100', payout: '139', entryDigit: 1, entryPercentage: 12, dominantGroup: 'A', recoveryStep: 0, startedAt: timestamp, shortcode: 'same-contract' });
        const match = { action_type: 'buy', app_id: '1089', shortcode: 'same-contract', amount: '-1.00', transaction_time: 1_700_000_000, contract_id: 123 };
        send.mockImplementation(async request => {
            if (request.statement) return { statement: { transactions: request.offset === 0 ? [match, ...Array(99).fill({ action_type: 'deposit' })] : [{ ...match, contract_id: 124 }] } };
            return {};
        });
        expect(await controller.reconcile(api)).toBe(false);
        expect(controller.snapshot().reason).toMatch(/multiple/i);
        expect(journal.snapshot().pending?.phase).toBe('buying');
        expect(send.mock.calls.filter(([request]) => !!request.statement)).toHaveLength(2);
        expect(send.mock.calls.some(([request]) => !!request.proposal_open_contract)).toBe(false);
        controller.dispose();
    });

    it('clears only a confirmed server rejection and waits for another fresh signal', async () => {
        const { controller, send, journal } = setup();
        controller.start();
        send.mockResolvedValueOnce({ proposal: { id: 'proposal', ask_price: 1, payout: 1.39 } });
        send.mockRejectedValueOnce({ msg_type: 'buy', echo_req: { buy: 'proposal' }, error: { code: 'InsufficientBalance', message: 'Insufficient balance' } });
        expect(await controller.signal(under)).toBe(false);
        expect(journal.snapshot().pending).toBeNull();
        expect(send.mock.calls.filter(([request]) => !!request.buy)).toHaveLength(1);
        expect(controller.snapshot().status).toBe('stopped');
        controller.dispose();
    });

    it('backs off after a rate-limit response instead of retrying every tick', async () => {
        const { controller, send } = setup();
        controller.start();
        send.mockRejectedValueOnce({ error: { code: 'RateLimit', message: 'Slow down' } });
        expect(await controller.signal(under)).toBe(false);
        expect(await controller.signal(over)).toBe(false);
        expect(send.mock.calls.filter(([request]) => !!request.proposal)).toHaveLength(1);
        controller.dispose();
    });

    it('uses one recovery balance across a different market and direction', async () => {
        const { controller, send, journal, emit } = setup();
        controller.start();
        expect(await controller.signal(under)).toBe(true);
        emit(123, -1, 1);
        expect(journal.recovery().cycleProfit).toBe(-100n);
        send.mockResolvedValueOnce({ proposal: { id: 'second', ask_price: 3.57, payout: 4.96 } });
        send.mockResolvedValueOnce({ buy: { contract_id: 124 } });
        expect(await controller.signal(over)).toBe(true);
        const proposals = send.mock.calls.map(([request]) => request).filter(request => request.proposal);
        expect(proposals[1]).toMatchObject({ amount: 3.57, underlying_symbol: '1HZ25V', contract_type: 'DIGITOVER', barrier: '2' });
        emit(124, 1.39, 3.57);
        expect(journal.recovery()).toEqual({ sessionProfit: 39n, cycleProfit: 0n, recoverySteps: 0 });
        controller.dispose();
    });

    it('does not restart an exhausted recovery sequence just because losses were partly recovered to zero', () => {
        const { controller, journal, api, environment } = setup();
        controller.dispose();
        const trade = { phase: 'buying' as const, symbol: '1HZ10V', contractType: 'DIGITUNDER' as const, entryDigit: 1, entryPercentage: 12, dominantGroup: 'A' as const, startedAt: timestamp };
        journal.reserve({ ...trade, proposalId: 'one', stake: '100', payout: '139', recoveryStep: 0 }); journal.confirm(1); journal.settle(1, -100n, timestamp);
        journal.reserve({ ...trade, proposalId: 'two', stake: '357', payout: '496', recoveryStep: 1 }); journal.confirm(2); journal.settle(2, -357n, timestamp);
        journal.reserve({ ...trade, proposalId: 'three', stake: '1272', payout: '1768', recoveryStep: 2 }); journal.confirm(3); journal.settle(3, 457n, timestamp);
        const restored = new TradeController(api, journal, environment);
        expect(restored.start()).toBe(false);
        expect(restored.snapshot().reason).toMatch(/maximum recovery steps/i);
        restored.dispose();
    });

    it('reconciles a known contract after refresh and applies duplicate settlement only once', async () => {
        const { controller, journal, api, emit, storage } = setup();
        controller.start();
        await controller.signal(under);
        controller.dispose();
        const restored = new TradingJournal(storage, 'VRT123', 'USD', 2, settings);
        const environment: TradeEnvironment = { accountId: 'VRT123', currency: 'USD', precision: 2, appId: '1089', now: () => timestamp, mayTrade: () => true, isContractEligible: async () => true, isCurrentSignal: () => true };
        const resumed = new TradeController(api, restored, environment);
        expect(resumed.start()).toBe(false);
        expect(await resumed.reconcile(api)).toBe(false);
        emit(123, -1, 1);
        emit(123, -1, 1);
        expect(restored.snapshot().history).toHaveLength(1);
        expect(restored.recovery().cycleProfit).toBe(-100n);
        expect(journal.snapshot().history).toHaveLength(0);
        resumed.dispose();
    });

    it('keeps a confirmed contract locked if tracking disconnects and reconciles it without another buy', async () => {
        const { controller, journal, api, send } = setup();
        controller.start();
        send.mockResolvedValueOnce({ proposal: { id: 'proposal', ask_price: 1, payout: 1.39 } });
        send.mockResolvedValueOnce({ buy: { contract_id: 123 } });
        send.mockRejectedValueOnce(new Error('Connection closed'));
        expect(await controller.signal(under)).toBe(false);
        expect(controller.snapshot().status).toBe('reconciling');
        expect(journal.snapshot().pending).toMatchObject({ phase: 'open', contractId: 123 });
        send.mockResolvedValueOnce({ subscription: { id: 'restored' }, proposal_open_contract: { contract_id: 123, is_sold: 1, currency: 'USD', buy_price: 1, profit: -1 } });
        expect(await controller.reconcile(api)).toBe(true);
        expect(journal.snapshot().pending).toBeNull();
        expect(journal.recovery().sessionProfit).toBe(-100n);
        expect(send.mock.calls.filter(([request]) => !!request.buy)).toHaveLength(1);
        controller.dispose();
    });
});

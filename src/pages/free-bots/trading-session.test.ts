import { selectBestMarket } from './market-selection';
import { TradeApi } from './trade-controller';
import { PendingTrade, TradingJournal } from './trading-journal';
import { ExclusiveLockProvider } from './trading-lease';
import { parsePayoutRate, RiskSettings } from './trading-risk';
import { IndexedJournalStorage, SessionDependencies, TradingSession } from './trading-session';
import { MarketView } from './use-market-scanner';

const now = 1_700_000_000_500;
const settings: RiskSettings = { initialStake: 100n, maxStake: 1500n, stopLoss: 2500n, takeProfit: 1000n, maxRecoverySteps: 2, payoutRate: parsePayoutRate('39') };
const market = (symbol: string, groupA: number, groupB: number, digit: number): MarketView => ({
    symbol, name: symbol, precision: 2, price: 100, size: 1000, connected: true, error: '', status: 'Analyzing',
    lastTickEpoch: 1_700_000_000, lastTickReceivedAt: now,
    analysis: { counts: Array(10).fill(100), digit, groupA, groupB, percentage: 12, signal: digit < 5 ? 'UNDER 7' : 'OVER 2' },
});
const createStorage = (): IndexedJournalStorage => {
    const data = new Map<string, string>();
    return { get length() { return data.size; }, key: index => [...data.keys()][index] ?? null,
        getItem: key => data.get(key) ?? null, setItem: (key, value) => { data.set(key, value); } };
};
const createLocks = (): ExclusiveLockProvider => {
    let held = false;
    return { request: async (_name, _options, callback) => {
        if (held) { await callback(null); return; }
        held = true;
        try { await callback({}); } finally { held = false; }
    } };
};
const createApi = () => {
    let listener: (event: { data: Record<string, unknown> }) => void = () => {};
    let contractId = 100;
    const send = jest.fn(async (request: Record<string, unknown>): Promise<Record<string, unknown>> => {
        if (request.contracts_for) return { contracts_for: { available: ['DIGITUNDER', 'DIGITOVER'].map(contract_type => ({ contract_type, underlying_symbol: request.contracts_for, min_contract_duration: '1t', max_contract_duration: '10t', last_digit_range: [2, 7] })) } };
        if (request.proposal) return { proposal: { id: 'proposal', ask_price: request.amount, payout: Number((Number(request.amount) * 1.39).toFixed(2)) } };
        if (request.buy) return { buy: { contract_id: ++contractId } };
        if (request.proposal_open_contract) return { subscription: { id: 'contract-stream' }, proposal_open_contract: { contract_id: request.contract_id, is_sold: 0 } };
        return {};
    });
    const api: TradeApi = { send, onMessage: () => ({ subscribe: handler => { listener = handler; return { unsubscribe: jest.fn() }; } }) };
    const settle = (profit: number) => listener({ data: { msg_type: 'proposal_open_contract', proposal_open_contract: { contract_id: 101, is_sold: 1, currency: 'USD', buy_price: 1, profit } } });
    return { api, send, settle };
};

const setup = () => {
    const storage = createStorage();
    const locks = createLocks();
    const { api, send, settle } = createApi();
    const markets = [market('1HZ10V', 3, 2, 1), market('1HZ50V', 4, 1, 2)];
    const onState = jest.fn();
    const dependencies: SessionDependencies = { accountId: 'VRT123', currency: 'USD', precision: 2, appId: '1089', storage, locks,
        currentAccount: () => 'VRT123', isConnected: () => true, currentApi: () => api,
        verifyAccount: async () => true,
        getBestMarket: () => selectBestMarket(markets, now), getMarket: symbol => markets.find(item => item.symbol === symbol) ?? null,
        now: () => now, onState };
    return { storage, locks, api, send, settle, markets, onState, dependencies };
};

describe('independent trading session', () => {
    it('acquires the browser lease and immediately tries the strongest current market', async () => {
        const { dependencies, send, markets, settle } = setup();
        const session = new TradingSession(dependencies);
        expect(await session.start(settings)).toBe(true);
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(send.mock.calls.map(([request]) => request).find(request => request.proposal)).toMatchObject({ underlying_symbol: '1HZ50V', contract_type: 'DIGITUNDER', barrier: '7' });
        expect(send.mock.calls.filter(([request]) => request.buy)).toHaveLength(1);
        session.onMarket(markets[0]);
        await Promise.resolve();
        expect(send.mock.calls.filter(([request]) => request.buy)).toHaveLength(1);
        session.stop();
        settle(-1);
        session.onMarket(markets[0]);
        expect(send.mock.calls.filter(([request]) => request.buy)).toHaveLength(1);
        session.dispose();
    });
    it('waits for a fresh signal when no market qualifies at startup', async () => {
        const { dependencies, send, markets } = setup();
        markets.forEach(item => { item.connected = false; });
        const session = new TradingSession(dependencies);
        expect(await session.start(settings)).toBe(true);
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(send.mock.calls.filter(([request]) => request.proposal || request.buy)).toHaveLength(0);
        markets[0].connected = true;
        session.onMarket(markets[0]);
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(send.mock.calls.map(([request]) => request).find(request => request.proposal)).toMatchObject({ underlying_symbol: '1HZ10V' });
        expect(send.mock.calls.filter(([request]) => request.buy)).toHaveLength(1);
        session.dispose();
    });
    it('discards an initial selection that becomes stale while eligibility is checked', async () => {
        const { dependencies, send, markets } = setup();
        const originalSend = send.getMockImplementation()!;
        let releaseEligibility!: (response: Record<string, unknown>) => void;
        send.mockImplementationOnce(request => request.contracts_for
            ? new Promise(resolve => { releaseEligibility = resolve; }) : originalSend(request));
        const session = new TradingSession(dependencies);
        expect(await session.start(settings)).toBe(true);
        expect(releaseEligibility).toBeDefined();
        markets[1].lastTickReceivedAt = now - 3000;
        releaseEligibility({ contracts_for: { available: [{ contract_type: 'DIGITUNDER', underlying_symbol: '1HZ50V', min_contract_duration: '1t', max_contract_duration: '10t', last_digit_range: [2, 7] }] } });
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(send.mock.calls.filter(([request]) => request.proposal || request.buy)).toHaveLength(0);
        session.onMarket(markets[0]);
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(send.mock.calls.map(([request]) => request).find(request => request.proposal)).toMatchObject({ underlying_symbol: '1HZ10V' });
        expect(send.mock.calls.filter(([request]) => request.buy)).toHaveLength(1);
        session.dispose();
    });
    it('prevents simultaneous sessions and keeps the lease while a stopped contract is open', async () => {
        const { dependencies, settle } = setup();
        const first = new TradingSession(dependencies);
        const second = new TradingSession(dependencies);
        expect(await first.start(settings)).toBe(true);
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(await second.start(settings)).toBe(false);
        first.stop();
        expect(await second.start(settings)).toBe(false);
        settle(-1);
        await Promise.resolve();
        await Promise.resolve();
        expect(await second.start(settings)).toBe(true);
        second.dispose();
        first.dispose();
    });
    it('does not duplicate an existing contract stream and resumes with a fresh recovery signal', async () => {
        const { dependencies, api, send, settle, markets } = setup();
        const session = new TradingSession(dependencies);
        expect(await session.start(settings)).toBe(true);
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(await session.reconnect(api)).toBe(false);
        expect(send.mock.calls.filter(([request]) => request.proposal_open_contract)).toHaveLength(1);
        settle(-1);
        session.onMarket(markets[0]);
        await new Promise(resolve => setTimeout(resolve, 0));
        const proposals = send.mock.calls.map(([request]) => request).filter(request => request.proposal);
        expect(proposals[1]).toMatchObject({ underlying_symbol: '1HZ10V', amount: 3.57 });
        expect(send.mock.calls.filter(([request]) => request.buy)).toHaveLength(2);
        session.dispose();
    });
    it('keeps a contract unresolved when the reconnected account cannot be verified', async () => {
        const { dependencies, api, send, settle } = setup();
        const verifyAccount = jest.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
        const session = new TradingSession({ ...dependencies, verifyAccount });
        expect(await session.start(settings)).toBe(true);
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(await session.reconnect(api)).toBe(false);
        settle(-1);
        expect(dependencies.onState).toHaveBeenCalledWith(expect.objectContaining({ status: 'reconciling' }));
        expect(send.mock.calls.filter(([request]) => request.buy)).toHaveLength(1);
        expect(session.hasPending()).toBe(true);
        session.dispose();
    });
    it('suspends a different account while a previous purchase is unresolved', async () => {
        const { dependencies, storage, send } = setup();
        const previous = new TradingJournal(storage, 'VRTOTHER', 'USD', 2, settings);
        const pending: PendingTrade = { phase: 'buying', proposalId: 'previous', symbol: '1HZ10V', contractType: 'DIGITUNDER', stake: '100', payout: '139', entryDigit: 1, entryPercentage: 12, dominantGroup: 'A', recoveryStep: 0, startedAt: now };
        previous.reserve(pending);
        const session = new TradingSession(dependencies);
        expect(await session.start(settings)).toBe(false);
        expect(dependencies.onState).toHaveBeenCalledWith(expect.objectContaining({ reason: expect.stringMatching(/another account/i) }));
        expect(send).not.toHaveBeenCalled();
        session.dispose();
    });
    it('fails closed if the browser cannot provide an exclusive lease', async () => {
        const { dependencies, send } = setup();
        const session = new TradingSession({ ...dependencies, locks: undefined });
        expect(await session.start(settings)).toBe(false);
        expect(send).not.toHaveBeenCalled();
    });
    it('does not propose or buy when the connected account cannot be verified', async () => {
        const { dependencies, send } = setup();
        const session = new TradingSession({ ...dependencies, verifyAccount: async () => false });
        expect(await session.start(settings)).toBe(false);
        expect(send).not.toHaveBeenCalled();
        expect(dependencies.onState).toHaveBeenCalledWith(expect.objectContaining({ reason: expect.stringMatching(/could not be verified/i) }));
        session.dispose();
    });
    it('aborts if the account changes while connection verification is pending', async () => {
        const { dependencies, send } = setup();
        let account = 'VRT123';
        let finishVerification!: (verified: boolean) => void;
        const session = new TradingSession({ ...dependencies, currentAccount: () => account,
            verifyAccount: () => new Promise(resolve => { finishVerification = resolve; }) });
        const starting = session.start(settings);
        for (let attempt = 0; attempt < 5 && !finishVerification; attempt += 1) await Promise.resolve();
        expect(finishVerification).toBeDefined();
        account = 'CR999';
        finishVerification(true);
        expect(await starting).toBe(false);
        expect(send).not.toHaveBeenCalled();
        session.dispose();
    });
});

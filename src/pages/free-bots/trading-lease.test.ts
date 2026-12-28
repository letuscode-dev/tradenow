import { ExclusiveLockProvider, TradingLease } from './trading-lease';

const createProvider = (): ExclusiveLockProvider => {
    let held = false;
    return { request: async (_name, _options, callback) => {
        if (held) { await callback(null); return; }
        held = true;
        try { await callback({}); } finally { held = false; }
    } };
};

describe('browser trading lease', () => {
    it('allows only one session across instances and releases it when finished', async () => {
        const provider = createProvider();
        const first = new TradingLease(provider);
        const second = new TradingLease(provider);
        expect(await first.acquire()).toBe(true);
        expect(await second.acquire()).toBe(false);
        first.release();
        await Promise.resolve();
        await Promise.resolve();
        expect(await second.acquire()).toBe(true);
        second.release();
    });
    it('fails closed when the browser has no lock provider', async () => {
        const lease = new TradingLease(undefined);
        expect(await lease.acquire()).toBe(false);
        expect(lease.isHeld()).toBe(false);
    });
    it('fails closed if the browser rejects the lock request synchronously', async () => {
        const lease = new TradingLease({ request: () => { throw new Error('Unavailable'); } });
        expect(await lease.acquire()).toBe(false);
        expect(lease.isHeld()).toBe(false);
    });
    it('does not acquire if cancelled while the browser is deciding', async () => {
        let finish!: (lock: unknown | null) => void;
        const provider: ExclusiveLockProvider = { request: async (_name, _options, callback) => {
            const lock = await new Promise<unknown | null>(resolve => { finish = resolve; });
            await callback(lock);
        } };
        const lease = new TradingLease(provider);
        const pending = lease.acquire();
        lease.release();
        finish({});
        expect(await pending).toBe(false);
        expect(lease.isHeld()).toBe(false);
    });
});

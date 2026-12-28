import { DigitAnalysis } from './digit-analysis';
import { selectBestMarket } from './market-selection';

const now = 1_700_000_000_500;
const candidate = (symbol: string, groupA: number, groupB: number, percentage: number, age = 100) => ({
    symbol, connected: true, size: 1000, lastTickEpoch: Math.floor((now - age) / 1000), lastTickReceivedAt: now - age,
    analysis: { counts: Array(10).fill(100), digit: 0, groupA, groupB, percentage, signal: 'UNDER 7' } as DigitAnalysis,
});

describe('fresh market selection', () => {
    it('prefers dominance before frequency, then the latest tick', () => {
        const markets = [candidate('10', 3, 2, 11.2), candidate('50', 4, 1, 11.5), candidate('100', 2, 4, 11.8)];
        expect(selectBestMarket(markets, now)?.symbol).toBe('50');
        expect(selectBestMarket([candidate('low', 4, 1, 11), candidate('high', 4, 1, 12)], now)?.symbol).toBe('high');
        expect(selectBestMarket([candidate('older', 4, 1, 12, 1200), candidate('newer', 4, 1, 12, 100)], now)?.symbol).toBe('newer');
    });

    it('rejects stale, disconnected, incomplete and non-signalling markets', () => {
        const stale = candidate('stale', 4, 1, 12, 3000);
        const disconnected = { ...candidate('disconnected', 4, 1, 12), connected: false };
        const incomplete = { ...candidate('incomplete', 4, 1, 12), size: 999 };
        const waiting = candidate('waiting', 4, 1, 12);
        waiting.analysis = { ...waiting.analysis, signal: null };
        expect(selectBestMarket([stale, disconnected, incomplete, waiting], now)).toBeNull();
        expect(selectBestMarket([candidate('future', 4, 1, 12, -100)], now)).toBeNull();
    });
});

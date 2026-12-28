import { DigitAnalysis, HISTORY_SIZE } from './digit-analysis';

export const MAX_SIGNAL_AGE_MS = 2500;

export type SignalCandidate = {
    connected: boolean;
    size: number;
    lastTickEpoch: number;
    lastTickReceivedAt: number;
    analysis: DigitAnalysis;
};

/** Select from current, fully initialized signals without changing market state. */
export function selectBestMarket<T extends SignalCandidate>(markets: T[], now: number): T | null {
    const valid = markets.filter(market => {
        const receiveAge = now - market.lastTickReceivedAt;
        const tickAge = now - market.lastTickEpoch * 1000;
        return market.connected && market.size === HISTORY_SIZE && !!market.analysis.signal &&
            market.analysis.percentage !== null && market.lastTickReceivedAt > 0 && market.lastTickEpoch > 0 &&
            receiveAge >= 0 && receiveAge <= MAX_SIGNAL_AGE_MS && tickAge >= -1000 && tickAge <= MAX_SIGNAL_AGE_MS + 1000;
    });
    valid.sort((left, right) => {
        const strength = (market: T) => Math.abs(market.analysis.groupA - market.analysis.groupB);
        return strength(right) - strength(left) ||
            (right.analysis.percentage ?? 0) - (left.analysis.percentage ?? 0) ||
            right.lastTickEpoch - left.lastTickEpoch || right.lastTickReceivedAt - left.lastTickReceivedAt;
    });
    return valid[0] ?? null;
}

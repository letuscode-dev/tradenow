import { TradingJournal } from './trading-journal';
import { nextStake } from './trading-risk';

/** Statistics derive from the persisted settlement journal, not optimistic buy responses. */
export function getTradingStatistics(journal: TradingJournal, marketsScanned: number) {
    const snapshot = journal.snapshot();
    const settings = journal.settings();
    const recovery = journal.recovery();
    const wins = snapshot.history.filter(trade => BigInt(trade.profit) > 0n).length;
    const losses = snapshot.history.filter(trade => BigInt(trade.profit) < 0n).length;
    return {
        marketsScanned,
        currency: snapshot.currency,
        precision: snapshot.precision,
        activeMarket: snapshot.pending?.symbol ?? null,
        contractType: snapshot.pending?.contractType ?? null,
        initialStake: settings.initialStake,
        currentStake: snapshot.pending ? BigInt(snapshot.pending.stake) : null,
        nextStake: nextStake(settings, recovery),
        trades: snapshot.history.length,
        wins,
        losses,
        winRate: snapshot.history.length ? wins / snapshot.history.length * 100 : 0,
        sessionProfit: recovery.sessionProfit,
        unrecoveredLoss: recovery.cycleProfit < 0n ? -recovery.cycleProfit : 0n,
        recoverySteps: recovery.recoverySteps,
        takeProfit: settings.takeProfit,
        stopLoss: settings.stopLoss,
        history: snapshot.history,
    };
}

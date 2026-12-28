/** Amounts are integer currency units so recovery stakes never round down. */
export type PayoutRate = { numerator: bigint; denominator: bigint };

export type RiskSettings = {
    initialStake: bigint;
    maxStake: bigint;
    stopLoss: bigint;
    takeProfit: bigint;
    maxRecoverySteps: number;
    payoutRate: PayoutRate;
};

export type RecoveryState = {
    sessionProfit: bigint;
    cycleProfit: bigint;
    recoverySteps: number;
};

const ceilDivide = (numerator: bigint, denominator: bigint) => {
    if (numerator < 0n || denominator <= 0n) throw new Error('Invalid recovery calculation');
    return (numerator + denominator - 1n) / denominator;
};

export function parseCurrencyUnits(value: string, precision: number): bigint {
    if (!Number.isInteger(precision) || precision < 0 || precision > 8) throw new Error('Unsupported currency precision');
    const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value.trim());
    if (!match || match[2].length > 18) throw new Error('Invalid currency amount');
    const fraction = match[3] || '';
    if (fraction.slice(precision).replace(/0/g, '')) throw new Error('Amount exceeds currency precision');
    const units = BigInt(match[2]) * 10n ** BigInt(precision) + BigInt(fraction.slice(0, precision).padEnd(precision, '0') || '0');
    return match[1] ? -units : units;
}

export function formatCurrencyUnits(value: bigint, precision: number): string {
    if (!Number.isInteger(precision) || precision < 0 || precision > 8) throw new Error('Unsupported currency precision');
    const negative = value < 0n;
    const absolute = negative ? -value : value;
    const factor = 10n ** BigInt(precision);
    return `${negative ? '-' : ''}${absolute / factor}${precision ? `.${(absolute % factor).toString().padStart(precision, '0')}` : ''}`;
}

/** Deriv can return amounts as strings or numbers, including small numeric values. */
export function parseApiCurrencyUnits(value: unknown, precision: number): bigint {
    if (!Number.isInteger(precision) || precision < 0 || precision > 8) throw new Error('Unsupported currency precision');
    if (typeof value === 'string') return parseCurrencyUnits(value, precision);
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Invalid contract amount');
    const fixed = value.toFixed(precision);
    if (Number(fixed) !== value) throw new Error('Contract amount exceeds currency precision');
    return parseCurrencyUnits(fixed, precision);
}

/** The entered payout is a net-profit percentage, e.g. 39 means 0.39. */
export function parsePayoutRate(value: string): PayoutRate {
    const match = /^(\d+)(?:\.(\d{1,6}))?$/.exec(value.trim());
    if (!match || match[1].length > 3) throw new Error('Invalid payout percentage');
    const fraction = match[2] || '';
    const scale = 10n ** BigInt(fraction.length);
    const numerator = BigInt(match[1]) * scale + BigInt(fraction || '0');
    if (numerator <= 0n || numerator > 100n * scale) throw new Error('Payout percentage must be above 0 and at most 100');
    return { numerator, denominator: 100n * scale };
}

export function validateRiskSettings(settings: RiskSettings): void {
    if (settings.initialStake <= 0n || settings.maxStake <= 0n || settings.stopLoss <= 0n || settings.takeProfit <= 0n) throw new Error('Stake and risk limits must be positive');
    if (settings.initialStake > settings.maxStake) throw new Error('Initial stake exceeds maximum stake');
    if (!Number.isSafeInteger(settings.maxRecoverySteps) || settings.maxRecoverySteps < 0 || settings.maxRecoverySteps > 100) throw new Error('Invalid maximum recovery steps');
    if (settings.payoutRate.numerator <= 0n || settings.payoutRate.denominator <= 0n || settings.payoutRate.numerator > settings.payoutRate.denominator) throw new Error('Invalid payout rate');
}

export function targetReached(settings: RiskSettings, cycleProfit: bigint): boolean {
    return cycleProfit * settings.payoutRate.denominator >= settings.initialStake * settings.payoutRate.numerator;
}

export function nextStake(settings: RiskSettings, state: RecoveryState): bigint {
    validateRiskSettings(settings);
    const unrecoveredLoss = state.cycleProfit < 0n ? -state.cycleProfit : 0n;
    return settings.initialStake + ceilDivide(unrecoveredLoss * settings.payoutRate.denominator, settings.payoutRate.numerator);
}

/** Returns an exact reason, or null when the next trade is within the session limits. */
export function riskLimitReason(settings: RiskSettings, state: RecoveryState, stake: bigint, isRecovery: boolean): string | null {
    validateRiskSettings(settings);
    if (state.sessionProfit >= settings.takeProfit) return 'Take profit reached.';
    if (state.sessionProfit <= -settings.stopLoss) return 'Stop loss reached.';
    if (isRecovery && state.recoverySteps >= settings.maxRecoverySteps) return 'Maximum recovery steps reached.';
    if (stake <= 0n) return 'Stake must be positive.';
    if (stake > settings.maxStake) return 'Required stake exceeds maximum stake.';
    if (state.sessionProfit - stake < -settings.stopLoss) return 'Stake would exceed the remaining stop-loss allowance.';
    return null;
}

/** A proposal must cover the outstanding loss and the original target profit. */
export function proposalCoversRecovery(settings: RiskSettings, state: RecoveryState, requestedStake: bigint, ask: bigint, payout: bigint): boolean {
    if (ask !== requestedStake || payout <= ask) return false;
    const unrecoveredLoss = state.cycleProfit < 0n ? -state.cycleProfit : 0n;
    const netWin = payout - ask;
    return (netWin - unrecoveredLoss) * settings.payoutRate.denominator >= settings.initialStake * settings.payoutRate.numerator;
}

/** Applies the actual settled profit, preserving partial recovery until its target is met. */
export function settleRecovery(settings: RiskSettings, state: RecoveryState, profit: bigint, wasRecovery: boolean): RecoveryState {
    const updated: RecoveryState = {
        sessionProfit: state.sessionProfit + profit,
        cycleProfit: state.cycleProfit + profit,
        recoverySteps: state.recoverySteps + (wasRecovery ? 1 : 0),
    };
    if (targetReached(settings, updated.cycleProfit)) return { ...updated, cycleProfit: 0n, recoverySteps: 0 };
    return updated;
}

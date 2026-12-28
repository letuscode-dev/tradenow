export const HISTORY_SIZE = 1000;

export type DigitAnalysis = {
    counts: number[];
    digit: number | null;
    groupA: number;
    groupB: number;
    percentage: number | null;
    signal: 'UNDER 7' | 'OVER 2' | null;
};

/** Format with the market's pip precision so significant trailing zeroes survive. */
export function lastDigit(price: number | string, precision: number): number | null {
    const value = Number(price);
    if (!Number.isFinite(value) || !Number.isInteger(precision) || precision < 0 || precision > 20) return null;
    return Number(value.toFixed(precision).slice(-1));
}

export function precisionFromPip(pip: number): number | null {
    if (!Number.isFinite(pip) || pip <= 0) return null;
    const precision = -Math.log10(pip);
    return Number.isInteger(precision) && precision >= 0 && precision <= 20 ? precision : null;
}

export function analyzeDigits(digits: number[], threshold: number): DigitAnalysis {
    const counts = Array<number>(10).fill(0);
    digits.forEach(digit => { if (Number.isInteger(digit) && digit >= 0 && digit <= 9) counts[digit] += 1; });
    const digit = digits.length ? digits[digits.length - 1] : null;
    const groupA = counts.slice(0, 5).filter(count => count > HISTORY_SIZE / 10).length;
    const groupB = counts.slice(5).filter(count => count > HISTORY_SIZE / 10).length;
    const percentage = digit === null ? null : counts[digit] / HISTORY_SIZE * 100;
    let signal: DigitAnalysis['signal'] = null;
    if (digits.length === HISTORY_SIZE && digit !== null && percentage !== null && percentage > 10 && percentage >= threshold) {
        if (digit < 5 && groupA > groupB) signal = 'UNDER 7';
        if (digit >= 5 && groupB > groupA) signal = 'OVER 2';
    }
    return { counts, digit, groupA, groupB, percentage, signal };
}

export function rollDigits(previous: number[], digit: number): number[] {
    return [...previous.slice(-(HISTORY_SIZE - 1)), digit];
}

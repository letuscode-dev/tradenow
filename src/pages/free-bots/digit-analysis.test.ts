import { analyzeDigits, lastDigit, precisionFromPip, rollDigits } from './digit-analysis';

const digitsFromCounts = (counts: number[], last: number) => {
    const digits = counts.flatMap((count, digit) => Array<number>(count).fill(digit));
    const index = digits.indexOf(last);
    digits.splice(index, 1);
    return [...digits, last];
};

describe('Digit Dominance analysis', () => {
    it('preserves trailing zeroes and respects market precision', () => {
        expect(lastDigit(123.4, 2)).toBe(0);
        expect(lastDigit(123.456, 2)).toBe(6);
        expect(precisionFromPip(0.001)).toBe(3);
        expect(precisionFromPip(0)).toBeNull();
    });
    it('keeps the newest 1000 digits in each rolling window', () => {
        const first = Array<number>(1000).fill(1);
        const second = Array<number>(1000).fill(2);
        expect(rollDigits(first, 3)).toEqual([...first.slice(1), 3]);
        expect(second).toEqual(Array<number>(1000).fill(2));
    });
    it('uses qualifying digit counts and a strict 10% boundary for UNDER 7', () => {
        const input = digitsFromCounts([120, 120, 110, 90, 90, 110, 100, 90, 90, 80], 0);
        expect(analyzeDigits(input, 12)).toMatchObject({ groupA: 3, groupB: 1, percentage: 12, signal: 'UNDER 7' });
        expect(analyzeDigits(input, 12.01).signal).toBeNull();
        expect(analyzeDigits(digitsFromCounts([120, 120, 110, 90, 90, 110, 100, 90, 90, 80], 6), 10).signal).toBeNull();
    });
    it('generates OVER 2 only for a qualifying higher digit in the dominant group', () => {
        const input = digitsFromCounts([110, 100, 90, 90, 80, 120, 120, 110, 90, 90], 5);
        expect(analyzeDigits(input, 10)).toMatchObject({ groupA: 1, groupB: 3, signal: 'OVER 2' });
        expect(analyzeDigits(digitsFromCounts([110, 100, 90, 90, 80, 120, 120, 110, 90, 90], 0), 10).signal).toBeNull();
    });
    it('does not signal with equal group counts or incomplete history', () => {
        const equal = digitsFromCounts([110, 90, 100, 100, 100, 110, 90, 100, 100, 100], 0);
        expect(analyzeDigits(equal, 10).signal).toBeNull();
        expect(analyzeDigits(equal.slice(1), 10).signal).toBeNull();
    });
});

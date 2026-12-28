import { ContractEligibility } from './contract-eligibility';

const under = { contract_type: 'DIGITUNDER', underlying_symbol: '1HZ10V', min_contract_duration: '1t', max_contract_duration: '10t', last_digit_range: [1, 2, 3, 4, 5, 6, 7, 8, 9] };
const over = { contract_type: 'DIGITOVER', underlying_symbol: '1HZ10V', min_contract_duration: '1t', max_contract_duration: '10t', last_digit_range: [0, 1, 2, 3, 4, 5, 6, 7, 8] };

describe('contract eligibility', () => {
    it('checks the market, direction, one-tick duration and fixed barriers', async () => {
        const send = jest.fn().mockResolvedValue({ contracts_for: { available: [under, over] } });
        const eligibility = new ContractEligibility({ send }, () => 1000);
        expect(await eligibility.allows('1HZ10V', 'DIGITUNDER')).toBe(true);
        expect(await eligibility.allows('1HZ10V', 'DIGITOVER')).toBe(true);
        expect(send).toHaveBeenCalledTimes(1);
        expect(await eligibility.allows('1HZ25V', 'DIGITUNDER')).toBe(false);
    });
    it('rejects missing barriers, non-tick contracts and malformed responses', async () => {
        const send = jest.fn().mockResolvedValueOnce({ contracts_for: { available: [{ ...under, last_digit_range: [1, 2] }, { ...over, min_contract_duration: '2t' }] } }).mockResolvedValueOnce({ contracts_for: {} });
        const eligibility = new ContractEligibility({ send }, () => 1000);
        expect(await eligibility.allows('1HZ10V', 'DIGITUNDER')).toBe(false);
        expect(await eligibility.allows('1HZ10V', 'DIGITOVER')).toBe(false);
        await expect(eligibility.allows('1HZ25V', 'DIGITUNDER')).rejects.toThrow(/eligibility/i);
    });
    it('refreshes stale results and shares concurrent requests', async () => {
        let time = 0;
        const send = jest.fn().mockResolvedValue({ contracts_for: { available: [under] } });
        const eligibility = new ContractEligibility({ send }, () => time);
        expect(await Promise.all([eligibility.allows('1HZ10V', 'DIGITUNDER'), eligibility.allows('1HZ10V', 'DIGITUNDER')])).toEqual([true, true]);
        expect(send).toHaveBeenCalledTimes(1);
        time = 60000;
        await eligibility.allows('1HZ10V', 'DIGITUNDER');
        expect(send).toHaveBeenCalledTimes(2);
    });
});

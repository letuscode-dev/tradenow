export type ContractType = 'DIGITUNDER' | 'DIGITOVER';
type Contract = { contract_type?: string; underlying_symbol?: string; min_contract_duration?: string; max_contract_duration?: string; last_digit_range?: number[] };
type EligibilityApi = { send: (request: Record<string, unknown>) => Promise<Record<string, unknown>> };

/** Eligibility checks do not touch the independent market-data subscriptions. */
export class ContractEligibility {
    private cache = new Map<string, { checkedAt: number; available: Contract[] }>();
    private pending = new Map<string, Promise<Contract[]>>();

    constructor(private readonly api: EligibilityApi, private readonly now: () => number) {}

    async allows(symbol: string, contractType: ContractType): Promise<boolean> {
        const cached = this.cache.get(symbol);
        let available: Contract[];
        if (cached && this.now() - cached.checkedAt >= 0 && this.now() - cached.checkedAt < 60000) available = cached.available;
        else {
            let request = this.pending.get(symbol);
            if (!request) {
                request = this.load(symbol);
                this.pending.set(symbol, request);
            }
            try { available = await request; } finally { if (this.pending.get(symbol) === request) this.pending.delete(symbol); }
        }
        const barrier = contractType === 'DIGITUNDER' ? 7 : 2;
        return available.some(contract => {
            const minimum = /^(\d+)t$/.exec(contract.min_contract_duration || '');
            const maximum = /^(\d+)t$/.exec(contract.max_contract_duration || '');
            return contract.contract_type === contractType && contract.underlying_symbol === symbol &&
                !!minimum && !!maximum && Number(minimum[1]) <= 1 && Number(maximum[1]) >= 1 &&
                Array.isArray(contract.last_digit_range) && contract.last_digit_range.includes(barrier);
        });
    }

    private async load(symbol: string): Promise<Contract[]> {
        const response = await this.api.send({ contracts_for: symbol });
        if (response.error) throw response;
        const available = (response.contracts_for as { available?: Contract[] } | undefined)?.available;
        if (!Array.isArray(available)) throw new Error('Contract eligibility is unavailable');
        this.cache.set(symbol, { checkedAt: this.now(), available });
        return available;
    }
}

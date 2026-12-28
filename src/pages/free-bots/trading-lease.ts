export interface ExclusiveLockProvider {
    request(name: string, options: { mode: 'exclusive'; ifAvailable: true }, callback: (lock: unknown | null) => Promise<void>): Promise<void>;
}

/** The browser releases this origin-wide lease automatically if the tab closes. */
export class TradingLease {
    private held = false;
    private acquiring = false;
    private generation = 0;
    private finish: (() => void) | null = null;

    constructor(private readonly provider: ExclusiveLockProvider | undefined) {}

    isHeld(): boolean { return this.held; }

    async acquire(): Promise<boolean> {
        if (!this.provider || this.held || this.acquiring) return false;
        this.acquiring = true;
        const generation = this.generation;
        return new Promise(resolve => {
            let announced = false;
            const announce = (value: boolean) => { if (!announced) { announced = true; this.acquiring = false; resolve(value); } };
            try {
                void this.provider!.request('free-bots:digit-dominance:execution', { mode: 'exclusive', ifAvailable: true }, async lock => {
                    if (!lock || generation !== this.generation) { announce(false); return; }
                    this.held = true;
                    await new Promise<void>(release => {
                        this.finish = release;
                        announce(true);
                    });
                    if (generation === this.generation) { this.held = false; this.finish = null; }
                }).catch(() => {
                    if (generation === this.generation) { this.held = false; this.finish = null; }
                    announce(false);
                });
            } catch { announce(false); }
        });
    }

    release(): void {
        this.generation += 1;
        this.held = false;
        const finish = this.finish;
        this.finish = null;
        finish?.();
    }
}

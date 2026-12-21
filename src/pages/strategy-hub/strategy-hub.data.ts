import l_v_sniper_v2_xml from './strategies/l-v-sniper-v2.xml';
import { TStrategyParameters } from './strategy-hub.utils';

export type TStrategy = {
    description: string;
    id: string;
    name: string;
    parameters: TStrategyParameters;
    xml: string;
};

export const STRATEGIES: TStrategy[] = [
    {
        id: 'l-v-sniper-v2',
        name: 'L-V SNIPER V2',
        description:
            'Live last-digit strategy for Volatility 15 (1s), selecting Digit Over or Under trades from recent-digit frequency analysis.',
        parameters: {
            initial_stake: '2',
            max_consecutive_losses: '5',
            payout_percentage: '90',
            profit_threshold: '10',
        },
        xml: l_v_sniper_v2_xml,
    },
];

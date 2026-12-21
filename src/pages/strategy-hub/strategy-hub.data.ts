import last_digit_frequency_analyzer_xml from './strategies/last-digit-frequency-analyzer.xml';
import { TStrategyParameters } from './strategy-hub.utils';

export type TStrategy = {
    description: string;
    id: string;
    name: string;
    parameters: TStrategyParameters;
    xml: string;
};

export const MARKETS = [
    { label: 'Volatility 10 (1s) Index', value: '1HZ10V' },
    { label: 'Volatility 15 (1s) Index', value: '1HZ15V' },
    { label: 'Volatility 25 (1s) Index', value: '1HZ25V' },
    { label: 'Volatility 30 (1s) Index', value: '1HZ30V' },
    { label: 'Volatility 50 (1s) Index', value: '1HZ50V' },
    { label: 'Volatility 75 (1s) Index', value: '1HZ75V' },
    { label: 'Volatility 90 (1s) Index', value: '1HZ90V' },
    { label: 'Volatility 100 (1s) Index', value: '1HZ100V' },
];

export const STRATEGIES: TStrategy[] = [
    {
        id: 'last-digit-frequency-analyzer',
        name: 'Last Digit Frequency Analyzer',
        description:
            'Analyses the last 1,000 digits to select live Digit Over or Under trades from frequency signals.',
        parameters: {
            duration: '1',
            initial_stake: '2',
            max_consecutive_losses: '5',
            market: '1HZ15V',
            number_of_runs: '',
            payout_percentage: '90',
            profit_threshold: '10',
        },
        xml: last_digit_frequency_analyzer_xml,
    },
];

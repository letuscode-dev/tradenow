import last_digit_frequency_analyzer_xml from './strategies/last-digit-frequency-analyzer.xml';
import only_ups_beast_xml from './strategies/only-ups-beast.xml';
import minute40_over3_xml from './strategies/minute40-over3.xml';
import { TStrategyParameters } from './strategy-hub.utils';

export type TStrategy = {
    description: string;
    id: string;
    name: string;
    kind: 'digit_frequency' | 'only_ups' | 'minute40_over3';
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
        kind: 'digit_frequency',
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
    {
        id: 'only-ups-beast',
        kind: 'only_ups',
        name: 'Only Ups Beast',
        description: 'Uses one-minute candles and MACD conditions to select Only Ups trades with loss recovery.',
        parameters: {
            duration: '2',
            initial_stake: '0.5',
            market: '1HZ10V',
            martingale: '1.4',
            stop_loss: '30',
            max_consecutive_losses: '',
            number_of_runs: '',
            payout_percentage: '',
            profit_threshold: '',
        },
        xml: only_ups_beast_xml,
    },
    {
        id: 'minute40-over3',
        kind: 'minute40_over3',
        name: 'Minute40 Over 3',
        description: 'Trades Digit Over 3 during the final 40 seconds of a one-minute candle, with loss recovery.',
        parameters: {
            duration: '1',
            initial_stake: '0.5',
            market: '1HZ10V',
            stop_loss: '10',
            profit_threshold: '5',
            max_consecutive_losses: '',
            number_of_runs: '',
            payout_percentage: '',
        },
        xml: minute40_over3_xml,
    },
];

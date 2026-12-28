import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import StrategyHub from './strategy-hub';

const mockLoad = jest.fn();
const mockRun = jest.fn();
const mockSetActiveTabIndex = jest.fn();
const mockClient = { is_logged_in: true, currency: 'USD' };

jest.mock('@/external/bot-skeleton', () => ({
    load: (...args: unknown[]) => mockLoad(...args),
    save_types: { UNSAVED: 'unsaved' },
}));
jest.mock('@/external/bot-skeleton/services/api/api-base', () => ({ api_base: { api: null } }));
jest.mock('@/hooks/useStore', () => ({
    useStore: () => ({
        client: mockClient,
        run_panel: { is_running: false, is_drawer_open: false, onRunButtonClick: mockRun, setActiveTabIndex: mockSetActiveTabIndex },
    }),
}));
jest.mock('./strategy-hub.data', () => ({
    MARKETS: [{ label: 'Volatility 10 (1s) Index', value: '1HZ10V' }],
    STRATEGIES: [{
        id: 'minute40-over3', kind: 'minute40_over3', name: 'Minute40 Over 3', description: 'Timed Digit Over strategy',
        parameters: { market: '1HZ10V', duration: '1', initial_stake: '0.5', stop_loss: '10', profit_threshold: '5', max_consecutive_losses: '', number_of_runs: '', payout_percentage: '' },
        xml: '<xml><statement name="INITIALIZATION"><block type="variables_set"><field name="VAR">Stake USD</field><value><block><field name="NUM">0.5</field></block></value><next><block type="variables_set"><field name="VAR">Take profit USD</field><value><block><field name="NUM">5</field></block></value><next><block type="variables_set"><field name="VAR">Stop loss USD</field><value><block><field name="NUM">10</field></block></value></block></next></block></next></block></statement><field name="SYMBOL_LIST">1HZ10V</field><block type="apollo_purchase"><field name="PURCHASE_LIST">DIGITOVER</field></block></xml>',
    }],
}));

describe('Minute40 Strategy Hub', () => {
    beforeEach(() => {
        mockClient.currency = 'USD';
        mockClient.is_logged_in = true;
        mockLoad.mockResolvedValue({});
        Object.defineProperty(window, 'Blockly', { configurable: true, value: { derivWorkspace: {} } });
    });

    it('runs the converted Digit Over strategy with its own settings from the hub', async () => {
        render(<StrategyHub />);
        fireEvent.click(screen.getByRole('button', { name: /load live bot/i }));
        expect(screen.getByLabelText('Initial stake (USD)')).toHaveValue(0.5);
        expect(screen.getByLabelText('Stop loss (USD)')).toHaveValue(10);
        expect(screen.getByLabelText('Take profit (USD)')).toHaveValue(5);
        expect(screen.queryByLabelText('Duration (ticks)')).not.toBeInTheDocument();
        fireEvent.change(screen.getByLabelText('Initial stake (USD)'), { target: { value: '1' } });
        fireEvent.click(screen.getByRole('button', { name: /run bot/i }));
        await waitFor(() => expect(mockLoad).toHaveBeenCalledTimes(1));
        expect(mockLoad.mock.calls[0][0].block_string).toContain('type="purchase"');
        await waitFor(() => expect(mockRun).toHaveBeenCalledTimes(1));
        expect(mockSetActiveTabIndex).toHaveBeenCalledWith(0);
    });

    it('blocks the USD-labelled strategy on a non-USD account and invalid limits', () => {
        mockClient.currency = 'EUR';
        render(<StrategyHub />);
        fireEvent.click(screen.getByRole('button', { name: /load live bot/i }));
        expect(screen.getByRole('button', { name: /run bot/i })).toBeDisabled();
        expect(screen.getByText(/select a USD account/i)).toBeInTheDocument();
        fireEvent.change(screen.getByLabelText('Initial stake (USD)'), { target: { value: '11' } });
        expect(screen.getByText(/rounded initial stake must not exceed/i)).toBeInTheDocument();
    });

    it('does not start if the account changes while the strategy is loading', async () => {
        let finishLoading: (value: object) => void;
        mockLoad.mockImplementationOnce(() => new Promise(resolve => { finishLoading = resolve; }));
        render(<StrategyHub />);
        fireEvent.click(screen.getByRole('button', { name: /load live bot/i }));
        fireEvent.click(screen.getByRole('button', { name: /run bot/i }));
        mockClient.currency = 'EUR';
        finishLoading({});
        await waitFor(() => expect(mockSetActiveTabIndex).toHaveBeenCalledWith(0));
        await new Promise(resolve => setTimeout(resolve, 20));
        expect(mockRun).not.toHaveBeenCalled();
    });
});

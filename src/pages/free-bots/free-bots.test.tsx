import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import FreeBots from './free-bots';

jest.mock('@/hooks/useStore', () => ({ useStore: () => ({ client: { currency: 'USD' } }) }));
jest.mock('./use-market-scanner', () => ({ useMarketScanner: () => ({ markets: [], error: '', loading: false }) }));
jest.mock('./use-trading-runtime', () => ({ useTradingRuntime: () => ({ state: { status: 'stopped' }, intent: false, canStart: false, canReset: true, notice: 'Trading remains disabled until demo verification.', onMarket: jest.fn(), start: jest.fn(), stop: jest.fn(), statistics: null }) }));

describe('Free Bots', () => {
    it('filters the registry by name and description', () => {
        render(<FreeBots />);
        fireEvent.change(screen.getByLabelText('Search bots'), { target: { value: 'volatility' } });
        expect(screen.getByRole('heading', { name: 'Digit Dominance Pro' })).toBeInTheDocument();
        fireEvent.change(screen.getByLabelText('Search bots'), { target: { value: 'no such bot' } });
        expect(screen.getByText('No bots match your search.')).toBeInTheDocument();
    });
    it('opens and closes the bot while keeping unverified purchases disabled', () => {
        render(<FreeBots />);
        fireEvent.click(screen.getByRole('button', { name: /load live bot/i }));
        expect(screen.getByRole('heading', { name: /market scanner/i })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /run bot/i })).toBeDisabled();
        fireEvent.change(screen.getByLabelText('Initial stake'), { target: { value: '5' } });
        fireEvent.click(screen.getByRole('button', { name: /reset/i }));
        expect(screen.getByLabelText('Initial stake')).toHaveValue(1);
        fireEvent.click(screen.getByRole('button', { name: /back to free bots/i }));
        expect(screen.getByRole('heading', { name: 'Digit Dominance Pro' })).toBeInTheDocument();
    });
});

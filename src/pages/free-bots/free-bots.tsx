import React, { useCallback, useRef, useState } from 'react';
import { useStore } from '@/hooks/useStore';
import { defaults, Parameters } from './trading-parameters';
import { formatCurrencyUnits } from './trading-risk';
import { useMarketScanner } from './use-market-scanner';
import { useTradingRuntime } from './use-trading-runtime';
import './free-bots.scss';

// The actual buy path remains gated until an authenticated demo verifies the full lifecycle.
const AUTHENTICATED_DEMO_VERIFIED = false;

const bots = [{
    id: 'digit-dominance-pro',
    name: 'Digit Dominance Pro',
    description: 'Scans all Volatility (1s) Indices at once and trades the first qualifying digit signal.',
    image: '/assets/images/digit-dominance-robot.png',
}];

export const RadarIcon = () => <svg viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.8' aria-hidden='true'><circle cx='12' cy='12' r='9' /><circle cx='12' cy='12' r='5' /><circle cx='12' cy='12' r='1.5' fill='currentColor' /><path d='M12 17v4' /></svg>;

const BotCard = ({ bot, onLoad }: { bot: typeof bots[number]; onLoad: () => void }) => (
    <article className='free-bots__card'>
        <img className='free-bots__art' src={bot.image} alt='' />
        <div className='free-bots__card-content'>
            <div className='free-bots__card-title'><h2>{bot.name}</h2><span>FREE</span></div>
            <p>{bot.description}</p>
            <div className='free-bots__features'>
                <div><span className='free-bots__feature-icon' aria-hidden='true'>↕</span><div><small>Contract type</small><strong>Over 2 / Under 7</strong></div></div>
                <div><span className='free-bots__feature-icon'><RadarIcon /></span><div><small>Markets</small><strong>All Volatility (1s) Indices</strong></div></div>
            </div>
            <button className='free-bots__primary free-bots__load' onClick={onLoad} type='button'><span>▶</span> Load Live Bot <span aria-hidden='true'>→</span></button>
        </div>
    </article>
);

const fields: { key: keyof Parameters; label: string; suffix?: string }[] = [
    { key: 'stake', label: 'Initial stake' }, { key: 'payout', label: 'Payout %', suffix: '%' },
    { key: 'stopLoss', label: 'Stop loss' }, { key: 'takeProfit', label: 'Take profit' },
    { key: 'threshold', label: 'Entry threshold', suffix: '%' }, { key: 'maxStake', label: 'Max stake' },
    { key: 'maxRecovery', label: 'Max recovery steps' },
];

const TradingParameters = ({ parameters, setParameters, runtime }: { parameters: Parameters; setParameters: React.Dispatch<React.SetStateAction<Parameters>>; runtime: ReturnType<typeof useTradingRuntime> }) => {
    const { client } = useStore();
    const currency = client.currency || 'USD';
    return (
        <section className='free-bots__panel free-bots__parameters' aria-labelledby='free-bots-parameters-title'>
            <header className='free-bots__panel-heading'><h2 id='free-bots-parameters-title'><span className='free-bots__heading-icon' aria-hidden='true'>☷</span> Trading Parameters</h2><span className='free-bots__status'>{runtime.state.status === 'stopped' ? 'Stopped' : runtime.state.status}</span></header>
            <label className='free-bots__field free-bots__field--market'><span>Market mode</span><input readOnly value='All Volatility (1s) Indices 🔒' /></label>
            <div className='free-bots__fields'>
                {fields.map(field => <label className='free-bots__field' key={field.key}><span>{field.label}</span><div className='free-bots__input'>{!field.suffix && field.key !== 'maxRecovery' && <span>{currency}</span>}<input aria-label={field.label} type='number' min='0' step={field.key === 'maxRecovery' ? '1' : 'any'} value={parameters[field.key]} disabled={runtime.intent} onChange={event => setParameters({ ...parameters, [field.key]: event.target.value })} />{field.suffix && <span>{field.suffix}</span>}</div></label>)}
                <label className='free-bots__field'><span>Duration</span><input readOnly value='1 tick 🔒' /></label>
            </div>
            <p className='free-bots__execution-note'>ϟ &nbsp; First valid signal &nbsp; • &nbsp; One trade at a time</p>
            {runtime.notice && <p className='free-bots__notice' role='status'>{runtime.notice}</p>}
            <div className='free-bots__actions'><button className='free-bots__primary' disabled={!runtime.intent && !runtime.canStart} onClick={() => runtime.intent ? runtime.stop() : void runtime.start()} type='button'>▶ &nbsp; {runtime.intent ? 'STOP BOT' : 'RUN BOT'}</button><button className='free-bots__reset' disabled={!runtime.canReset} onClick={() => setParameters(defaults)} type='button'>↶ &nbsp; Reset</button></div>
        </section>
    );
};

const MarketScanner = ({ scanner }: { scanner: ReturnType<typeof useMarketScanner> }) => {
    const { markets, error, loading } = scanner;
    const [expanded, setExpanded] = useState<string[]>([]);
    const connected = markets.filter(market => market.connected && !market.error).length;
    return (
        <section className='free-bots__panel free-bots__scanner' aria-labelledby='free-bots-scanner-title'>
            <header className='free-bots__panel-heading'><h2 id='free-bots-scanner-title'><span className='free-bots__heading-icon'><RadarIcon /></span> Market Scanner</h2><span className='free-bots__connected'>● &nbsp;{connected}/{markets.length} connected</span></header>
            <p>All Volatility (1s) Indices &nbsp; • &nbsp; 1,000 ticks per market</p>
            {loading && <p role='status'>Connecting to market data…</p>}
            {error && <p className='free-bots__error' role='alert'>{error}</p>}
            {!!markets.length && <div className='free-bots__table-wrap'><table className='free-bots__table'><thead><tr><th>Market</th><th>Price</th><th>Digit</th><th>Freq.</th><th>A (0–4)</th><th>B (5–9)</th><th>Signal</th></tr></thead><tbody>
                {markets.map(market => {
                    const open = expanded.includes(market.symbol);
                    const ready = market.connected && market.size === 1000 && !market.error;
                    const signal = ready ? market.analysis.signal : null;
                    return <React.Fragment key={market.symbol}>
                        <tr><td><button className='free-bots__market-toggle' type='button' aria-expanded={open} onClick={() => setExpanded(current => open ? current.filter(symbol => symbol !== market.symbol) : [...current, market.symbol])}>{open ? '⌄' : '›'} &nbsp;{market.name}</button><small>{market.status}{market.error ? `: ${market.error}` : market.size > 0 && market.size < 1000 ? ` · ${market.size}/1000 ticks` : ''}</small></td><td>{market.price === null || market.precision === null ? '—' : market.price.toLocaleString(undefined, { minimumFractionDigits: market.precision, maximumFractionDigits: market.precision })}</td><td><span className='free-bots__digit'>{market.analysis.digit ?? '—'}</span></td><td>{ready && market.analysis.percentage !== null ? `${market.analysis.percentage.toFixed(1)}%` : '—'}</td><td className={ready && market.analysis.groupA > market.analysis.groupB ? 'free-bots__dominant' : ''}>{ready ? market.analysis.groupA : '—'}</td><td className={ready && market.analysis.groupB > market.analysis.groupA ? 'free-bots__dominant' : ''}>{ready ? market.analysis.groupB : '—'}</td><td><span className={signal ? 'free-bots__signal free-bots__signal--valid' : 'free-bots__signal'}>{signal ? `${signal === 'UNDER 7' ? '↓' : '↑'} ${signal}` : 'Waiting'}</span></td></tr>
                        {open && <tr><td colSpan={7}><div className='free-bots__distribution'>{market.analysis.counts.map((count, digit) => <div key={digit}><strong>{digit}</strong><span>{market.size ? `${(count / market.size * 100).toFixed(1)}%` : '—'}</span></div>)}</div></td></tr>}
                    </React.Fragment>;
                })}
            </tbody></table></div>}
            <p className='free-bots__scanner-note'>ⓘ &nbsp; A and B count digits above 10% in each group.</p>
        </section>
    );
};

const TradingWorkspace = ({ parameters, setParameters, onBack }: { parameters: Parameters; setParameters: React.Dispatch<React.SetStateAction<Parameters>>; onBack: () => void }) => {
    const handler = useRef<(market: ReturnType<typeof useMarketScanner>['markets'][number]) => void>(() => {});
    const onSignal = useCallback((market: ReturnType<typeof useMarketScanner>['markets'][number]) => handler.current(market), []);
    const scanner = useMarketScanner(Number(parameters.threshold) || 0, onSignal);
    const runtime = useTradingRuntime(parameters, scanner, AUTHENTICATED_DEMO_VERIFIED);
    handler.current = runtime.onMarket;
    const statistics = runtime.statistics;
    return <>
        <button className='free-bots__back' onClick={onBack} type='button'>← &nbsp; Back to Free Bots</button>
        <div className='free-bots__layout'><MarketScanner scanner={scanner} /><TradingParameters parameters={parameters} setParameters={setParameters} runtime={runtime} /></div>
        <details className='free-bots__statistics'><summary>Trading statistics and history</summary>
            {statistics ? <><div className='free-bots__statistics-grid'>
                <span>Markets scanned <strong>{statistics.marketsScanned}</strong></span><span>Active market <strong>{statistics.activeMarket || '—'}</strong></span>
                <span>Direction <strong>{statistics.contractType || '—'}</strong></span><span>Execution status <strong>{runtime.state.status}</strong></span>
                <span>Trades <strong>{statistics.trades}</strong></span><span>Wins / losses <strong>{statistics.wins} / {statistics.losses}</strong></span>
                <span>Win rate <strong>{statistics.winRate.toFixed(1)}%</strong></span><span>Net profit / loss <strong>{formatCurrencyUnits(statistics.sessionProfit, 2)}</strong></span>
                <span>Initial stake <strong>{formatCurrencyUnits(statistics.initialStake, 2)}</strong></span><span>Current stake <strong>{statistics.currentStake === null ? '—' : formatCurrencyUnits(statistics.currentStake, 2)}</strong></span>
                <span>Next stake <strong>{formatCurrencyUnits(statistics.nextStake, 2)}</strong></span><span>Recovery loss <strong>{formatCurrencyUnits(statistics.unrecoveredLoss, 2)}</strong></span>
                <span>Recovery step <strong>{statistics.recoverySteps}</strong></span><span>Take profit / stop loss <strong>{formatCurrencyUnits(statistics.takeProfit, 2)} / {formatCurrencyUnits(statistics.stopLoss, 2)}</strong></span>
            </div><div className='free-bots__table-wrap'><table className='free-bots__table'><thead><tr><th>Time</th><th>Market</th><th>Digit</th><th>Freq.</th><th>Group</th><th>Contract</th><th>Stake</th><th>Payout</th><th>Profit / loss</th><th>Recovery</th><th>Contract ID</th></tr></thead><tbody>
                {statistics.history.map(trade => <tr key={trade.contractId}><td>{new Date(trade.startedAt).toLocaleString()}</td><td>{trade.symbol}</td><td>{trade.entryDigit}</td><td>{trade.entryPercentage.toFixed(1)}%</td><td>{trade.dominantGroup}</td><td>{trade.contractType}</td><td>{formatCurrencyUnits(BigInt(trade.stake), 2)}</td><td>{formatCurrencyUnits(BigInt(trade.settledPayout), 2)}</td><td>{formatCurrencyUnits(BigInt(trade.profit), 2)}</td><td>{trade.recoveryStep}</td><td>{trade.contractId}</td></tr>)}
            </tbody></table></div></> : <p>No settled trades yet.</p>}
        </details>
    </>;
};

const FreeBots = () => {
    const [query, setQuery] = useState('');
    const [selected, setSelected] = useState(false);
    const [parameters, setParameters] = useState(defaults);
    const matchingBots = bots.filter(bot => `${bot.name} ${bot.description}`.toLowerCase().includes(query.trim().toLowerCase()));
    return (
        <main className='free-bots'>
            {selected ? <TradingWorkspace parameters={parameters} setParameters={setParameters} onBack={() => setSelected(false)} /> : <>
                <header className='free-bots__intro'><div><h1>Free Bots</h1><p>Choose a bot to view its scanner and trading settings.</p></div><label className='free-bots__search'><span aria-hidden='true'>⌕</span><input aria-label='Search bots' placeholder='Search bots' value={query} onChange={event => setQuery(event.target.value)} /></label></header>
                <div className='free-bots__cards'>{matchingBots.map(bot => <BotCard bot={bot} key={bot.id} onLoad={() => setSelected(true)} />)}{!matchingBots.length && <p>No bots match your search.</p>}</div>
            </>}
        </main>
    );
};

export default FreeBots;

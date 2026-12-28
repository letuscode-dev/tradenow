import React from 'react';
import { observer } from 'mobx-react-lite';
import { load, save_types } from '@/external/bot-skeleton';
import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import { useStore } from '@/hooks/useStore';
import { Localize } from '@deriv-com/translations';
import { MARKETS, STRATEGIES, TStrategy } from './strategy-hub.data';
import {
    createStrategyXml,
    createOnlyUpsXml,
    createMinute40Xml,
    getDigitDistribution,
    hasValidOnlyUpsParameters,
    hasValidMinute40Parameters,
    hasValidStrategyParameters,
    TDigitDistribution,
    TStrategyParameters,
} from './strategy-hub.utils';
import './strategy-hub.scss';

type TParameterInputProps = {
    id: keyof TStrategyParameters;
    label: string;
    max?: string;
    min?: string;
    onChange: (key: keyof TStrategyParameters, value: string) => void;
    step?: string;
    value: string;
};

const ParameterInput = ({ id, label, max, min = '0.01', onChange, step = '0.01', value }: TParameterInputProps) => (
    <label className='strategy-hub__field' htmlFor={`strategy-hub-${id}`}>
        <span>{label}</span>
        <input
            id={`strategy-hub-${id}`}
            max={max}
            min={min}
            onChange={event => onChange(id, event.target.value)}
            step={step}
            type='number'
            value={value}
        />
    </label>
);

type TTickHistoryResponse = {
    error?: {
        message?: string;
    };
    history?: {
        prices?: Array<number | string>;
    };
    subscription?: {
        id?: string;
    };
};

type TTickStreamMessage = {
    msg_type?: string;
    subscription?: {
        id?: string;
    };
    tick?: {
        quote?: number | string;
        symbol?: string;
    };
};

type TTickStreamApi = {
    onMessage: () => {
        subscribe: (callback: (message: { data: TTickStreamMessage }) => void) => { unsubscribe: () => void };
    };
    send: (payload: Record<string, number | string>) => Promise<TTickHistoryResponse>;
};

const EMPTY_DIGIT_DISTRIBUTION: TDigitDistribution[] = Array.from({ length: 10 }, (_, digit) => ({
    count: 0,
    digit,
    percentage: 0,
}));

type TDigitDistributionProps = {
    distribution: TDigitDistribution[];
    has_error: boolean;
    is_loading: boolean;
    latest_digit: number | null;
    onRefresh: () => void;
    recent_digits: number[];
    sample_size: number;
};

const DigitDistribution = ({
    distribution,
    has_error,
    is_loading,
    latest_digit,
    onRefresh,
    recent_digits,
    sample_size,
}: TDigitDistributionProps) => {
    const highest_percentage = Math.max(...distribution.map(({ percentage }) => percentage), 0);
    const lowest_percentage = Math.min(...distribution.map(({ percentage }) => percentage));
    const has_distinct_percentages = highest_percentage > lowest_percentage;

    return (
        <section aria-busy={is_loading} aria-label='Digit distribution' className='strategy-hub__digit-distribution'>
            <div className='strategy-hub__digit-distribution-header'>
                <span>
                    <Localize i18n_default_text='Digit distribution' />
                </span>
                <div className='strategy-hub__digit-distribution-meta'>
                    <span aria-live='polite'>
                        {is_loading ? (
                            <Localize i18n_default_text='Updating ticks' />
                        ) : has_error ? (
                            <Localize i18n_default_text='Unable to load ticks' />
                        ) : (
                            <Localize i18n_default_text='Last {{count}} ticks' values={{ count: sample_size || '1,000' }} />
                        )}
                    </span>
                    <button
                        aria-label='Refresh digit distribution'
                        className='strategy-hub__distribution-refresh'
                        disabled={is_loading}
                        onClick={onRefresh}
                        type='button'
                    >
                        <span aria-hidden='true'>↻</span>
                    </button>
                </div>
            </div>
            <div aria-label='Digit percentage distribution' className='strategy-hub__digit-distribution-chart' role='list'>
                {distribution.map(({ digit, percentage }) => {
                    const is_highest =
                        sample_size > 0 && has_distinct_percentages && percentage === highest_percentage && highest_percentage > 0;
                    const is_lowest =
                        sample_size > 0 && has_distinct_percentages && percentage === lowest_percentage && lowest_percentage > 0;
                    const bar_height = sample_size > 0 ? Math.max((percentage / highest_percentage) * 100, 14) : 14;
                    const bar_class_name = [
                        'strategy-hub__digit-bar',
                        is_highest && 'strategy-hub__digit-bar--highest',
                        is_lowest && 'strategy-hub__digit-bar--lowest',
                    ]
                        .filter(Boolean)
                        .join(' ');

                    return (
                        <div
                            aria-label={sample_size ? `Digit ${digit}: ${percentage.toFixed(1)}%` : `Digit ${digit}: unavailable`}
                            className='strategy-hub__digit-column'
                            key={digit}
                            role='listitem'
                        >
                            <span className='strategy-hub__digit-percentage'>
                                {sample_size ? `${percentage.toFixed(1)}%` : '—'}
                            </span>
                            <span className='strategy-hub__digit-track'>
                                <span className={bar_class_name} style={{ height: `${bar_height}%` }} />
                            </span>
                            <span
                                className={`strategy-hub__digit-label${latest_digit === digit ? ' strategy-hub__digit-label--latest' : ''}`}
                            >
                                {digit}
                            </span>
                        </div>
                    );
                })}
            </div>
            <div className='strategy-hub__recent-digits'>
                <div className='strategy-hub__recent-digits-header'>
                    <span>
                        <Localize i18n_default_text='Last 20 digits' />
                    </span>
                    <span>
                        <Localize i18n_default_text='Live' />
                    </span>
                </div>
                <div aria-label='Last 20 tick digits' className='strategy-hub__recent-digits-list' role='list'>
                    {recent_digits.length ? (
                        recent_digits.map((digit, index) => (
                            <span
                                aria-label={`Digit ${digit}`}
                                className={`strategy-hub__recent-digit${index === recent_digits.length - 1 ? ' strategy-hub__recent-digit--latest' : ''}`}
                                key={`${index}-${digit}`}
                                role='listitem'
                            >
                                {digit}
                            </span>
                        ))
                    ) : (
                        <span className='strategy-hub__recent-digits-empty'>
                            <Localize i18n_default_text='Waiting for live ticks' />
                        </span>
                    )}
                </div>
            </div>
        </section>
    );
};

const StrategyCard = observer(({ strategy, is_expanded, onExpand, onBack }: { strategy: TStrategy; is_expanded: boolean; onExpand: () => void; onBack: () => void }) => {
    const { run_panel, client } = useStore();
    const { is_running, onRunButtonClick, setActiveTabIndex } = run_panel;
    const [is_submitting, setIsSubmitting] = React.useState(false);
    const [parameters, setParameters] = React.useState<TStrategyParameters>(strategy.parameters);
    const [digit_distribution, setDigitDistribution] = React.useState<TDigitDistribution[]>(EMPTY_DIGIT_DISTRIBUTION);
    const [latest_digit, setLatestDigit] = React.useState<number | null>(null);
    const [recent_digits, setRecentDigits] = React.useState<number[]>([]);
    const [sample_size, setSampleSize] = React.useState(0);
    const [is_distribution_loading, setIsDistributionLoading] = React.useState(false);
    const [has_distribution_error, setHasDistributionError] = React.useState(false);
    const [distribution_refresh_key, setDistributionRefreshKey] = React.useState(0);
    const is_only_ups = strategy.kind === 'only_ups';
    const is_minute40 = strategy.kind === 'minute40_over3';
    const is_usd_account = client.is_logged_in && client.currency === 'USD';
    const valid_parameters = is_minute40
        ? hasValidMinute40Parameters(parameters) && is_usd_account
        : is_only_ups ? hasValidOnlyUpsParameters(parameters) : hasValidStrategyParameters(parameters);
    const can_run = valid_parameters && !is_submitting && !is_running;

    React.useEffect(() => {
        let is_cancelled = false;

        if (!is_expanded) return undefined;

        setDigitDistribution(EMPTY_DIGIT_DISTRIBUTION);
        setLatestDigit(null);
        setRecentDigits([]);
        setSampleSize(0);
        setHasDistributionError(false);
        setIsDistributionLoading(true);

        const api = api_base.api as unknown as TTickStreamApi | null;

        if (!api) {
            setHasDistributionError(true);
            setIsDistributionLoading(false);
            return undefined;
        }

        let subscription_id = '';
        let prices: Array<number | string> = [];
        const update_distribution = (next_prices: Array<number | string>) => {
            const pip_size = (api_base.pip_sizes as Record<string, number>)[parameters.market];
            const analysis = getDigitDistribution(next_prices, pip_size);

            if (!is_cancelled) {
                setDigitDistribution(analysis.distribution);
                setLatestDigit(analysis.latest_digit);
                setRecentDigits(analysis.recent_digits);
                setSampleSize(analysis.sample_size);
            }
        };
        const tick_subscription = api.onMessage().subscribe(({ data }) => {
            if (
                is_cancelled ||
                data.msg_type !== 'tick' ||
                data.tick?.symbol !== parameters.market ||
                data.subscription?.id !== subscription_id ||
                data.tick.quote === undefined
            ) {
                return;
            }

            prices = [...prices.slice(-999), data.tick.quote];
            update_distribution(prices);
        });

        const load_distribution = async () => {
            try {
                const response = await api.send({
                    count: 1000,
                    end: 'latest',
                    style: 'ticks',
                    subscribe: 1,
                    ticks_history: parameters.market,
                });
                if (response.error || !response.history?.prices?.length) {
                    throw new Error(response.error?.message || 'No tick history is available for this market.');
                }
                subscription_id = response.subscription?.id || '';
                prices = response.history.prices;
                update_distribution(prices);
            } catch (error) {
                console.error('Unable to load digit distribution from Strategy Hub.', error);
                if (!is_cancelled) setHasDistributionError(true);
            } finally {
                if (!is_cancelled) setIsDistributionLoading(false);
            }
        };

        void load_distribution();

        return () => {
            is_cancelled = true;
            tick_subscription.unsubscribe();
            if (subscription_id) void api.send({ forget: subscription_id });
        };
    }, [distribution_refresh_key, is_expanded, parameters.market]);

    const onParameterChange = (key: keyof TStrategyParameters, value: string) => {
        setParameters(current_parameters => ({ ...current_parameters, [key]: value }));
    };

    const onReset = () => setParameters(strategy.parameters);

    const onRefreshDistribution = () => setDistributionRefreshKey(current_key => current_key + 1);

    const onRunBot = async () => {
        const workspace = window.Blockly?.derivWorkspace;
        if (!workspace || !can_run) return;

        setIsSubmitting(true);

        try {
            const result = await load({
                block_string: is_minute40
                    ? createMinute40Xml(strategy.xml, parameters)
                    : is_only_ups ? createOnlyUpsXml(strategy.xml, parameters) : createStrategyXml(strategy.xml, parameters, strategy.parameters),
                drop_event: null,
                file_name: strategy.name,
                from: save_types.UNSAVED,
                showIncompatibleStrategyDialog: false,
                show_snackbar: true,
                strategy_id: null,
                workspace,
            });

            if (result?.error) {
                setIsSubmitting(false);
                return;
            }

            setIsSubmitting(false);
            // Keep the customer in Strategy Hub. The workspace is updated in the
            // background for the trade engine, while run activity stays in the run panel.
            setActiveTabIndex(0);
            window.setTimeout(() => {
                if (is_minute40 && (!client.is_logged_in || client.currency !== 'USD')) return;
                onRunButtonClick();
            }, 0);
        } catch (error) {
            console.error('Unable to load strategy from Strategy Hub.', error);
            setIsSubmitting(false);
        }
    };

    if (!is_expanded) {
        return (
            <article className='strategy-hub__card' data-testid={`strategy-card-${strategy.id}`}>
                <div className='strategy-hub__visual'>
                    <div className='strategy-hub__visual-heading'>
                        <div className='strategy-hub__visual-meta'>
                            <span className='strategy-hub__live-badge'>LIVE</span>
                            <span className='strategy-hub__eyebrow'>{is_minute40 ? 'DIGIT OVER 3' : is_only_ups ? 'ONLY UPS' : 'LAST DIGIT FREQUENCY'}</span>
                        </div>
                        <strong>{strategy.name}</strong>
                    </div>
                    {!is_only_ups && !is_minute40 ? <div className='strategy-hub__digits' aria-hidden='true'>
                        <span>4</span>
                        <span>0</span>
                        <span>2</span>
                        <span className='strategy-hub__digits--active'>6</span>
                        <span>8</span>
                        <span>1</span>
                    </div> : <div className='strategy-hub__market-mark' aria-hidden='true'>↗</div>}
                </div>
                <div className='strategy-hub__card-content'>
                    <p>{strategy.description}</p>
                    <button
                        aria-controls={`strategy-settings-${strategy.id}`}
                        aria-expanded={is_expanded}
                        className='strategy-hub__load-button'
                        onClick={onExpand}
                        type='button'
                    >
                        <Localize i18n_default_text='Load live bot' />
                    </button>
                </div>
            </article>
        );
    }

    return (
        <div className='strategy-hub__strategy-layout'>
            <section
                aria-label={`${strategy.name} trading parameters`}
                className='strategy-hub__parameters strategy-hub__parameters--expanded'
                id={`strategy-settings-${strategy.id}`}
            >
                <div className='strategy-hub__parameters-header'>
                    <div>
                        <button className='strategy-hub__back-button' onClick={onBack} type='button'>
                            <span aria-hidden='true'>←</span>
                            <Localize i18n_default_text='Back to strategies' />
                        </button>
                        <div className='strategy-hub__parameters-summary'>
                            <span className='strategy-hub__section-label'>
                                <Localize i18n_default_text='Trading parameters' />
                            </span>
                            <span className='strategy-hub__strategy-status'>
                                <span aria-hidden='true' className='strategy-hub__status-dot' />
                                <Localize i18n_default_text='Rule set preserved' />
                            </span>
                        </div>
                    </div>
                </div>
                <div className='strategy-hub__settings-sections'>
                <section className='strategy-hub__settings-section' aria-labelledby={`strategy-setup-${strategy.id}`}>
                    <div className='strategy-hub__settings-section-header'>
                        <span aria-hidden='true'>01</span>
                        <div>
                            <h3 id={`strategy-setup-${strategy.id}`}>
                                <Localize i18n_default_text='Trade setup' />
                            </h3>
                            <p>
                                <Localize i18n_default_text='Choose the market and define how each run should begin.' />
                            </p>
                        </div>
                    </div>
                    <div className='strategy-hub__settings-grid'>
                        <label className='strategy-hub__field strategy-hub__field--full' htmlFor='strategy-hub-market'>
                            <span>
                                <Localize i18n_default_text='Market' />
                            </span>
                            <select
                                id='strategy-hub-market'
                                onChange={event => onParameterChange('market', event.target.value)}
                                value={parameters.market}
                            >
                                {MARKETS.map(market => (
                                    <option key={market.value} value={market.value}>
                                        {market.label}
                                    </option>
                                ))}
                            </select>
                        </label>
                        {!is_minute40 && <ParameterInput
                            id='duration'
                            label='Duration (ticks)'
                            min='1'
                            onChange={onParameterChange}
                            step='1'
                            value={parameters.duration}
                        />}
                        {!is_only_ups && !is_minute40 && <ParameterInput
                            id='number_of_runs'
                            label='Number of runs'
                            min='1'
                            onChange={onParameterChange}
                            step='1'
                            value={parameters.number_of_runs}
                        />}
                        <ParameterInput
                            id='initial_stake'
                            label={is_minute40 ? 'Initial stake (USD)' : 'Initial stake'}
                            onChange={onParameterChange}
                            value={parameters.initial_stake}
                        />
                        {is_only_ups ? <ParameterInput
                            id='martingale'
                            label='Recovery multiplier'
                            onChange={onParameterChange}
                            value={parameters.martingale ?? ''}
                        /> : !is_minute40 && <ParameterInput
                            id='payout_percentage'
                            label='Payout %'
                            max='100'
                            min='1'
                            onChange={onParameterChange}
                            step='1'
                            value={parameters.payout_percentage}
                        />}
                    </div>
                </section>
                <section className='strategy-hub__settings-section' aria-labelledby={`strategy-risk-${strategy.id}`}>
                    <div className='strategy-hub__settings-section-header'>
                        <span aria-hidden='true'>02</span>
                        <div>
                            <h3 id={`strategy-risk-${strategy.id}`}>
                                <Localize i18n_default_text='Risk controls' />
                            </h3>
                            <p>
                                <Localize i18n_default_text='Set the boundaries that stop the bot automatically.' />
                            </p>
                        </div>
                    </div>
                    <div className='strategy-hub__settings-grid strategy-hub__settings-grid--risk'>
                        {is_only_ups || is_minute40 ? <ParameterInput
                            id='stop_loss'
                            label={is_minute40 ? 'Stop loss (USD)' : 'Stop loss'}
                            onChange={onParameterChange}
                            value={parameters.stop_loss ?? ''}
                        /> : <ParameterInput
                            id='max_consecutive_losses'
                            label='Stop loss (consecutive losses)'
                            min='1'
                            onChange={onParameterChange}
                            step='1'
                            value={parameters.max_consecutive_losses}
                        />}
                        {!is_only_ups && <ParameterInput
                            id='profit_threshold'
                            label={is_minute40 ? 'Take profit (USD)' : 'Take profit'}
                            onChange={onParameterChange}
                            value={parameters.profit_threshold}
                        />}
                    </div>
                </section>
                </div>
                <div className='strategy-hub__strategy-notes'>
                    <div className='strategy-hub__rule-note'>
                        <span aria-hidden='true' className='strategy-hub__note-icon'>✓</span>
                        <div>
                            <strong>
                                <Localize i18n_default_text={is_minute40 ? 'Minute40 Over 3 strategy' : is_only_ups ? 'Only Ups strategy' : 'Original strategy logic is protected'} />
                            </strong>
                            <p>
                                <Localize i18n_default_text={is_minute40 ? 'Uses a one-tick Digit Over 3 contract. The entry window starts only when the bot observes exactly 20 seconds elapsed in a candle, with up to three trades and 2.3× loss recovery.' : is_only_ups ? 'Uses the original candle and MACD conditions, loss recovery, and stop-loss logic. The custom purchase blocks are replaced with standard Only Ups purchases.' : 'The bot keeps its 1,000-tick analysis, Digit Over/Under entry rules and loss-recovery logic.'} />
                            </p>
                        </div>
                    </div>
                    {is_minute40 && !is_usd_account && <p className='strategy-hub__activity-note' role='status'>
                        <Localize i18n_default_text='Select a USD account to run this strategy; its stake and limits are specified in USD.' />
                    </p>}
                    {is_minute40 && !hasValidMinute40Parameters(parameters) && <p className='strategy-hub__activity-note' role='status'>
                        <Localize i18n_default_text='Enter positive amounts that round to at least one cent. The rounded initial stake must not exceed the rounded stop loss.' />
                    </p>}
                    <p className='strategy-hub__activity-note'>
                        <Localize i18n_default_text='Live activity is available in Summary, Transactions and Journal without leaving Strategy Hub.' />
                    </p>
                </div>
                <div className='strategy-hub__actions'>
                    <div className='strategy-hub__actions-copy'>
                        <strong>
                            <Localize i18n_default_text='Ready to trade?' />
                        </strong>
                        <span>
                            <Localize i18n_default_text='Your live activity will stay in Strategy Hub.' />
                        </span>
                    </div>
                    <div className='strategy-hub__action-buttons'>
                        <button className='strategy-hub__reset-button' onClick={onReset} type='button'>
                            <Localize i18n_default_text='Reset' />
                        </button>
                        <button className='strategy-hub__run-button' disabled={!can_run} onClick={onRunBot} type='button'>
                            <Localize i18n_default_text={is_submitting ? 'Loading bot...' : 'Run bot'} />
                        </button>
                    </div>
                </div>
            </section>
            <aside className='strategy-hub__distribution-panel'>
                <DigitDistribution
                    distribution={digit_distribution}
                    has_error={has_distribution_error}
                    is_loading={is_distribution_loading}
                    latest_digit={latest_digit}
                    onRefresh={onRefreshDistribution}
                    recent_digits={recent_digits}
                    sample_size={sample_size}
                />
            </aside>
        </div>
    );
});

const StrategyHub = observer(() => {
    const { run_panel } = useStore();
    const [active_strategy, setActiveStrategy] = React.useState<string | null>(null);
    return (
    <div className={`strategy-hub${run_panel.is_drawer_open ? ' strategy-hub--drawer-open' : ''}`}>
        <div className='strategy-hub__header'>
            <div>
                <span className='strategy-hub__eyebrow'>
                    <Localize i18n_default_text='Strategy Hub' />
                </span>
                <h1>
                    <Localize i18n_default_text='Ready-to-run strategies' />
                </h1>
            </div>
            <p>
                <Localize i18n_default_text='Choose a strategy, review its settings, and run it directly from Strategy Hub.' />
            </p>
        </div>
        <div className={active_strategy ? 'strategy-hub__expanded' : 'strategy-hub__cards'}>
            {STRATEGIES.filter(strategy => !active_strategy || strategy.id === active_strategy).map(strategy => (
                <StrategyCard key={strategy.id} strategy={strategy} is_expanded={active_strategy === strategy.id} onExpand={() => setActiveStrategy(strategy.id)} onBack={() => setActiveStrategy(null)} />
            ))}
        </div>
    </div>
    );
});

export default StrategyHub;

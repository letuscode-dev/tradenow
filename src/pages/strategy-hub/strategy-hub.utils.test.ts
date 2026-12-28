import fs from 'fs';
import path from 'path';
import { createMinute40Xml, createOnlyUpsXml, createStrategyXml, getDigitDistribution, hasValidMinute40Parameters, hasValidOnlyUpsParameters, TStrategyParameters } from './strategy-hub.utils';

const strategy_xml_path = path.join(__dirname, 'strategies', 'last-digit-frequency-analyzer.xml');
const source_xml = fs.readFileSync(strategy_xml_path, 'utf8');
const only_ups_xml = fs.readFileSync(path.join(__dirname, 'strategies', 'only-ups-beast.xml'), 'utf8');
const minute40_xml = fs.readFileSync(path.join(__dirname, 'strategies', 'minute40-over3.xml'), 'utf8');

const default_parameters: TStrategyParameters = {
    duration: '1',
    initial_stake: '2',
    max_consecutive_losses: '5',
    market: '1HZ15V',
    number_of_runs: '',
    payout_percentage: '90',
    profit_threshold: '10',
};

const getVariableSet = (xml: Document, variable_name: string) => {
    const initialization = xml.querySelector('statement[name="INITIALIZATION"]');
    return Array.from(initialization?.querySelectorAll('block[type="variables_set"]') ?? []).find(block => {
        const variable = Array.from(block.children).find(
            child => child.tagName === 'field' && child.getAttribute('name') === 'VAR'
        );

        return variable?.textContent === variable_name;
    });
};

describe('Last Digit Frequency Analyzer strategy XML', () => {
    it('contains the supplied market, trade type and original risk settings', () => {
        const xml = new DOMParser().parseFromString(source_xml, 'application/xml');

        expect(xml.querySelector('parsererror')).toBeNull();
        expect(xml.querySelector('field[name="SYMBOL_LIST"]')?.textContent).toBe('1HZ15V');
        expect(xml.querySelector('field[name="TRADETYPE_LIST"]')?.textContent).toBe('overunder');
        expect(xml.querySelector('field[name="DURATIONTYPE_LIST"]')?.textContent).toBe('t');
        expect(xml.querySelector('value[name="DURATION"] field[name="NUM"]')?.textContent).toBe('1');
        expect(getVariableSet(xml, 'Stake')?.querySelector('field[name="NUM"]')?.textContent).toBe('2');
        expect(getVariableSet(xml, 'Max Cons Loss:')?.querySelector('field[name="NUM"]')?.textContent).toBe('5');
        expect(getVariableSet(xml, 'Profit Threshold:')?.querySelector('field[name="NUM"]')?.textContent).toBe('10');
        expect(xml.querySelectorAll('block[type="lastDigitList"]')).toHaveLength(1);
        expect(xml.querySelectorAll('block[type="before_purchase"]')).toHaveLength(1);
        expect(xml.querySelectorAll('block[type="after_purchase"]')).toHaveLength(1);
    });

    it('uses the source XML unchanged for the default strategy settings', () => {
        expect(createStrategyXml(source_xml, default_parameters, default_parameters)).toBe(source_xml);
    });

    it('only updates the exposed initialization values in a configured copy', () => {
        const configured_xml = createStrategyXml(
            source_xml,
            {
                duration: '3',
                initial_stake: '3.5',
                max_consecutive_losses: '7',
                market: '1HZ50V',
                number_of_runs: '12',
                payout_percentage: '85',
                profit_threshold: '25',
            },
            default_parameters
        );
        const xml = new DOMParser().parseFromString(configured_xml, 'application/xml');

        expect(xml.querySelector('field[name="SYMBOL_LIST"]')?.textContent).toBe('1HZ50V');
        expect(xml.querySelector('value[name="DURATION"] field[name="NUM"]')?.textContent).toBe('3');
        expect(xml.querySelector('block[type="controls_repeat_ext"] > value[name="TIMES"] field')?.textContent).toBe('12');
        expect(getVariableSet(xml, 'Stake')?.querySelector('field[name="NUM"]')?.textContent).toBe('3.5');
        expect(getVariableSet(xml, 'Max Cons Loss:')?.querySelector('field[name="NUM"]')?.textContent).toBe('7');
        expect(getVariableSet(xml, 'Profit Threshold:')?.querySelector('field[name="NUM"]')?.textContent).toBe('25');
        expect(Array.from(getVariableSet(xml, 'Payout%')?.querySelectorAll('field[name="NUM"]') ?? [])).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ textContent: '100' }),
                expect.objectContaining({ textContent: '85' }),
            ])
        );
        expect(xml.querySelector('field[name="TRADETYPE_LIST"]')?.textContent).toBe('overunder');
        expect(xml.querySelectorAll('block[type="lastDigitList"]')).toHaveLength(1);
        expect(xml.querySelectorAll('block[type="purchase"]')).toHaveLength(2);
    });
});

describe('getDigitDistribution', () => {
    it('calculates each digit percentage and retains the latest tick digit', () => {
        const { distribution, latest_digit, recent_digits, sample_size } = getDigitDistribution(
            ['100.10', '100.11', '100.12', '100.12', '100.19'],
            2
        );

        expect(sample_size).toBe(5);
        expect(latest_digit).toBe(9);
        expect(recent_digits).toEqual([0, 1, 2, 2, 9]);
        expect(distribution[0]).toEqual({ count: 1, digit: 0, percentage: 20 });
        expect(distribution[1]).toEqual({ count: 1, digit: 1, percentage: 20 });
        expect(distribution[2]).toEqual({ count: 2, digit: 2, percentage: 40 });
        expect(distribution[9]).toEqual({ count: 1, digit: 9, percentage: 20 });
    });

    it('uses the supplied pip size so trailing zero digits are included', () => {
        const prices = Array.from({ length: 25 }, (_, index) => `100.${index % 10}`);
        const { distribution, latest_digit, recent_digits } = getDigitDistribution(prices, 1);

        expect(distribution[0]).toEqual({ count: 3, digit: 0, percentage: 12 });
        expect(distribution[5]).toEqual({ count: 2, digit: 5, percentage: 8 });
        expect(latest_digit).toBe(4);
        expect(recent_digits).toHaveLength(20);
        expect(recent_digits[0]).toBe(5);
        expect(recent_digits[19]).toBe(4);
    });
});

describe('Only Ups Beast conversion', () => {
    const parameters: TStrategyParameters = {
        ...default_parameters,
        market: '1HZ10V', duration: '2', initial_stake: '0.5', martingale: '1.4', stop_loss: '30',
    };

    it('replaces both custom purchases with RUNHIGH and preserves other strategy logic', () => {
        const original = new DOMParser().parseFromString(only_ups_xml, 'application/xml');
        const converted = new DOMParser().parseFromString(createOnlyUpsXml(only_ups_xml, parameters), 'application/xml');
        expect(converted.querySelector('parsererror')).toBeNull();
        expect(converted.querySelectorAll('block[type="apollo_purchase"]')).toHaveLength(0);
        const purchases = Array.from(converted.querySelectorAll('block[type="purchase"]'));
        expect(purchases).toHaveLength(2);
        expect(purchases.every(block => block.querySelector('field[name="PURCHASE_LIST"]')?.textContent === 'RUNHIGH')).toBe(true);
        purchases.forEach(block => block.setAttribute('type', 'apollo_purchase'));
        expect(converted.documentElement.isEqualNode(original.documentElement)).toBe(true);
    });

    it('updates only configurable bot values and validates them', () => {
        const configured = { ...parameters, market: '1HZ50V', duration: '3', initial_stake: '1', martingale: '2', stop_loss: '20' };
        const xml = new DOMParser().parseFromString(createOnlyUpsXml(only_ups_xml, configured), 'application/xml');
        expect(xml.querySelector('field[name="SYMBOL_LIST"]')?.textContent).toBe('1HZ50V');
        expect(xml.querySelector('value[name="DURATION"] field[name="NUM"]')?.textContent).toBe('3');
        expect(getVariableSet(xml, 'Stake')?.querySelector('field[name="NUM"]')?.textContent).toBe('1');
        expect(getVariableSet(xml, 'Martingale')?.querySelector('field[name="NUM"]')?.textContent).toBe('2');
        expect(getVariableSet(xml, 'Stop Loss')?.querySelector('field[name="NUM"]')?.textContent).toBe('20');
        expect(hasValidOnlyUpsParameters(configured)).toBe(true);
        expect(hasValidOnlyUpsParameters({ ...configured, martingale: '' })).toBe(false);
    });
});

describe('Minute40 Over 3 conversion', () => {
    const parameters: TStrategyParameters = {
        ...default_parameters, market: '1HZ10V', duration: '1', initial_stake: '0.5', profit_threshold: '5', stop_loss: '10',
    };

    it('preserves the source apart from the approved purchase substitution', () => {
        const original = new DOMParser().parseFromString(minute40_xml, 'application/xml');
        const converted = new DOMParser().parseFromString(createMinute40Xml(minute40_xml, parameters), 'application/xml');
        const purchases = converted.querySelectorAll('block[type="purchase"]');
        expect(purchases).toHaveLength(1);
        expect(purchases[0].querySelector('field[name="PURCHASE_LIST"]')?.textContent).toBe('DIGITOVER');
        expect(converted.querySelector('value[name="PREDICTION"] > block field[name="NUM"]')?.textContent).toBe('3');
        expect(converted.querySelector('value[name="DURATION"] > block field[name="NUM"]')?.textContent).toBe('1');
        purchases[0].setAttribute('type', 'apollo_purchase');
        expect(converted.documentElement.isEqualNode(original.documentElement)).toBe(true);
    });

    it('sets the market and monetary limits and rejects invalid rounded values', () => {
        const configured = { ...parameters, market: '1HZ50V', initial_stake: '1.25', profit_threshold: '7', stop_loss: '12' };
        const xml = new DOMParser().parseFromString(createMinute40Xml(minute40_xml, configured), 'application/xml');
        expect(xml.querySelector('field[name="SYMBOL_LIST"]')?.textContent).toBe('1HZ50V');
        expect(getVariableSet(xml, 'Stake USD')?.querySelector('field[name="NUM"]')?.textContent).toBe('1.25');
        expect(getVariableSet(xml, 'Take profit USD')?.querySelector('field[name="NUM"]')?.textContent).toBe('7');
        expect(getVariableSet(xml, 'Stop loss USD')?.querySelector('field[name="NUM"]')?.textContent).toBe('12');
        expect(hasValidMinute40Parameters(configured)).toBe(true);
        expect(hasValidMinute40Parameters({ ...configured, initial_stake: '0.004' })).toBe(false);
        expect(hasValidMinute40Parameters({ ...configured, initial_stake: '15' })).toBe(false);
        expect(() => createMinute40Xml(minute40_xml, { ...configured, stop_loss: '0' })).toThrow();
    });
});

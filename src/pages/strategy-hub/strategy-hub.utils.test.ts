import fs from 'fs';
import path from 'path';
import { createStrategyXml, TStrategyParameters } from './strategy-hub.utils';

const strategy_xml_path = path.join(__dirname, 'strategies', 'last-digit-frequency-analyzer.xml');
const source_xml = fs.readFileSync(strategy_xml_path, 'utf8');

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

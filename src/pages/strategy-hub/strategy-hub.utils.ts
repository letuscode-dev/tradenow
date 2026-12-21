export type TStrategyParameters = {
    duration: string;
    initial_stake: string;
    max_consecutive_losses: string;
    market: string;
    number_of_runs: string;
    payout_percentage: string;
    profit_threshold: string;
};

const getVariableSet = (xml: Document, variable_name: string) => {
    const initialization = xml.querySelector('statement[name="INITIALIZATION"]');
    if (!initialization) return null;

    return Array.from(initialization.querySelectorAll('block[type="variables_set"]')).find(block => {
        const variable = Array.from(block.children).find(
            child => child.tagName === 'field' && child.getAttribute('name') === 'VAR'
        );

        return variable?.textContent === variable_name;
    });
};

const updateNumber = (block: Element | null | undefined, value: string, position = 0) => {
    const number_fields = block?.querySelectorAll('field[name="NUM"]');
    const number_field = number_fields?.item(position);

    if (!number_field) {
        throw new Error('The strategy XML is missing a configurable parameter.');
    }

    number_field.textContent = value;
};

const updateField = (xml: Document, field_name: string, value: string) => {
    const field = xml.querySelector(`field[name="${field_name}"]`);
    if (!field) {
        throw new Error('The strategy XML is missing a configurable parameter.');
    }

    field.textContent = value;
};

const updateRunLimit = (xml: Document, number_of_runs: string) => {
    if (!number_of_runs) return;

    const repeat_limit = xml.querySelector('block[type="controls_repeat_ext"] > value[name="TIMES"] > block');
    const limit_field = repeat_limit?.querySelector('field');
    if (!repeat_limit || !limit_field) {
        throw new Error('The strategy XML is missing a configurable parameter.');
    }

    repeat_limit.setAttribute('type', 'math_number');
    limit_field.setAttribute('name', 'NUM');
    limit_field.textContent = number_of_runs;
};

/**
 * Creates a user-configured copy of a strategy. The source XML is never changed:
 * only the four initialization values exposed in Strategy Hub can be updated.
 */
export const createStrategyXml = (
    source_xml: string,
    parameters: TStrategyParameters,
    default_parameters: TStrategyParameters
) => {
    const is_default_configuration = Object.entries(default_parameters).every(
        ([key, value]) => parameters[key as keyof TStrategyParameters] === value
    );

    // Loading defaults must preserve the supplied strategy byte-for-byte.
    if (is_default_configuration) return source_xml;

    const xml = new DOMParser().parseFromString(source_xml, 'application/xml');
    if (xml.querySelector('parsererror')) {
        throw new Error('The strategy XML could not be read.');
    }

    updateField(xml, 'SYMBOL_LIST', parameters.market);
    updateNumber(xml.querySelector('value[name="DURATION"] > shadow'), parameters.duration);
    updateRunLimit(xml, parameters.number_of_runs);
    updateNumber(getVariableSet(xml, 'Stake'), parameters.initial_stake);
    updateNumber(getVariableSet(xml, 'Max Cons Loss:'), parameters.max_consecutive_losses);
    updateNumber(getVariableSet(xml, 'Profit Threshold:'), parameters.profit_threshold);

    // The bot's recovery formula stores payout as 100 / payout percentage.
    updateNumber(getVariableSet(xml, 'Payout%'), parameters.payout_percentage, 1);

    return new XMLSerializer().serializeToString(xml);
};

export const hasValidStrategyParameters = (parameters: TStrategyParameters) => {
    const is_positive_number = (value: string) => Number.isFinite(Number(value)) && Number(value) > 0;
    const is_positive_integer = (value: string) => Number.isInteger(Number(value)) && Number(value) > 0;

    return (
        is_positive_number(parameters.initial_stake) &&
        is_positive_integer(parameters.duration) &&
        Boolean(parameters.market) &&
        is_positive_number(parameters.payout_percentage) &&
        is_positive_number(parameters.profit_threshold) &&
        (!parameters.number_of_runs || is_positive_integer(parameters.number_of_runs)) &&
        is_positive_integer(parameters.max_consecutive_losses)
    );
};

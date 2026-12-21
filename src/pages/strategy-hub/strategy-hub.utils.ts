export type TStrategyParameters = {
    initial_stake: string;
    max_consecutive_losses: string;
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

    updateNumber(getVariableSet(xml, 'Stake'), parameters.initial_stake);
    updateNumber(getVariableSet(xml, 'Max Cons Loss:'), parameters.max_consecutive_losses);
    updateNumber(getVariableSet(xml, 'Profit Threshold:'), parameters.profit_threshold);

    // The bot's recovery formula stores payout as 100 / payout percentage.
    updateNumber(getVariableSet(xml, 'Payout%'), parameters.payout_percentage, 1);

    return new XMLSerializer().serializeToString(xml);
};

export const hasValidStrategyParameters = (parameters: TStrategyParameters) => {
    const is_positive_number = (value: string) => Number.isFinite(Number(value)) && Number(value) > 0;

    return (
        is_positive_number(parameters.initial_stake) &&
        is_positive_number(parameters.payout_percentage) &&
        is_positive_number(parameters.profit_threshold) &&
        Number.isInteger(Number(parameters.max_consecutive_losses)) &&
        Number(parameters.max_consecutive_losses) > 0
    );
};

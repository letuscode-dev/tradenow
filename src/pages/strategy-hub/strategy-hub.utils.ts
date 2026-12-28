export type TStrategyParameters = {
    duration: string;
    initial_stake: string;
    max_consecutive_losses: string;
    market: string;
    number_of_runs: string;
    payout_percentage: string;
    profit_threshold: string;
    martingale?: string;
    stop_loss?: string;
};

export type TDigitDistribution = {
    count: number;
    digit: number;
    percentage: number;
};

export const getDigitDistribution = (prices: Array<number | string>, pip_size?: number) => {
    const counts = Array.from({ length: 10 }, () => 0);
    const digits: number[] = [];

    prices.forEach(price => {
        const formatted_price =
            typeof pip_size === 'number' && Number.isFinite(Number(price))
                ? Number(price).toFixed(pip_size)
                : String(price);
        const last_digit = Number(formatted_price[formatted_price.length - 1]);

        if (Number.isInteger(last_digit) && last_digit >= 0 && last_digit <= 9) {
            counts[last_digit] += 1;
            digits.push(last_digit);
        }
    });

    const sample_size = digits.length;
    const distribution: TDigitDistribution[] = counts.map((count, digit) => ({
        count,
        digit,
        percentage: sample_size ? Number(((count / sample_size) * 100).toFixed(1)) : 0,
    }));
    return {
        distribution,
        latest_digit: digits.length ? digits[digits.length - 1] : null,
        recent_digits: digits.slice(-20),
        sample_size,
    };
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

/** Convert the two custom purchase blocks and update only the bot's actual settings. */
export const createOnlyUpsXml = (source_xml: string, parameters: TStrategyParameters) => {
    const xml = new DOMParser().parseFromString(source_xml, 'application/xml');
    if (xml.querySelector('parsererror')) throw new Error('The strategy XML could not be read.');

    const purchases = Array.from(xml.querySelectorAll('block[type="apollo_purchase"]'));
    if (purchases.length !== 2 || purchases.some(block => block.querySelector('field[name="PURCHASE_LIST"]')?.textContent !== 'RUNHIGH')) {
        throw new Error('The strategy does not contain the expected Only Ups purchase blocks.');
    }
    purchases.forEach(block => block.setAttribute('type', 'purchase'));
    updateField(xml, 'SYMBOL_LIST', parameters.market);
    updateNumber(xml.querySelector('value[name="DURATION"] > block'), parameters.duration);
    updateNumber(getVariableSet(xml, 'Stake'), parameters.initial_stake);
    updateNumber(getVariableSet(xml, 'Martingale'), parameters.martingale);
    updateNumber(getVariableSet(xml, 'Stop Loss'), parameters.stop_loss);
    return new XMLSerializer().serializeToString(xml);
};

export const hasValidOnlyUpsParameters = (parameters: TStrategyParameters) =>
    Boolean(parameters.market) &&
    Number.isInteger(Number(parameters.duration)) && Number(parameters.duration) > 0 &&
    [parameters.initial_stake, parameters.martingale, parameters.stop_loss].every(
        value => Boolean(value) && Number.isFinite(Number(value)) && Number(value) > 0
    );

export const hasValidMinute40Parameters = (parameters: TStrategyParameters) => {
    const valid_amount = (value: string | undefined) =>
        Boolean(value) && Number.isFinite(Number(value)) && Number(value) > 0 &&
        Number.isSafeInteger(Math.round(Number(value) * 100)) && Math.round(Number(value) * 100) > 0;

    return Boolean(parameters.market) &&
        valid_amount(parameters.initial_stake) && valid_amount(parameters.profit_threshold) &&
        valid_amount(parameters.stop_loss) &&
        Math.round(Number(parameters.initial_stake) * 100) <= Math.round(Number(parameters.stop_loss) * 100);
};

/** Preserve the supplied timing and recovery logic while using the standard Digit Over purchase. */
export const createMinute40Xml = (source_xml: string, parameters: TStrategyParameters) => {
    if (!hasValidMinute40Parameters(parameters)) throw new Error('Invalid Minute40 strategy settings.');
    const xml = new DOMParser().parseFromString(source_xml, 'application/xml');
    if (xml.querySelector('parsererror')) throw new Error('The strategy XML could not be read.');
    const purchases = Array.from(xml.querySelectorAll('block[type="apollo_purchase"]'));
    if (purchases.length !== 1 || purchases[0].querySelector('field[name="PURCHASE_LIST"]')?.textContent !== 'DIGITOVER') {
        throw new Error('The strategy does not contain the expected Digit Over purchase block.');
    }
    purchases[0].setAttribute('type', 'purchase');
    updateField(xml, 'SYMBOL_LIST', parameters.market);
    updateNumber(getVariableSet(xml, 'Stake USD'), parameters.initial_stake);
    updateNumber(getVariableSet(xml, 'Take profit USD'), parameters.profit_threshold);
    updateNumber(getVariableSet(xml, 'Stop loss USD'), parameters.stop_loss);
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

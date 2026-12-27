/** @import { TagsInputValue } from './tags-input.js'; */

/**
 * Normalizes a selection limit to a nonnegative integer.
 * @param {number} value The requested limit.
 * @returns {number} The limit, or zero for unlimited selections.
 */
export function normalizeLimit(value) {
    const number = Number(value);

    return Number.isFinite(number) ? Math.max(0, Math.floor(number)) : 0;
}

/**
 * Copies scalar or array values into unique strings, excluding nullish values.
 * @param {TagsInputValue|TagsInputValue[]|null|undefined} value The values.
 * @param {boolean} [trim=false] Whether to trim each value.
 * @returns {string[]} The normalized values.
 */
export function normalizeValues(value, trim = false) {
    const values = Array.isArray(value) ? value : [value];
    const entries = values
        .filter((entry) => entry !== null && entry !== undefined)
        .map((entry) => trim ? String(entry).trim() : String(entry));

    return [...new Set(entries)];
}

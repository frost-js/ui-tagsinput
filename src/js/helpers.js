/** @import { TagsInputPendingResults, TagsInputValue } from './tags-input.js'; */

import $ from '@fr0st/query';

/**
 * Calls the provider's optional cancellation hook.
 * @param {TagsInputPendingResults|null|undefined} result The pending result.
 */
export function cancelResult(result) {
    try {
        result?.cancel?.();
    } catch {
        // A throwing hook must not interrupt cleanup or leave a rejection unobserved.
    }
}

/**
 * Checks whether a node is the parent itself or one of its descendants.
 * @param {Node} parent The parent node.
 * @param {Node|null} node The node to check.
 * @returns {boolean} Whether the parent contains the node.
 */
export function containsNode(parent, node) {
    return Boolean(node) && ($.isSame(parent, node) || $.hasDescendent(parent, node));
}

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
 * Normalizes text for case- and accent-insensitive matching and sorting.
 * @param {string} value The text.
 * @returns {string} The normalized text.
 */
export function normalizeText(value) {
    return String(value)
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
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

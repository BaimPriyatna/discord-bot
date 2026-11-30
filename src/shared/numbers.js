/**
 * Parse a whole number typed by a user. Accepts plain digits and well-formed thousands
 * separators ("1000", "1.000", "1,000", "1_000", "1 000"); anything else is NaN. In particular
 * "1.5" is rejected instead of being read as 15.
 * @param {string} raw
 * @returns {number} a non-negative integer, or NaN
 */
export function parseWholeNumber(raw) {
  const text = String(raw).trim();
  if (/^\d+$/.test(text)) return Number(text);
  if (/^\d{1,3}([.,_ ]\d{3})+$/.test(text)) return Number(text.replace(/[.,_ ]/g, ''));
  return NaN;
}

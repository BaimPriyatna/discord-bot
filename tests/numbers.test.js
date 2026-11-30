import { describe, it, expect } from 'vitest';
import { parseWholeNumber } from '../src/shared/numbers.js';

describe('parseWholeNumber', () => {
  it('accepts plain digits and well-formed thousands separators', () => {
    for (const [input, expected] of [
      ['0', 0], ['7', 7], [' 120 ', 120], ['1000', 1000],
      ['1.000', 1000], ['1,000', 1000], ['1_000', 1000], ['1 000', 1000], ['12.345.678', 12345678],
    ]) expect(parseWholeNumber(input)).toBe(expected);
  });

  it('rejects decimals, malformed separators, signs, letters and empty input', () => {
    for (const bad of ['1.5', '1,5', '12.34', '1.00', '1..000', '.5', '5.', '-5', '+5', 'abc', '1e3', '', '   ', '1.5x']) {
      expect(Number.isNaN(parseWholeNumber(bad))).toBe(true);
    }
  });
});

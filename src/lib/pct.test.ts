import { describe, expect, it } from 'vitest';
import { parsePct } from './pct';

describe('parsePct', () => {
	it('accepts plain and percent forms', () => {
		expect(parsePct('150', 0.5, 2)).toBe(1.5);
		expect(parsePct('150%', 0.5, 2)).toBe(1.5);
		expect(parsePct(' 150 % ', 0.5, 2)).toBe(1.5);
		expect(parsePct('1.5x', 0.5, 2)).toBe(1.5);
		expect(parsePct('87,5', 0.5, 2)).toBe(0.875);
	});
	it('clamps to the range', () => {
		expect(parsePct('999', 0.5, 1.8)).toBe(1.8);
		expect(parsePct('10%', 0.5, 1.8)).toBe(0.5);
	});
	it('rejects junk', () => {
		for (const s of ['', 'abc', '-20', '0', '%', '1e5']) expect(parsePct(s, 0.5, 2)).toBeNull();
	});
});

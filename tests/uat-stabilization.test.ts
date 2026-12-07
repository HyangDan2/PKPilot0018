import { describe, expect, it } from 'vitest';
import { defaultValues, findAnalysis } from '../src/lib/analyses';
import { powerAt, solvePower } from '../src/lib/power';
import { fmt } from '../src/lib/format';
import { emptyWorksheet, makeWorksheet } from '../src/lib/worksheetFactory';

describe('Statelia UAT stabilization', () => {
  it.each([['power1t', 0.5, '0.5%'], ['poweranova', 1, '1%'], ['power2t', 5, '5%'], ['powerpaired', '0.001', '0.001%']] as const)(
    '%s interprets Alpha (%) %s as a percentage',
    (id, alpha, expected) => {
      const def = findAnalysis(id)!;
      const output = def.run({ lang: 'en', sheet: emptyWorksheet(), values: {
        ...defaultValues(def), solveFor: 'power', n: '20', difference: '1', alpha,
      } });
      const table = output.blocks.find((block) => block.type === 'table');
      expect(table?.rows[0]?.[3]).toBe(expected);
    },
  );

  it.each([0, -1, 51, 'bad', 'Infinity'])('rejects invalid Alpha (%%) %s', (alpha) => {
    const def = findAnalysis('poweranova')!;
    expect(() => def.run({ lang: 'en', sheet: emptyWorksheet(), values: {
      ...defaultValues(def), difference: '1', alpha,
    } })).toThrow('res.powerInvalidAlpha');
  });

  it('does not overestimate the maximum attainable power with three means', () => {
    // SciPy ncf.sf from means [1000, 1000, 1040], sigma 30, alpha 0.05.
    const spec = { method: 'anova', solveFor: 'n', difference: 40, sd: 30, groups: 3,
      alpha: 0.05, alternative: 'two-sided', power: 0.8 } as const;
    const result = solvePower(spec);
    expect(result.n).toBe(10);
    expect(result.power).toBeCloseTo(0.8379119224750281, 7);
    expect(powerAt(spec, 9, 40)).toBeLessThan(0.8);
  });

  it('starts blank sheets with three numeric columns without changing explicit types', () => {
    expect(emptyWorksheet().columns.map(({type}) => type)).toEqual(['numeric', 'numeric', 'numeric']);
    expect(makeWorksheet('Typed', [{name: 'A', type: 'text', values: ['ok']}]).columns[0].type).toBe('text');
  });

  it('groups both whole and fractional values with no change to the requested precision', () => {
    expect(fmt(82369)).toBe('82,369');
    expect(fmt(14672.3)).toBe('14,672.3');
    expect(fmt(-14672.3)).toBe('-14,672.3');
  });
});

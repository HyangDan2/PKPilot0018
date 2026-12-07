import { describe, expect, it } from 'vitest';
import { defaultValues, findAnalysis } from '../src/lib/analyses';
import { powerAt, solvePower } from '../src/lib/power';
import { fmt } from '../src/lib/format';
import { analyzeFactorial } from '../src/lib/doe';
import { createStoredModel } from '../src/lib/modelStore';
import { resolveOptimizerSelection } from '../src/lib/optimizerLaunch';
import { buildDisplayOpticalDoE } from '../src/samples/datasets/displayOptical';
import { tutorialModelReadiness } from '../src/tutorials/modelReadiness';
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

  it('sizes one-way ANOVA against the lowest-power arrangement for a fixed range', () => {
    // SciPy ncf.sf, means [1000, 1020, 1040], sigma 30 and alpha 0.05.
    // The maximum-dispersion arrangement [1000, 1000, 1040] reaches 0.8379 at
    // n=10, but that best case does not qualify a conservatively sized study.
    const spec = { method: 'anova', solveFor: 'n', difference: 40, sd: 30, groups: 3,
      alpha: 0.05, alternative: 'two-sided', power: 0.8 } as const;
    const result = solvePower(spec);
    expect(result.n).toBe(12);
    expect(result.power).toBeCloseTo(0.8039834171594894, 7);
    expect(powerAt(spec, 11, 40)).toBeCloseTo(0.762497066143934, 7);
    expect(powerAt(spec, 10, 40)).toBeCloseTo(0.7142090006542797, 7);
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

describe('guided model selection', () => {
  const ws = buildDisplayOpticalDoE();
  const fit = findAnalysis('rsmanalyze')!;
  const names = ['Luminance (cd/m2)', 'Power Consumption (W)'];
  const factors = ['LED Current (coded)', 'Optical Distance (coded)', 'Diffuser Haze (coded)'].map((name) =>
    ws.columns.find((column) => column.name === name)!.id);
  const save = (name: string, sheet = ws) => {
    const response = sheet.columns.find((column) => column.name === name)!.id;
    const result = fit.run({ lang: 'en', sheet, values: { ...defaultValues(fit), response, factors } });
    return createStoredModel(result.modelDraft!, name);
  };

  it('requires exact checked IDs, rejects repeats and never falls back to a viewed model', () => {
    const [a, b] = names.map((name) => save(name));
    expect(resolveOptimizerSelection([], [a, b], [ws]).problem).toBe('toast.optimizerNoModel');
    expect(resolveOptimizerSelection([b.id], [a, b], [ws]).models).toEqual([b]);
    expect(resolveOptimizerSelection([a.id, a.id], [a, b], [ws]).models).toEqual([]);
    expect(resolveOptimizerSelection([a.id, 'gone'], [a, b], [ws]).problem).toBe('opt.issue.modelMissing');
  });

  it('counts one fresh model per response and ignores a convincing duplicate from a different sheet', () => {
    const [a, b] = names.map((name) => save(name));
    const copiedSheet = { ...ws, id: 'unrelated' };
    const other = save(names[1], copiedSheet);
    const rule = { kind: 'model-stored', responses: names, modelKind: 'rsm', quadratic: true } as const;
    const rows = tutorialModelReadiness(rule, ws, [a, other, a], []);
    expect(rows.map((row) => row.modelId)).toEqual([a.id, null]);
    expect(tutorialModelReadiness(rule, ws, [a, other, b], []).map((row) => row.modelId)).toEqual([a.id, b.id]);
    const changed = { ...ws, columns: ws.columns.map((col) => col.id === a.response.id
      ? { ...col, values: [Number(col.values[0]) + 1, ...col.values.slice(1)] } : col) };
    expect(tutorialModelReadiness(rule, changed, [a, b], []).map((row) => row.modelId)).toEqual([null, b.id]);
  });
});

describe('independent factorial reference', () => {
  it('matches complete-case OLS for an unbalanced design with center points', () => {
    // Independent numpy.linalg.lstsq on [1,A,B,A*B], dropping the final
    // missing response; adjusted SS is SSE(reduced without A) - SSE(full).
    const a = [-1,-1,1,1,-1,1,1,0,0,0,0,0,1];
    const b = [-1,1,-1,1,-1,1,1,0,0,0,0,0,-1];
    const y = [83,90,112,121,85,119,126,108,107,109,110,107,null];
    const { glm } = analyzeFactorial(y, [{ name: 'A', kind: 'numeric', values: a }, { name: 'B', kind: 'numeric', values: b }], 2);
    expect(glm.n).toBe(12);
    expect(glm.ssTotal).toBeCloseTo(2084.916666666667, 8);
    expect(glm.sse).toBeCloseTo(136.74033149171274, 8);
    expect(glm.r2).toBeCloseTo(0.9344144858747131, 9);
    expect(glm.terms.find((term) => term.name === 'A')!.ssAdj).toBeCloseTo(1243.7596685082872, 8);
    expect(glm.terms.find((term) => term.name === 'A')!.f).toBeCloseTo(72.7662222222222, 8);
  });
});

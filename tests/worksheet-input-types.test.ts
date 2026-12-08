import { describe, expect, it } from 'vitest';
import { emptyWorksheet, makeWorksheet } from '../src/lib/worksheetFactory';
import { inputColumnType, insertColumn, parseWorksheetDate, setColumnType, worksheetInputValue } from '../src/lib/sheetOps';

describe('worksheet first input type', () => {
  it('infers blank columns independently while preserving significant identifiers', () => {
    const column = emptyWorksheet().columns[0];
    expect(inputColumnType(column, ['', '1,200', '2.5e2'])).toBe('numeric');
    expect(inputColumnType(column, ['2026. 12. 8.', '', '2026/12/9'])).toBe('date');
    expect(inputColumnType(column, ['00021', '0230'])).toBe('text');
    expect(inputColumnType(column, ['9007199254740993'])).toBe('text');
    expect(inputColumnType(column, ['900', 'Sample B'])).toBe('text');
    expect(worksheetInputValue('00021', 'text')).toBe('00021');
    expect(worksheetInputValue('  ', 'text')).toBeNull();
  });

  it('normalizes only valid, unambiguous dates', () => {
    expect(parseWorksheetDate('2024-02-29')).toBe('2024-02-29');
    expect(worksheetInputValue('2026. 12. 8.', 'date')).toBe('2026-12-08');
    expect(parseWorksheetDate('2026-02-29')).toBeNull();
    expect(parseWorksheetDate('12/08/2026')).toBeNull();
    expect(worksheetInputValue('2026-02-30', 'date')).toBe('2026-02-30');
  });

  it('preserves established, imported, and explicitly chosen column types', () => {
    const sheet = emptyWorksheet();
    const chosen = setColumnType(sheet, 0, 'numeric').columns[0];
    expect(inputColumnType(chosen, ['2026-12-08'])).toBe('numeric');
    expect(inputColumnType({ ...sheet.columns[0], values: [1] }, ['Sample B'])).toBe('numeric');
    const imported = makeWorksheet('Imported', [{ name: 'ID', type: 'text', values: [] }]).columns[0];
    expect(inputColumnType(imported, ['1234'])).toBe('text');
    expect(inputColumnType(insertColumn(sheet, 0).column, ['2026-12-08'])).toBe('date');
  });
});

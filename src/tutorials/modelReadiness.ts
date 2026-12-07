import type { OutputDoc, Worksheet } from '../types';
import { modelStaleness, type StoredModel } from '../lib/modelStore';
import type { ValidationRule } from './types';

export interface ModelReadiness {
  response: string;
  modelId: string | null;
  outputId: string | null;
}

/** Names are lesson labels; all matching after column lookup is by sheet/column IDs. */
export function tutorialModelReadiness(
  rule: Extract<ValidationRule, { kind: 'model-stored' }>,
  sheet: Worksheet | undefined,
  models: StoredModel[],
  outputs: OutputDoc[],
): ModelReadiness[] {
  return (rule.responses ?? []).map((response) => {
    const column = sheet?.columns.find((col) => col.name === response);
    if (!sheet || !column) return { response, modelId: null, outputId: null };
    const eligible = (model: Pick<StoredModel, 'kind' | 'response' | 'training' | 'terms' | 'diagnostics'>) =>
      model.training?.sheetId === sheet.id && model.response.id === column.id
      && (!rule.modelKind || model.kind === rule.modelKind)
      && (!rule.quadratic || model.terms.some((term) => term.label.includes('²')))
      && (rule.minR2 === undefined || (model.diagnostics.r2 ?? -Infinity) >= rule.minR2)
      && modelStaleness(model, [sheet]).state === 'fresh';
    // Registry and output lists append new saves/fits. Re-saving one response
    // cannot count twice, and stale or unrelated fits cannot satisfy a response.
    const saved = [...models].reverse().find(eligible);
    const output = [...outputs].reverse().find((doc) => doc.model && eligible(doc.model));
    return { response, modelId: saved?.id ?? null, outputId: output?.id ?? null };
  });
}

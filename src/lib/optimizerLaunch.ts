import type { Worksheet } from '../types';
import { modelStaleness, type StoredModel } from './modelStore';

/** Resolve the exact IDs at the only optimizer entry. Never substitute a model. */
export function resolveOptimizerSelection(ids: readonly string[], models: readonly StoredModel[], sheets: Worksheet[]) {
  const lookup = new Map(models.map((model) => [model.id, model]));
  const resolved = ids.map((id) => lookup.get(id));
  if (!ids.length) return { models: [], problem: 'toast.optimizerNoModel' };
  if (resolved.some((model) => !model) || new Set(ids).size !== ids.length) {
    return { models: [], problem: resolved.some((model) => !model) ? 'opt.issue.modelMissing' : 'opt.issue.responseDuplicate' };
  }
  const selected = resolved as StoredModel[];
  if (selected.some((model) => modelStaleness(model, sheets).state === 'missing-data')) {
    return { models: [], problem: 'opt.launchMissingTraining' };
  }
  if (selected.some((model) => model.predictors.length === 0)) {
    return { models: [], problem: 'opt.issue.factorMissing' };
  }
  return { models: selected, problem: null };
}

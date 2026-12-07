import { useMemo, useState } from 'react';
import type { Lang, Worksheet } from '../types';
import { t } from '../lib/i18n';
import { fmt, fmtInt } from '../lib/format';
import {
  checkCompatibility,
  modelSurface,
  predictStoredModel,
  structureIssues,
  type InputMode,
  type PredictionResult,
} from '../lib/modelPredictor';
import {
  compareStoredModels,
  modelStaleness,
  type StoredModel,
} from '../lib/modelStore';
import { commonNumericFactors, intervalAvailability } from '../lib/feasible';

interface Props {
  lang: Lang;
  models: StoredModel[];
  worksheets: Worksheet[];
  activeSheetId: string;
  onClose: () => void;
  onRename: (id: string, name: string) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  onRefit: (id: string) => void;
  onContour: (model: StoredModel) => void;
  onSurface: (model: StoredModel) => void;
  onOverlaid: (models: StoredModel[]) => void;
  pickedIds: string[];
  onPickChange: (ids: string[]) => void;
  optimizerBlock: string | null;
  onOptimize: (modelIds: string[]) => void;
  onProfiler?: (models: StoredModel[]) => void;
}

interface PredictionState {
  mode: InputMode;
  values: Record<string, string>;
  result: PredictionResult | null;
}

const NO_PREDICTION: PredictionState = { mode: 'actual', values: {}, result: null };

function kindLabel(lang: Lang, kind: StoredModel['kind']): string {
  return t(lang, `model.kind.${kind}`);
}

function staleLabel(lang: Lang, report: ReturnType<typeof modelStaleness>): { text: string; tone: 'ok' | 'warn' | 'muted' } {
  if (report.state === 'fresh') return { text: t(lang, 'model.stale.fresh'), tone: 'ok' };
  if (report.state === 'stale') return { text: t(lang, 'model.stale.stale'), tone: 'warn' };
  if (report.state === 'missing-data') {
    return { text: t(lang, 'model.stale.missing', { what: report.detail.missing?.join(', ') ?? '' }), tone: 'warn' };
  }
  return { text: t(lang, 'model.stale.untracked'), tone: 'muted' };
}

export function ModelManager({
  lang, models, worksheets, activeSheetId, onClose, onRename, onDuplicate, onDelete, onRefit, onContour, onSurface, onOverlaid, pickedIds, onPickChange, optimizerBlock, onOptimize, onProfiler,
}: Props) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [openActionsId, setOpenActionsId] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [prediction, setPrediction] = useState<PredictionState>(NO_PREDICTION);

  const selected = models.find((model) => model.id === selectedId) ?? null;
  const sheet = worksheets.find((ws) => ws.id === activeSheetId) ?? worksheets[0];
  const staleness = selected ? modelStaleness(selected, worksheets) : null;
  const compatibility = useMemo(
    () => (selected && sheet ? checkCompatibility(selected, sheet.columns) : null),
    [lang, selected, sheet],
  );
  const selectedIds = pickedIds.filter((id) => models.some((model) => model.id === id));
  const comparison = selectedIds.length >= 2 ? compareStoredModels(models.filter((model) => selectedIds.includes(model.id))) : null;
  const pickedModels = models.filter((model) => selectedIds.includes(model.id));
  const sharedFactors = pickedModels.length >= 2 ? commonNumericFactors(pickedModels) : { factors: [], problems: [] };
  const overlaidReady = pickedModels.length >= 2 && sharedFactors.factors.length >= 2;
  const interval = pickedModels.length ? intervalAvailability(pickedModels) : { ok: true, blocked: [] };

  const select = (id: string) => {
    setSelectedId((prev) => prev === id ? null : id);
    setOpenActionsId(null);
    setNameDraft(null);
    setPrediction(NO_PREDICTION);
  };

  const toggleCompare = (id: string) => {
    onPickChange(selectedIds.includes(id) ? selectedIds.filter((value) => value !== id) : [...selectedIds, id]);
  };

  const setPredictionValue = (name: string, value: string) => {
    setPrediction((prev) => ({ ...prev, values: { ...prev.values, [name]: value }, result: null }));
  };

  const predicted = (): void => {
    if (!selected) return;
    setPrediction((prev) => ({
      ...prev,
      result: predictStoredModel(selected, prev.values, { mode: prev.mode }),
    }));
  };

  const contourReady = selected ? selected.predictors.filter((p) => p.kind === 'numeric').length >= 2 : false;
  const previewSurface = useMemo(() => {
    if (!selected || !contourReady) return null;
    const numeric = selected.predictors.filter((p) => p.kind === 'numeric');
    try {
      const surface = modelSurface(selected, { xName: numeric[0].name, yName: numeric[1].name, resolution: 9 });
      const flat = surface.z.flat().filter((value) => Number.isFinite(value));
      return { min: flat.length ? Math.min(...flat) : Number.NaN, max: flat.length ? Math.max(...flat) : Number.NaN, issues: structureIssues(selected) };
    } catch {
      return { min: Number.NaN, max: Number.NaN, issues: structureIssues(selected) };
    }
    // The preview depends on the selected model only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id, contourReady]);

  return (
    <div className="overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="modal model-manager" role="dialog" aria-modal="true" aria-label={t(lang, 'model.title')} data-testid="model-manager">
        <div className="modal-head">
          <div>
            <h3>{t(lang, 'model.title')}</h3>
            <div className="modal-sub">{t(lang, 'model.subtitle', { n: models.length })}</div>
          </div>
          <span className="spacer" />
          <button type="button" className="btn ghost" onClick={onClose} data-testid="mm-close">{t(lang, 'ct.close')}</button>
        </div>

        <div className="modal-body mm-body">
          <div className="mm-list" data-testid="mm-list">
            {models.length === 0 && (
              <p className="mm-empty" data-testid="mm-empty">{t(lang, 'model.empty')}</p>
            )}
            {models.map((model) => {
              const freshness = modelStaleness(model, worksheets);
              const stale = staleLabel(lang, freshness);
              const actionOpen = model.id === openActionsId;
              const refitBlocked = freshness.state === 'missing-data' || freshness.state === 'untracked';
              return (
                <div key={model.id} className="mm-list-entry">
                <div
                  className={`mm-item${model.id === selected?.id ? ' current' : ''}`}
                  data-testid="mm-item"
                  data-model-id={model.id}
                  data-stale={stale.tone}
                >
                  <label className="mm-check" onClick={(event) => event.stopPropagation()}>
                    <input
                      type="checkbox"
                      checked={selectedIds.includes(model.id)}
                      onChange={() => toggleCompare(model.id)}
                      aria-label={lang === 'ko' ? `${model.name} 최적화 대상으로 선택` : `Select ${model.name} for optimization`}
                      data-testid={`mm-pick-${model.id}`}
                    />
                  </label>
                  <button type="button" className="mm-item-text" aria-expanded={selectedId === model.id}
                    onClick={() => select(model.id)} data-testid="mm-details-toggle">
                    <div className="mm-item-name">{model.name}</div>
                    <div className="mm-item-meta">
                      {kindLabel(lang, model.kind)} · {model.response.name} · R² {model.diagnostics.r2 == null ? '—' : fmt(model.diagnostics.r2 * 100, 2) + '%'}
                    </div>
                    {stale.tone === 'warn' && <span className="mm-item-warn">{stale.text}</span>}
                    {model.control?.saturated && <span className="mm-badge warn" data-testid="mm-saturated-badge">{t(lang, 'model.control.saturated')}</span>}
                  </button>
                  <span className="mm-chevron" aria-hidden="true">{selectedId === model.id ? '−' : '+'}</span>
                  <button type="button" className="btn tiny ghost mm-row-more" data-testid="mm-actions"
                    aria-label={t(lang, 'model.rowActions', { name: model.name })}
                    aria-expanded={actionOpen} aria-controls={`mm-actions-${model.id}`}
                    onClick={() => setOpenActionsId(actionOpen ? null : model.id)}>⋯</button>
                </div>
                {actionOpen && <div className="mm-row-menu" id={`mm-actions-${model.id}`}>
                  <button type="button" className="btn ghost" data-testid="mm-rename" onClick={() => {
                    setSelectedId(model.id); setNameDraft(model.name); setPrediction(NO_PREDICTION); setOpenActionsId(null);
                  }}>{t(lang, 'model.rename')}</button>
                  <button type="button" className="btn ghost" data-testid="mm-refit" disabled={refitBlocked}
                    title={t(lang, 'model.refitHint')} onClick={() => { setOpenActionsId(null); onRefit(model.id); }}>{t(lang, 'model.refit')}</button>
                  <button type="button" className="btn ghost" data-testid="mm-duplicate"
                    onClick={() => { setOpenActionsId(null); onDuplicate(model.id); }}>{t(lang, 'model.duplicate')}</button>
                  <button type="button" className="btn ghost danger" data-testid="mm-delete"
                    onClick={() => { setOpenActionsId(null); onDelete(model.id); }}>{t(lang, 'model.delete')}</button>
                </div>}
                {selected?.id === model.id && (<section className="mm-detail" data-testid="mm-detail">
            {selected && (
              <>
                <div className="mm-head">
                  {nameDraft === null ? (
                    <h4 data-testid="mm-selected-name">{selected.name}</h4>
                  ) : (
                    <input
                      className="text-input"
                      value={nameDraft}
                      autoFocus
                      onChange={(event) => setNameDraft(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') { onRename(selected.id, nameDraft); setNameDraft(null); }
                        if (event.key === 'Escape') setNameDraft(null);
                      }}
                      data-testid="mm-name-input"
                    />
                  )}
                  <span className="mm-kind">{kindLabel(lang, selected.kind)}</span>
                  <span className="spacer" />
                  {nameDraft !== null && (
                    <button
                      type="button"
                      className="btn primary"
                      onClick={() => { onRename(selected.id, nameDraft); setNameDraft(null); }}
                      data-testid="mm-rename-ok"
                    >
                      {t(lang, 'dlg.ok')}
                    </button>
                  )}
                </div>

                <div className="mm-grid">
                  <div className="mm-facts">
                    <div className="mm-fact"><span>{t(lang, 'model.fact.id')}</span><b className="mono-note">{selected.id}</b></div>
                    <div className="mm-fact"><span>{t(lang, 'model.fact.response')}</span><b>{selected.response.name}</b></div>
                    <div className="mm-fact"><span>{t(lang, 'model.fact.predictors')}</span><b>{selected.predictors.map((p) => p.name).join(', ')}</b></div>
                    <div className="mm-fact"><span>{t(lang, 'model.fact.terms')}</span><b>{fmtInt(selected.terms.length + 1)}</b></div>
                    <div className="mm-fact"><span>{t(lang, 'model.fact.dfe')}</span><b>{selected.residual?.df != null ? fmtInt(selected.residual.df) : t(lang, 'model.na')}</b></div>
                    <div className="mm-fact"><span>{t(lang, 'model.fact.covariance')}</span><b>{selected.covariance ? t(lang, 'model.cmp.available') : t(lang, 'model.cmp.unavailable')}</b></div>
                    <div className="mm-fact"><span>{t(lang, 'model.fact.training')}</span><b>{selected.training ? `${selected.training.sheetName ?? '—'} · ${fmtInt(selected.training.rows)}` : t(lang, 'model.na')}</b></div>
                    <div className="mm-fact"><span>{t(lang, 'model.fact.hierarchy')}</span><b data-testid="mm-hierarchy">{selected.control ? t(lang, `model.hierarchy.${selected.control.hierarchy}`) : t(lang, 'model.na')}</b></div>
                    <div className="mm-fact"><span>{t(lang, 'model.fact.pooled')}</span><b data-testid="mm-pooled">{selected.control ? (selected.control.pooling.length ? selected.control.pooling.map((step) => step.term).join(', ') : t(lang, 'res.none')) : t(lang, 'model.na')}</b></div>
                    <div className="mm-fact"><span>{t(lang, 'model.fact.excluded')}</span><b data-testid="mm-excluded">{selected.control ? (selected.control.excluded.length ? selected.control.excluded.join(', ') : t(lang, 'res.none')) : t(lang, 'model.na')}</b></div>
                    <div className="mm-fact"><span>{t(lang, 'model.fact.schema')}</span><b data-testid="mm-schema">{selected.schemaVersion ?? 1}</b></div>
                    <div className="mm-fact"><span>{t(lang, 'model.fact.created')}</span><b>{selected.createdAt.slice(0, 16).replace('T', ' ')}</b></div>
                    <div className="mm-fact"><span>{t(lang, 'model.fact.updated')}</span><b>{selected.updatedAt.slice(0, 16).replace('T', ' ')}</b></div>
                    {selected.control?.formula && (
                      <div className="mm-fact" style={{ gridColumn: '1 / -1' }}>
                        <span>{t(lang, 'model.fact.formula')}</span><b className="mono-note" data-testid="mm-formula">{selected.control.formula}</b>
                      </div>
                    )}
                  </div>
                  <div className="mm-diagnostics">
                    <table className="stat-table">
                      <thead>
                        <tr>
                          <th>{t(lang, 'model.col.term')}</th>
                          <th className="al-r">{t(lang, 'model.col.coef')}</th>
                          <th className="al-r">{t(lang, 'model.col.se')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {selected.coefficients.map((coefficient) => (
                          <tr key={coefficient.label} data-testid="mm-coef-row" data-estimable={coefficient.estimable ? '1' : '0'}>
                            <td>{coefficient.label}</td>
                            <td className="al-r">{coefficient.estimable ? fmt(coefficient.value, 5) : t(lang, 'model.notEstimableShort')}</td>
                            <td className="al-r">{coefficient.se != null && Number.isFinite(coefficient.se) ? fmt(coefficient.se, 5) : '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="mm-section">
                  <h5>{t(lang, 'model.predict.title')}</h5>
                  <div className="mm-predict">
                    <label className="mm-mode">
                      <span>{t(lang, 'model.predict.mode')}</span>
                      <select
                        value={prediction.mode}
                        onChange={(event) => setPrediction({ ...NO_PREDICTION, mode: event.target.value as InputMode })}
                        data-testid="mm-predict-mode"
                      >
                        <option value="actual">{t(lang, 'model.unit.actual')}</option>
                        <option value="coded">{t(lang, 'model.unit.coded')}</option>
                      </select>
                    </label>
                    {selected.predictors.map((predictor) => (
                      <label className="mm-input" key={predictor.name}>
                        <span>
                          {predictor.name}
                          {predictor.unit ? ` (${predictor.unit})` : ''}
                          {predictor.coding ? ` · ${t(lang, predictor.coding.mode === 'coded' ? 'model.unit.coded' : 'model.unit.actual')}` : ''}
                        </span>
                        {predictor.kind === 'categorical' ? (
                          <select
                            value={prediction.values[predictor.name] ?? predictor.levels?.[0] ?? ''}
                            onChange={(event) => setPredictionValue(predictor.name, event.target.value)}
                            data-testid={`mm-input-${predictor.name}`}
                          >
                            {(predictor.levels ?? []).map((level) => <option key={level} value={level}>{level}</option>)}
                          </select>
                        ) : (
                          <input
                            className="text-input"
                            inputMode="decimal"
                            value={prediction.values[predictor.name] ?? ''}
                            placeholder={predictor.coding
                              ? fmt(prediction.mode === 'coded' && predictor.coding.mode === 'actual' ? 0 : predictor.coding.center, 4)
                              : '0'}
                            onChange={(event) => setPredictionValue(predictor.name, event.target.value)}
                            data-testid={`mm-input-${predictor.name}`}
                          />
                        )}
                      </label>
                    ))}
                    <button type="button" className="btn primary" onClick={predicted} data-testid="mm-predict">
                      {t(lang, 'model.predict.run')}
                    </button>
                  </div>

                  {prediction.result && (
                    <div className="mm-result" data-testid="mm-prediction" data-nonestimable={prediction.result.nonEstimable.length ? '1' : '0'}>
                      {prediction.result.value != null ? (
                        <>
                          <div className="mm-result-main">
                            <span>{t(lang, 'model.predict.value')}</span>
                            <b>{fmt(prediction.result.value, 6)}</b>
                          </div>
                          <div className="mm-result-row">
                            <span>{t(lang, 'model.predict.se')}</span>
                            <b>{prediction.result.se != null ? fmt(prediction.result.se, 6) : t(lang, 'model.na')}</b>
                          </div>
                          <div className="mm-result-row">
                            <span>{t(lang, 'model.predict.pi')}</span>
                            <b>{prediction.result.pi ? `${fmt(prediction.result.pi[0], 5)} … ${fmt(prediction.result.pi[1], 5)}` : t(lang, 'model.na')}</b>
                          </div>
                        </>
                      ) : (
                        <div className="mm-warn" data-testid="mm-nonestimable">
                          {prediction.result.nonEstimable.length
                            ? t(lang, 'model.predict.nonEstimable', { terms: prediction.result.nonEstimable.join(', ') })
                            : t(lang, 'model.predict.invalid')}
                        </div>
                      )}
                      {prediction.result.issues.length > 0 && (
                        <div className="mm-warn" data-testid="mm-predict-issues">
                          {prediction.result.issues.map((issue) => t(lang, issue)).join(' · ')}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="mm-section">
                  <h5>{t(lang, 'model.followup.title')}</h5>
                  <div className="mm-followup">
                    <button
                      type="button"
                      className="btn"
                      disabled={!contourReady || Boolean(staleness && staleness.state === 'missing-data')}
                      onClick={() => onContour(selected)}
                      data-testid="mm-contour"
                    >
                      {t(lang, 'model.followup.contour')}
                    </button>
                    <button
                      type="button"
                      className="btn"
                      disabled={!contourReady || Boolean(staleness && staleness.state === 'missing-data')}
                      onClick={() => onSurface(selected)}
                      data-testid="mm-surface"
                    >
                      {t(lang, 'model.followup.surface')}
                    </button>
                    {onProfiler && (
                      <button type="button" className="btn" data-testid="mm-profiler"
                        disabled={!selected.predictors.some((p) => p.kind === 'numeric') || staleness?.state === 'missing-data'}
                        onClick={() => onProfiler([selected])}
                        title={t(lang, 'model.followup.profilerHint')}>
                        {t(lang, 'model.followup.profiler')}
                      </button>
                    )}
                  </div>
                  {previewSurface && (
                    <p className="mono-note" data-testid="mm-surface-preview">
                      {t(lang, 'model.followup.preview', {
                        min: Number.isFinite(previewSurface.min) ? fmt(previewSurface.min, 4) : '—',
                        max: Number.isFinite(previewSurface.max) ? fmt(previewSurface.max, 4) : '—',
                      })}
                    </p>
                  )}
                  {compatibility && !compatibility.ok && (
                    <div className="mm-warn" data-testid="mm-compat">
                      {t(lang, 'model.compat.title')}: {compatibility.problems.map((problem) => `${problem.variable} (${t(lang, problem.code)})`).join(', ')}
                    </div>
                  )}
                  {structureIssues(selected).length > 0 && (
                    <div className="mm-warn" data-testid="mm-structure">
                      {structureIssues(selected).join(' · ')}
                    </div>
                  )}
                </div>
              </>
            )}
          </section>)}
                </div>
              );
            })}
          </div>

        </div>

        {comparison && (
          <details className="mm-compare"><summary>{t(lang, 'model.compare.title', { n: selectedIds.length })}</summary><div data-testid="mm-compare-table">
                    <button
                      type="button"
                      className="btn"
                      disabled={!overlaidReady}
                      onClick={() => onOverlaid(pickedModels)}
                      data-testid="mm-overlaid"
                      data-count={pickedModels.length}
                    >
                      {t(lang, 'model.followup.overlaid', { n: pickedModels.length })}
                    </button>
                  {pickedModels.length >= 2 && sharedFactors.factors.length < 2 && (
                    <div className="mm-warn" data-testid="mm-overlaid-nofactors">
                      {t(lang, 'model.overlaid.noCommon')}
                      {sharedFactors.problems.length > 0 && ` · ${sharedFactors.problems.join(' / ')}`}
                    </div>
                  )}
                  {pickedModels.length >= 2 && sharedFactors.factors.length >= 2 && !interval.ok && (
                    <div className="mm-warn" data-testid="mm-overlaid-interval" data-blocked={interval.blocked.length}>
                      {t(lang, 'model.overlaid.intervalBlocked', { models: interval.blocked.join(', ') })}
                      {interval.details?.length ? ` · ${interval.details.map((entry) => entry.reasons.map((reason) => t(lang, reason)).join(', ')).join(' / ')}` : ''}
                    </div>
                  )}

            <table className="stat-table">
              <thead>
                <tr>
                  <th>{t(lang, 'model.compare.metric')}</th>
                  {models.filter((model) => selectedIds.includes(model.id)).map((model) => (
                    <th key={model.id} className="al-r">{model.name}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {comparison.map((row) => (
                  <tr key={row.key}>
                    <td>{t(lang, row.label)}</td>
                    {models.filter((model) => selectedIds.includes(model.id)).map((model) => (
                      <td key={model.id} className="al-r">
                        {row.values[model.id]?.startsWith('model.') ? t(lang, row.values[model.id]) : row.values[model.id]}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div></details>
        )}

        <div className="modal-foot mm-primary-foot">
          <div className="mm-selection">
            <strong data-testid="mm-compare-count">{lang === 'ko' ? `최적화 대상 ${pickedModels.length}개` : `${pickedModels.length} selected for optimization`}</strong>
            {pickedModels.length > 0 && <div className="mono-note">{pickedModels.map((model) => model.name).join(' · ')}</div>}
            {optimizerBlock && <div className="mono-note" role="status" data-testid="mm-optimization-block">{t(lang, optimizerBlock)}</div>}
          </div>
          <span className="spacer" />
          <button type="button" className="btn primary" data-testid="mm-optimizer" disabled={Boolean(optimizerBlock)}
            data-count={pickedModels.length} onClick={() => onOptimize(selectedIds)}>
            {lang === 'ko' ? `선택한 ${pickedModels.length}개로 최적화` : `Optimize ${pickedModels.length} selected`}
          </button>
        </div>
      </div>
    </div>
  );
}

import { useState } from 'react';
import type { Lang } from '../../types';
import { t } from '../../lib/i18n';
import { lt } from '../../lib/localized';
import { TUTORIAL_ACTIONS } from '../../tutorials/actionRegistry';
import { findHelp } from '../../help/registry';
import { findPreset, presetShortLabel } from '../../tutorials/presets';
import { tutorialText } from '../../tutorials/localize';
import type { ModelReadiness } from '../../tutorials/modelReadiness';
import type { Tutorial, TutorialActionSpec, TutorialStep as Step, ValidationOutcome } from '../../tutorials/types';
import { stepStatusGlyph, stepStatusText } from './TutorialProgress';

/* ─────────────────────────────────────────────────────────────────────────
   One tutorial step (WO-T04 §6.3)
   The instruction, the expected result, the action button, the validation
   state and the previous/next controls, in the order a reader uses them.
   ───────────────────────────────────────────────────────────────────────── */

interface Props {
  lang: Lang;
  tutorial: Tutorial;
  step: Step;
  index: number;
  total: number;
  outcome?: ValidationOutcome;
  busy: boolean;
  fitResponses?: { response: string; done: boolean }[];
  nextAnalysisPresetId?: string;
  modelReadiness?: ModelReadiness[] | null;
  onOpenModelOutput?: (id: string) => void;
  onGoToFit?: () => void;
  onAction: (spec: TutorialActionSpec) => void;
  onHelp: (helpId: string) => void;
  onManual: (done: boolean) => void;
  onSkip: () => void;
  onReopen: () => void;
  onValidate: () => void;
}

function statusTone(outcome?: ValidationOutcome): 'pass' | 'pending' | 'fail' {
  return outcome?.status ?? 'pending';
}

export function fitResponseLabel(lang: Lang, response: string): string {
  const labels: Record<string, string> = {
    'Luminance (cd/m2)': '휘도',
    'Power Consumption (W)': '소비전력',
    'Uniformity (%)': '균일도',
    'Temperature (C)': '온도',
  };
  return lang === 'ko' ? labels[response] ?? response : response;
}

export function TutorialStep({
  lang, step, index, total, outcome, busy, fitResponses, nextAnalysisPresetId, modelReadiness, onOpenModelOutput, onGoToFit,
  onAction, onHelp, onManual, onSkip, onReopen, onValidate,
}: Props) {
  const [hintOpen, setHintOpen] = useState(false);
  const status = outcome?.status ?? 'pending';
  const statusWord = step.completion === 'manual'
    ? (status === 'pass' ? stepStatusText(lang, 'COMPLETED') : stepStatusText(lang, 'IN_PROGRESS'))
    : status === 'pass' ? stepStatusText(lang, 'COMPLETED') : status === 'fail' ? stepStatusText(lang, 'FAILED') : stepStatusText(lang, 'IN_PROGRESS');
  const action = step.action;
  const definition = TUTORIAL_ACTIONS[action.action];
  const readyCount = modelReadiness?.filter((row) => row.modelId).length ?? 0;
  const modelBlocked = Boolean(modelReadiness && readyCount < modelReadiness.length);
  const fitCount = fitResponses?.filter((row) => row.done).length ?? 0;
  const extraPresets = (action.presetIds ?? []).map((id) => findPreset(id)).filter((preset): preset is NonNullable<typeof preset> => Boolean(preset));
  const pairedActions = step.validation?.kind === 'analysis-outputs' && extraPresets.length > 0 && action.analysisId;
  const presetToRun = nextAnalysisPresetId ?? action.presetId;
  const analysisTitle = (id: string) => t(lang, `an.${id}`);
  const helpDoc = step.helpId ? findHelp(step.helpId) : undefined;

  return (
    <article className="tut-step" data-testid="tutorial-step" data-step-id={step.id} data-status={status}>
      <header className="tut-step-head">
        <span className="tut-step-index">{t(lang, 'tut.step')} {index + 1} / {total}</span>
        <span className={`tut-mode ${step.completion}`}>{step.completion === 'validated' ? t(lang, 'tut.validatedMode') : t(lang, 'tut.manualMode')}</span>
        <span className="spacer" />
        {step.optional && <span className="badge muted">{t(lang, 'tut.optional')}</span>}
      </header>

      <h3 className="tut-step-title" data-testid="tutorial-step-title">{tutorialText(lang, step.titleKey)}</h3>
      <p className="tut-instruction">{tutorialText(lang, step.instructionKey)}</p>

      {pairedActions && (
        <div className="tut-paired-actions" data-testid="tut-paired-actions">
          {[
            { spec: action, testId: `tut-action-${action.action}`, label: analysisTitle(pairedActions) },
            ...extraPresets.map((preset) => ({
              spec: { action: 'open-analysis' as const, analysisId: preset.analysisId, presetId: preset.id },
              testId: `tut-preset-${preset.id}`,
              label: `${analysisTitle(preset.analysisId)} · ${fitResponseLabel(lang, presetShortLabel(preset))}`,
            })),
          ].sort((a, b) => Number(b.spec.presetId === presetToRun) - Number(a.spec.presetId === presetToRun))
            .map(({ spec, testId, label }) => (
              <button key={testId} type="button" disabled={busy} data-testid={testId}
                className={spec.presetId === presetToRun ? 'btn primary' : 'btn'}
                onClick={() => onAction(spec)}>
                {label}
              </button>
            ))}
        </div>
      )}

      {!fitResponses && <div className="tut-expected">
        <span className="tut-label">{t(lang, 'tut.expected')}</span>
        <p>{tutorialText(lang, step.expectedKey)}</p>
      </div>}

      {!fitResponses && step.hintKey && (
        <div className="tut-hint">
          <button type="button" className="link-btn" aria-expanded={hintOpen} onClick={() => setHintOpen((value) => !value)} data-testid="tut-hint-toggle">
            {hintOpen ? t(lang, 'tut.hideHint') : t(lang, 'tut.showHint')}
          </button>
          {hintOpen && <p data-testid="tut-hint">{tutorialText(lang, step.hintKey)}</p>}
        </div>
      )}

      {fitResponses && (
        <section className="tut-model-readiness tut-fit-checklist" data-testid="tut-fit-checklist" data-ready={fitCount}>
          <strong>{t(lang, 'tut.fitCount', { done: fitCount, total: fitResponses.length })}</strong>
          <ul>
            {fitResponses.map(({ response, done }) => (
              <li key={response} data-testid="tut-fit-row" data-response={response} data-ready={done}>
                <span>{fitResponseLabel(lang, response)}</span>
                <span className={done ? 'tut-model-ok' : 'tut-fit-pending'}>{t(lang, done ? 'tut.fitDone' : 'tut.fitPending')}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {modelReadiness && (
        <section className="tut-model-readiness" data-testid="tut-model-readiness" data-ready={readyCount}>
          <strong>{lang === 'ko' ? `모형 저장 ${readyCount} / ${modelReadiness.length}` : `Models saved ${readyCount} / ${modelReadiness.length}`}</strong>
          <ul>
            {modelReadiness.map((row) => (
              <li key={row.response} data-testid="tut-model-row" data-response={row.response} data-ready={Boolean(row.modelId)}>
                <span>{row.response}</span>
                {row.modelId ? <span className="tut-model-ok">{lang === 'ko' ? '✓ 저장됨' : '✓ Saved'}</span> :
                  <button type="button" className="link-btn" data-testid="tut-recover-model"
                    onClick={() => row.outputId ? onOpenModelOutput?.(row.outputId) : onGoToFit?.()}>
                    {row.outputId ? (lang === 'ko' ? '결과 카드 열기' : 'Open result card') : (lang === 'ko' ? '적합 단계로' : 'Go to model fitting')}
                  </button>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {!fitResponses && <div className="tut-actions">
        {!pairedActions && <button
          type="button"
          className="btn primary"
          disabled={busy || (action.action === 'open-optimizer' && modelBlocked)}
          onClick={() => onAction(action)}
          data-testid={`tut-action-${action.action}`}
        >
          {t(lang, definition?.labelKey ?? 'tut.action.validate-result')}
        </button>}
        {!pairedActions && extraPresets.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className="btn tiny"
            disabled={busy}
            onClick={() => onAction({ action: 'open-analysis', analysisId: preset.analysisId, presetId: preset.id })}
            data-testid={`tut-preset-${preset.id}`}
          >
            {presetShortLabel(preset)}
          </button>
        ))}
        {helpDoc && (
          <button type="button" className="link-btn" onClick={() => onHelp(helpDoc.id)} data-testid="tut-help-link">
            {t(lang, 'tut.relatedHelp')} · {lt(lang, helpDoc.title)}
          </button>
        )}
        <span className="spacer" />
        <button type="button" className="btn tiny ghost" disabled={busy} onClick={onValidate} data-testid="tut-recheck">
          {t(lang, 'tut.recheck')}
        </button>
      </div>}

      <div className={`tut-status toned-${statusTone(outcome)}`} role="status" data-testid="tut-status">
        <span className="tut-status-glyph" aria-hidden>{stepStatusGlyph(status === 'pass' ? 'COMPLETED' : status === 'fail' ? 'FAILED' : 'IN_PROGRESS')}</span>
        <div>
          <b>{statusWord}</b>
          {outcome?.detail && <p>{lt(lang, outcome.detail)}</p>}
          {!fitResponses && outcome?.evidence && <EvidenceList evidence={outcome.evidence} />}
          {step.completion === 'manual' && <p className="mono-note">{t(lang, 'tut.manualNote')}</p>}
        </div>
      </div>

      {step.completion === 'manual' && (
        <div className="tut-manual">
          <button type="button" className="btn tiny" onClick={() => onManual(true)} data-testid="tut-manual-complete">{t(lang, 'tut.markComplete')}</button>
          <button type="button" className="btn tiny ghost" onClick={() => onManual(false)} data-testid="tut-manual-incomplete">{t(lang, 'tut.markIncomplete')}</button>
        </div>
      )}

      {fitResponses && (
        <details className="tut-about" data-testid="tut-fit-more">
          <summary>{t(lang, 'tut.fitTools')}</summary>
          <div className="tut-about-body">
            {step.hintKey && <p>{tutorialText(lang, step.hintKey)}</p>}
            {helpDoc && <button type="button" className="link-btn" onClick={() => onHelp(helpDoc.id)} data-testid="tut-help-link">
              {t(lang, 'tut.relatedHelp')} · {lt(lang, helpDoc.title)}
            </button>}
            <div className="tut-actions">
              <button type="button" className="btn tiny ghost" disabled={busy} onClick={onValidate} data-testid="tut-recheck">{t(lang, 'tut.recheck')}</button>
              <button type="button" className="btn tiny ghost" onClick={onSkip} data-testid="tut-skip">{t(lang, 'tut.skip')}</button>
              <button type="button" className="btn tiny ghost" onClick={onReopen} data-testid="tut-reopen">{t(lang, 'tut.reopen')}</button>
            </div>
          </div>
        </details>
      )}
    </article>
  );
}

function EvidenceList({ evidence }: { evidence: Record<string, unknown> }) {
  const entries = Object.entries(evidence).filter(([, value]) => value !== undefined && value !== null && typeof value !== 'object');
  if (!entries.length) return null;
  return (
    <ul className="tut-evidence">
      {entries.slice(0, 4).map(([key, value]) => (
        <li key={key}><span className="mono-note">{key}</span> {typeof value === 'number' ? Number(value.toPrecision(6)) : String(value)}</li>
      ))}
    </ul>
  );
}

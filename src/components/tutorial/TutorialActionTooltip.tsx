import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Lang } from '../../types';
import type { TutorialStep } from '../../tutorials/types';

interface Props {
  lang: Lang; step: TutorialStep; ready: boolean; fit: boolean; blocked: boolean;
  guideOutputId?: string; outsideOnly?: boolean; actionTargetId?: string;
}
interface Anchor {
  node: HTMLElement;
  label: string;
  x: number;
  y: number;
  above: boolean;
}

const id = 'tutorial-action-tooltip';
const testId = (name: string, root: ParentNode = document) => root.querySelector<HTMLElement>(`[data-testid="${name}"]`);

function anchorAt(node: HTMLElement | null): Anchor | null {
  if (!node || node.matches(':disabled, [aria-disabled="true"]')) return null;
  const rect = node.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  const midX = rect.left + rect.width / 2;
  const midY = rect.top + rect.height / 2;
  // Only guide a button the reader can actually click. This also excludes
  // controls covered by a confirm dialog, a menu, or the mobile bottom sheet.
  if (!node.contains(document.elementFromPoint(midX, midY))) return null;
  const label = node.getAttribute('aria-label') || node.getAttribute('title')
    || (node instanceof HTMLInputElement ? node.labels?.[0]?.textContent?.trim() : node.textContent?.trim());
  if (!label) return null;
  const above = rect.top >= 76;
  // Keep the bubble on the screen even when the button is close to a side.
  const inset = Math.min(128, window.innerWidth / 2);
  return { node, label, x: Math.max(inset, Math.min(window.innerWidth - inset, midX)), y: above ? rect.top - 10 : rect.bottom + 10, above };
}

/** Practice-only coachmark. It never automates a click or takes keyboard focus. */
export function TutorialActionTooltip({ lang, step, ready, fit, blocked, guideOutputId, outsideOnly, actionTargetId }: Props) {
  const [anchor, setAnchor] = useState<Anchor | null>(null);

  useEffect(() => {
    let raf = 0;
    const revealed = new WeakSet<HTMLElement>();
    let savedLayout: HTMLElement | null = null;
    let lastPlacedChart = '';

    const nextTarget = () => {
      if (document.querySelector('dialog[open]')) {
        const exportDialog = testId('graph-export-dialog');
        return exportDialog?.matches('[open]') && ['open-layout', 'export-chart'].includes(step.action.action)
          ? testId('ge-download', exportDialog) : null;
      }
      if (!ready && step.id === 'store-reduced') {
        const card = guideOutputId ? document.getElementById(`card-${guideOutputId}`)
          : Array.from(document.querySelectorAll<HTMLElement>('[data-testid="out-card"]'))
            .reverse().find((candidate) => testId('card-save-model-original', candidate));
        const save = card && testId('card-save-model', card);
        if (save && !save.classList.contains('saved') && anchorAt(save)) return save;
      }
      if (outsideOnly) return ready ? testId('tut-expand') : null;
      const action = step.action.action;
      const analysis = testId('analysis-dialog');
      if (analysis && ['open-analysis', 'apply-preset', 'run-analysis'].includes(action)) {
        if (step.id === 'pool' && step.action.analysisId === 'doeanalyze') {
          const modelTerms = testId('model-terms-dialog');
          if (modelTerms) {
            const mode = modelTerms.querySelector<HTMLSelectElement>('[data-testid="mt-hierarchy"]');
            if (mode?.value !== 'unrestricted') return mode ?? null;
            const pool = testId('mt-pool-B|C', modelTerms);
            if (pool) return pool;
            const approve = modelTerms.querySelector<HTMLInputElement>('[data-testid="mt-approve"]');
            if (approve && !approve.checked) return approve;
            return testId('mt-save', modelTerms);
          }
          const summary = testId('model-summary', analysis);
          if (!summary?.dataset.pooledTerms?.split(';').includes('B|C')) {
            return testId('model-edit', analysis) ?? testId('tab-main', analysis);
          }
        }
        return testId('dialog-ok', analysis);
      }
      const optimizer = testId('optimizer');
      if (optimizer && action === 'open-optimizer') {
        return testId(testId('opt-result', optimizer) ? 'opt-done' : 'opt-run', optimizer);
      }
      const profiler = testId('profiler');
      if (profiler && action === 'open-profiler') return testId(ready ? 'prof-done' : 'prof-save', profiler);
      const layout = testId('graph-layout');
      if (layout && ['open-layout', 'export-chart'].includes(action)) {
        const rule = step.validation;
        if (rule?.kind === 'layout-export') {
          if (layout.querySelectorAll('[data-testid="gl-panel"][data-kind="chart"]').length < (rule.minChartPanels ?? 0)) {
            const add = testId('gl-place-chart', layout);
            const pick = layout.querySelector<HTMLSelectElement>('[data-testid="gl-library-select"]');
            const choosing = !pick?.value || pick.value === lastPlacedChart || add?.matches(':disabled');
            return choosing ? pick : add;
          }
          if (rule.requireFigureLabel && !layout.querySelector('[data-testid="gl-panel"][data-kind="figure-label"]')) return testId('gl-add-figure-label', layout);
          if (layout !== savedLayout) return testId('gl-save', layout);
        }
        return testId('gl-export-open', layout);
      }
      if (action === 'open-help' && testId('help-center-close')) return testId('help-center-close');

      const dock = testId('tutorial-dock');
      if (!dock) return null;
      if (ready) return testId('tut-next', dock);
      if (blocked) return testId('tut-recover-model', dock);
      if (step.completion === 'manual' && action === 'validate-result') return testId('tut-manual-complete', dock);
      return testId(actionTargetId ?? (fit ? 'tut-action-open-analysis' : `tut-action-${action}`), dock);
    };

    const measure = () => {
      raf = 0;
      let node = nextTarget();
      let next = anchorAt(node);
      if (!next && node && !revealed.has(node)) {
        const clip = node.closest('.tut-scroll, .var-list, .modal-body');
        const viewport = clip?.getBoundingClientRect();
        const rect = node.getBoundingClientRect();
        if (viewport && (rect.top < viewport.top || rect.bottom > viewport.bottom)) {
          revealed.add(node);
          node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          node = nextTarget();
          next = anchorAt(node);
        }
      }
      if (next) revealed.add(next.node);
      setAnchor((old) => old?.node === next?.node && old?.label === next?.label
        && old?.x === next?.x && old?.y === next?.y && old?.above === next?.above ? old : next);
    };
    const schedule = () => { if (!raf) raf = window.requestAnimationFrame(measure); };
    const click = (event: MouseEvent) => {
      if (event.target instanceof Element) {
        const control = event.target.closest('[data-testid]');
        const layout = control?.closest<HTMLElement>('[data-testid="graph-layout"]') ?? null;
        if (control?.matches('[data-testid="gl-save"]')) savedLayout = layout;
        if (control?.matches('[data-testid="gl-place-chart"]')) {
          lastPlacedChart = layout?.querySelector<HTMLSelectElement>('[data-testid="gl-library-select"]')?.value ?? '';
        }
        if (layout && control?.matches('[data-testid="gl-place-chart"], [data-testid="gl-add-figure-label"], [data-testid="gl-delete"], [data-testid="gl-undo"], [data-testid="gl-redo"], [data-testid="gl-load"]')) savedLayout = null;
      }
      schedule();
    };

    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'disabled', 'aria-disabled', 'open', 'hidden', 'data-pooled-terms'] });
    document.addEventListener('scroll', schedule, true);
    document.addEventListener('click', click, true);
    document.addEventListener('change', schedule, true);
    window.addEventListener('resize', schedule);
    schedule();
    return () => {
      observer.disconnect();
      document.removeEventListener('scroll', schedule, true);
      document.removeEventListener('click', click, true);
      document.removeEventListener('change', schedule, true);
      window.removeEventListener('resize', schedule);
      window.cancelAnimationFrame(raf);
    };
  }, [step, ready, fit, blocked, guideOutputId, outsideOnly, actionTargetId]);

  useEffect(() => {
    const target = anchor?.node;
    if (!target) return;
    const existing = target.getAttribute('aria-describedby')?.split(/\s+/).filter(Boolean) ?? [];
    target.setAttribute('aria-describedby', [...new Set([...existing, id])].join(' '));
    target.setAttribute('data-tutorial-focus', '');
    return () => {
      const names = target.getAttribute('aria-describedby')?.split(/\s+/).filter((name) => name && name !== id) ?? [];
      if (names.length) target.setAttribute('aria-describedby', names.join(' '));
      else target.removeAttribute('aria-describedby');
      target.removeAttribute('data-tutorial-focus');
    };
  }, [anchor?.node]);

  if (!anchor) return null;
  const targetId = anchor.node.dataset.testid;
  const guide = targetId === 'mt-hierarchy'
    ? (lang === 'ko' ? '계층성에서 제한 없음 선택' : 'Choose Unrestricted under hierarchy')
    : targetId === 'mt-pool-B|C'
      ? (lang === 'ko' ? 'B×C 옆 풀링' : 'Pool next to B×C')
      : targetId === 'mt-approve'
        ? (lang === 'ko' ? '계층 위반 확인' : 'Acknowledge the hierarchy violation')
        : anchor.label;
  return createPortal(
    <div id={id} role="tooltip" data-testid="tut-action-tooltip" data-target={targetId}
      className="tut-action-tooltip" data-above={anchor.above}
      style={{ left: anchor.x, top: anchor.y }}>
      {lang === 'ko' ? `지금 선택: ${guide}` : `Select now: ${guide}`}
    </div>,
    // A native dialog occupies the top layer; put its guide inside that layer.
    anchor.node.closest('dialog[open]') ?? document.body,
  );
}

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Lang } from '../types';
import { t } from '../lib/i18n';
import { DATASETS } from '../lib/datasets';
import { IconChart, IconChevronDown, IconDownload, IconGrid, IconLayers, IconPlus, IconRerun, IconSigma, IconTable } from './Icons';
import { WORKSPACE_LAYOUTS, layoutUnavailableKey, type EffectiveLayout, type WorkspaceLayout } from '../lib/workspace';

interface Props {
  lang: Lang;
  sheetName: string;
  sheetColumns: number;
  canRerun: boolean;
  workspaceLayout: EffectiveLayout;
  viewportWidth: number;
  onWorkspaceLayout: (id: WorkspaceLayout) => void;
  onSample: (id: string) => void;
  onSampleLibrary: () => void;
  onLearn: () => void;
  onAnalysis: (id: string) => void;
  onNewSheet: () => void;
  onRerun: () => void;
  onExportCsv: () => void;
}

interface Anchor { left: number; top: number; width: number; maxHeight?: number }

export function Toolbar({
  lang, sheetName, sheetColumns, canRerun, workspaceLayout, viewportWidth, onWorkspaceLayout, onSample, onSampleLibrary, onLearn, onAnalysis, onNewSheet, onRerun, onExportCsv,
}: Props) {
  const [sampleOpen, setSampleOpen] = useState(false);
  const [anchor, setAnchor] = useState<Anchor>({ left: 0, top: 0, width: 280 });
  const toolbarRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  // The tutorial dock starts beneath this row even when the controls wrap.
  useEffect(() => {
    const toolbar = toolbarRef.current;
    const shell = toolbar?.parentElement;
    if (!toolbar || !shell) return;
    const update = () => shell.style.setProperty('--tutorial-top', `${toolbar.getBoundingClientRect().bottom}px`);
    update();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    observer?.observe(toolbar);
    if (toolbar.previousElementSibling) observer?.observe(toolbar.previousElementSibling);
    window.addEventListener('resize', update);
    return () => { observer?.disconnect(); window.removeEventListener('resize', update); };
  }, []);

  // Keep the dropdown outside the toolbar and viewport-clamped as the row wraps.
  const measure = () => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.min(360, Math.max(0, window.innerWidth - 16));
    const left = Math.min(Math.max(8, rect.left), Math.max(8, window.innerWidth - width - 8));
    const top = rect.bottom + 6;
    setAnchor({ left, top, width, maxHeight: Math.min(540, Math.max(0, window.innerHeight - top - 8)) });
  };

  useEffect(() => {
    if (!sampleOpen) return;
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (buttonRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setSampleOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSampleOpen(false);
    };
    const onResize = () => { measure(); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
    };
  }, [sampleOpen]);

  const toggle = () => {
    if (!sampleOpen) measure();
    setSampleOpen((value) => !value);
  };

  return (
    <div ref={toolbarRef} className="toolbar" data-testid="toolbar">
      <button
        type="button"
        ref={buttonRef}
        className="tool-btn primary-sample"
        onClick={toggle}
        aria-expanded={sampleOpen}
        aria-haspopup="menu"
        data-testid="sample-button"
      >
        <IconLayers size={15} /><span>{t(lang, 'tb.sample')}</span><IconChevronDown size={12} />
      </button>

      {sampleOpen && createPortal(
        <div
          ref={menuRef}
          className="menu-pop sample-pop"
          style={{ position: 'fixed', left: anchor.left, top: anchor.top, width: anchor.width, right: 'auto', minWidth: 0, maxHeight: anchor.maxHeight, zIndex: 130 }}
          role="menu"
          data-testid="sample-menu"
        >
          <p className="mono-note" style={{ padding: '4px 8px 2px' }}>{t(lang, 'sample.load')}</p>
          {DATASETS.map((ds) => (
            <button
              key={ds.id}
              type="button"
              className="menu-item"
              role="menuitem"
              onClick={() => { setSampleOpen(false); onSample(ds.id); }}
              data-testid={`sample-${ds.id}`}
            >
              <span className="mi-label">{t(lang, ds.nameKey)}</span>
            </button>
          ))}
          <span className="menu-sep" />
          <button
            type="button"
            className="menu-item"
            role="menuitem"
            onClick={() => { setSampleOpen(false); onSampleLibrary(); }}
            data-testid="sample-library-open"
          >
            <span className="mi-label">{t(lang, 'sample.library')}</span>
          </button>
        </div>,
        document.body,
      )}

      <button type="button" className="tool-btn accent toolbar-learn" onClick={onLearn} title={t(lang, 'tut.learn')} aria-label={t(lang, 'tut.learn')} data-testid="learn-sigrun">
        <IconLayers size={15} /><span>{t(lang, 'tut.learn')}</span>
      </button>

      <span className="tool-sep" />

      <button type="button" className="tool-btn" onClick={() => onAnalysis('desc')} title={t(lang, 'tb.desc')} aria-label={t(lang, 'tb.desc')} data-testid="quick-desc">
        <IconSigma size={15} /><span>{t(lang, 'tb.desc')}</span>
      </button>
      <button type="button" className="tool-btn" onClick={() => onAnalysis('imr')} title={t(lang, 'tb.imr')} aria-label={t(lang, 'tb.imr')} data-testid="quick-imr">
        <IconChart size={15} /><span>{t(lang, 'tb.imr')}</span>
      </button>
      <button type="button" className="tool-btn" onClick={() => onAnalysis('histogram')} title={t(lang, 'tb.hist')} aria-label={t(lang, 'tb.hist')} data-testid="quick-hist">
        <IconTable size={15} /><span>{t(lang, 'tb.hist')}</span>
      </button>
      <button type="button" className="tool-btn" onClick={() => onAnalysis('capability')} title={t(lang, 'tb.capability')} aria-label={t(lang, 'tb.capability')} data-testid="quick-capability">
        <IconGrid size={15} /><span>{t(lang, 'tb.capability')}</span>
      </button>

      <span className="tool-sep" />

      <button type="button" className="tool-btn accent" onClick={onRerun} disabled={!canRerun} title={t(lang, 'help.k.rerun')} aria-label={t(lang, 'tb.rerun')} data-testid="quick-rerun">
        <IconRerun size={15} /><span>{t(lang, 'tb.rerun')}</span><kbd>Ctrl+E</kbd>
      </button>

      <span className="tool-sep" />

      <button type="button" className="tool-btn" onClick={onNewSheet} title={t(lang, 'tb.newSheet')} aria-label={t(lang, 'tb.newSheet')} data-testid="quick-newsheet">
        <IconPlus size={15} /><span>{t(lang, 'tb.newSheet')}</span>
      </button>
      <button type="button" className="tool-btn" onClick={onExportCsv} title={t(lang, 'tb.export')} aria-label={t(lang, 'tb.export')} data-testid="quick-export">
        <IconDownload size={15} /><span>{t(lang, 'tb.export')}</span>
      </button>

      <span className="tool-sep" />

      <div className="ws-switch" role="group" aria-label={t(lang, 'view.workspace')} data-testid="ws-switch">
        {WORKSPACE_LAYOUTS.map((layout) => {
          const blocked = layoutUnavailableKey(layout.id, viewportWidth);
          return <button
            key={layout.id}
            type="button"
            className="ws-switch-btn"
            aria-pressed={workspaceLayout === layout.id}
            onClick={() => onWorkspaceLayout(layout.id)}
            disabled={Boolean(blocked)}
            title={t(lang, blocked ?? layout.hintKey)}
            data-testid={`ws-layout-${layout.id}`}
          >
            <span className={`ws-icon ws-icon-${layout.id}`} aria-hidden />
            <span className="ws-switch-label">{t(lang, `ws.short.${layout.id}`)}</span>
          </button>;
        })}
      </div>

      <span className="tool-sep" />
      <span className="sheet-pill" title={sheetName}>
        <b>{sheetName}</b><span>{sheetColumns}</span>
      </span>
    </div>
  );
}

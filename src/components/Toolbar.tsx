import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Lang } from '../types';
import { t } from '../lib/i18n';
import { DATASETS } from '../lib/datasets';
import { IconBook, IconCapability, IconChart, IconChevron, IconControlSeries, IconDownload, IconLayers, IconPlus, IconRerun, IconSigma } from './Icons';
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
interface Tip { target: HTMLElement; x: number; y: number }

function ToolbarDivider() { return <span className="tool-sep" aria-hidden />; }

export function Toolbar({
  lang, sheetName, sheetColumns, canRerun, workspaceLayout, viewportWidth, onWorkspaceLayout, onSample, onSampleLibrary, onLearn, onAnalysis, onNewSheet, onRerun, onExportCsv,
}: Props) {
  const [sampleOpen, setSampleOpen] = useState(false);
  const [anchor, setAnchor] = useState<Anchor>({ left: 0, top: 0, width: 280 });
  const toolbarRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = useState({ overflow: false, left: false, right: false });
  const [tip, setTip] = useState<Tip | null>(null);
  const tipId = useId();
  const tipTarget = tip?.target;
  const positionTip = (target: HTMLElement) => {
    const box = target.getBoundingClientRect();
    setTip({ target, x: Math.max(86, Math.min(window.innerWidth - 86, box.left + box.width / 2)), y: box.bottom + 7 });
  };

  const updateRail = () => {
    const rail = railRef.current, strip = scrollRef.current, track = trackRef.current;
    if (!rail || !strip || !track) return;
    const overflow = track.scrollWidth > rail.clientWidth + 1;
    const left = overflow && strip.scrollLeft > 1;
    const right = overflow && strip.scrollLeft + strip.clientWidth + 1 < strip.scrollWidth;
    setScroll((prev) => prev.overflow === overflow && prev.left === left && prev.right === right ? prev : { overflow, left, right });
  };
  useEffect(() => {
    updateRail();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateRail);
    [railRef.current, scrollRef.current, trackRef.current].forEach((node) => node && observer?.observe(node));
    window.addEventListener('resize', updateRail);
    return () => { observer?.disconnect(); window.removeEventListener('resize', updateRail); };
  }, []);

  const scrollIcons = (direction: number) => {
    const node = scrollRef.current;
    if (!node) return;
    setSampleOpen(false);
    setTip(null);
    node.scrollBy({ left: direction * Math.max(36, node.clientWidth - 36), behavior: 'auto' });
  };

  const meta = (id: string, label: string, detail = label) => ({
    'data-testid': id,
    'aria-label': label,
    'data-toolbar-tip': detail,
    'aria-describedby': tipTarget?.dataset.testid === id && detail !== label ? tipId : undefined,
  });

  const button = (id: string, label: string, icon: ReactNode, onClick: () => void, opts: { accent?: boolean; disabled?: boolean; detail?: string } = {}) =>
    <button type="button" className={`tool-btn${opts.accent ? ' accent' : ''}`} {...meta(id, label, opts.detail)}
      aria-disabled={opts.disabled || undefined} onClick={() => { if (!opts.disabled) onClick(); }}>{icon}</button>;

  const menuRef = useRef<HTMLDivElement | null>(null);

  // The tutorial dock starts beneath this row using its measured bottom.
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

  // Keep the dropdown outside the toolbar and viewport-clamped when the row scrolls.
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

  const findTip = (target: EventTarget | null) =>
    target instanceof Element ? target.closest<HTMLElement>('[data-toolbar-tip]') : null;
  const nav = (dir: -1 | 1, enabled: boolean) =>
    <button type="button" className={`tool-btn tb-scroll-nav${dir < 0 ? ' tb-scroll-prev' : ''}`}
      {...meta(dir < 0 ? 'toolbar-scroll-prev' : 'toolbar-scroll-next', t(lang, dir < 0 ? 'tb.scrollLeft' : 'tb.scrollRight'))}
      aria-disabled={!enabled || undefined} onClick={() => { if (enabled) scrollIcons(dir); }}><IconChevron size={15} /></button>;

  return (
    <div ref={toolbarRef} className="toolbar" data-testid="toolbar" role="group" aria-label={t(lang, 'tb.label')}
      onPointerOver={(event) => {
        const node = findTip(event.target);
        if (node && event.pointerType !== 'touch' && node !== tipTarget) positionTip(node);
      }}
      onPointerOut={(event) => {
        if (findTip(event.target) === tipTarget && findTip(event.relatedTarget) !== tipTarget && !tipTarget?.matches(':focus-visible')) setTip(null);
      }}
      onFocusCapture={(event) => {
        const node = findTip(event.target);
        if (node?.matches(':focus-visible')) positionTip(node);
      }}
      onBlurCapture={(event) => { if (findTip(event.target) === tipTarget) setTip(null); }}
      onContextMenu={(event) => { const node = findTip(event.target); if (node) { event.preventDefault(); positionTip(node); } }}
      onKeyDown={(event) => { if (event.key === 'Escape' && tip) setTip(null); }}
      onClickCapture={() => setTip(null)}>
      <div className="tb-rail" ref={railRef}>
        {scroll.overflow && nav(-1, scroll.left)}
        <div className="tb-scroll" ref={scrollRef} data-testid="toolbar-icon-strip" onScroll={() => {
          updateRail();
          if (sampleOpen) setSampleOpen(false);
          if (tipTarget?.matches(':focus-visible')) positionTip(tipTarget);
          else if (tipTarget) setTip(null);
        }}>
          <div className="tb-track" ref={trackRef}>
            <button type="button" ref={buttonRef} className="tool-btn primary-sample" onClick={toggle}
              aria-expanded={sampleOpen} aria-haspopup="menu" {...meta('sample-button', t(lang, 'tb.sample'))}>
              <IconLayers size={17} />
            </button>
            {button('learn-sigrun', t(lang, 'tut.learn'), <IconBook size={17} />, onLearn, { accent: true })}
            <ToolbarDivider />
            {button('quick-desc', t(lang, 'tb.desc'), <IconSigma size={17} />, () => onAnalysis('desc'))}
            {button('quick-imr', t(lang, 'tb.imr'), <IconControlSeries size={17} />, () => onAnalysis('imr'))}
            {button('quick-hist', t(lang, 'tb.hist'), <IconChart size={17} />, () => onAnalysis('histogram'))}
            {button('quick-capability', t(lang, 'tb.capability'), <IconCapability size={17} />, () => onAnalysis('capability'))}
            <ToolbarDivider />
            {button('quick-rerun', t(lang, 'tb.rerun'), <IconRerun size={17} />, onRerun, {
              accent: true, disabled: !canRerun, detail: `${t(lang, 'tb.rerun')} · Ctrl+E`,
            })}
            {button('quick-newsheet', t(lang, 'tb.newSheet'), <IconPlus size={17} />, onNewSheet)}
            {button('quick-export', t(lang, 'tb.export'), <IconDownload size={17} />, onExportCsv)}
            <ToolbarDivider />
            <div className="ws-switch" role="group" aria-label={t(lang, 'view.workspace')} data-testid="ws-switch">
              {WORKSPACE_LAYOUTS.map((layout) => {
                const blocked = layoutUnavailableKey(layout.id, viewportWidth);
                const label = t(lang, layout.labelKey);
                return <button key={layout.id} type="button" className="ws-switch-btn"
                  {...meta(`ws-layout-${layout.id}`, label, blocked ? `${label} · ${t(lang, blocked)}` : `${label} · ${t(lang, layout.hintKey)}`)}
                  aria-disabled={Boolean(blocked) || undefined} aria-pressed={workspaceLayout === layout.id}
                  onClick={() => { if (!blocked) onWorkspaceLayout(layout.id); }}>
                  <span className={`ws-icon ws-icon-${layout.id}`} aria-hidden />
                </button>;
              })}
            </div>
          </div>
        </div>
        {scroll.overflow && nav(1, scroll.right)}
      </div>
      <span className="sheet-pill" title={sheetName}><b>{sheetName}</b><span>{sheetColumns}</span></span>
      {tip && !sampleOpen && createPortal(
        <span className="tb-tooltip" id={tipId} role="tooltip" style={{ left: tip.x, top: tip.y }}>{tip.target.dataset.toolbarTip}</span>,
        document.body,
      )}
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

    </div>
  );
}

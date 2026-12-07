import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Lang } from '../types';
import type { ExportConfig, ExportFormat, PhysicalUnit } from '../lib/chartConfig';
import { EXPORT_DPI_PRESETS, MM_PER_INCH, normalizeExportConfig, resolveExportSize } from '../lib/chartExport';
import { t } from '../lib/i18n';
import '../styles/graph-export.css';

type ExportAction = (config: ExportConfig) => void | Promise<void>;

interface Props {
  lang: Lang;
  kind: 'chart' | 'layout';
  initial: Partial<ExportConfig>;
  onClose: () => void;
  onDownload: ExportAction;
  onCopy: ExportAction;
  onBatch?: ExportAction;
  note?: string;
}

export function GraphExportDialog({ lang, kind, initial, onClose, onDownload, onCopy, onBatch, note }: Props) {
  const [config, setConfig] = useState(() => normalizeExportConfig(initial));
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const actionPending = useRef(false);
  const close = () => {
    if (actionPending.current) return;
    dialogRef.current?.close();
    onClose();
  };
  const label = (key: string) => t(lang, key);
  const tr = (ko: string, en: string) => lang === 'ko' ? ko : en;
  const size = resolveExportSize(config);
  const isPreset = EXPORT_DPI_PRESETS.some((dpi) => dpi === config.dpi);
  const [custom, setCustom] = useState(!isPreset);
  const [dpiText, setDpiText] = useState(String(config.dpi));
  const validDpi = !custom || (/^\d+$/.test(dpiText) && Number(dpiText) >= 72 && Number(dpiText) <= 1200);
  const validPhysical = Number.isFinite(config.physicalWidth) && Number.isFinite(config.physicalHeight)
    && config.physicalWidth > 0 && config.physicalHeight > 0;
  // Changes to size are overrides for the exported copy only, never graph edits.
  const patch = (next: Partial<ExportConfig>) => setConfig((prev) => ({ ...prev, ...next }));
  const physical = (next: Partial<ExportConfig>) => patch({ widthPx: 0, heightPx: 0, ...next });
  const unit = (value: PhysicalUnit) => {
    if (value === config.physicalUnit) return;
    const scale = value === 'in' ? 1 / MM_PER_INCH : MM_PER_INCH;
    physical({ physicalUnit: value, physicalWidth: size.physicalWidth * scale, physicalHeight: size.physicalHeight * scale });
  };
  const setDpi = (value: string) => {
    setDpiText(value);
    if (/^\d+$/.test(value) && Number(value) >= 72 && Number(value) <= 1200) {
      physical({ dpi: Number(value), physicalWidth: size.physicalWidth, physicalHeight: size.physicalHeight });
    }
  };
  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => { dialog?.close(); };
  }, []);

  const run = async (action: ExportAction, format: ExportFormat = config.format) => {
    if (actionPending.current || !validDpi || !validPhysical) return;
    actionPending.current = true;
    setBusy(true);
    setFailed(false);
    try {
      await action({ ...config, format, dpi: size.dpi });
    } catch {
      setFailed(true);
    } finally {
      actionPending.current = false;
      setBusy(false);
    }
  };

  if (typeof document === 'undefined') return null;
  return createPortal(
    <dialog ref={dialogRef} className="ge-dialog" aria-labelledby="ge-title" data-testid="graph-export-dialog" aria-busy={busy}
      onKeyDown={(event) => { if (event.key === 'Escape') event.stopPropagation(); }}
      onCancel={(event) => { event.preventDefault(); close(); }}>
      <div className="ge-head">
        <div>
          <h3 id="ge-title">{tr('그래프 내보내기', 'Export graph')}</h3>
          <p>{kind === 'chart' ? tr('개별 그래프', 'Single chart') : tr('그래프 배치', 'Graph layout')}</p>
        </div>
        <button type="button" className="icon-btn" aria-label={label('ct.close')} disabled={busy} onClick={close} data-testid="ge-close">✕</button>
      </div>
      <div className="ge-body">
        <div className="ge-basic">
          <label>{label('cd.exportFormat')}
            <select className="cd-input" data-testid="ge-format" value={config.format} disabled={busy}
              onChange={(event) => patch({ format: event.target.value as ExportFormat })}>
              <option value="png">PNG</option><option value="svg">SVG</option>
            </select>
          </label>
          <label>{tr('출력 품질', 'Output quality')}
            <select className="cd-input" data-testid="ge-dpi" value={custom ? 'custom' : config.dpi} disabled={busy}
              onChange={(event) => {
                setCustom(event.target.value === 'custom');
                if (event.target.value !== 'custom') setDpi(event.target.value);
              }}>
              {EXPORT_DPI_PRESETS.map((dpi) => <option key={dpi} value={dpi}>{dpi} DPI{dpi === 300 ? tr(' · 기본', ' · default') : ''}</option>)}
              <option value="custom">{tr('직접 입력', 'Custom')}</option>
            </select>
          </label>
          {custom && <label>{label('cd.exportDpiCustom')}
            <input className="cd-input" type="number" min={72} max={1200} step={1} value={dpiText} onChange={(event) => setDpi(event.target.value)}
              data-testid="ge-dpi-custom" disabled={busy} aria-invalid={!validDpi} />
          </label>}
        </div>
        <p className="ge-summary" data-testid="ge-size">
          {config.format === 'svg' ? tr('SVG는 확대해도 선이 선명한 벡터 형식이에요.', 'SVG uses scalable vector graphics.') : <>{size.widthPx} × {size.heightPx} px · {size.dpi} DPI</>}
        </p>
        {note && <p className="ge-summary">{note}</p>}
        <details className="ge-advanced" data-testid="ge-advanced">
          <summary>{tr('고급 설정', 'Advanced settings')}</summary>
          <fieldset disabled={busy}>
            <div className="ge-triple">
              <label>{label('cd.exportWidth')}
                <input className="cd-input" type="number" min="0.01" step="any" value={config.widthPx > 0 ? size.physicalWidth : config.physicalWidth || ''}
                  onChange={(event) => physical({ physicalWidth: Number(event.target.value), physicalHeight: size.physicalHeight })} data-testid="ge-physical-width" />
              </label>
              <label>{label('cd.exportHeight')}
                <input className="cd-input" type="number" min="0.01" step="any" value={config.heightPx > 0 ? size.physicalHeight : config.physicalHeight || ''}
                  onChange={(event) => physical({ physicalHeight: Number(event.target.value), physicalWidth: size.physicalWidth })} data-testid="ge-physical-height" />
              </label>
              <label>{label('cd.exportUnit')}
                <select className="cd-input" value={config.physicalUnit} onChange={(event) => unit(event.target.value as PhysicalUnit)}>
                  <option value="mm">mm</option><option value="in">in</option>
                </select>
              </label>
            </div>
            <div className="ge-basic">
              <label>{label('cd.exportWidth')} (px)
                <input className="cd-input" type="number" min={1} value={size.widthPx}
                  onChange={(event) => patch({ widthPx: Math.round(Number(event.target.value)) || 1, heightPx: size.heightPx })} data-testid="ge-width" />
              </label>
              <label>{label('cd.exportHeight')} (px)
                <input className="cd-input" type="number" min={1} value={size.heightPx}
                  onChange={(event) => patch({ heightPx: Math.round(Number(event.target.value)) || 1, widthPx: size.widthPx })} data-testid="ge-height" />
              </label>
            </div>
            <label>{label('cd.exportBackground')}
              <select className="cd-input" value={config.background} onChange={(event) => patch({ background: event.target.value as ExportConfig['background'] })}>
                <option value="current">{label('cd.bg.current')}</option>
                <option value="white">{label('cd.bg.white')}</option>
                <option value="transparent">{label('cd.bg.transparent')}</option>
              </select>
            </label>
            {kind === 'chart' && <div className="ge-switches">
              <label><input type="checkbox" checked={config.includeTitle} onChange={(event) => patch({ includeTitle: event.target.checked })} /> {label('cd.exportIncludeTitle')}</label>
              <label><input type="checkbox" checked={config.includeLegend} onChange={(event) => patch({ includeLegend: event.target.checked })} /> {label('cd.exportIncludeLegend')}</label>
            </div>}
            {onBatch && <button type="button" className="btn ghost" disabled={!validDpi || !validPhysical} onClick={() => void run(onBatch)}
              data-testid="ge-batch">{label('cd.exportBatch')}</button>}
          </fieldset>
        </details>
        {(!validDpi || !validPhysical || failed) && <p role="alert" className="ge-alert">
          {!validDpi ? tr('DPI는 72~1200 사이의 정수를 입력하세요.', 'Enter an integer DPI from 72 to 1200.')
            : !validPhysical ? tr('너비와 높이는 0보다 커야 해요.', 'Enter a positive width and height.')
            : tr('내보내지 못했어요. 출력 크기를 확인하고 다시 시도하세요.', 'Export failed. Check the output size and try again.')}
        </p>}
      </div>
      <footer className="ge-foot">
        <button type="button" className="btn ghost" disabled={busy || !validDpi || !validPhysical} onClick={() => void run(onCopy, 'png')} data-testid="ge-copy">
          {label('cd.exportCopy')}
        </button>
        <button type="button" className="btn primary" disabled={busy || !validDpi || !validPhysical} onClick={() => void run(onDownload)} data-testid="ge-download">
          {tr('다운로드', 'Download')}
        </button>
      </footer>
    </dialog>, document.body);
}

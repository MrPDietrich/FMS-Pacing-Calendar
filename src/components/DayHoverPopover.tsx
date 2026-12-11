import { Lock } from 'lucide-react';
import {
  type CSSProperties,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { formatLongDate } from '../utils/calendarUtils';

export interface DayHoverItem {
  key: string;
  sourceLabel: string;
  dotClassName?: string;
  dotStyle?: CSSProperties;
  dayTag?: string;
  topic?: string;
  notes?: string;
  standardCodes?: string[];
  linkCount?: number;
  dateLocked?: boolean;
}

export interface DayHoverPreviewData {
  dateStr: string;
  anchorRect: DOMRect;
  nonStudentLabel?: string;
  unitTitles?: string[];
  items: DayHoverItem[];
}

function hasTruncatedTitleOrLabel(anchorEl: HTMLElement): boolean {
  const targets = anchorEl.querySelectorAll<HTMLElement>('[data-hover-truncate]');
  for (const el of targets) {
    if (
      el.scrollHeight > el.clientHeight + 1 ||
      el.scrollWidth > el.clientWidth + 1
    ) {
      return true;
    }
  }
  return false;
}

export function useDayHoverPreview(disabled = false) {
  const [preview, setPreview] = useState<DayHoverPreviewData | null>(null);
  const timerRef = useRef<number | null>(null);

  const clearPreview = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setPreview(null);
  }, []);

  const schedulePreview = useCallback(
    (
      anchorEl: HTMLElement,
      build: () => Omit<DayHoverPreviewData, 'anchorRect'> | null
    ) => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (disabled) {
        setPreview(null);
        return;
      }
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        if (!anchorEl.isConnected) return;
        const payload = build();
        if (!payload) {
          setPreview(null);
          return;
        }
        const hasNotes = payload.items.some((item) => Boolean(item.notes?.trim()));
        const isTruncated = hasTruncatedTitleOrLabel(anchorEl);
        if (!hasNotes && !isTruncated) {
          setPreview(null);
          return;
        }
        setPreview({
          ...payload,
          anchorRect: anchorEl.getBoundingClientRect(),
        });
      }, 90);
    },
    [disabled]
  );

  useEffect(() => {
    if (disabled) {
      clearPreview();
    }
  }, [disabled, clearPreview]);

  useEffect(() => {
    const handleDismiss = () => clearPreview();
    window.addEventListener('scroll', handleDismiss, true);
    window.addEventListener('resize', handleDismiss);
    return () => {
      window.removeEventListener('scroll', handleDismiss, true);
      window.removeEventListener('resize', handleDismiss);
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, [clearPreview]);

  return {
    preview,
    schedulePreview,
    clearPreview,
  };
}

export function DayHoverPopover({
  preview,
}: {
  preview: DayHoverPreviewData | null;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(
    null
  );

  useLayoutEffect(() => {
    if (!preview || !boxRef.current) {
      setCoords(null);
      return;
    }

    const rect = preview.anchorRect;
    const popRect = boxRef.current.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 12;
    const gap = 8;

    const fitsBelow = rect.bottom + gap + popRect.height <= vh - margin;
    const fitsAbove = rect.top - gap - popRect.height >= margin;

    let top: number;
    let left: number;

    if (fitsBelow) {
      top = rect.bottom + gap;
      left = Math.min(
        Math.max(margin, rect.left),
        Math.max(margin, vw - popRect.width - margin)
      );
    } else if (fitsAbove) {
      top = rect.top - gap - popRect.height;
      left = Math.min(
        Math.max(margin, rect.left),
        Math.max(margin, vw - popRect.width - margin)
      );
    } else {
      const fitsRight = rect.right + gap + popRect.width <= vw - margin;
      const fitsLeft = rect.left - gap - popRect.width >= margin;
      if (fitsRight) {
        left = rect.right + gap;
      } else if (fitsLeft) {
        left = rect.left - gap - popRect.width;
      } else {
        left = Math.min(
          Math.max(margin, rect.left),
          Math.max(margin, vw - popRect.width - margin)
        );
      }
      top = Math.min(
        Math.max(margin, rect.top),
        Math.max(margin, vh - popRect.height - margin)
      );
    }

    setCoords({ top, left });
  }, [preview]);

  if (!preview || typeof document === 'undefined') return null;

  return createPortal(
    <div
      ref={boxRef}
      role="tooltip"
      style={{
        top: coords ? `${coords.top}px` : `${preview.anchorRect.bottom + 8}px`,
        left: coords ? `${coords.left}px` : `${preview.anchorRect.left}px`,
        visibility: coords ? 'visible' : 'hidden',
      }}
      className="no-print fixed z-[60] pointer-events-none select-none w-[320px] max-w-[calc(100vw-24px)] bg-white border border-slate-200 rounded-xl shadow-lg p-3.5 text-left"
    >
      <div className="space-y-2.5">
        <div className="space-y-0.5">
          <div className="text-xs font-bold text-slate-900 tabular-nums">
            {formatLongDate(preview.dateStr)}
          </div>
          {preview.nonStudentLabel && (
            <div className="text-[11px] font-medium text-amber-800">
              {preview.nonStudentLabel}
            </div>
          )}
          {preview.unitTitles && preview.unitTitles.length > 0 && (
            <div className="text-[11px] font-medium text-slate-500">
              Unit: {preview.unitTitles.join(' · ')}
            </div>
          )}
        </div>

        {preview.items.length > 0 && (
          <div className="divide-y divide-slate-100 border-t border-slate-100 pt-2 space-y-2.5">
            {preview.items.map((item, idx) => {
              const metaParts = [
                item.sourceLabel,
                item.dayTag?.trim() ? item.dayTag.trim() : null,
                item.linkCount && item.linkCount > 0
                  ? `${item.linkCount} ${item.linkCount === 1 ? 'link' : 'links'}`
                  : null,
              ].filter((part): part is string => Boolean(part));

              const fullTitle =
                item.topic?.trim() || item.dayTag?.trim() || 'Scheduled event';

              return (
                <div
                  key={item.key}
                  className={idx > 0 ? 'pt-2.5 space-y-1' : 'space-y-1'}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-slate-500">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {(item.dotClassName || item.dotStyle) && (
                        <span
                          aria-hidden="true"
                          style={item.dotStyle}
                          className={`w-2 h-2 rounded-full shrink-0 ${item.dotClassName || ''}`}
                        />
                      )}
                      <span className="truncate">{metaParts.join(' · ')}</span>
                    </div>
                    {item.dateLocked && (
                      <span className="inline-flex items-center gap-0.5 text-blue-700 shrink-0">
                        <Lock className="w-3 h-3" />
                        <span>Locked</span>
                      </span>
                    )}
                  </div>

                  <p className="text-[13px] font-semibold text-slate-900 leading-snug whitespace-pre-wrap break-words">
                    {fullTitle}
                  </p>

                  {item.notes?.trim() && (
                    <p className="text-[11px] text-slate-600 leading-relaxed whitespace-pre-wrap break-words line-clamp-3">
                      {item.notes.trim()}
                    </p>
                  )}

                  {item.standardCodes && item.standardCodes.length > 0 && (
                    <p className="text-[11px] font-medium text-slate-500 tabular-nums">
                      Standards: {item.standardCodes.join(', ')}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}

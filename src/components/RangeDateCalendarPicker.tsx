import { ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { SchoolYearConfigDoc } from '../types/pacing';
import {
  buildSchoolYearMonths,
  formatShortDate,
  getSchoolYearDateBounds,
  getTodayIso,
} from '../utils/calendarUtils';

export type RangePickerAccent = 'slate' | 'sky' | 'emerald';

interface RangeDateCalendarPickerProps {
  yearConfig: SchoolYearConfigDoc;
  startDate: string;
  endDate: string;
  selectStep: 'start' | 'end';
  pickerMonthKey: string;
  skipNonStudentDays: boolean;
  includeWeekendsInRange: boolean;
  isExistingSeries?: boolean;
  accent?: RangePickerAccent;
  onChangeStartDate: (iso: string) => void;
  onChangeEndDate: (iso: string) => void;
  onChangeSelectStep: (step: 'start' | 'end') => void;
  onChangePickerMonthKey: (monthKey: string) => void;
  onChangeSkipNonStudentDays: (skip: boolean) => void;
  onChangeIncludeWeekends: (include: boolean) => void;
  rangeDatesCount: number;
}

const ACCENT_STYLES: Record<
  RangePickerAccent,
  {
    activeBox: string;
    clickPrompt: string;
    band: string;
    bandPreview: string;
    endpoint: string;
    endpointPreview: string;
    inRangeHover: string;
    link: string;
    summaryPill: string;
  }
> = {
  slate: {
    activeBox: 'bg-white border-indigo-600 ring-2 ring-indigo-100',
    clickPrompt: 'text-indigo-600 font-semibold',
    band: 'bg-sky-100/90',
    bandPreview: 'bg-sky-100/60',
    endpoint: 'bg-slate-900 text-white font-bold shadow-xs cursor-pointer',
    endpointPreview: 'bg-slate-700 text-white font-bold cursor-pointer',
    inRangeHover: 'text-slate-900 font-semibold hover:bg-sky-200/70 cursor-pointer',
    link: 'text-indigo-600 hover:text-indigo-700',
    summaryPill: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  },
  sky: {
    activeBox: 'bg-white border-sky-600 ring-2 ring-sky-100',
    clickPrompt: 'text-sky-700 font-semibold',
    band: 'bg-sky-100/95',
    bandPreview: 'bg-sky-100/60',
    endpoint: 'bg-sky-800 text-white font-bold shadow-xs cursor-pointer',
    endpointPreview: 'bg-sky-600 text-white font-bold cursor-pointer',
    inRangeHover: 'text-sky-950 font-semibold hover:bg-sky-200/70 cursor-pointer',
    link: 'text-sky-700 hover:text-sky-800',
    summaryPill: 'bg-sky-50 text-sky-900 border-sky-200',
  },
  emerald: {
    activeBox: 'bg-white border-emerald-600 ring-2 ring-emerald-100',
    clickPrompt: 'text-emerald-700 font-semibold',
    band: 'bg-emerald-100/95',
    bandPreview: 'bg-emerald-100/60',
    endpoint: 'bg-emerald-800 text-white font-bold shadow-xs cursor-pointer',
    endpointPreview: 'bg-emerald-600 text-white font-bold cursor-pointer',
    inRangeHover: 'text-emerald-950 font-semibold hover:bg-emerald-200/70 cursor-pointer',
    link: 'text-emerald-700 hover:text-emerald-800',
    summaryPill: 'bg-emerald-50 text-emerald-900 border-emerald-200',
  },
};

export function RangeDateCalendarPicker({
  yearConfig,
  startDate,
  endDate,
  selectStep,
  pickerMonthKey,
  skipNonStudentDays,
  includeWeekendsInRange,
  isExistingSeries = false,
  accent = 'slate',
  onChangeStartDate,
  onChangeEndDate,
  onChangeSelectStep,
  onChangePickerMonthKey,
  onChangeSkipNonStudentDays,
  onChangeIncludeWeekends,
  rangeDatesCount,
}: RangeDateCalendarPickerProps) {
  const [hoveredPickerDate, setHoveredPickerDate] = useState<string | null>(null);
  const styles = ACCENT_STYLES[accent];
  const todayIso = getTodayIso();

  const bounds = useMemo(() => getSchoolYearDateBounds(yearConfig), [yearConfig]);
  const nonStudentMap = useMemo(() => {
    const map = new Map<string, (typeof yearConfig.nonStudentDays)[number]>();
    for (const d of yearConfig.nonStudentDays) {
      map.set(d.date, d);
    }
    return map;
  }, [yearConfig.nonStudentDays]);

  const schoolMonths = useMemo(
    () => buildSchoolYearMonths(yearConfig.startMonth, yearConfig.endMonth),
    [yearConfig.startMonth, yearConfig.endMonth]
  );

  const activePickerMonth = useMemo(() => {
    const matched = schoolMonths.find((m) => m.key === pickerMonthKey);
    if (matched) return matched;
    if (startDate) {
      const startMatched = schoolMonths.find((m) => m.key === startDate.slice(0, 7));
      if (startMatched) return startMatched;
    }
    return schoolMonths[0];
  }, [schoolMonths, pickerMonthKey, startDate]);

  const activePickerMonthIndex = schoolMonths.findIndex(
    (m) => m.key === activePickerMonth?.key
  );

  const pickerCalendarSlots = useMemo(() => {
    if (!activePickerMonth) return [];
    const { year, monthIndex } = activePickerMonth;
    const firstDow = new Date(year, monthIndex, 1).getDay();
    const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
    const slots: Array<{
      iso: string;
      dayNum: number;
      dow: number;
      isWeekend: boolean;
      nonStudent: (typeof yearConfig.nonStudentDays)[number] | undefined;
      isDisabled: boolean;
    } | null> = Array.from({ length: firstDow }, () => null);

    const mm = String(monthIndex + 1).padStart(2, '0');
    for (let day = 1; day <= daysInMonth; day++) {
      const dd = String(day).padStart(2, '0');
      const iso = `${year}-${mm}-${dd}`;
      const dow = new Date(year, monthIndex, day).getDay();
      const isWeekend = dow === 0 || dow === 6;
      const nonStudent = nonStudentMap.get(iso);
      const outOfBounds = iso < bounds.minDate || iso > bounds.maxDate;
      const isSkipped =
        (isWeekend && !includeWeekendsInRange) ||
        (Boolean(nonStudent) && skipNonStudentDays);
      slots.push({
        iso,
        dayNum: day,
        dow,
        isWeekend,
        nonStudent,
        isDisabled: outOfBounds || isSkipped,
      });
    }
    return slots;
  }, [
    activePickerMonth,
    nonStudentMap,
    bounds.minDate,
    bounds.maxDate,
    includeWeekendsInRange,
    skipNonStudentDays,
  ]);

  const handlePickerDayClick = (clickedIso: string) => {
    setHoveredPickerDate(null);
    if (selectStep === 'start') {
      onChangeStartDate(clickedIso);
      onChangeEndDate('');
      onChangeSelectStep('end');
      return;
    }

    if (!startDate || clickedIso < startDate) {
      onChangeStartDate(clickedIso);
      onChangeEndDate('');
      onChangeSelectStep('end');
      return;
    }

    onChangeEndDate(clickedIso);
  };

  const previewEndDate =
    selectStep === 'end' &&
    startDate &&
    !endDate &&
    hoveredPickerDate &&
    hoveredPickerDate >= startDate
      ? hoveredPickerDate
      : endDate;

  return (
    <div className="space-y-3">
      {/* Clickable Start / End indicators */}
      <div className="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() => {
            onChangeSelectStep('start');
            if (startDate) {
              onChangePickerMonthKey(startDate.slice(0, 7));
            }
          }}
          className={`text-left px-3 py-2 rounded-lg border transition-colors cursor-pointer ${
            selectStep === 'start'
              ? styles.activeBox
              : 'bg-white border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
            <span>Start Date</span>
            {selectStep === 'start' && (
              <span className={styles.clickPrompt}>Click day</span>
            )}
          </div>
          <div className="mt-0.5 text-xs font-bold text-slate-900">
            {startDate ? formatShortDate(startDate) : 'Select day'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            onChangeSelectStep('end');
            if (endDate) {
              onChangePickerMonthKey(endDate.slice(0, 7));
            }
          }}
          className={`text-left px-3 py-2 rounded-lg border transition-colors cursor-pointer ${
            selectStep === 'end'
              ? styles.activeBox
              : 'bg-white border-slate-200 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
            <span>End Date</span>
            {selectStep === 'end' && (
              <span className={styles.clickPrompt}>Click day</span>
            )}
          </div>
          <div className="mt-0.5 text-xs font-bold text-slate-900">
            {endDate
              ? formatShortDate(endDate)
              : hoveredPickerDate && startDate && hoveredPickerDate >= startDate
              ? `${formatShortDate(hoveredPickerDate)}...`
              : 'Select end day'}
          </div>
        </button>
      </div>

      {/* Visual Booking-Style Mini Calendar */}
      {activePickerMonth && (
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-2xs">
          <div className="flex items-center justify-between mb-3">
            <button
              type="button"
              disabled={activePickerMonthIndex <= 0}
              onClick={() => {
                if (activePickerMonthIndex > 0) {
                  onChangePickerMonthKey(schoolMonths[activePickerMonthIndex - 1].key);
                }
              }}
              aria-label="Previous month"
              className="w-7 h-7 rounded-full border border-slate-200 bg-white flex items-center justify-center text-slate-600 hover:bg-slate-50 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <div className="text-sm font-bold text-slate-900">
              {activePickerMonth.label}
            </div>

            <button
              type="button"
              disabled={
                activePickerMonthIndex < 0 ||
                activePickerMonthIndex >= schoolMonths.length - 1
              }
              onClick={() => {
                if (
                  activePickerMonthIndex >= 0 &&
                  activePickerMonthIndex < schoolMonths.length - 1
                ) {
                  onChangePickerMonthKey(schoolMonths[activePickerMonthIndex + 1].key);
                }
              }}
              aria-label="Next month"
              className="w-7 h-7 rounded-full border border-slate-200 bg-white flex items-center justify-center text-slate-600 hover:bg-slate-50 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer transition-colors"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-7 mb-1">
            {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((dowLabel) => (
              <div
                key={dowLabel}
                className="text-center text-[11px] font-semibold text-slate-500 py-1"
              >
                {dowLabel}
              </div>
            ))}
          </div>

          <div
            className="grid grid-cols-7 gap-y-1"
            onMouseLeave={() => setHoveredPickerDate(null)}
          >
            {pickerCalendarSlots.map((slot, idx) => {
              if (!slot) {
                return <div key={`empty-${idx}`} className="h-9" />;
              }

              const { iso, dayNum, isWeekend, nonStudent, isDisabled } = slot;
              const isStart = Boolean(startDate && iso === startDate);
              const isEnd = Boolean(previewEndDate && iso === previewEndDate);
              const hasMultiSpan = Boolean(
                startDate && previewEndDate && previewEndDate > startDate
              );
              const isInRange = Boolean(
                startDate && previewEndDate && iso > startDate && iso < previewEndDate
              );
              const isPreviewBand = Boolean(
                startDate &&
                  !endDate &&
                  previewEndDate &&
                  iso > startDate &&
                  iso <= previewEndDate
              );

              const titleParts: string[] = [formatShortDate(iso)];
              if (nonStudent) {
                const kindLabel =
                  nonStudent.type === 'pd' ? 'PD Day' : 'No School / Holiday';
                titleParts.push(
                  `${nonStudent.label} (${kindLabel}${
                    skipNonStudentDays ? ' · skipped' : ''
                  })`
                );
              } else if (isWeekend && !includeWeekendsInRange) {
                titleParts.push('Weekend (skipped)');
              }

              return (
                <div key={iso} className="relative h-9 flex items-center justify-center">
                  {isInRange && (
                    <div
                      className={`absolute inset-y-0.5 inset-x-0 pointer-events-none ${
                        isPreviewBand ? styles.bandPreview : styles.band
                      }`}
                    />
                  )}
                  {isStart && hasMultiSpan && !isEnd && (
                    <div
                      className={`absolute inset-y-0.5 left-1/2 right-0 pointer-events-none ${
                        isPreviewBand ? styles.bandPreview : styles.band
                      }`}
                    />
                  )}
                  {isEnd && hasMultiSpan && !isStart && (
                    <div
                      className={`absolute inset-y-0.5 left-0 right-1/2 pointer-events-none ${
                        isPreviewBand ? styles.bandPreview : styles.band
                      }`}
                    />
                  )}

                  <button
                    type="button"
                    disabled={isDisabled}
                    title={titleParts.join(' · ')}
                    onMouseEnter={() => {
                      if (!isDisabled && selectStep === 'end' && !endDate) {
                        setHoveredPickerDate(iso);
                      }
                    }}
                    onClick={() => handlePickerDayClick(iso)}
                    className={`relative z-10 w-8 h-8 rounded-full flex flex-col items-center justify-center text-xs leading-none transition-colors ${
                      isStart || (isEnd && Boolean(endDate))
                        ? styles.endpoint
                        : isEnd && isPreviewBand
                        ? styles.endpointPreview
                        : isDisabled
                        ? 'text-slate-300 cursor-not-allowed'
                        : isInRange
                        ? styles.inRangeHover
                        : 'text-slate-800 font-medium hover:bg-slate-100 cursor-pointer'
                    } ${
                      iso === todayIso && !isStart && !(isEnd && Boolean(endDate))
                        ? 'ring-1 ring-slate-900/40 font-bold'
                        : ''
                    }`}
                  >
                    <span>{dayNum}</span>
                    {nonStudent && (
                      <span
                        className={`mt-0.5 w-1.5 h-1.5 rounded-full ${
                          nonStudent.type === 'pd'
                            ? isStart || isEnd
                              ? 'bg-blue-300'
                              : 'bg-blue-900'
                            : 'bg-yellow-400'
                        }`}
                      />
                    )}
                  </button>
                </div>
              );
            })}
          </div>

          <div className="mt-2.5 pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px] text-slate-500 flex-wrap">
            <span>
              {selectStep === 'start'
                ? 'Step 1 of 2: Click a start day on the calendar.'
                : !endDate
                ? 'Step 2 of 2: Click an end day on the calendar.'
                : isExistingSeries
                ? 'Click any day to change the End Date, or click Start Date above.'
                : 'Click any day to extend into a range, or pick new dates.'}
            </span>
            <button
              type="button"
              onClick={() => {
                onChangeStartDate('');
                onChangeEndDate('');
                onChangeSelectStep('start');
                setHoveredPickerDate(null);
              }}
              className={`inline-flex items-center gap-1 font-semibold cursor-pointer ${styles.link}`}
            >
              <RotateCcw className="w-3 h-3" />
              Pick new range
            </button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
            <input
              type="checkbox"
              checked={skipNonStudentDays}
              onChange={(e) => onChangeSkipNonStudentDays(e.target.checked)}
              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            Skip PD / Holidays
          </label>
          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
            <input
              type="checkbox"
              checked={includeWeekendsInRange}
              onChange={(e) => onChangeIncludeWeekends(e.target.checked)}
              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            Include weekends
          </label>
        </div>

        <span
          className={`px-2 py-0.5 rounded border text-xs font-semibold tabular-nums ${styles.summaryPill}`}
        >
          {rangeDatesCount} instructional {rangeDatesCount === 1 ? 'day' : 'days'}
        </span>
      </div>
    </div>
  );
}

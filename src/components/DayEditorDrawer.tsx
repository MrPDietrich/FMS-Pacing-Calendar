import {
  AlertCircle,
  CalendarRange,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit3,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { PacingAdjustmentDecision } from '../services/pacingService';
import {
  VALIDATION_LIMITS,
  type CalendarDoc,
  type EntryDoc,
  type NgssFilter,
  type SchoolYearConfigDoc,
  type StandardDoc,
  type StandardType,
} from '../types/pacing';
import {
  buildSchoolYearMonths,
  detectScheduledStandardDayChanges,
  findContiguousEntrySeries,
  formatLongDate,
  formatShortDate,
  getDatesInRange,
  getSchoolYearDateBounds,
  getTodayIso,
  matchesNgssFilter,
  type ScheduledStandardDayChange,
} from '../utils/calendarUtils';
import { CourseComboBadge } from './CourseComboBadge';
import { DayTagBadge, formatDayTags, parseDayTags } from './DayTagBadge';
import { StandardCodePill } from './StandardBadge';

interface DayEditorDrawerProps {
  dateStr: string | null;
  calendar: CalendarDoc | undefined;
  yearConfig: SchoolYearConfigDoc;
  entry: EntryDoc | undefined;
  entries: EntryDoc[];
  standards: StandardDoc[];
  ngssFilter: NgssFilter;
  onClose: () => void;
  onSaveSingleDay: (
    date: string,
    topic: string,
    notes: string,
    dayTag: string,
    standardIds: string[],
    pacingDecisions?: Record<string, PacingAdjustmentDecision>
  ) => Promise<void>;
  onApplyRange: (
    dates: string[],
    topic: string,
    notes: string,
    dayTag: string,
    standardIds: string[],
    pacingDecisions?: Record<string, PacingAdjustmentDecision>,
    clearDates?: string[]
  ) => Promise<void>;
  onDeleteDay: (
    date: string,
    pacingDecisions?: Record<string, PacingAdjustmentDecision>
  ) => Promise<void>;
  onDeleteSeries: (
    dates: string[],
    pacingDecisions?: Record<string, PacingAdjustmentDecision>
  ) => Promise<void>;
}

type PendingAction =
  | {
      kind: 'single';
      date: string;
      topic: string;
      notes: string;
      dayTag: string;
      standardIds: string[];
    }
  | {
      kind: 'range';
      dates: string[];
      clearDates?: string[];
      topic: string;
      notes: string;
      dayTag: string;
      standardIds: string[];
    }
  | {
      kind: 'delete';
      date: string;
    }
  | {
      kind: 'deleteRange';
      dates: string[];
    };

const GROUP_META: { type: StandardType; heading: string }[] = [
  { type: 'essential', heading: 'Essential Standards' },
  { type: 'supporting', heading: 'Supporting Standards' },
  { type: 'prerequisite', heading: 'Prerequisite (Previous Grade)' },
  { type: 'unassigned', heading: 'Unassigned Standards' },
];

type DayTagMode =
  | 'flex'
  | 'activity'
  | 'reteach'
  | 'review'
  | 'cfa'
  | 'pm'
  | 'bm'
  | 'ca';

function detectInitialTagPanel(tag: string): 'pm' | 'bm' | null {
  const tags = parseDayTags(tag);
  if (tags.some((t) => t.toUpperCase().startsWith('BM'))) return 'bm';
  if (tags.some((t) => t.toUpperCase().startsWith('PM'))) return 'pm';
  return null;
}

const FIXED_DAY_TYPE_LABELS: Partial<Record<DayTagMode, string>> = {
  flex: 'Flex Day',
  activity: 'Activity',
  reteach: 'Reteach',
  review: 'Review',
  cfa: 'CFA',
  ca: 'CA',
};

export function DayEditorDrawer({
  dateStr,
  calendar,
  yearConfig,
  entry,
  entries,
  standards,
  ngssFilter,
  onClose,
  onSaveSingleDay,
  onApplyRange,
  onDeleteDay,
  onDeleteSeries,
}: DayEditorDrawerProps) {
  const [topic, setTopic] = useState('');
  const [notes, setNotes] = useState('');
  const [dayTag, setDayTag] = useState('');
  const [activeTagPanel, setActiveTagPanel] = useState<'pm' | 'bm' | null>(null);
  const [customSubTagInput, setCustomSubTagInput] = useState('');
  const [tagLimitWarning, setTagLimitWarning] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [standardGradeFilter, setStandardGradeFilter] = useState('all');
  const [showUnassigned, setShowUnassigned] = useState(false);

  const [applyRangeOpen, setApplyRangeOpen] = useState(false);
  const [rangeStartDate, setRangeStartDate] = useState('');
  const [rangeEndDate, setRangeEndDate] = useState('');
  const [rangeSelectStep, setRangeSelectStep] = useState<'start' | 'end'>('end');
  const [pickerMonthKey, setPickerMonthKey] = useState('');
  const [hoveredPickerDate, setHoveredPickerDate] = useState<string | null>(null);
  const [includeWeekendsInRange, setIncludeWeekendsInRange] = useState(false);
  const [skipNonStudentDays, setSkipNonStudentDays] = useState(true);

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pendingConfirmation, setPendingConfirmation] = useState<{
    action: PendingAction;
    changes: ScheduledStandardDayChange[];
  } | null>(null);
  const [decisions, setDecisions] = useState<
    Record<string, 'keep_plan' | 'adjust_plan'>
  >({});
  const [decisionNotes, setDecisionNotes] = useState<Record<string, string>>({});

  const nonStudentMap = useMemo(() => {
    const map = new Map<string, (typeof yearConfig.nonStudentDays)[number]>();
    for (const d of yearConfig.nonStudentDays) {
      map.set(d.date, d);
    }
    return map;
  }, [yearConfig.nonStudentDays]);

  const nonStudentDateSet = useMemo(
    () => new Set(yearConfig.nonStudentDays.map((d) => d.date)),
    [yearConfig.nonStudentDays]
  );

  const detectedSeries = useMemo(() => {
    if (!dateStr || !calendar) return null;
    return findContiguousEntrySeries(
      calendar.id,
      dateStr,
      entries,
      yearConfig.nonStudentDays
    );
  }, [calendar, dateStr, entries, yearConfig.nonStudentDays]);

  const isMultiDaySeries = Boolean(detectedSeries && detectedSeries.dates.length > 1);
  const lastInitKeyRef = useRef<string>('');

  useEffect(() => {
    if (!dateStr) {
      lastInitKeyRef.current = '';
      return;
    }
    const seriesDatesKey = detectedSeries?.dates.join(',') ?? '';
    const initKey = `${calendar?.id ?? ''}::${dateStr}::${entry?.topic ?? ''}::${entry?.notes ?? ''}::${entry?.dayTag ?? ''}::${entry?.standardIds.join(',') ?? ''}::${seriesDatesKey}`;
    if (lastInitKeyRef.current === initKey) {
      return;
    }
    lastInitKeyRef.current = initKey;

    const initialTag = entry?.dayTag ?? '';
    setTopic(entry?.topic ?? '');
    setNotes(entry?.notes ?? '');
    setDayTag(initialTag);
    setActiveTagPanel(detectInitialTagPanel(initialTag));
    setCustomSubTagInput('');
    setTagLimitWarning(null);
    setSelectedIds(entry?.standardIds ?? []);
    setSearchQuery('');
    setStandardGradeFilter('all');
    setHoveredPickerDate(null);

    if (detectedSeries && detectedSeries.dates.length > 1) {
      const seriesHasWeekend = detectedSeries.dates.some((d) => {
        const [y, m, day] = d.split('-').map(Number);
        const dow = new Date(y, m - 1, day).getDay();
        return dow === 0 || dow === 6;
      });
      const seriesHasNonStudent = detectedSeries.dates.some((d) =>
        nonStudentDateSet.has(d)
      );
      setApplyRangeOpen(true);
      setRangeStartDate(detectedSeries.startDate);
      setRangeEndDate(detectedSeries.endDate);
      setRangeSelectStep('end');
      setPickerMonthKey(detectedSeries.startDate.slice(0, 7));
      setIncludeWeekendsInRange(seriesHasWeekend);
      setSkipNonStudentDays(!seriesHasNonStudent);
    } else {
      const [y, m, day] = dateStr.split('-').map(Number);
      const dow = new Date(y, m - 1, day).getDay();
      setApplyRangeOpen(false);
      setRangeStartDate(dateStr);
      setRangeEndDate(dateStr);
      setRangeSelectStep('end');
      setPickerMonthKey(dateStr.slice(0, 7));
      setIncludeWeekendsInRange(dow === 0 || dow === 6);
      setSkipNonStudentDays(!nonStudentDateSet.has(dateStr));
    }

    setConfirmDelete(false);
    setPendingConfirmation(null);
    setDecisions({});
    setDecisionNotes({});
  }, [calendar?.id, dateStr, entry, detectedSeries, nonStudentDateSet]);

  useEffect(() => {
    function handleEsc(e: KeyboardEvent) {
      if (e.key === 'Escape' && dateStr) {
        if (pendingConfirmation) {
          setPendingConfirmation(null);
        } else {
          onClose();
        }
      }
    }
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [dateStr, onClose, pendingConfirmation]);

  const calendarStandards = useMemo(() => {
    if (!calendar) return [];
    return standards.filter(
      (s) =>
        s.calendarId === calendar.id &&
        matchesNgssFilter(s, calendar.isScience, ngssFilter)
    );
  }, [standards, calendar, ngssFilter]);

  const availableStandardGrades = useMemo(
    () => Array.from(new Set(calendarStandards.map((s) => s.gradeLevel))).sort(),
    [calendarStandards]
  );

  const effectiveGradeFilter =
    standardGradeFilter === 'all' ||
    availableStandardGrades.includes(standardGradeFilter)
      ? standardGradeFilter
      : 'all';

  const filteredStandards = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return calendarStandards.filter((s) => {
      if (!showUnassigned && s.type === 'unassigned' && !selectedIds.includes(s.id)) {
        return false;
      }
      if (effectiveGradeFilter !== 'all' && s.gradeLevel !== effectiveGradeFilter) {
        return false;
      }
      if (!q) return true;
      return (
        s.code.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.domain.toLowerCase().includes(q)
      );
    });
  }, [
    calendarStandards,
    showUnassigned,
    selectedIds,
    effectiveGradeFilter,
    searchQuery,
  ]);

  const bounds = useMemo(() => getSchoolYearDateBounds(yearConfig), [yearConfig]);

  const schoolMonths = useMemo(
    () => buildSchoolYearMonths(yearConfig.startMonth, yearConfig.endMonth),
    [yearConfig.startMonth, yearConfig.endMonth]
  );

  const rangeDates = useMemo(() => {
    if (!rangeStartDate || !rangeEndDate || rangeEndDate < rangeStartDate) return [];
    return getDatesInRange(
      rangeStartDate,
      rangeEndDate,
      includeWeekendsInRange,
      bounds.minDate,
      bounds.maxDate,
      skipNonStudentDays ? nonStudentDateSet : undefined
    );
  }, [
    rangeStartDate,
    rangeEndDate,
    includeWeekendsInRange,
    bounds.minDate,
    bounds.maxDate,
    skipNonStudentDays,
    nonStudentDateSet,
  ]);

  const removedSeriesDates = useMemo(() => {
    if (!isMultiDaySeries || !detectedSeries) return [];
    const nextSet = new Set(rangeDates);
    return detectedSeries.dates.filter((d) => !nextSet.has(d));
  }, [isMultiDaySeries, detectedSeries, rangeDates]);

  const activePickerMonth = useMemo(() => {
    const matched = schoolMonths.find((m) => m.key === pickerMonthKey);
    if (matched) return matched;
    if (rangeStartDate) {
      const startMatched = schoolMonths.find((m) => m.key === rangeStartDate.slice(0, 7));
      if (startMatched) return startMatched;
    }
    return schoolMonths[0];
  }, [schoolMonths, pickerMonthKey, rangeStartDate]);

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

  const existingStandardIdSet = useMemo(
    () => new Set(standards.map((s) => s.id)),
    [standards]
  );

  const activeSelectedIds = useMemo(
    () => selectedIds.filter((id) => existingStandardIdSet.has(id)),
    [selectedIds, existingStandardIdSet]
  );

  const selectedDayTags = useMemo(() => parseDayTags(dayTag), [dayTag]);

  if (!dateStr || !calendar) return null;

  const nonStudentInfo = yearConfig.nonStudentDays.find((d) => d.date === dateStr);

  const toggleDayTagValue = (tagLabel: string) => {
    const clean = tagLabel.trim();
    if (!clean) return;
    setTagLimitWarning(null);
    const upper = clean.toUpperCase();
    const exists = selectedDayTags.some((t) => t.toUpperCase() === upper);
    if (exists) {
      setDayTag(formatDayTags(selectedDayTags.filter((t) => t.toUpperCase() !== upper)));
      return;
    }
    const nextStr = formatDayTags([...selectedDayTags, clean]);
    if (nextStr.length > VALIDATION_LIMITS.ENTRY_DAY_TAG_MAX) {
      setTagLimitWarning(
        `Max ${VALIDATION_LIMITS.ENTRY_DAY_TAG_MAX} characters reached (${nextStr.length}/${VALIDATION_LIMITS.ENTRY_DAY_TAG_MAX}). Remove a type first to add "${clean}".`
      );
      return;
    }
    setDayTag(nextStr);
  };

  const handleSelectTagMode = (mode: DayTagMode) => {
    setTagLimitWarning(null);
    if (mode === 'pm' || mode === 'bm') {
      setActiveTagPanel((prev) => (prev === mode ? null : mode));
      setCustomSubTagInput('');
      return;
    }
    const fixedLabel = FIXED_DAY_TYPE_LABELS[mode];
    if (fixedLabel) {
      toggleDayTagValue(fixedLabel);
    }
  };

  const toggleStandard = (id: string) => {
    setSelectedIds((prev) => {
      const cleaned = prev.filter((item) => existingStandardIdSet.has(item));
      if (cleaned.includes(id)) {
        return cleaned.filter((item) => item !== id);
      }
      if (cleaned.length >= VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX) {
        return cleaned;
      }
      return [...cleaned, id];
    });
  };

  const executePendingAction = async (
    action: PendingAction,
    pacingDecisions?: Record<string, PacingAdjustmentDecision>
  ) => {
    setSaving(true);
    try {
      if (action.kind === 'single') {
        await onSaveSingleDay(
          action.date,
          action.topic,
          action.notes,
          action.dayTag,
          action.standardIds,
          pacingDecisions
        );
      } else if (action.kind === 'range') {
        await onApplyRange(
          action.dates,
          action.topic,
          action.notes,
          action.dayTag,
          action.standardIds,
          pacingDecisions,
          action.clearDates
        );
      } else if (action.kind === 'delete') {
        await onDeleteDay(action.date, pacingDecisions);
      } else {
        await onDeleteSeries(action.dates, pacingDecisions);
      }
      setPendingConfirmation(null);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const triggerWithDayCheck = async (action: PendingAction) => {
    const calendarAllStandards = standards.filter(
      (s) => s.calendarId === calendar.id
    );
    const changes = detectScheduledStandardDayChanges(
      calendar.id,
      entries,
      calendarAllStandards,
      action.kind === 'single'
        ? { type: 'single', date: action.date, standardIds: action.standardIds }
        : action.kind === 'range'
        ? {
            type: 'range',
            dates: action.dates,
            standardIds: action.standardIds,
            clearDates: action.clearDates,
          }
        : action.kind === 'delete'
        ? { type: 'delete', date: action.date }
        : { type: 'deleteRange', dates: action.dates }
    );

    if (changes.length === 0) {
      await executePendingAction(action);
      return;
    }

    setDecisions({});
    setDecisionNotes({});
    setPendingConfirmation({ action, changes });
  };

  const handleSave = async () => {
    const finalTag = dayTag.trim().slice(0, VALIDATION_LIMITS.ENTRY_DAY_TAG_MAX);
    if (applyRangeOpen) {
      if (rangeDates.length === 0) return;
      if (rangeDates.length === 1 && removedSeriesDates.length === 0) {
        await triggerWithDayCheck({
          kind: 'single',
          date: rangeDates[0],
          topic,
          notes,
          dayTag: finalTag,
          standardIds: activeSelectedIds,
        });
      } else {
        await triggerWithDayCheck({
          kind: 'range',
          dates: rangeDates,
          clearDates: removedSeriesDates,
          topic,
          notes,
          dayTag: finalTag,
          standardIds: activeSelectedIds,
        });
      }
    } else {
      await triggerWithDayCheck({
        kind: 'single',
        date: dateStr,
        topic,
        notes,
        dayTag: finalTag,
        standardIds: activeSelectedIds,
      });
    }
  };

  const handleDeleteSingleDay = async () => {
    await triggerWithDayCheck({
      kind: 'delete',
      date: dateStr,
    });
  };

  const handleDeleteWholeSeries = async () => {
    if (!detectedSeries) return;
    await triggerWithDayCheck({
      kind: 'deleteRange',
      dates: detectedSeries.dates,
    });
  };

  const handlePickerDayClick = (clickedIso: string) => {
    setHoveredPickerDate(null);
    if (rangeSelectStep === 'start') {
      setRangeStartDate(clickedIso);
      setRangeEndDate('');
      setRangeSelectStep('end');
      return;
    }

    if (!rangeStartDate || clickedIso < rangeStartDate) {
      setRangeStartDate(clickedIso);
      setRangeEndDate('');
      setRangeSelectStep('end');
      return;
    }

    setRangeEndDate(clickedIso);
  };

  const todayIso = getTodayIso();
  const previewEndDate =
    rangeSelectStep === 'end' &&
    rangeStartDate &&
    !rangeEndDate &&
    hoveredPickerDate &&
    hoveredPickerDate >= rangeStartDate
      ? hoveredPickerDate
      : rangeEndDate;

  const allChangesAnswered =
    pendingConfirmation !== null &&
    pendingConfirmation.changes.every(
      (c) => decisions[c.standard.id] === 'keep_plan' || decisions[c.standard.id] === 'adjust_plan'
    );

  const handleConfirmPacingDecisions = async () => {
    if (!pendingConfirmation || !allChangesAnswered) return;
    const pacingDecisions: Record<string, PacingAdjustmentDecision> = {};
    for (const c of pendingConfirmation.changes) {
      const mode = decisions[c.standard.id]!;
      const note = decisionNotes[c.standard.id];
      pacingDecisions[c.standard.id] = {
        mode,
        ...(note && note.trim() ? { note: note.trim() } : {}),
      };
    }
    await executePendingAction(pendingConfirmation.action, pacingDecisions);
  };

  const formattedUpdatedAt = entry?.updatedAt?.toDate
    ? entry.updatedAt.toDate().toLocaleString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    : null;

  const dayTypeButtons: { mode: DayTagMode; label: string; title: string }[] = [
    { mode: 'flex', label: 'Flex Day', title: 'Toggle Flex Day' },
    { mode: 'activity', label: 'Activity', title: 'Mark as Activity' },
    { mode: 'reteach', label: 'Reteach', title: 'Mark as Reteach' },
    { mode: 'review', label: 'Review', title: 'Mark as Review' },
    { mode: 'cfa', label: 'CFA', title: 'Common Formative Assessment (displays CFA)' },
    { mode: 'pm', label: 'PM', title: 'Progress Monitoring (PM1, PM2, PM3, etc.)' },
    { mode: 'bm', label: 'BM', title: 'Benchmark (BM1, BM2, BM3, etc.)' },
    { mode: 'ca', label: 'CA', title: 'Common Assessment (displays CA)' },
  ];

  return (
    <div className="no-print fixed inset-0 z-50 flex justify-end">
      <div
        className="fixed inset-0 bg-slate-900/30 transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />

      <aside
        role="dialog"
        aria-modal="true"
        aria-label={`Edit pacing for ${formatLongDate(dateStr)}`}
        className="relative z-10 w-full max-w-xl bg-white h-full border-l border-slate-200 flex flex-col shadow-xl"
      >
        <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-medium text-slate-500 truncate">
                {calendar.name} ({yearConfig.label})
              </span>
              <CourseComboBadge calendar={calendar} compact />
            </div>
            <div className="flex items-center gap-2.5 flex-wrap mt-0.5">
              <h2 className="text-lg font-bold text-slate-900">
                {formatLongDate(dateStr)}
              </h2>
              {dayTag && <DayTagBadge tag={dayTag} />}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close day editor"
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {nonStudentInfo && (
            <div className="p-3 rounded-lg bg-slate-100 border border-slate-300 flex items-start gap-2.5 text-xs text-slate-700">
              <AlertCircle className="w-4 h-4 text-slate-600 shrink-0 mt-0.5" />
              <div>
                <span className="font-bold">District Non-Student Day:</span>{' '}
                {nonStudentInfo.label} (
                {nonStudentInfo.type === 'pd'
                  ? 'PD Day'
                  : nonStudentInfo.type === 'holiday'
                  ? 'Holiday'
                  : 'No School / Break'}
                ). Multi-day pacing ranges skip this date automatically.
              </div>
            </div>
          )}

          {/* Day Type / Assessment Indicator */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-xs font-semibold text-slate-700">
                Day Type / Assessment Indicator
              </span>
              <span className="text-[11px] text-slate-400">
                Optional — leave unselected for normal instruction, or combine (e.g., CFA + Reteach)
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {dayTypeButtons.map((btn) => {
                let active = false;
                if (btn.mode === 'pm') {
                  active =
                    activeTagPanel === 'pm' ||
                    selectedDayTags.some((t) => t.toUpperCase().startsWith('PM'));
                } else if (btn.mode === 'bm') {
                  active =
                    activeTagPanel === 'bm' ||
                    selectedDayTags.some((t) => t.toUpperCase().startsWith('BM'));
                } else {
                  const label = FIXED_DAY_TYPE_LABELS[btn.mode];
                  active = Boolean(
                    label &&
                      selectedDayTags.some(
                        (t) => t.toUpperCase() === label.toUpperCase()
                      )
                  );
                }

                return (
                  <button
                    key={btn.mode}
                    type="button"
                    title={btn.title}
                    onClick={() => handleSelectTagMode(btn.mode)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {btn.label}
                  </button>
                );
              })}
            </div>

            {selectedDayTags.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-slate-500 mr-1">
                    Active ({dayTag.length}/{VALIDATION_LIMITS.ENTRY_DAY_TAG_MAX}):
                  </span>
                  {selectedDayTags.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => toggleDayTagValue(tag)}
                      title={`Click to remove ${tag}`}
                      className="inline-flex items-center gap-1 pl-0.5 pr-1.5 py-0.5 rounded bg-white border border-slate-300 hover:border-red-300 hover:bg-red-50 transition-colors cursor-pointer"
                    >
                      <DayTagBadge tag={tag} />
                      <X className="w-3 h-3 text-slate-400" />
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setDayTag('');
                    setActiveTagPanel(null);
                    setCustomSubTagInput('');
                    setTagLimitWarning(null);
                  }}
                  className="text-[11px] font-semibold text-slate-500 hover:text-red-700 cursor-pointer shrink-0"
                >
                  Clear all
                </button>
              </div>
            )}

            {(activeTagPanel === 'pm' || activeTagPanel === 'bm') && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs font-medium text-slate-700">
                    {activeTagPanel === 'pm'
                      ? 'Toggle Progress Monitoring label(s):'
                      : 'Toggle Benchmark label(s):'}
                  </span>
                  <div className="flex items-center gap-1">
                    {['1', '2', '3', '4'].map((num) => {
                      const preset = `${activeTagPanel.toUpperCase()}${num}`;
                      const isPresetActive = selectedDayTags.some(
                        (t) => t.toUpperCase() === preset
                      );
                      return (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => toggleDayTagValue(preset)}
                          className={`px-2 py-1 text-xs font-mono font-semibold rounded border cursor-pointer ${
                            isPresetActive
                              ? 'bg-indigo-600 text-white border-indigo-600'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {preset}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    maxLength={VALIDATION_LIMITS.ENTRY_DAY_TAG_MAX}
                    value={customSubTagInput}
                    onChange={(e) => setCustomSubTagInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && customSubTagInput.trim()) {
                        e.preventDefault();
                        toggleDayTagValue(customSubTagInput);
                        setCustomSubTagInput('');
                      }
                    }}
                    placeholder={
                      activeTagPanel === 'pm'
                        ? 'Or add custom label (e.g., PM Fall) and press Add'
                        : 'Or add custom label (e.g., BM Mid) and press Add'
                    }
                    className="flex-1 px-3 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                  />
                  <button
                    type="button"
                    disabled={!customSubTagInput.trim()}
                    onClick={() => {
                      if (!customSubTagInput.trim()) return;
                      toggleDayTagValue(customSubTagInput);
                      setCustomSubTagInput('');
                    }}
                    className="px-3 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg disabled:opacity-40 cursor-pointer"
                  >
                    Add
                  </button>
                </div>
              </div>
            )}

            {tagLimitWarning && (
              <p className="text-xs font-medium text-amber-700">{tagLimitWarning}</p>
            )}
          </div>

          {/* Topic & Notes */}
          <div className="space-y-4">
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="day-topic"
                  className="text-xs font-semibold text-slate-700"
                >
                  Lesson / Pacing Topic
                </label>
                <span className="text-[11px] text-slate-400 tabular-nums">
                  {topic.length}/{VALIDATION_LIMITS.ENTRY_TOPIC_MAX}
                </span>
              </div>
              <input
                id="day-topic"
                type="text"
                maxLength={VALIDATION_LIMITS.ENTRY_TOPIC_MAX}
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder="e.g., Unit 3.2: Solving Multi-Step Ratio Problems"
                className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="day-notes"
                  className="text-xs font-semibold text-slate-700"
                >
                  Notes & Resource Links (Optional)
                </label>
                <span className="text-[11px] text-slate-400 tabular-nums">
                  {notes.length}/{VALIDATION_LIMITS.ENTRY_NOTES_MAX}
                </span>
              </div>
              <textarea
                id="day-notes"
                rows={3}
                maxLength={VALIDATION_LIMITS.ENTRY_NOTES_MAX}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Lesson activities, formative check, or slide deck link..."
                className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600 resize-y"
              />
            </div>
          </div>

          {/* Multi-Day Range Copy & Visual Calendar Picker */}
          <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/70">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                <CalendarRange className="w-4 h-4 text-slate-500" />
                <span>
                  {isMultiDaySeries && detectedSeries
                    ? `Multi-day event (${detectedSeries.dates.length} days: ${formatShortDate(detectedSeries.startDate)} – ${formatShortDate(detectedSeries.endDate)})`
                    : 'Apply across multiple days'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setApplyRangeOpen((prev) => {
                    const next = !prev;
                    if (next && !rangeStartDate) {
                      setRangeStartDate(dateStr);
                      setRangeEndDate(dateStr);
                      setRangeSelectStep('end');
                      setPickerMonthKey(dateStr.slice(0, 7));
                    }
                    return next;
                  });
                }}
                className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 cursor-pointer"
              >
                {applyRangeOpen ? 'Single day only' : 'Set date range'}
              </button>
            </div>

            {applyRangeOpen && (
              <div className="mt-3 pt-3 border-t border-slate-200 space-y-3">
                {/* Clickable Start / End indicators */}
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setRangeSelectStep('start');
                      if (rangeStartDate) {
                        setPickerMonthKey(rangeStartDate.slice(0, 7));
                      }
                    }}
                    className={`text-left px-3 py-2 rounded-lg border transition-colors cursor-pointer ${
                      rangeSelectStep === 'start'
                        ? 'bg-white border-indigo-600 ring-2 ring-indigo-100'
                        : 'bg-white border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
                      <span>Start Date</span>
                      {rangeSelectStep === 'start' && (
                        <span className="text-indigo-600 font-semibold">Click day</span>
                      )}
                    </div>
                    <div className="mt-0.5 text-xs font-bold text-slate-900">
                      {rangeStartDate ? formatShortDate(rangeStartDate) : 'Select day'}
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setRangeSelectStep('end');
                      if (rangeEndDate) {
                        setPickerMonthKey(rangeEndDate.slice(0, 7));
                      }
                    }}
                    className={`text-left px-3 py-2 rounded-lg border transition-colors cursor-pointer ${
                      rangeSelectStep === 'end'
                        ? 'bg-white border-indigo-600 ring-2 ring-indigo-100'
                        : 'bg-white border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
                      <span>End Date</span>
                      {rangeSelectStep === 'end' && (
                        <span className="text-indigo-600 font-semibold">Click day</span>
                      )}
                    </div>
                    <div className="mt-0.5 text-xs font-bold text-slate-900">
                      {rangeEndDate
                        ? formatShortDate(rangeEndDate)
                        : hoveredPickerDate && rangeStartDate && hoveredPickerDate >= rangeStartDate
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
                            setPickerMonthKey(schoolMonths[activePickerMonthIndex - 1].key);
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
                            setPickerMonthKey(schoolMonths[activePickerMonthIndex + 1].key);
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
                        const isStart = Boolean(rangeStartDate && iso === rangeStartDate);
                        const isEnd = Boolean(previewEndDate && iso === previewEndDate);
                        const hasMultiSpan = Boolean(
                          rangeStartDate && previewEndDate && previewEndDate > rangeStartDate
                        );
                        const isInRange = Boolean(
                          rangeStartDate &&
                            previewEndDate &&
                            iso > rangeStartDate &&
                            iso < previewEndDate
                        );
                        const isPreviewBand = Boolean(
                          rangeStartDate &&
                            !rangeEndDate &&
                            previewEndDate &&
                            iso > rangeStartDate &&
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
                          <div
                            key={iso}
                            className="relative h-9 flex items-center justify-center"
                          >
                            {isInRange && (
                              <div
                                className={`absolute inset-y-0.5 inset-x-0 pointer-events-none ${
                                  isPreviewBand ? 'bg-sky-100/60' : 'bg-sky-100/90'
                                }`}
                              />
                            )}
                            {isStart && hasMultiSpan && !isEnd && (
                              <div
                                className={`absolute inset-y-0.5 left-1/2 right-0 pointer-events-none ${
                                  isPreviewBand ? 'bg-sky-100/60' : 'bg-sky-100/90'
                                }`}
                              />
                            )}
                            {isEnd && hasMultiSpan && !isStart && (
                              <div
                                className={`absolute inset-y-0.5 left-0 right-1/2 pointer-events-none ${
                                  isPreviewBand ? 'bg-sky-100/60' : 'bg-sky-100/90'
                                }`}
                              />
                            )}

                            <button
                              type="button"
                              disabled={isDisabled}
                              title={titleParts.join(' · ')}
                              onMouseEnter={() => {
                                if (!isDisabled && rangeSelectStep === 'end' && !rangeEndDate) {
                                  setHoveredPickerDate(iso);
                                }
                              }}
                              onClick={() => handlePickerDayClick(iso)}
                              className={`relative z-10 w-8 h-8 rounded-full flex flex-col items-center justify-center text-xs leading-none transition-colors ${
                                isStart || (isEnd && Boolean(rangeEndDate))
                                  ? 'bg-slate-900 text-white font-bold shadow-xs cursor-pointer'
                                  : isEnd && isPreviewBand
                                  ? 'bg-slate-700 text-white font-bold cursor-pointer'
                                  : isDisabled
                                  ? 'text-slate-300 cursor-not-allowed'
                                  : isInRange
                                  ? 'text-slate-900 font-semibold hover:bg-sky-200/70 cursor-pointer'
                                  : 'text-slate-800 font-medium hover:bg-slate-100 cursor-pointer'
                              } ${
                                iso === todayIso &&
                                !isStart &&
                                !(isEnd && Boolean(rangeEndDate))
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
                        {rangeSelectStep === 'start'
                          ? 'Step 1 of 2: Click a start day on the calendar.'
                          : !rangeEndDate
                          ? 'Step 2 of 2: Click an end day on the calendar.'
                          : isMultiDaySeries
                          ? 'Click any day to change the End Date, or click Start Date above.'
                          : 'Click any day to adjust End Date, or pick a new range.'}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setRangeStartDate('');
                          setRangeEndDate('');
                          setRangeSelectStep('start');
                          setHoveredPickerDate(null);
                        }}
                        className="inline-flex items-center gap-1 font-semibold text-indigo-600 hover:text-indigo-700 cursor-pointer"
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
                        onChange={(e) => setSkipNonStudentDays(e.target.checked)}
                        className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      />
                      Skip PD / Holidays
                    </label>
                    <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={includeWeekendsInRange}
                        onChange={(e) => setIncludeWeekendsInRange(e.target.checked)}
                        className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      />
                      Include weekends
                    </label>
                  </div>
                  <span className="text-xs font-medium text-slate-700 tabular-nums">
                    {rangeDates.length} {rangeDates.length === 1 ? 'day' : 'days'} selected
                    {rangeDates.length > 0
                      ? ` (${formatShortDate(rangeDates[0])}${
                          rangeDates.length > 1
                            ? ` – ${formatShortDate(rangeDates[rangeDates.length - 1])}`
                            : ''
                        })`
                      : ''}
                  </span>
                </div>

                {removedSeriesDates.length > 0 && (
                  <div className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-[11px] font-medium text-amber-800">
                    {removedSeriesDates.length}{' '}
                    {removedSeriesDates.length === 1 ? 'day' : 'days'} removed from this
                    series ({formatShortDate(removedSeriesDates[0])}
                    {removedSeriesDates.length > 1
                      ? ` – ${formatShortDate(
                          removedSeriesDates[removedSeriesDates.length - 1]
                        )}`
                      : ''}
                    ) will be cleared on save.
                  </div>
                )}

                <p className="text-[11px] text-slate-500 leading-snug">
                  First-time scheduled days are saved as your initial plan automatically. If you
                  add or remove days later, we&apos;ll ask whether students needed more/less time
                  or if you&apos;re fixing the plan.
                </p>
              </div>
            )}
          </div>

          {/* Standards Multi-Select */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-800">
                Tagged Standards ({activeSelectedIds.length}/{VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX})
              </h3>
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showUnassigned}
                  onChange={(e) => setShowUnassigned(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                Show unassigned
              </label>
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search standard code, domain, or keyword..."
                className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-indigo-600"
              />
            </div>

            {availableStandardGrades.length > 1 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-semibold text-slate-500 mr-0.5">
                  Grade:
                </span>
                <button
                  type="button"
                  onClick={() => setStandardGradeFilter('all')}
                  className={`px-2 py-1 text-[11px] font-semibold rounded-md border transition-colors cursor-pointer ${
                    effectiveGradeFilter === 'all'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  All
                </button>
                {availableStandardGrades.map((grade) => (
                  <button
                    key={grade}
                    type="button"
                    onClick={() => setStandardGradeFilter(grade)}
                    className={`px-2 py-1 text-[11px] font-semibold rounded-md border transition-colors cursor-pointer ${
                      effectiveGradeFilter === grade
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    Gr {grade}
                  </button>
                ))}
              </div>
            )}

            <div className="space-y-4">
              {GROUP_META.map((group) => {
                if (group.type === 'unassigned' && !showUnassigned) {
                  const hasSelectedUnassigned = filteredStandards.some(
                    (s) => s.type === 'unassigned' && selectedIds.includes(s.id)
                  );
                  if (!hasSelectedUnassigned) return null;
                }

                const items = filteredStandards.filter((s) => s.type === group.type);
                if (items.length === 0) return null;

                return (
                  <div key={group.type} className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-slate-500">
                      {group.heading}
                    </div>
                    <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden">
                      {items.map((std) => {
                        const checked = selectedIds.includes(std.id);
                        return (
                          <button
                            key={std.id}
                            type="button"
                            onClick={() => toggleStandard(std.id)}
                            className={`w-full text-left px-3.5 py-2.5 flex items-start gap-3 transition-colors cursor-pointer ${
                              checked ? 'bg-indigo-50/70' : 'bg-white hover:bg-slate-50'
                            }`}
                          >
                            <span
                              className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${
                                checked
                                  ? 'bg-indigo-600 border-indigo-600 text-white'
                                  : 'bg-white border-slate-300'
                              }`}
                            >
                              {checked && <Check className="w-3 h-3" />}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <StandardCodePill code={std.code} type={std.type} />
                                <span className="text-[11px] text-slate-500">
                                  Grade {std.gradeLevel} · {std.domain}
                                </span>
                              </div>
                              <p className="mt-1 text-xs text-slate-700 leading-relaxed line-clamp-2">
                                {std.description}
                              </p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}

              {filteredStandards.length === 0 && (
                <div className="p-6 text-center border border-dashed border-slate-200 rounded-xl text-xs text-slate-500">
                  No matching standards found. Toggle &ldquo;Show unassigned&rdquo; or classify
                  standards in the Standards tab.
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 space-y-3">
          {entry && (
            <div className="text-xs text-slate-500">
              Last updated by <span className="font-medium text-slate-700">{entry.updatedBy}</span>
              {formattedUpdatedAt ? ` on ${formattedUpdatedAt}` : ''}
            </div>
          )}

          {entry && confirmDelete && isMultiDaySeries && detectedSeries ? (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 space-y-2.5">
              <div className="text-xs font-semibold text-red-900">
                This day is part of a {detectedSeries.dates.length}-day series (
                {formatShortDate(detectedSeries.startDate)} –{' '}
                {formatShortDate(detectedSeries.endDate)}). Remove just this day or the whole
                series?
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleDeleteSingleDay}
                  className="px-3 py-1.5 text-xs font-semibold text-red-700 bg-white border border-red-300 rounded-lg hover:bg-red-100 transition-colors cursor-pointer disabled:opacity-50"
                >
                  Remove only {formatShortDate(dateStr)}
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleDeleteWholeSeries}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-red-600 rounded-lg hover:bg-red-700 transition-colors cursor-pointer disabled:opacity-50"
                >
                  Remove entire {detectedSeries.dates.length}-day series
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setConfirmDelete(false)}
                  className="px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer ml-auto"
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3">
              <div>
                {entry &&
                  (confirmDelete ? (
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={handleDeleteSingleDay}
                        className="px-2.5 py-1.5 text-xs font-semibold text-white bg-red-600 rounded-lg hover:bg-red-700 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        Confirm clear
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => setConfirmDelete(false)}
                        className="px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(true)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      {isMultiDaySeries ? 'Remove day / series' : 'Clear day'}
                    </button>
                  ))}
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={saving || (applyRangeOpen && rangeDates.length === 0)}
                  onClick={handleSave}
                  className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {saving
                    ? 'Saving...'
                    : applyRangeOpen
                    ? !rangeEndDate
                      ? 'Select end date'
                      : removedSeriesDates.length > 0
                      ? `Update ${rangeDates.length} ${
                          rangeDates.length === 1 ? 'day' : 'days'
                        } (clear ${removedSeriesDates.length})`
                      : isMultiDaySeries
                      ? `Update ${rangeDates.length} ${
                          rangeDates.length === 1 ? 'day' : 'days'
                        }`
                      : rangeDates.length > 1
                      ? `Apply to ${rangeDates.length} days`
                      : 'Save entry'
                    : 'Save entry'}
                </button>
              </div>
            </div>
          )}
        </div>

        {pendingConfirmation && (
          <div className="absolute inset-0 z-20 bg-white flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4 bg-amber-50/60">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Confirm Schedule Change
                </h3>
                <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                  {pendingConfirmation.changes.length === 1
                    ? 'This standard already has scheduled days. Was this change because students needed more or less time, or are you revising/fixing an accidental entry?'
                    : 'These standards already have scheduled days. For each one, choose whether students needed more/less time or if you are revising/fixing an accidental entry.'}
                </p>
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={() => setPendingConfirmation(null)}
                aria-label="Back to day editor"
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-white rounded-lg transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
              {pendingConfirmation.changes.length > 1 && (
                <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-xs font-medium text-slate-600">
                    Apply to all {pendingConfirmation.changes.length} standards:
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const next: Record<string, 'keep_plan' | 'adjust_plan'> = {};
                        for (const c of pendingConfirmation.changes) {
                          next[c.standard.id] = 'keep_plan';
                        }
                        setDecisions(next);
                      }}
                      className="px-2.5 py-1 text-xs font-semibold text-amber-800 bg-amber-100 hover:bg-amber-200 rounded-lg transition-colors cursor-pointer"
                    >
                      All: More/Less Time
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const next: Record<string, 'keep_plan' | 'adjust_plan'> = {};
                        for (const c of pendingConfirmation.changes) {
                          next[c.standard.id] = 'adjust_plan';
                        }
                        setDecisions(next);
                      }}
                      className="px-2.5 py-1 text-xs font-semibold text-indigo-800 bg-indigo-100 hover:bg-indigo-200 rounded-lg transition-colors cursor-pointer"
                    >
                      All: Fixing / Updating Plan
                    </button>
                  </div>
                </div>
              )}

              {pendingConfirmation.changes.map((change) => {
                const { standard, oldCount, newCount, currentPlanned } = change;
                const stepDiff = newCount - oldCount;
                const isIncrease = stepDiff > 0;
                const varianceAfter = newCount - currentPlanned;
                const varianceLabel =
                  varianceAfter > 0
                    ? `+${varianceAfter}d`
                    : varianceAfter < 0
                    ? `${varianceAfter}d`
                    : 'On Plan (0d)';
                const selectedMode = decisions[standard.id];

                return (
                  <div
                    key={standard.id}
                    className="border border-slate-200 rounded-xl p-4 bg-white space-y-3"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <StandardCodePill code={standard.code} type={standard.type} />
                          <span className="text-xs font-semibold text-slate-700 tabular-nums">
                            {oldCount}d → {newCount}d (
                            {stepDiff > 0 ? `+${stepDiff}d` : `${stepDiff}d`})
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-slate-500 line-clamp-2">
                          {standard.description}
                        </p>
                      </div>
                      <span className="shrink-0 text-[11px] font-medium px-2 py-0.5 rounded bg-slate-100 text-slate-600 tabular-nums">
                        Plan: {currentPlanned}d
                      </span>
                    </div>

                    <div className="grid grid-cols-1 gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setDecisions((prev) => ({
                            ...prev,
                            [standard.id]: 'keep_plan',
                          }))
                        }
                        className={`text-left p-3 rounded-lg border-2 transition-colors cursor-pointer ${
                          selectedMode === 'keep_plan'
                            ? 'border-amber-600 bg-amber-50/70'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                          <Clock className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                          <span>
                            {newCount === 0
                              ? 'Removed / skipped in pacing (needed less time)'
                              : isIncrease
                              ? 'Students needed more time than planned'
                              : 'Students needed less time than planned'}
                          </span>
                        </div>
                        <p className="mt-1 pl-5 text-[11px] text-slate-600">
                          Keep {currentPlanned}d plan — Year Overview will show{' '}
                          <span className="font-semibold text-slate-800">{varianceLabel}</span>.
                        </p>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          setDecisions((prev) => ({
                            ...prev,
                            [standard.id]: 'adjust_plan',
                          }))
                        }
                        className={`text-left p-3 rounded-lg border-2 transition-colors cursor-pointer ${
                          selectedMode === 'adjust_plan'
                            ? 'border-indigo-600 bg-indigo-50/70'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                          <Edit3 className="w-3.5 h-3.5 text-indigo-700 shrink-0" />
                          <span>
                            {newCount === 0
                              ? 'Accidentally added / clearing entry (reset plan)'
                              : 'Just fixing a mistake / updating initial plan'}
                          </span>
                        </div>
                        <p className="mt-1 pl-5 text-[11px] text-slate-600">
                          {newCount === 0
                            ? `Clears the ${currentPlanned}d plan completely (returns to unscheduled with no variance).`
                            : `Updates planned days to ${newCount}d so Year Overview stays On Plan (0d variance).`}
                        </p>
                      </button>
                    </div>

                    {selectedMode === 'keep_plan' && (
                      <div>
                        <label
                          htmlFor={`pacing-note-${standard.id}`}
                          className="block text-[11px] font-medium text-slate-600 mb-1"
                        >
                          Optional note for Year Overview
                        </label>
                        <input
                          id={`pacing-note-${standard.id}`}
                          type="text"
                          maxLength={VALIDATION_LIMITS.STANDARD_PACING_NOTE_MAX}
                          value={decisionNotes[standard.id] ?? ''}
                          onChange={(e) =>
                            setDecisionNotes((prev) => ({
                              ...prev,
                              [standard.id]: e.target.value,
                            }))
                          }
                          placeholder="e.g., Added extra reteach day / Mastered faster than expected"
                          className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-amber-600"
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
              <button
                type="button"
                disabled={saving}
                onClick={() => setPendingConfirmation(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
              >
                Back
              </button>
              <div className="flex items-center gap-3">
                {!allChangesAnswered && (
                  <span className="text-[11px] text-slate-500">
                    Select an option above to continue
                  </span>
                )}
                <button
                  type="button"
                  disabled={saving || !allChangesAnswered}
                  onClick={handleConfirmPacingDecisions}
                  className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {saving ? 'Saving...' : 'Confirm & Save'}
                </button>
              </div>
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}

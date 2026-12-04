import {
  AlertCircle,
  CalendarRange,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Edit3,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  BatchEntryOperation,
  PacingAdjustmentDecision,
} from '../services/pacingService';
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
  DEFAULT_PE_TEACHER_1,
  DEFAULT_PE_TEACHER_2,
  detectScheduledStandardDayChanges,
  findContiguousEntrySeries,
  findContiguousPeTeacherSeries,
  formatLongDate,
  formatPeTeacherTopics,
  formatShortDate,
  getDatesInRange,
  getSchoolYearDateBounds,
  isPeSharedTeachersCourse,
  matchesNgssFilter,
  parsePeTeacherTopics,
  resolvePeSharedTeachers,
  resolvePeTeacherStandardIds,
  type ScheduledStandardDayChange,
} from '../utils/calendarUtils';
import { CourseComboBadge } from './CourseComboBadge';
import { DayTagBadge, formatDayTags, parseDayTags } from './DayTagBadge';
import { RangeDateCalendarPicker } from './RangeDateCalendarPicker';
import { StandardCodePill } from './StandardBadge';
import { StandardsPickerList } from './StandardsPickerList';

interface DayEditorDrawerProps {
  dateStr: string | null;
  calendar: CalendarDoc | undefined;
  yearConfig: SchoolYearConfigDoc;
  entry: EntryDoc | undefined;
  entries: EntryDoc[];
  standards: StandardDoc[];
  ngssFilter: NgssFilter;
  onClose: () => void;
  onUpdateCalendarTeachers?: (data: {
    teacher1Name: string;
    teacher2Name: string;
  }) => Promise<void>;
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
  onApplyBatchOps: (
    ops: BatchEntryOperation[],
    pacingDecisions?: Record<string, PacingAdjustmentDecision>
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
    }
  | {
      kind: 'batch';
      ops: BatchEntryOperation[];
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

const FIXED_DAY_TYPE_LABELS: Record<DayTagMode, string> = {
  flex: 'Flex Day',
  activity: 'Activity',
  reteach: 'Reteach',
  review: 'Review',
  cfa: 'CFA',
  pm: 'PM',
  bm: 'BM',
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
  onUpdateCalendarTeachers,
  onSaveSingleDay,
  onApplyRange,
  onApplyBatchOps,
  onDeleteDay,
  onDeleteSeries,
}: DayEditorDrawerProps) {
  const [topic, setTopic] = useState('');
  const [johnsonTopic, setJohnsonTopic] = useState('');
  const [sancenTopic, setSancenTopic] = useState('');
  const [legacyOtherTopic, setLegacyOtherTopic] = useState('');
  const [notes, setNotes] = useState('');
  const [dayTag, setDayTag] = useState('');
  const [tagLimitWarning, setTagLimitWarning] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [standardGradeFilter, setStandardGradeFilter] = useState('all');
  const [showUnassigned, setShowUnassigned] = useState(false);

  // Shared / standard course date-range state
  const [applyRangeOpen, setApplyRangeOpen] = useState(false);
  const [rangeStartDate, setRangeStartDate] = useState('');
  const [rangeEndDate, setRangeEndDate] = useState('');
  const [rangeSelectStep, setRangeSelectStep] = useState<'start' | 'end'>('end');
  const [pickerMonthKey, setPickerMonthKey] = useState('');
  const [includeWeekendsInRange, setIncludeWeekendsInRange] = useState(false);
  const [skipNonStudentDays, setSkipNonStudentDays] = useState(true);

  // Per-teacher PE combo date-range & standards state (Teacher 1 & Teacher 2)
  const [jCalendarOpen, setJCalendarOpen] = useState(true);
  const [jStandardsOpen, setJStandardsOpen] = useState(false);
  const [jStandardIds, setJStandardIds] = useState<string[]>([]);
  const [jRangeStart, setJRangeStart] = useState('');
  const [jRangeEnd, setJRangeEnd] = useState('');
  const [jSelectStep, setJSelectStep] = useState<'start' | 'end'>('end');
  const [jMonthKey, setJMonthKey] = useState('');
  const [jIncludeWeekends, setJIncludeWeekends] = useState(false);
  const [jSkipNonStudent, setJSkipNonStudent] = useState(true);

  const [sCalendarOpen, setSCalendarOpen] = useState(true);
  const [sStandardsOpen, setSStandardsOpen] = useState(false);
  const [sStandardIds, setSStandardIds] = useState<string[]>([]);
  const [sRangeStart, setSRangeStart] = useState('');
  const [sRangeEnd, setSRangeEnd] = useState('');
  const [sSelectStep, setSSelectStep] = useState<'start' | 'end'>('end');
  const [sMonthKey, setSMonthKey] = useState('');
  const [sIncludeWeekends, setSIncludeWeekends] = useState(false);
  const [sSkipNonStudent, setSSkipNonStudent] = useState(true);
  const [legacySharedStandardIds, setLegacySharedStandardIds] = useState<string[]>([]);

  // Inline PE teacher name editor state
  const [editTeachersOpen, setEditTeachersOpen] = useState(false);
  const [teacher1Draft, setTeacher1Draft] = useState('');
  const [teacher2Draft, setTeacher2Draft] = useState('');
  const [savingTeachers, setSavingTeachers] = useState(false);
  const [teachersError, setTeachersError] = useState<string | null>(null);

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

  const isPeSharedTeachers = isPeSharedTeachersCourse(calendar);
  const peTeachers = useMemo(
    () => (isPeSharedTeachers ? resolvePeSharedTeachers(calendar) : undefined),
    [isPeSharedTeachers, calendar]
  );
  const previewPeTeachers = useMemo(
    () =>
      resolvePeSharedTeachers({
        teacher1Name: teacher1Draft,
        teacher2Name: teacher2Draft,
      }),
    [teacher1Draft, teacher2Draft]
  );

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

  const detectedPeSeriesJ = useMemo(() => {
    if (!dateStr || !calendar || !isPeSharedTeachers) return null;
    return findContiguousPeTeacherSeries(
      calendar.id,
      dateStr,
      'johnson',
      entries,
      yearConfig.nonStudentDays,
      peTeachers
    );
  }, [calendar, dateStr, entries, isPeSharedTeachers, yearConfig.nonStudentDays, peTeachers]);

  const detectedPeSeriesS = useMemo(() => {
    if (!dateStr || !calendar || !isPeSharedTeachers) return null;
    return findContiguousPeTeacherSeries(
      calendar.id,
      dateStr,
      'sancen',
      entries,
      yearConfig.nonStudentDays,
      peTeachers
    );
  }, [calendar, dateStr, entries, isPeSharedTeachers, yearConfig.nonStudentDays, peTeachers]);

  const anchorParsedPe = useMemo(
    () => parsePeTeacherTopics(entry?.topic, peTeachers),
    [entry?.topic, peTeachers]
  );

  const anchorResolvedPeStds = useMemo(
    () => resolvePeTeacherStandardIds(entry, peTeachers),
    [entry, peTeachers]
  );

  const isMultiDaySeries = Boolean(detectedSeries && detectedSeries.dates.length > 1);
  const lastInitKeyRef = useRef<string>('');

  useEffect(() => {
    if (!dateStr) {
      lastInitKeyRef.current = '';
      return;
    }
    const seriesDatesKey = detectedSeries?.dates.join(',') ?? '';
    const peJKey = detectedPeSeriesJ?.dates.join(',') ?? '';
    const peSKey = detectedPeSeriesS?.dates.join(',') ?? '';
    const initKey = `${calendar?.id ?? ''}::${dateStr}::${entry?.topic ?? ''}::${entry?.notes ?? ''}::${entry?.dayTag ?? ''}::${entry?.standardIds.join(',') ?? ''}::${entry?.johnsonStandardIds?.join(',') ?? ''}::${entry?.sancenStandardIds?.join(',') ?? ''}::${seriesDatesKey}::${peJKey}::${peSKey}`;
    if (lastInitKeyRef.current === initKey) {
      return;
    }
    lastInitKeyRef.current = initKey;

    const initialTag = entry?.dayTag ?? '';
    const initialTopic = entry?.topic ?? '';
    setTopic(initialTopic);
    setEditTeachersOpen(false);
    setTeachersError(null);
    if (isPeSharedTeachersCourse(calendar)) {
      const resolvedTeachers = resolvePeSharedTeachers(calendar);
      const parsedPe = parsePeTeacherTopics(initialTopic, resolvedTeachers);
      const resolvedPeStds = resolvePeTeacherStandardIds(entry, resolvedTeachers);
      setJohnsonTopic(parsedPe.johnson);
      setSancenTopic(parsedPe.sancen);
      setLegacyOtherTopic(parsedPe.other);
      setJStandardIds(resolvedPeStds.johnsonIds);
      setSStandardIds(resolvedPeStds.sancenIds);
      setLegacySharedStandardIds(resolvedPeStds.unassignedSharedIds);
      setTeacher1Draft(resolvedTeachers.teacher1Name);
      setTeacher2Draft(resolvedTeachers.teacher2Name);
      setJStandardsOpen(false);
      setSStandardsOpen(false);
    } else {
      setJohnsonTopic('');
      setSancenTopic('');
      setLegacyOtherTopic('');
      setJStandardIds([]);
      setSStandardIds([]);
      setLegacySharedStandardIds([]);
      setJStandardsOpen(false);
      setSStandardsOpen(false);
    }
    setNotes(entry?.notes ?? '');
    setDayTag(initialTag);
    setTagLimitWarning(null);
    setSelectedIds(entry?.standardIds ?? []);
    setSearchQuery('');
    setStandardGradeFilter('all');

    const [anchorY, anchorM, anchorD] = dateStr.split('-').map(Number);
    const anchorDow = new Date(anchorY, anchorM - 1, anchorD).getDay();
    const anchorIsWeekend = anchorDow === 0 || anchorDow === 6;
    const anchorIsNonStudent = nonStudentDateSet.has(dateStr);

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
      setApplyRangeOpen(false);
      setRangeStartDate(dateStr);
      setRangeEndDate(dateStr);
      setRangeSelectStep('end');
      setPickerMonthKey(dateStr.slice(0, 7));
      setIncludeWeekendsInRange(anchorIsWeekend);
      setSkipNonStudentDays(!anchorIsNonStudent);
    }

    // Per-teacher PE pickers
    setJCalendarOpen(true);
    if (detectedPeSeriesJ && detectedPeSeriesJ.dates.length > 1) {
      const hasWknd = detectedPeSeriesJ.dates.some((d) => {
        const [y, m, day] = d.split('-').map(Number);
        const dow = new Date(y, m - 1, day).getDay();
        return dow === 0 || dow === 6;
      });
      const hasNs = detectedPeSeriesJ.dates.some((d) => nonStudentDateSet.has(d));
      setJRangeStart(detectedPeSeriesJ.startDate);
      setJRangeEnd(detectedPeSeriesJ.endDate);
      setJSelectStep('end');
      setJMonthKey(detectedPeSeriesJ.startDate.slice(0, 7));
      setJIncludeWeekends(hasWknd);
      setJSkipNonStudent(!hasNs);
    } else {
      setJRangeStart(dateStr);
      setJRangeEnd(dateStr);
      setJSelectStep('end');
      setJMonthKey(dateStr.slice(0, 7));
      setJIncludeWeekends(anchorIsWeekend);
      setJSkipNonStudent(!anchorIsNonStudent);
    }

    setSCalendarOpen(true);
    if (detectedPeSeriesS && detectedPeSeriesS.dates.length > 1) {
      const hasWknd = detectedPeSeriesS.dates.some((d) => {
        const [y, m, day] = d.split('-').map(Number);
        const dow = new Date(y, m - 1, day).getDay();
        return dow === 0 || dow === 6;
      });
      const hasNs = detectedPeSeriesS.dates.some((d) => nonStudentDateSet.has(d));
      setSRangeStart(detectedPeSeriesS.startDate);
      setSRangeEnd(detectedPeSeriesS.endDate);
      setSSelectStep('end');
      setSMonthKey(detectedPeSeriesS.startDate.slice(0, 7));
      setSIncludeWeekends(hasWknd);
      setSSkipNonStudent(!hasNs);
    } else {
      setSRangeStart(dateStr);
      setSRangeEnd(dateStr);
      setSSelectStep('end');
      setSMonthKey(dateStr.slice(0, 7));
      setSIncludeWeekends(anchorIsWeekend);
      setSSkipNonStudent(!anchorIsNonStudent);
    }

    setConfirmDelete(false);
    setPendingConfirmation(null);
    setDecisions({});
    setDecisionNotes({});
  }, [
    calendar,
    dateStr,
    entry,
    detectedSeries,
    detectedPeSeriesJ,
    detectedPeSeriesS,
    nonStudentDateSet,
  ]);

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

  const jRangeDates = useMemo(() => {
    if (!jRangeStart || !jRangeEnd || jRangeEnd < jRangeStart) return [];
    return getDatesInRange(
      jRangeStart,
      jRangeEnd,
      jIncludeWeekends,
      bounds.minDate,
      bounds.maxDate,
      jSkipNonStudent ? nonStudentDateSet : undefined
    );
  }, [
    jRangeStart,
    jRangeEnd,
    jIncludeWeekends,
    bounds.minDate,
    bounds.maxDate,
    jSkipNonStudent,
    nonStudentDateSet,
  ]);

  const sRangeDates = useMemo(() => {
    if (!sRangeStart || !sRangeEnd || sRangeEnd < sRangeStart) return [];
    return getDatesInRange(
      sRangeStart,
      sRangeEnd,
      sIncludeWeekends,
      bounds.minDate,
      bounds.maxDate,
      sSkipNonStudent ? nonStudentDateSet : undefined
    );
  }, [
    sRangeStart,
    sRangeEnd,
    sIncludeWeekends,
    bounds.minDate,
    bounds.maxDate,
    sSkipNonStudent,
    nonStudentDateSet,
  ]);

  const removedSeriesDates = useMemo(() => {
    if (!isMultiDaySeries || !detectedSeries) return [];
    const nextSet = new Set(rangeDates);
    return detectedSeries.dates.filter((d) => !nextSet.has(d));
  }, [isMultiDaySeries, detectedSeries, rangeDates]);

  const existingStandardIdSet = useMemo(
    () => new Set(standards.map((s) => s.id)),
    [standards]
  );

  const activeSelectedIds = useMemo(
    () => selectedIds.filter((id) => existingStandardIdSet.has(id)),
    [selectedIds, existingStandardIdSet]
  );

  const activeJStandardIds = useMemo(
    () => jStandardIds.filter((id) => existingStandardIdSet.has(id)),
    [jStandardIds, existingStandardIdSet]
  );

  const activeSStandardIds = useMemo(
    () => sStandardIds.filter((id) => existingStandardIdSet.has(id)),
    [sStandardIds, existingStandardIdSet]
  );

  const activeLegacySharedStdIds = useMemo(
    () => legacySharedStandardIds.filter((id) => existingStandardIdSet.has(id)),
    [legacySharedStandardIds, existingStandardIdSet]
  );

  const standardById = useMemo(() => {
    const map = new Map<string, StandardDoc>();
    for (const s of standards) {
      map.set(s.id, s);
    }
    return map;
  }, [standards]);

  const selectedDayTags = useMemo(() => parseDayTags(dayTag), [dayTag]);
  const peCombinedTopic = useMemo(
    () => formatPeTeacherTopics(johnsonTopic, sancenTopic, legacyOtherTopic, peTeachers),
    [johnsonTopic, sancenTopic, legacyOtherTopic, peTeachers]
  );
  const anchorHasJ = Boolean(
    anchorParsedPe.johnson.trim() || anchorResolvedPeStds.johnsonIds.length > 0
  );
  const anchorHasS = Boolean(
    anchorParsedPe.sancen.trim() || anchorResolvedPeStds.sancenIds.length > 0
  );
  const hasPeMultiTeacherOrSeriesDeleteOptions =
    isPeSharedTeachers &&
    Boolean(
      (anchorHasJ && detectedPeSeriesJ && detectedPeSeriesJ.dates.length > 1) ||
        (anchorHasS && detectedPeSeriesS && detectedPeSeriesS.dates.length > 1) ||
        (anchorHasJ && anchorHasS)
    );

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

  const togglePeTeacherStandard = (teacher: 'johnson' | 'sancen', id: string) => {
    const otherIds = teacher === 'johnson' ? activeSStandardIds : activeJStandardIds;
    const setter = teacher === 'johnson' ? setJStandardIds : setSStandardIds;
    setter((prev) => {
      const cleaned = prev.filter((item) => existingStandardIdSet.has(item));
      if (cleaned.includes(id)) {
        return cleaned.filter((item) => item !== id);
      }
      const combinedCount = new Set([
        ...cleaned,
        id,
        ...otherIds,
        ...activeLegacySharedStdIds,
      ]).size;
      if (combinedCount > VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX) {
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
      } else if (action.kind === 'batch') {
        await onApplyBatchOps(action.ops, pacingDecisions);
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
        : action.kind === 'batch'
        ? {
            type: 'batch',
            ops: action.ops.map((op) =>
              op.kind === 'delete'
                ? { kind: 'delete', date: op.date }
                : { kind: 'set', date: op.date, standardIds: op.standardIds }
            ),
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

  const handleJohnsonTopicChange = (nextVal: string) => {
    const otherLen = formatPeTeacherTopics('', sancenTopic, legacyOtherTopic, peTeachers).length;
    const prefixLen = (peTeachers?.teacher1Short.length ?? 5) + 2;
    const overhead = prefixLen + (otherLen > 0 ? 3 : 0);
    const maxLen = Math.max(0, VALIDATION_LIMITS.ENTRY_TOPIC_MAX - otherLen - overhead);
    setJohnsonTopic(nextVal.slice(0, maxLen));
  };

  const handleSancenTopicChange = (nextVal: string) => {
    const otherLen = formatPeTeacherTopics(johnsonTopic, '', legacyOtherTopic, peTeachers).length;
    const prefixLen = (peTeachers?.teacher2Short.length ?? 5) + 2;
    const overhead = prefixLen + (otherLen > 0 ? 3 : 0);
    const maxLen = Math.max(0, VALIDATION_LIMITS.ENTRY_TOPIC_MAX - otherLen - overhead);
    setSancenTopic(nextVal.slice(0, maxLen));
  };

  const handleLegacyOtherTopicChange = (nextVal: string) => {
    const teachersLen = formatPeTeacherTopics(johnsonTopic, sancenTopic, '', peTeachers).length;
    const overhead = teachersLen > 0 ? 3 : 0;
    const maxLen = Math.max(0, VALIDATION_LIMITS.ENTRY_TOPIC_MAX - teachersLen - overhead);
    setLegacyOtherTopic(nextVal.slice(0, maxLen));
  };

  const handleCopyToNextTeacher = () => {
    const cleanJ = johnsonTopic.trim();
    if (cleanJ) {
      handleSancenTopicChange(cleanJ);
    }
    if (
      !sancenTopic.trim() &&
      ((sRangeStart === dateStr && sRangeEnd === dateStr) ||
        (!sRangeStart && !sRangeEnd))
    ) {
      setSRangeStart(jRangeStart);
      setSRangeEnd(jRangeEnd);
      setSSelectStep(jRangeEnd || jRangeStart ? 'end' : 'start');
      if (jRangeStart) setSMonthKey(jRangeStart.slice(0, 7));
      setSIncludeWeekends(jIncludeWeekends);
      setSSkipNonStudent(jSkipNonStudent);
    }
    if (activeSStandardIds.length === 0 && activeJStandardIds.length > 0) {
      setSStandardIds([...activeJStandardIds]);
    }
  };

  const handleSavePeShared = async (finalTag: string) => {
    const cleanJ = johnsonTopic.trim();
    const cleanS = sancenTopic.trim();
    const cleanOther = legacyOtherTopic.trim();

    const hasJInput = Boolean(cleanJ || activeJStandardIds.length > 0);
    const hasSInput = Boolean(cleanS || activeSStandardIds.length > 0);

    if (hasJInput && jRangeDates.length === 0) return;
    if (hasSInput && sRangeDates.length === 0) return;

    const existingByDate = new Map<string, EntryDoc>();
    for (const e of entries) {
      if (e.calendarId === calendar.id) {
        existingByDate.set(e.date, e);
      }
    }

    const hadInitialJ = Boolean(
      anchorParsedPe.johnson.trim() || anchorResolvedPeStds.johnsonIds.length > 0
    );
    const hadInitialS = Boolean(
      anchorParsedPe.sancen.trim() || anchorResolvedPeStds.sancenIds.length > 0
    );
    const initialNotes = entry?.notes ?? '';
    const initialDayTag = entry?.dayTag ?? '';

    const jSet = new Set(hasJInput ? jRangeDates : []);
    const sSet = new Set(hasSInput ? sRangeDates : []);

    const removedJDates = new Set(
      hadInitialJ && detectedPeSeriesJ
        ? detectedPeSeriesJ.dates.filter((d) => !jSet.has(d))
        : []
    );
    const removedSDates = new Set(
      hadInitialS && detectedPeSeriesS
        ? detectedPeSeriesS.dates.filter((d) => !sSet.has(d))
        : []
    );

    const affectedDates = new Set<string>([
      ...jSet,
      ...sSet,
      ...removedJDates,
      ...removedSDates,
    ]);

    const hasScheduledTeacherDates = jSet.size > 0 || sSet.size > 0;
    const shouldIncludeAnchor =
      Boolean(cleanOther) ||
      activeLegacySharedStdIds.length > 0 ||
      Boolean(entry) ||
      (!hasScheduledTeacherDates && (Boolean(notes.trim()) || Boolean(finalTag)));
    if (shouldIncludeAnchor) {
      affectedDates.add(dateStr);
    }

    const ops: BatchEntryOperation[] = [];
    for (const d of Array.from(affectedDates).sort()) {
      const existing = existingByDate.get(d);
      const existingParsed = parsePeTeacherTopics(existing?.topic, peTeachers);
      const existingStds = resolvePeTeacherStandardIds(existing, peTeachers);

      const nextJ = jSet.has(d)
        ? cleanJ
        : removedJDates.has(d)
        ? ''
        : existingParsed.johnson;

      const nextS = sSet.has(d)
        ? cleanS
        : removedSDates.has(d)
        ? ''
        : existingParsed.sancen;

      const nextOther = d === dateStr ? cleanOther : existingParsed.other;
      const nextTopic = formatPeTeacherTopics(nextJ, nextS, nextOther, peTeachers).slice(
        0,
        VALIDATION_LIMITS.ENTRY_TOPIC_MAX
      );

      const nextJIds = jSet.has(d)
        ? activeJStandardIds
        : removedJDates.has(d)
        ? []
        : existingStds.johnsonIds;

      const nextSIds = sSet.has(d)
        ? activeSStandardIds
        : removedSDates.has(d)
        ? []
        : existingStds.sancenIds;

      const nextLegacyStdIds =
        d === dateStr ? activeLegacySharedStdIds : existingStds.unassignedSharedIds;

      const nextStandardIds = Array.from(
        new Set([...nextJIds, ...nextSIds, ...nextLegacyStdIds])
      ).slice(0, VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX);

      if (d === dateStr) {
        const vacatedByReschedule =
          hasScheduledTeacherDates &&
          !nextTopic.trim() &&
          nextStandardIds.length === 0 &&
          (hadInitialJ || hadInitialS);
        if (vacatedByReschedule) {
          if (existing) {
            ops.push({ kind: 'delete', date: d });
          }
          continue;
        }
      }

      const isActiveSaveDate = d === dateStr || jSet.has(d) || sSet.has(d);
      let nextNotes = existing?.notes ?? '';
      let nextDayTag = existing?.dayTag ?? '';

      if (d === dateStr) {
        nextNotes = notes;
        nextDayTag = finalTag;
      } else if (isActiveSaveDate) {
        if (!existing) {
          nextNotes = notes;
          nextDayTag = finalTag;
        } else {
          const existingNotes = existing.notes ?? '';
          if (existingNotes === initialNotes) {
            nextNotes = notes;
          } else if (!existingNotes.trim() && notes.trim()) {
            nextNotes = notes;
          } else {
            nextNotes = existingNotes;
          }

          const existingDayTag = existing.dayTag ?? '';
          if (existingDayTag === initialDayTag) {
            nextDayTag = finalTag;
          } else if (!existingDayTag.trim() && finalTag) {
            nextDayTag = finalTag;
          } else {
            nextDayTag = existingDayTag;
          }
        }
      }

      const hasContent = Boolean(
        nextTopic.trim() ||
          nextNotes.trim() ||
          nextDayTag.trim() ||
          nextStandardIds.length > 0
      );

      if (!hasContent) {
        if (existing) {
          ops.push({ kind: 'delete', date: d });
        }
      } else {
        ops.push({
          kind: 'set',
          date: d,
          topic: nextTopic,
          notes: nextNotes,
          dayTag: nextDayTag,
          standardIds: nextStandardIds,
          johnsonStandardIds: nextJIds,
          sancenStandardIds: nextSIds,
        });
      }
    }

    if (ops.length === 0) {
      onClose();
      return;
    }

    await triggerWithDayCheck({
      kind: 'batch',
      ops,
    });
  };

  const handleSave = async () => {
    const finalTag = dayTag.trim().slice(0, VALIDATION_LIMITS.ENTRY_DAY_TAG_MAX);
    if (isPeSharedTeachers) {
      await handleSavePeShared(finalTag);
      return;
    }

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

  const handleDeletePeTeacherSeries = async (
    teacher: 'johnson' | 'sancen',
    datesToClear: string[]
  ) => {
    const existingByDate = new Map<string, EntryDoc>();
    for (const e of entries) {
      if (e.calendarId === calendar.id) existingByDate.set(e.date, e);
    }
    const ops: BatchEntryOperation[] = [];
    for (const d of datesToClear) {
      const existing = existingByDate.get(d);
      if (!existing) continue;
      const parsed = parsePeTeacherTopics(existing.topic, peTeachers);
      const resolved = resolvePeTeacherStandardIds(existing, peTeachers);
      const nextJ = teacher === 'johnson' ? '' : parsed.johnson;
      const nextS = teacher === 'sancen' ? '' : parsed.sancen;
      const nextJIds = teacher === 'johnson' ? [] : resolved.johnsonIds;
      const nextSIds = teacher === 'sancen' ? [] : resolved.sancenIds;
      const nextStandardIds = Array.from(
        new Set([...nextJIds, ...nextSIds, ...resolved.unassignedSharedIds])
      ).slice(0, VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX);
      const nextTopic = formatPeTeacherTopics(nextJ, nextS, parsed.other, peTeachers).slice(
        0,
        VALIDATION_LIMITS.ENTRY_TOPIC_MAX
      );
      if (
        !nextTopic.trim() &&
        !existing.notes.trim() &&
        !(existing.dayTag || '').trim() &&
        nextStandardIds.length === 0
      ) {
        ops.push({ kind: 'delete', date: d });
      } else {
        ops.push({
          kind: 'set',
          date: d,
          topic: nextTopic,
          notes: existing.notes,
          dayTag: existing.dayTag || '',
          standardIds: nextStandardIds,
          johnsonStandardIds: nextJIds,
          sancenStandardIds: nextSIds,
        });
      }
    }
    if (ops.length === 0) return;
    await triggerWithDayCheck({
      kind: 'batch',
      ops,
    });
  };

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
    { mode: 'cfa', label: 'CFA', title: 'Common Formative Assessment' },
    { mode: 'pm', label: 'PM', title: 'Progress Monitoring' },
    { mode: 'bm', label: 'BM', title: 'Benchmark Assessment' },
    { mode: 'ca', label: 'CA', title: 'Common Assessment' },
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
                const label = FIXED_DAY_TYPE_LABELS[btn.mode];
                const active = selectedDayTags.some(
                  (t) => t.toUpperCase() === label.toUpperCase()
                );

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
                    setTagLimitWarning(null);
                  }}
                  className="text-[11px] font-semibold text-slate-500 hover:text-red-700 cursor-pointer shrink-0"
                >
                  Clear all
                </button>
              </div>
            )}

            {tagLimitWarning && (
              <p className="text-xs font-medium text-amber-700">{tagLimitWarning}</p>
            )}
          </div>

          {/* Topic & Notes */}
          <div className="space-y-4">
            {isPeSharedTeachers ? (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs font-semibold text-slate-700">
                    Lesson / Pacing Topic
                  </span>
                  <div className="flex items-center gap-3">
                    {onUpdateCalendarTeachers && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditTeachersOpen((prev) => {
                            const next = !prev;
                            if (next && peTeachers) {
                              setTeacher1Draft(peTeachers.teacher1Name);
                              setTeacher2Draft(peTeachers.teacher2Name);
                              setTeachersError(null);
                            }
                            return next;
                          });
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600 hover:text-indigo-800 cursor-pointer"
                      >
                        <Users className="w-3 h-3" />
                        {editTeachersOpen ? 'Close teacher names' : 'Edit teacher names'}
                      </button>
                    )}
                    <span
                      className={`text-[11px] tabular-nums ${
                        peCombinedTopic.length > VALIDATION_LIMITS.ENTRY_TOPIC_MAX
                          ? 'text-amber-700 font-semibold'
                          : 'text-slate-400'
                      }`}
                    >
                      {peCombinedTopic.length}/{VALIDATION_LIMITS.ENTRY_TOPIC_MAX} total
                      {peCombinedTopic.length > VALIDATION_LIMITS.ENTRY_TOPIC_MAX
                        ? ' (trimmed on save)'
                        : ''}
                    </span>
                  </div>
                </div>
                <p className="text-[11px] text-slate-500">
                  Enter each teacher&apos;s activity, dates, and tagged standards inside their card.
                </p>

                {editTeachersOpen && onUpdateCalendarTeachers && (
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-800">
                        Configure PE Combo Teachers ({yearConfig.label})
                      </span>
                      <button
                        type="button"
                        disabled={savingTeachers}
                        onClick={() => setEditTeachersOpen(false)}
                        aria-label="Close teacher names editor"
                        className="p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label
                            htmlFor="drawer-pe-teacher-1"
                            className="text-[11px] font-semibold text-slate-700"
                          >
                            Teacher 1 Name
                          </label>
                          <span className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-900 border border-sky-200 text-[10px] font-bold">
                            {previewPeTeachers.teacher1Short}
                          </span>
                        </div>
                        <input
                          id="drawer-pe-teacher-1"
                          type="text"
                          maxLength={VALIDATION_LIMITS.CALENDAR_TEACHER_NAME_MAX}
                          value={teacher1Draft}
                          onChange={(e) => {
                            setTeacher1Draft(e.target.value);
                            if (teachersError) setTeachersError(null);
                          }}
                          placeholder={`e.g., ${DEFAULT_PE_TEACHER_1}`}
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-sky-600"
                        />
                      </div>
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label
                            htmlFor="drawer-pe-teacher-2"
                            className="text-[11px] font-semibold text-slate-700"
                          >
                            Teacher 2 Name
                          </label>
                          <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 border border-emerald-200 text-[10px] font-bold">
                            {previewPeTeachers.teacher2Short}
                          </span>
                        </div>
                        <input
                          id="drawer-pe-teacher-2"
                          type="text"
                          maxLength={VALIDATION_LIMITS.CALENDAR_TEACHER_NAME_MAX}
                          value={teacher2Draft}
                          onChange={(e) => {
                            setTeacher2Draft(e.target.value);
                            if (teachersError) setTeachersError(null);
                          }}
                          placeholder={`e.g., ${DEFAULT_PE_TEACHER_2}`}
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-600"
                        />
                      </div>
                    </div>
                    {teachersError && (
                      <p className="text-[11px] font-medium text-red-700">{teachersError}</p>
                    )}
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        disabled={savingTeachers}
                        onClick={() => setEditTeachersOpen(false)}
                        className="px-2.5 py-1 text-[11px] font-semibold text-slate-600 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={
                          savingTeachers ||
                          !teacher1Draft.replace(/:/g, '').trim() ||
                          !teacher2Draft.replace(/:/g, '').trim()
                        }
                        onClick={async () => {
                          const clean1 = teacher1Draft.replace(/:/g, '').trim().replace(/\s+/g, ' ');
                          const clean2 = teacher2Draft.replace(/:/g, '').trim().replace(/\s+/g, ' ');
                          if (!clean1 || !clean2) {
                            setTeachersError('Please enter a name for both teachers.');
                            return;
                          }
                          if (clean1.toLowerCase() === clean2.toLowerCase()) {
                            setTeachersError('Please enter two different teacher names.');
                            return;
                          }
                          setSavingTeachers(true);
                          setTeachersError(null);
                          try {
                            await onUpdateCalendarTeachers({
                              teacher1Name: clean1,
                              teacher2Name: clean2,
                            });
                            setEditTeachersOpen(false);
                          } catch (err) {
                            setTeachersError(
                              err instanceof Error
                                ? err.message
                                : 'Unable to save teacher names.'
                            );
                          } finally {
                            setSavingTeachers(false);
                          }
                        }}
                        className="px-3 py-1 text-[11px] font-semibold text-white bg-indigo-600 rounded-md hover:bg-indigo-700 cursor-pointer disabled:opacity-50"
                      >
                        {savingTeachers ? 'Saving...' : 'Save Names'}
                      </button>
                    </div>
                  </div>
                )}

                {activeLegacySharedStdIds.length > 0 && (
                  <div className="p-2.5 rounded-lg bg-amber-50/70 border border-amber-200 space-y-2">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-[11px] font-semibold text-amber-900">
                        Existing Shared Standards ({activeLegacySharedStdIds.length})
                      </span>
                      <div className="flex items-center gap-2 text-[11px] font-semibold">
                        <button
                          type="button"
                          onClick={() => {
                            const combined = new Set([
                              ...activeJStandardIds,
                              ...activeSStandardIds,
                            ]);
                            const moved: string[] = [];
                            const remaining: string[] = [];
                            for (const id of activeLegacySharedStdIds) {
                              if (
                                combined.has(id) ||
                                combined.size < VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX
                              ) {
                                moved.push(id);
                                combined.add(id);
                              } else {
                                remaining.push(id);
                              }
                            }
                            setLegacySharedStandardIds(remaining);
                            setJStandardIds((prev) =>
                              Array.from(new Set([...prev, ...moved]))
                            );
                          }}
                          className="text-sky-700 hover:underline cursor-pointer"
                        >
                          Move to {peTeachers?.teacher1Short || 'Teacher 1'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const combined = new Set([
                              ...activeJStandardIds,
                              ...activeSStandardIds,
                            ]);
                            const moved: string[] = [];
                            const remaining: string[] = [];
                            for (const id of activeLegacySharedStdIds) {
                              if (
                                combined.has(id) ||
                                combined.size < VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX
                              ) {
                                moved.push(id);
                                combined.add(id);
                              } else {
                                remaining.push(id);
                              }
                            }
                            setLegacySharedStandardIds(remaining);
                            setSStandardIds((prev) =>
                              Array.from(new Set([...prev, ...moved]))
                            );
                          }}
                          className="text-emerald-700 hover:underline cursor-pointer"
                        >
                          Move to {peTeachers?.teacher2Short || 'Teacher 2'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setLegacySharedStandardIds([])}
                          className="text-slate-500 hover:text-red-700 cursor-pointer"
                        >
                          Clear
                        </button>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {activeLegacySharedStdIds.map((id) => {
                        const std = standardById.get(id);
                        if (!std) return null;
                        return (
                          <StandardCodePill
                            key={id}
                            code={std.code}
                            type={std.type}
                            title={`${std.code}: ${std.description}`}
                          />
                        );
                      })}
                    </div>
                  </div>
                )}

                {legacyOtherTopic.trim() && (
                  <div className="p-2.5 rounded-lg bg-amber-50/70 border border-amber-200 space-y-1.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <label
                        htmlFor="day-topic-legacy"
                        className="text-[11px] font-semibold text-amber-900"
                      >
                        Existing Shared / Untagged Text
                      </label>
                      <div className="flex items-center gap-2 text-[11px] font-semibold">
                        <button
                          type="button"
                          onClick={() => {
                            const txt = legacyOtherTopic.trim();
                            setLegacyOtherTopic('');
                            const otherLen = formatPeTeacherTopics('', sancenTopic, '', peTeachers).length;
                            const prefixLen = (peTeachers?.teacher1Short.length ?? 5) + 2;
                            const overhead = prefixLen + (otherLen > 0 ? 3 : 0);
                            const maxLen = Math.max(0, VALIDATION_LIMITS.ENTRY_TOPIC_MAX - otherLen - overhead);
                            const existing = johnsonTopic.trim();
                            const merged = existing ? `${existing} / ${txt}` : txt;
                            setJohnsonTopic(merged.slice(0, maxLen));
                          }}
                          className="text-sky-700 hover:underline cursor-pointer"
                        >
                          Move to {peTeachers?.teacher1Short || 'Teacher 1'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const txt = legacyOtherTopic.trim();
                            setLegacyOtherTopic('');
                            const otherLen = formatPeTeacherTopics(johnsonTopic, '', '', peTeachers).length;
                            const prefixLen = (peTeachers?.teacher2Short.length ?? 5) + 2;
                            const overhead = prefixLen + (otherLen > 0 ? 3 : 0);
                            const maxLen = Math.max(0, VALIDATION_LIMITS.ENTRY_TOPIC_MAX - otherLen - overhead);
                            const existing = sancenTopic.trim();
                            const merged = existing ? `${existing} / ${txt}` : txt;
                            setSancenTopic(merged.slice(0, maxLen));
                          }}
                          className="text-emerald-700 hover:underline cursor-pointer"
                        >
                          Move to {peTeachers?.teacher2Short || 'Teacher 2'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setLegacyOtherTopic('')}
                          className="text-slate-500 hover:text-red-700 cursor-pointer"
                        >
                          Clear
                        </button>
                      </div>
                    </div>
                    <input
                      id="day-topic-legacy"
                      type="text"
                      value={legacyOtherTopic}
                      onChange={(e) => handleLegacyOtherTopicChange(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs text-slate-900 bg-white border border-amber-300 rounded-md focus:outline-none focus:border-amber-600"
                    />
                  </div>
                )}

                <div className="space-y-3">
                  {/* Teacher 1 */}
                  <div className="p-3.5 rounded-xl border border-sky-200/90 bg-sky-50/40 space-y-3">
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <label
                          htmlFor="day-topic-johnson"
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800"
                        >
                          <span className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-900 border border-sky-200 text-[10px] font-bold">
                            {peTeachers?.teacher1Short || 'Teacher 1'}
                          </span>
                          {peTeachers?.teacher1Name || DEFAULT_PE_TEACHER_1}
                        </label>
                        {((johnsonTopic.trim() && sancenTopic.trim() !== johnsonTopic.trim()) ||
                          (activeJStandardIds.length > 0 && activeSStandardIds.length === 0)) && (
                          <button
                            type="button"
                            onClick={handleCopyToNextTeacher}
                            className="text-[11px] font-semibold text-indigo-600 hover:text-indigo-800 cursor-pointer"
                          >
                            Copy to Next Teacher
                          </button>
                        )}
                      </div>
                      <input
                        id="day-topic-johnson"
                        type="text"
                        value={johnsonTopic}
                        onChange={(e) => handleJohnsonTopicChange(e.target.value)}
                        placeholder="e.g., Fitnessgram / Basketball Unit"
                        className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-sky-600"
                      />
                    </div>

                    <div className="pt-2 border-t border-sky-200/70 space-y-2.5">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-sky-950">
                          <CalendarRange className="w-3.5 h-3.5 text-sky-700" />
                          <span>
                            {jRangeStart && jRangeEnd && jRangeDates.length > 1
                              ? `${formatShortDate(jRangeStart)} – ${formatShortDate(jRangeEnd)} (${jRangeDates.length} days)`
                              : jRangeStart && jRangeEnd && jRangeDates.length === 0
                              ? `${formatShortDate(jRangeStart)} – ${formatShortDate(jRangeEnd)} (0 instructional days)`
                              : jRangeStart && !jRangeEnd
                              ? `From ${formatShortDate(jRangeStart)} — select end date`
                              : jRangeStart
                              ? `${formatShortDate(jRangeStart)} (1 day)`
                              : 'Select start date'}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setJCalendarOpen((prev) => !prev)}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-700 hover:text-sky-900 cursor-pointer"
                        >
                          {jCalendarOpen ? (
                            <>
                              Hide calendar
                              <ChevronUp className="w-3.5 h-3.5" />
                            </>
                          ) : (
                            <>
                              Pick dates
                              <ChevronDown className="w-3.5 h-3.5" />
                            </>
                          )}
                        </button>
                      </div>

                      {jCalendarOpen && (
                        <RangeDateCalendarPicker
                          yearConfig={yearConfig}
                          startDate={jRangeStart}
                          endDate={jRangeEnd}
                          selectStep={jSelectStep}
                          pickerMonthKey={jMonthKey}
                          skipNonStudentDays={jSkipNonStudent}
                          includeWeekendsInRange={jIncludeWeekends}
                          isExistingSeries={Boolean(
                            detectedPeSeriesJ && detectedPeSeriesJ.dates.length > 1
                          )}
                          accent="sky"
                          onChangeStartDate={setJRangeStart}
                          onChangeEndDate={setJRangeEnd}
                          onChangeSelectStep={setJSelectStep}
                          onChangePickerMonthKey={setJMonthKey}
                          onChangeSkipNonStudentDays={setJSkipNonStudent}
                          onChangeIncludeWeekends={setJIncludeWeekends}
                          rangeDatesCount={jRangeDates.length}
                        />
                      )}
                    </div>

                    <StandardsPickerList
                      key={`${dateStr}-johnson`}
                      standards={calendarStandards}
                      availableGrades={availableStandardGrades}
                      selectedIds={activeJStandardIds}
                      otherSelectedIds={[...activeSStandardIds, ...activeLegacySharedStdIds]}
                      onToggleStandard={(id) => togglePeTeacherStandard('johnson', id)}
                      accent="sky"
                      open={jStandardsOpen}
                      onToggleOpen={() => setJStandardsOpen((prev) => !prev)}
                    />
                  </div>

                  {/* Teacher 2 */}
                  <div className="p-3.5 rounded-xl border border-emerald-200/90 bg-emerald-50/40 space-y-3">
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <label
                          htmlFor="day-topic-sancen"
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800"
                        >
                          <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 border border-emerald-200 text-[10px] font-bold">
                            {peTeachers?.teacher2Short || 'Teacher 2'}
                          </span>
                          {peTeachers?.teacher2Name || DEFAULT_PE_TEACHER_2}
                        </label>
                      </div>
                      <input
                        id="day-topic-sancen"
                        type="text"
                        value={sancenTopic}
                        onChange={(e) => handleSancenTopicChange(e.target.value)}
                        placeholder="e.g., Track & Field / Volleyball"
                        className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-600"
                      />
                    </div>

                    <div className="pt-2 border-t border-emerald-200/70 space-y-2.5">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-950">
                          <CalendarRange className="w-3.5 h-3.5 text-emerald-700" />
                          <span>
                            {sRangeStart && sRangeEnd && sRangeDates.length > 1
                              ? `${formatShortDate(sRangeStart)} – ${formatShortDate(sRangeEnd)} (${sRangeDates.length} days)`
                              : sRangeStart && sRangeEnd && sRangeDates.length === 0
                              ? `${formatShortDate(sRangeStart)} – ${formatShortDate(sRangeEnd)} (0 instructional days)`
                              : sRangeStart && !sRangeEnd
                              ? `From ${formatShortDate(sRangeStart)} — select end date`
                              : sRangeStart
                              ? `${formatShortDate(sRangeStart)} (1 day)`
                              : 'Select start date'}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSCalendarOpen((prev) => !prev)}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 hover:text-emerald-900 cursor-pointer"
                        >
                          {sCalendarOpen ? (
                            <>
                              Hide calendar
                              <ChevronUp className="w-3.5 h-3.5" />
                            </>
                          ) : (
                            <>
                              Pick dates
                              <ChevronDown className="w-3.5 h-3.5" />
                            </>
                          )}
                        </button>
                      </div>

                      {sCalendarOpen && (
                        <RangeDateCalendarPicker
                          yearConfig={yearConfig}
                          startDate={sRangeStart}
                          endDate={sRangeEnd}
                          selectStep={sSelectStep}
                          pickerMonthKey={sMonthKey}
                          skipNonStudentDays={sSkipNonStudent}
                          includeWeekendsInRange={sIncludeWeekends}
                          isExistingSeries={Boolean(
                            detectedPeSeriesS && detectedPeSeriesS.dates.length > 1
                          )}
                          accent="emerald"
                          onChangeStartDate={setSRangeStart}
                          onChangeEndDate={setSRangeEnd}
                          onChangeSelectStep={setSSelectStep}
                          onChangePickerMonthKey={setSMonthKey}
                          onChangeSkipNonStudentDays={setSSkipNonStudent}
                          onChangeIncludeWeekends={setSIncludeWeekends}
                          rangeDatesCount={sRangeDates.length}
                        />
                      )}
                    </div>

                    <StandardsPickerList
                      key={`${dateStr}-sancen`}
                      standards={calendarStandards}
                      availableGrades={availableStandardGrades}
                      selectedIds={activeSStandardIds}
                      otherSelectedIds={[...activeJStandardIds, ...activeLegacySharedStdIds]}
                      onToggleStandard={(id) => togglePeTeacherStandard('sancen', id)}
                      accent="emerald"
                      open={sStandardsOpen}
                      onToggleOpen={() => setSStandardsOpen((prev) => !prev)}
                    />
                  </div>
                </div>
              </div>
            ) : (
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
                  placeholder="e.g., BM1, Unit 3.2: Solving Multi-Step Ratio Problems"
                  className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                />
              </div>
            )}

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

          {/* Multi-Day Range Copy & Visual Calendar Picker (standard single-calendar courses) */}
          {!isPeSharedTeachers && (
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
                  <RangeDateCalendarPicker
                    yearConfig={yearConfig}
                    startDate={rangeStartDate}
                    endDate={rangeEndDate}
                    selectStep={rangeSelectStep}
                    pickerMonthKey={pickerMonthKey}
                    skipNonStudentDays={skipNonStudentDays}
                    includeWeekendsInRange={includeWeekendsInRange}
                    isExistingSeries={isMultiDaySeries}
                    accent="slate"
                    onChangeStartDate={setRangeStartDate}
                    onChangeEndDate={setRangeEndDate}
                    onChangeSelectStep={setRangeSelectStep}
                    onChangePickerMonthKey={setPickerMonthKey}
                    onChangeSkipNonStudentDays={setSkipNonStudentDays}
                    onChangeIncludeWeekends={setIncludeWeekendsInRange}
                    rangeDatesCount={rangeDates.length}
                  />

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
          )}

          {/* Standards Multi-Select (standard single-teacher courses; PE combo uses per-teacher windows above) */}
          {!isPeSharedTeachers && (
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
          )}
        </div>

        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 space-y-3">
          {entry && (
            <div className="text-xs text-slate-500">
              Last updated by <span className="font-medium text-slate-700">{entry.updatedBy}</span>
              {formattedUpdatedAt ? ` on ${formattedUpdatedAt}` : ''}
            </div>
          )}

          {entry &&
          confirmDelete &&
          (isMultiDaySeries || hasPeMultiTeacherOrSeriesDeleteOptions) ? (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 space-y-2.5">
              <div className="text-xs font-semibold text-red-900">
                {isMultiDaySeries && detectedSeries
                  ? `This day is part of a ${detectedSeries.dates.length}-day series (${formatShortDate(detectedSeries.startDate)} – ${formatShortDate(detectedSeries.endDate)}). Choose what to remove:`
                  : 'Both teachers or multi-day events appear here. Choose what to remove:'}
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
                {isPeSharedTeachers &&
                  anchorHasJ &&
                  detectedPeSeriesJ && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() =>
                        handleDeletePeTeacherSeries('johnson', detectedPeSeriesJ.dates)
                      }
                      className="px-3 py-1.5 text-xs font-semibold text-red-700 bg-white border border-red-300 rounded-lg hover:bg-red-100 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      Remove {peTeachers?.teacher1Short || 'Teacher 1'} ({detectedPeSeriesJ.dates.length}d)
                    </button>
                  )}
                {isPeSharedTeachers &&
                  anchorHasS &&
                  detectedPeSeriesS && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() =>
                        handleDeletePeTeacherSeries('sancen', detectedPeSeriesS.dates)
                      }
                      className="px-3 py-1.5 text-xs font-semibold text-red-700 bg-white border border-red-300 rounded-lg hover:bg-red-100 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      Remove {peTeachers?.teacher2Short || 'Teacher 2'} ({detectedPeSeriesS.dates.length}d)
                    </button>
                  )}
                {isMultiDaySeries && detectedSeries && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleDeleteWholeSeries}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-red-600 rounded-lg hover:bg-red-700 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    Remove entire {detectedSeries.dates.length}-day series
                  </button>
                )}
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
                      {isMultiDaySeries || hasPeMultiTeacherOrSeriesDeleteOptions
                        ? 'Remove day / series'
                        : 'Clear day'}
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
                  disabled={
                    saving ||
                    (isPeSharedTeachers
                      ? ((Boolean(johnsonTopic.trim()) || activeJStandardIds.length > 0) &&
                          jRangeDates.length === 0) ||
                        ((Boolean(sancenTopic.trim()) || activeSStandardIds.length > 0) &&
                          sRangeDates.length === 0)
                      : applyRangeOpen && rangeDates.length === 0)
                  }
                  onClick={handleSave}
                  className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {saving
                    ? 'Saving...'
                    : isPeSharedTeachers
                    ? ((Boolean(johnsonTopic.trim()) || activeJStandardIds.length > 0) &&
                        !jRangeStart) ||
                      ((Boolean(sancenTopic.trim()) || activeSStandardIds.length > 0) &&
                        !sRangeStart)
                      ? 'Select start date'
                      : ((Boolean(johnsonTopic.trim()) || activeJStandardIds.length > 0) &&
                          !jRangeEnd) ||
                        ((Boolean(sancenTopic.trim()) || activeSStandardIds.length > 0) &&
                          !sRangeEnd)
                      ? 'Select end date'
                      : ((Boolean(johnsonTopic.trim()) || activeJStandardIds.length > 0) &&
                          jRangeDates.length === 0) ||
                        ((Boolean(sancenTopic.trim()) || activeSStandardIds.length > 0) &&
                          sRangeDates.length === 0)
                      ? 'No instructional days'
                      : (() => {
                          const hasJ =
                            Boolean(johnsonTopic.trim()) || activeJStandardIds.length > 0;
                          const hasS =
                            Boolean(sancenTopic.trim()) || activeSStandardIds.length > 0;
                          const allDays = new Set<string>([
                            ...(hasJ ? jRangeDates : []),
                            ...(hasS ? sRangeDates : []),
                          ]);
                          if (allDays.size > 1) {
                            return `Save (${allDays.size} days)`;
                          }
                          return 'Save entry';
                        })()
                    : applyRangeOpen
                    ? !rangeStartDate
                      ? 'Select start date'
                      : !rangeEndDate
                      ? 'Select end date'
                      : rangeDates.length === 0
                      ? 'No instructional days'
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

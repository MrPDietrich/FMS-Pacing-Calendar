import {
  AlertCircle,
  AlertTriangle,
  ArrowRightLeft,
  CalendarRange,
  Check,
  ExternalLink,
  FlaskConical,
  Link2,
  Lock,
  Plus,
  Search,
  Trash2,
  Unlock,
  Users,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  EntryLabSelection,
  MoveCalendarEntryDayPayload,
} from '../services/pacingService';
import {
  VALIDATION_LIMITS,
  type CalendarDoc,
  type CourseTeacherDoc,
  type EntryDoc,
  type LabEquipmentDoc,
  type LabRoomId,
  type LessonLink,
  type NgssFilter,
  type SchoolYearConfigDoc,
  type StandardDoc,
  type StandardType,
  type TeacherEntryDoc,
} from '../types/pacing';
import {
  entryHasAnyContent,
  findContiguousEntrySeries,
  findLabBookingConflicts,
  formatLongDate,
  formatShortDate,
  getAllowedDayTagOptionsForCalendar,
  getAllowedLabRoomsForCalendar,
  getDatesInRange,
  getSchoolYearDateBounds,
  hasLabDayTag,
  hasLockableAssessmentTag,
  isCourseUsingTeacherSubCalendars,
  isValidHttpUrl,
  LAB_ROOM_LABELS,
  matchesNgssFilter,
  resolveEntryLabRoom,
  sanitizeLessonLinks,
  TEACHER_COLOR_THEMES,
  teacherEntryToEntryDoc,
  type LabBookingConflict,
} from '../utils/calendarUtils';
import { CourseComboBadge } from './CourseComboBadge';
import { DayTagBadge, formatDayTags, parseDayTags } from './DayTagBadge';
import { LabEquipmentManagerModal } from './LabEquipmentManagerModal';
import { RangeDateCalendarPicker } from './RangeDateCalendarPicker';
import { StandardCodePill } from './StandardBadge';

interface DayEditorDrawerProps {
  dateStr: string | null;
  calendar: CalendarDoc | undefined;
  calendars?: CalendarDoc[];
  yearConfig: SchoolYearConfigDoc;
  entry: EntryDoc | undefined;
  entries: EntryDoc[];
  courseTeachers?: CourseTeacherDoc[];
  teacherEntries?: TeacherEntryDoc[];
  initialTargetTeacherId?: string | 'shared';
  standards: StandardDoc[];
  labEquipment?: LabEquipmentDoc[];
  canEditLabEquipment?: boolean;
  ngssFilter: NgssFilter;
  onClose: () => void;
  onCreateLabEquipment?: (data: {
    labRoom: LabRoomId;
    name: string;
    quantity?: number | null;
    notes?: string;
  }) => Promise<string>;
  onUpdateLabEquipment?: (
    itemId: string,
    data: {
      labRoom: LabRoomId;
      name: string;
      quantity?: number | null;
      notes?: string;
    }
  ) => Promise<void>;
  onDeleteLabEquipment?: (itemId: string) => Promise<void>;
  onSeedStarterLabEquipment?: (labRoom: LabRoomId) => Promise<number>;
  onSaveSingleDay: (
    date: string,
    topic: string,
    notes: string,
    dayTag: string,
    standardIds: string[],
    lab?: EntryLabSelection,
    dateLocked?: boolean,
    links?: LessonLink[]
  ) => Promise<void>;
  onApplyRange: (
    dates: string[],
    topic: string,
    notes: string,
    dayTag: string,
    standardIds: string[],
    clearDates?: string[],
    lab?: EntryLabSelection,
    dateLocked?: boolean,
    links?: LessonLink[]
  ) => Promise<void>;
  onDeleteDay: (date: string) => Promise<void>;
  onDeleteSeries: (dates: string[]) => Promise<void>;
  onSaveTeacherSingleDay?: (
    teacherId: string,
    date: string,
    topic: string,
    notes: string,
    dayTag: string,
    standardIds: string[],
    lab?: EntryLabSelection,
    dateLocked?: boolean,
    links?: LessonLink[]
  ) => Promise<void>;
  onApplyTeacherRange?: (
    teacherId: string,
    dates: string[],
    topic: string,
    notes: string,
    dayTag: string,
    standardIds: string[],
    clearDates?: string[],
    lab?: EntryLabSelection,
    dateLocked?: boolean,
    links?: LessonLink[]
  ) => Promise<void>;
  onDeleteTeacherDay?: (teacherId: string, date: string) => Promise<void>;
  onDeleteTeacherSeries?: (teacherId: string, dates: string[]) => Promise<void>;
  onMoveEntryLayer?: (params: {
    source: 'shared' | string;
    destination: 'shared' | string;
    days: MoveCalendarEntryDayPayload[];
  }) => Promise<void>;
}

interface PendingSwitchOffer {
  fromMode: 'shared' | string;
  fromLabel: string;
  toMode: 'shared' | string;
  toLabel: string;
  topicSummary: string;
  seriesDates: string[];
}

interface PendingMovePlan {
  source: 'shared' | string;
  sourceLabel: string;
  destination: 'shared' | string;
  destinationLabel: string;
  allDates: string[];
  anchorDate: string;
  usesFormDraft: boolean;
  hasMultiDaySeries: boolean;
  conflictAllDates: string[];
  conflictSingleDates: string[];
  topicSummary: string;
}

const GROUP_META: { type: StandardType; heading: string }[] = [
  { type: 'essential', heading: 'Essential Standards' },
  { type: 'supporting', heading: 'Supporting Standards' },
  { type: 'prerequisite', heading: 'Prerequisite (Previous Grade)' },
  { type: 'unassigned', heading: 'Unassigned Standards' },
];

export function DayEditorDrawer({
  dateStr,
  calendar,
  calendars = [],
  yearConfig,
  entry,
  entries,
  courseTeachers = [],
  teacherEntries = [],
  initialTargetTeacherId,
  standards,
  labEquipment = [],
  canEditLabEquipment = false,
  ngssFilter,
  onClose,
  onCreateLabEquipment,
  onUpdateLabEquipment,
  onDeleteLabEquipment,
  onSeedStarterLabEquipment,
  onSaveSingleDay,
  onApplyRange,
  onDeleteDay,
  onDeleteSeries,
  onSaveTeacherSingleDay,
  onApplyTeacherRange,
  onDeleteTeacherDay,
  onDeleteTeacherSeries,
  onMoveEntryLayer,
}: DayEditorDrawerProps) {
  const [topic, setTopic] = useState('');
  const [notes, setNotes] = useState('');
  const [dayTag, setDayTag] = useState('');
  const [tagLimitWarning, setTagLimitWarning] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [standardGradeFilter, setStandardGradeFilter] = useState('all');
  const [showUnassigned, setShowUnassigned] = useState(false);

  // Lesson Links state (Slides / Lab Sheet / Videos / Resources)
  const [links, setLinks] = useState<LessonLink[]>([]);
  const [newLinkLabel, setNewLinkLabel] = useState('');
  const [newLinkUrl, setNewLinkUrl] = useState('');
  const [linkError, setLinkError] = useState<string | null>(null);

  // Multi-day range state
  const [applyRangeOpen, setApplyRangeOpen] = useState(false);
  const [rangeStartDate, setRangeStartDate] = useState('');
  const [rangeEndDate, setRangeEndDate] = useState('');
  const [rangeSelectStep, setRangeSelectStep] = useState<'start' | 'end'>('end');
  const [pickerMonthKey, setPickerMonthKey] = useState('');
  const [includeWeekendsInRange, setIncludeWeekendsInRange] = useState(false);
  const [skipNonStudentDays, setSkipNonStudentDays] = useState(true);

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Shared Science Lab Equipment state
  const [labRoom, setLabRoom] = useState<LabRoomId>('7-8-lab');
  const [labEquipmentIds, setLabEquipmentIds] = useState<string[]>([]);
  const [quickAddLabName, setQuickAddLabName] = useState('');
  const [quickAddLabQty, setQuickAddLabQty] = useState('');
  const [addingQuickLabItem, setAddingQuickLabItem] = useState(false);
  const [quickLabError, setQuickLabError] = useState<string | null>(null);
  const [labManagerOpen, setLabManagerOpen] = useState(false);
  const [dateLocked, setDateLocked] = useState(false);

  const calCourseTeachers = useMemo(() => {
    if (!calendar) return [];
    return courseTeachers
      .filter((t) => t.calendarId === calendar.id)
      .sort((a, b) => a.order - b.order || a.displayName.localeCompare(b.displayName));
  }, [courseTeachers, calendar]);

  const usesSubCalendars = Boolean(
    calendar &&
      isCourseUsingTeacherSubCalendars(calendar, calCourseTeachers) &&
      calCourseTeachers.length > 0
  );

  const [targetMode, setTargetMode] = useState<'shared' | string>('shared');
  const [moveTargetTeacherId, setMoveTargetTeacherId] = useState<string>('');
  const [pendingSwitchOffer, setPendingSwitchOffer] =
    useState<PendingSwitchOffer | null>(null);
  const [pendingMovePlan, setPendingMovePlan] =
    useState<PendingMovePlan | null>(null);
  const [moveSuccessNotice, setMoveSuccessNotice] = useState<string | null>(null);
  const lastTargetOpenKeyRef = useRef<string>('');

  useEffect(() => {
    if (!dateStr || !calendar) {
      lastTargetOpenKeyRef.current = '';
      setPendingSwitchOffer(null);
      setPendingMovePlan(null);
      setMoveSuccessNotice(null);
      setMoveTargetTeacherId('');
      return;
    }
    const openKey = `${calendar.id}::${dateStr}::${initialTargetTeacherId ?? ''}`;
    if (lastTargetOpenKeyRef.current === openKey) return;
    lastTargetOpenKeyRef.current = openKey;

    setPendingSwitchOffer(null);
    setPendingMovePlan(null);
    setMoveSuccessNotice(null);
    setMoveTargetTeacherId('');

    if (!usesSubCalendars) {
      setTargetMode('shared');
      return;
    }
    if (initialTargetTeacherId === 'shared') {
      setTargetMode('shared');
      return;
    }
    if (
      initialTargetTeacherId &&
      calCourseTeachers.some((t) => t.id === initialTargetTeacherId)
    ) {
      setTargetMode(initialTargetTeacherId);
      return;
    }
    setTargetMode('shared');
  }, [
    dateStr,
    calendar,
    initialTargetTeacherId,
    usesSubCalendars,
    calCourseTeachers,
  ]);

  const resolvedTargetMode = useMemo(() => {
    if (!usesSubCalendars) return 'shared' as const;
    if (targetMode === 'shared') return 'shared' as const;
    if (calCourseTeachers.some((t) => t.id === targetMode)) return targetMode;
    return 'shared' as const;
  }, [usesSubCalendars, targetMode, calCourseTeachers]);

  const availableDestinationTeachers = useMemo(
    () => calCourseTeachers.filter((ct) => ct.id !== resolvedTargetMode),
    [calCourseTeachers, resolvedTargetMode]
  );

  const effectiveMoveTeacherId = useMemo(() => {
    if (availableDestinationTeachers.some((ct) => ct.id === moveTargetTeacherId)) {
      return moveTargetTeacherId;
    }
    return availableDestinationTeachers[0]?.id ?? '';
  }, [availableDestinationTeachers, moveTargetTeacherId]);

  const isEditingPersonalTeacher = Boolean(
    usesSubCalendars && resolvedTargetMode !== 'shared'
  );
  const activeTargetTeacher = useMemo(
    () =>
      isEditingPersonalTeacher
        ? calCourseTeachers.find((t) => t.id === resolvedTargetMode)
        : undefined,
    [isEditingPersonalTeacher, calCourseTeachers, resolvedTargetMode]
  );

  const effectiveEntry = useMemo(() => {
    if (!calendar || !dateStr) return undefined;
    if (isEditingPersonalTeacher) {
      const match = teacherEntries.find(
        (te) =>
          te.calendarId === calendar.id &&
          te.teacherId === resolvedTargetMode &&
          te.date === dateStr
      );
      return match ? teacherEntryToEntryDoc(match) : undefined;
    }
    return entry;
  }, [
    calendar,
    dateStr,
    isEditingPersonalTeacher,
    teacherEntries,
    resolvedTargetMode,
    entry,
  ]);

  const effectiveEntries = useMemo(() => {
    if (!calendar) return entries;
    if (isEditingPersonalTeacher) {
      return teacherEntries
        .filter(
          (te) =>
            te.calendarId === calendar.id && te.teacherId === resolvedTargetMode
        )
        .map(teacherEntryToEntryDoc);
    }
    return entries;
  }, [
    calendar,
    entries,
    isEditingPersonalTeacher,
    teacherEntries,
    resolvedTargetMode,
  ]);

  const allowedLabRooms = useMemo(
    () => getAllowedLabRoomsForCalendar(calendar),
    [calendar]
  );

  const allowedDayTagOptions = useMemo(
    () => getAllowedDayTagOptionsForCalendar(calendar),
    [calendar]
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
      effectiveEntries,
      yearConfig.nonStudentDays
    );
  }, [calendar, dateStr, effectiveEntries, yearConfig.nonStudentDays]);

  const isMultiDaySeries = Boolean(detectedSeries && detectedSeries.dates.length > 1);
  const lastInitKeyRef = useRef<string>('');

  useEffect(() => {
    if (!dateStr) {
      lastInitKeyRef.current = '';
      return;
    }
    const seriesDatesKey = detectedSeries?.dates.join(',') ?? '';
    const linksKey = (effectiveEntry?.links || [])
      .map((l) => `${l.label}:${l.url}`)
      .join('|');
    const initKey = `${calendar?.id ?? ''}::${resolvedTargetMode}::${dateStr}::${effectiveEntry?.topic ?? ''}::${effectiveEntry?.notes ?? ''}::${effectiveEntry?.dayTag ?? ''}::${effectiveEntry?.dateLocked ? '1' : '0'}::${linksKey}::${effectiveEntry?.standardIds.join(',') ?? ''}::${effectiveEntry?.labRoom ?? ''}::${effectiveEntry?.labEquipmentIds?.join(',') ?? ''}::${seriesDatesKey}`;
    if (lastInitKeyRef.current === initKey) {
      return;
    }
    lastInitKeyRef.current = initKey;

    const initialTag = effectiveEntry?.dayTag ?? '';
    setTopic(effectiveEntry?.topic ?? '');
    setNotes(effectiveEntry?.notes ?? '');
    setDayTag(initialTag);
    setTagLimitWarning(null);
    setLinks(sanitizeLessonLinks(effectiveEntry?.links));
    setNewLinkLabel('');
    setNewLinkUrl('');
    setLinkError(null);
    setSelectedIds(effectiveEntry?.standardIds ?? []);
    setSearchQuery('');
    setStandardGradeFilter('all');
    setLabRoom(resolveEntryLabRoom(effectiveEntry, calendar));
    setLabEquipmentIds(effectiveEntry?.labEquipmentIds ?? []);
    setDateLocked(
      Boolean(effectiveEntry?.dateLocked && hasLockableAssessmentTag(initialTag))
    );
    setQuickAddLabName('');
    setQuickAddLabQty('');
    setQuickLabError(null);
    setLabManagerOpen(false);
    setSaveError(null);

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

    setConfirmDelete(false);
  }, [
    calendar,
    dateStr,
    resolvedTargetMode,
    effectiveEntry,
    detectedSeries,
    nonStudentDateSet,
  ]);

  useEffect(() => {
    function handleEsc(e: KeyboardEvent) {
      if (e.key === 'Escape' && dateStr && !saving && !labManagerOpen) {
        onClose();
      }
    }
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [dateStr, saving, labManagerOpen, onClose]);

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

  const selectedDayTags = useMemo(() => parseDayTags(dayTag), [dayTag]);
  const isScienceLabDay = Boolean(calendar?.isScience && hasLabDayTag(dayTag));

  const roomLabItems = useMemo(
    () =>
      labEquipment
        .filter((item) => item.labRoom === labRoom)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [labEquipment, labRoom]
  );
  const roomLabItemIdSet = useMemo(
    () => new Set(roomLabItems.map((i) => i.id)),
    [roomLabItems]
  );
  const activeLabEquipmentIds = useMemo(
    () => labEquipmentIds.filter((id) => roomLabItemIdSet.has(id)),
    [labEquipmentIds, roomLabItemIdSet]
  );

  const targetLabDates = useMemo(() => {
    if (!dateStr) return [] as string[];
    if (applyRangeOpen && rangeDates.length > 0) {
      return rangeDates;
    }
    return [dateStr];
  }, [dateStr, applyRangeOpen, rangeDates]);

  const labConflictsAnalysis = useMemo(() => {
    const byEquipmentId = new Map<string, Array<{ courseName: string; date: string }>>();
    const detailedConflicts: Array<{ date: string; conflict: LabBookingConflict }> = [];
    if (!calendar?.isScience || !isScienceLabDay) {
      return { byEquipmentId, detailedConflicts };
    }

    for (const d of targetLabDates) {
      const conflicts = findLabBookingConflicts({
        dateStr: d,
        labRoom,
        labEquipmentIds: activeLabEquipmentIds,
        currentCalendarId: calendar.id,
        currentTeacherId: isEditingPersonalTeacher ? resolvedTargetMode : null,
        calendars,
        entries,
        courseTeachers,
        teacherEntries,
        labEquipment,
      });
      for (const conflict of conflicts) {
        detailedConflicts.push({ date: d, conflict });
        for (const eqId of conflict.overlappingEquipmentIds) {
          const list = byEquipmentId.get(eqId) || [];
          list.push({ courseName: conflict.sourceLabel, date: d });
          byEquipmentId.set(eqId, list);
        }
      }
    }

    return { byEquipmentId, detailedConflicts };
  }, [
    calendar,
    isScienceLabDay,
    targetLabDates,
    labRoom,
    activeLabEquipmentIds,
    isEditingPersonalTeacher,
    resolvedTargetMode,
    calendars,
    entries,
    courseTeachers,
    teacherEntries,
    labEquipment,
  ]);

  if (!dateStr || !calendar) return null;

  const nonStudentInfo = yearConfig.nonStudentDays.find((d) => d.date === dateStr);
  const isLockableTagActive = hasLockableAssessmentTag(dayTag);

  const getTargetLabel = (mode: 'shared' | string): string => {
    if (mode === 'shared') return 'Shared Calendar';
    return (
      calCourseTeachers.find((t) => t.id === mode)?.displayName ||
      'Teacher Calendar'
    );
  };

  const getSavedEntryForLayerDate = (
    mode: 'shared' | string,
    targetDate: string
  ): EntryDoc | undefined => {
    if (mode === 'shared') {
      return entries.find(
        (e) => e.calendarId === calendar.id && e.date === targetDate
      );
    }
    const match = teacherEntries.find(
      (te) =>
        te.calendarId === calendar.id &&
        te.teacherId === mode &&
        te.date === targetDate
    );
    return match ? teacherEntryToEntryDoc(match) : undefined;
  };

  const getAllEntriesForLayer = (mode: 'shared' | string): EntryDoc[] => {
    if (mode === 'shared') {
      return entries;
    }
    return teacherEntries
      .filter((te) => te.calendarId === calendar.id && te.teacherId === mode)
      .map(teacherEntryToEntryDoc);
  };

  const hasSavedContentOnLayerDate = (
    mode: 'shared' | string,
    targetDate: string
  ): boolean => {
    const item = getSavedEntryForLayerDate(mode, targetDate);
    return Boolean(item && entryHasAnyContent(item));
  };

  const toggleDayTagValue = (tagLabel: string) => {
    const clean = tagLabel.trim();
    if (!clean) return;
    setTagLimitWarning(null);
    const upper = clean.toUpperCase();
    const exists = selectedDayTags.some((t) => t.toUpperCase() === upper);
    if (exists) {
      const nextStr = formatDayTags(
        selectedDayTags.filter((t) => t.toUpperCase() !== upper)
      );
      setDayTag(nextStr);
      if (!hasLockableAssessmentTag(nextStr)) {
        setDateLocked(false);
      }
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

  const handleAddLink = () => {
    const trimmedUrl = newLinkUrl.trim();
    if (!trimmedUrl) {
      setLinkError('Enter an http:// or https:// URL.');
      return;
    }
    if (!isValidHttpUrl(trimmedUrl)) {
      setLinkError('Link must start with http:// or https:// (e.g., https://docs.google.com/...).');
      return;
    }
    if (links.length >= VALIDATION_LIMITS.ENTRY_LINKS_MAX) {
      setLinkError(`Max ${VALIDATION_LIMITS.ENTRY_LINKS_MAX} links per lesson day.`);
      return;
    }
    const nextLinks = sanitizeLessonLinks([
      ...links,
      {
        label: newLinkLabel.trim() || 'Lesson Resource',
        url: trimmedUrl,
      },
    ]);
    setLinks(nextLinks);
    setNewLinkLabel('');
    setNewLinkUrl('');
    setLinkError(null);
  };

  const handleRemoveLink = (idx: number) => {
    setLinks((prev) => prev.filter((_, i) => i !== idx));
    setLinkError(null);
  };

  const toggleLabEquipment = (id: string) => {
    setLabEquipmentIds((prev) => {
      const cleaned = prev.filter((item) => roomLabItemIdSet.has(item));
      if (cleaned.includes(id)) {
        return cleaned.filter((item) => item !== id);
      }
      if (cleaned.length >= VALIDATION_LIMITS.ENTRY_LAB_EQUIPMENT_IDS_MAX) {
        return cleaned;
      }
      return [...cleaned, id];
    });
  };

  const handleQuickAddLabEquipment = async () => {
    if (!canEditLabEquipment) return;
    const cleanName = quickAddLabName.trim();
    if (!cleanName || !onCreateLabEquipment) return;
    setAddingQuickLabItem(true);
    setQuickLabError(null);
    try {
      const parsedQty = quickAddLabQty.trim() ? Number(quickAddLabQty.trim()) : null;
      const newId = await onCreateLabEquipment({
        labRoom,
        name: cleanName,
        quantity:
          parsedQty && Number.isFinite(parsedQty) && parsedQty >= 1
            ? Math.min(Math.round(parsedQty), VALIDATION_LIMITS.LAB_EQUIPMENT_QTY_MAX)
            : null,
        notes: '',
      });
      setQuickAddLabName('');
      setQuickAddLabQty('');
      if (newId) {
        setLabEquipmentIds((prev) =>
          prev.includes(newId)
            ? prev
            : [...prev, newId].slice(0, VALIDATION_LIMITS.ENTRY_LAB_EQUIPMENT_IDS_MAX)
        );
      }
    } catch (err) {
      setQuickLabError(
        err instanceof Error ? err.message : 'Unable to add equipment item.'
      );
    } finally {
      setAddingQuickLabItem(false);
    }
  };

  const prepareValidatedDraft = ():
    | {
        ok: true;
        finalTag: string;
        cleanDateLocked: boolean;
        cleanLinks: LessonLink[];
        labSelection: EntryLabSelection | undefined;
      }
    | { ok: false } => {
    const finalTag = dayTag.trim().slice(0, VALIDATION_LIMITS.ENTRY_DAY_TAG_MAX);
    const cleanDateLocked = Boolean(
      dateLocked && hasLockableAssessmentTag(finalTag)
    );

    // Include any pending valid link typed into the form if teacher clicked Save/Move directly
    const draftPendingUrl = newLinkUrl.trim();
    const draftPendingLabel = newLinkLabel.trim();
    if (!draftPendingUrl && draftPendingLabel) {
      setLinkError(
        'Enter an http:// or https:// URL for your pending link, or clear the label.'
      );
      return { ok: false };
    }
    if (draftPendingUrl && !isValidHttpUrl(draftPendingUrl)) {
      setLinkError(
        'Link must start with http:// or https:// (e.g., https://docs.google.com/...).'
      );
      return { ok: false };
    }
    if (draftPendingUrl && links.length >= VALIDATION_LIMITS.ENTRY_LINKS_MAX) {
      setLinkError(`Max ${VALIDATION_LIMITS.ENTRY_LINKS_MAX} links per lesson day.`);
      return { ok: false };
    }
    const candidateLinks = draftPendingUrl
      ? [
          ...links,
          { label: draftPendingLabel || 'Lesson Resource', url: draftPendingUrl },
        ]
      : links;
    const cleanLinks = sanitizeLessonLinks(candidateLinks);
    if (draftPendingUrl) {
      setLinks(cleanLinks);
      setNewLinkLabel('');
      setNewLinkUrl('');
      setLinkError(null);
    }

    const labSelection: EntryLabSelection | undefined =
      calendar.isScience && hasLabDayTag(finalTag)
        ? {
            labRoom,
            labEquipmentIds: activeLabEquipmentIds,
          }
        : undefined;

    return { ok: true, finalTag, cleanDateLocked, cleanLinks, labSelection };
  };

  const handleSwitchTargetTab = (nextMode: 'shared' | string) => {
    if (saving || nextMode === resolvedTargetMode) return;
    setConfirmDelete(false);
    setSaveError(null);
    setPendingMovePlan(null);
    setMoveSuccessNotice(null);

    const currentSaved = effectiveEntry && entryHasAnyContent(effectiveEntry);
    const nextHasContent = hasSavedContentOnLayerDate(nextMode, dateStr);
    if (onMoveEntryLayer && currentSaved && effectiveEntry && !nextHasContent) {
      const summary =
        effectiveEntry.topic.trim() ||
        (effectiveEntry.dayTag ?? '').trim() ||
        (effectiveEntry.standardIds.length > 0
          ? `${effectiveEntry.standardIds.length} standard(s)`
          : 'Scheduled event');
      setPendingSwitchOffer({
        fromMode: resolvedTargetMode,
        fromLabel: getTargetLabel(resolvedTargetMode),
        toMode: nextMode,
        toLabel: getTargetLabel(nextMode),
        topicSummary: summary,
        seriesDates:
          detectedSeries && detectedSeries.dates.length > 1
            ? detectedSeries.dates
            : [dateStr],
      });
    } else {
      setPendingSwitchOffer(null);
    }
    setTargetMode(nextMode);
  };

  const executeLayerMove = async (
    plan: PendingMovePlan,
    datesToMove: string[]
  ) => {
    if (!onMoveEntryLayer || datesToMove.length === 0) return;

    let days: MoveCalendarEntryDayPayload[] = [];
    if (plan.usesFormDraft) {
      const draft = prepareValidatedDraft();
      if (!draft.ok) return;
      days = datesToMove.map((d) => ({
        date: d,
        topic,
        notes,
        dayTag: draft.finalTag,
        links: draft.cleanLinks,
        standardIds: activeSelectedIds,
        lab: draft.labSelection,
        dateLocked: draft.cleanDateLocked,
      }));
    } else {
      days = datesToMove
        .map((d) => {
          const saved = getSavedEntryForLayerDate(plan.source, d);
          if (!saved) return null;
          const savedLab =
            calendar.isScience && hasLabDayTag(saved.dayTag)
              ? {
                  labRoom: resolveEntryLabRoom(saved, calendar),
                  labEquipmentIds: saved.labEquipmentIds ?? [],
                }
              : undefined;
          return {
            date: d,
            topic: saved.topic,
            notes: saved.notes,
            dayTag: saved.dayTag ?? '',
            links: sanitizeLessonLinks(saved.links),
            standardIds: saved.standardIds,
            lab: savedLab,
            dateLocked: Boolean(
              saved.dateLocked && hasLockableAssessmentTag(saved.dayTag)
            ),
          } as MoveCalendarEntryDayPayload;
        })
        .filter((item): item is MoveCalendarEntryDayPayload => item !== null);
    }

    if (days.length === 0) return;

    setSaveError(null);
    setSaving(true);
    try {
      await onMoveEntryLayer({
        source: plan.source,
        destination: plan.destination,
        days,
      });
      setPendingMovePlan(null);
      setPendingSwitchOffer(null);
      setConfirmDelete(false);
      lastInitKeyRef.current = '';
      setTargetMode(plan.destination);
      setMoveSuccessNotice(
        `Moved ${days.length === 1 ? 'this event' : `${days.length} days`} from ${plan.sourceLabel} to ${plan.destinationLabel}.`
      );
    } catch (err) {
      setSaveError(
        err instanceof Error
          ? err.message
          : 'Unable to move calendar event between layers.'
      );
    } finally {
      setSaving(false);
    }
  };

  const initiateLayerMove = (
    sourceMode: 'shared' | string,
    destinationMode: 'shared' | string,
    usesFormDraft: boolean
  ) => {
    if (!onMoveEntryLayer || saving || sourceMode === destinationMode) return;

    if (usesFormDraft) {
      const draft = prepareValidatedDraft();
      if (!draft.ok) return;
    }

    const sourceSeries = usesFormDraft
      ? detectedSeries
      : findContiguousEntrySeries(
          calendar.id,
          dateStr,
          getAllEntriesForLayer(sourceMode),
          yearConfig.nonStudentDays
        );
    const allDates =
      sourceSeries && sourceSeries.dates.length > 1
        ? sourceSeries.dates
        : [dateStr];

    const anchorSaved = getSavedEntryForLayerDate(sourceMode, dateStr);
    const topicSummary = usesFormDraft
      ? topic.trim() ||
        dayTag.trim() ||
        (activeSelectedIds.length > 0
          ? `${activeSelectedIds.length} standard(s)`
          : 'Scheduled event')
      : anchorSaved?.topic.trim() ||
        (anchorSaved?.dayTag ?? '').trim() ||
        (anchorSaved && anchorSaved.standardIds.length > 0
          ? `${anchorSaved.standardIds.length} standard(s)`
          : 'Scheduled event');

    const conflictAllDates = allDates.filter((d) =>
      hasSavedContentOnLayerDate(destinationMode, d)
    );
    const conflictSingleDates = hasSavedContentOnLayerDate(
      destinationMode,
      dateStr
    )
      ? [dateStr]
      : [];

    const plan: PendingMovePlan = {
      source: sourceMode,
      sourceLabel: getTargetLabel(sourceMode),
      destination: destinationMode,
      destinationLabel: getTargetLabel(destinationMode),
      allDates,
      anchorDate: dateStr,
      usesFormDraft,
      hasMultiDaySeries: allDates.length > 1,
      conflictAllDates,
      conflictSingleDates,
      topicSummary,
    };

    setMoveSuccessNotice(null);
    setSaveError(null);

    if (!plan.hasMultiDaySeries && plan.conflictSingleDates.length === 0) {
      void executeLayerMove(plan, [dateStr]);
      return;
    }

    setPendingMovePlan(plan);
  };

  const handleSave = async () => {
    const draft = prepareValidatedDraft();
    if (!draft.ok) return;
    const { finalTag, cleanDateLocked, cleanLinks, labSelection } = draft;

    setSaveError(null);
    if (applyRangeOpen && rangeDates.length === 0) {
      setSaveError('Select at least one instructional date in the range.');
      return;
    }

    setSaving(true);
    try {
      if (isEditingPersonalTeacher && activeTargetTeacher) {
        if (applyRangeOpen) {
          if (
            rangeDates.length === 1 &&
            removedSeriesDates.length === 0 &&
            onSaveTeacherSingleDay
          ) {
            await onSaveTeacherSingleDay(
              activeTargetTeacher.id,
              rangeDates[0],
              topic,
              notes,
              finalTag,
              activeSelectedIds,
              labSelection,
              cleanDateLocked,
              cleanLinks
            );
          } else if (onApplyTeacherRange) {
            await onApplyTeacherRange(
              activeTargetTeacher.id,
              rangeDates,
              topic,
              notes,
              finalTag,
              activeSelectedIds,
              removedSeriesDates,
              labSelection,
              cleanDateLocked,
              cleanLinks
            );
          }
        } else if (onSaveTeacherSingleDay) {
          await onSaveTeacherSingleDay(
            activeTargetTeacher.id,
            dateStr,
            topic,
            notes,
            finalTag,
            activeSelectedIds,
            labSelection,
            cleanDateLocked,
            cleanLinks
          );
        }
        onClose();
        return;
      }

      if (applyRangeOpen) {
        if (rangeDates.length === 1 && removedSeriesDates.length === 0) {
          await onSaveSingleDay(
            rangeDates[0],
            topic,
            notes,
            finalTag,
            activeSelectedIds,
            labSelection,
            cleanDateLocked,
            cleanLinks
          );
        } else {
          await onApplyRange(
            rangeDates,
            topic,
            notes,
            finalTag,
            activeSelectedIds,
            removedSeriesDates,
            labSelection,
            cleanDateLocked,
            cleanLinks
          );
        }
      } else {
        await onSaveSingleDay(
          dateStr,
          topic,
          notes,
          finalTag,
          activeSelectedIds,
          labSelection,
          cleanDateLocked,
          cleanLinks
        );
      }
      onClose();
    } catch (err) {
      setSaveError(
        err instanceof Error ? err.message : 'Unable to save calendar entry.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSingleDay = async () => {
    setSaveError(null);
    setSaving(true);
    try {
      if (isEditingPersonalTeacher && activeTargetTeacher && onDeleteTeacherDay) {
        await onDeleteTeacherDay(activeTargetTeacher.id, dateStr);
      } else {
        await onDeleteDay(dateStr);
      }
      onClose();
    } catch (err) {
      setSaveError(
        err instanceof Error ? err.message : 'Unable to remove calendar entry.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteWholeSeries = async () => {
    if (!detectedSeries) return;
    setSaveError(null);
    setSaving(true);
    try {
      if (isEditingPersonalTeacher && activeTargetTeacher && onDeleteTeacherSeries) {
        await onDeleteTeacherSeries(activeTargetTeacher.id, detectedSeries.dates);
      } else {
        await onDeleteSeries(detectedSeries.dates);
      }
      onClose();
    } catch (err) {
      setSaveError(
        err instanceof Error ? err.message : 'Unable to remove multi-day series.'
      );
    } finally {
      setSaving(false);
    }
  };

  const formattedUpdatedAt = effectiveEntry?.updatedAt?.toDate
    ? effectiveEntry.updatedAt.toDate().toLocaleString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    : null;

  const uniqueEquipmentConflicts = Array.from(
    new Set(
      labConflictsAnalysis.detailedConflicts.flatMap((c) =>
        c.conflict.overlappingEquipmentNames.map(
          (eq) => `${eq} (${c.conflict.sourceLabel}, ${formatShortDate(c.date)})`
        )
      )
    )
  );
  const uniqueRoomConflictCourses = Array.from(
    new Set(labConflictsAnalysis.detailedConflicts.map((c) => c.conflict.sourceLabel))
  );

  return (
    <div className="no-print fixed inset-0 z-50 flex justify-end">
      <div
        className="fixed inset-0 bg-slate-900/30 transition-opacity"
        onClick={() => !saving && onClose()}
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
              {dayTag && (
                <DayTagBadge
                  tag={dayTag}
                  labEquipmentCount={isScienceLabDay ? activeLabEquipmentIds.length : 0}
                />
              )}
            </div>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Close day editor"
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer disabled:opacity-40"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {usesSubCalendars && (
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-[11px] font-bold uppercase tracking-wide text-slate-600">
                  Calendar Layer (View / Edit)
                </span>
                <span className="text-[11px] text-slate-500">
                  {isEditingPersonalTeacher && activeTargetTeacher
                    ? `Personal pacing for ${activeTargetTeacher.displayName}`
                    : 'Shown on every teacher’s calendar & main calendar'}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {calCourseTeachers.map((ct) => {
                  const theme = TEACHER_COLOR_THEMES[ct.colorKey] || TEACHER_COLOR_THEMES.sky;
                  const active = resolvedTargetMode === ct.id;
                  const hasEntry = teacherEntries.some(
                    (te) =>
                      te.calendarId === calendar.id &&
                      te.teacherId === ct.id &&
                      te.date === dateStr &&
                      entryHasAnyContent(te)
                  );
                  return (
                    <button
                      key={ct.id}
                      type="button"
                      disabled={saving}
                      onClick={() => handleSwitchTargetTab(ct.id)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer disabled:opacity-50 ${
                        active
                          ? theme.tabActive
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          active ? 'bg-white' : theme.dotBg
                        }`}
                      />
                      <span>{ct.displayName}</span>
                      {hasEntry && !active && (
                        <span className="text-[10px] font-bold opacity-75">•</span>
                      )}
                    </button>
                  );
                })}
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleSwitchTargetTab('shared')}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer disabled:opacity-50 ${
                    resolvedTargetMode === 'shared'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <Users className="w-3.5 h-3.5 shrink-0" />
                  <span>Shared Calendar</span>
                  {entry && entryHasAnyContent(entry) && resolvedTargetMode !== 'shared' && (
                    <span className="text-[10px] font-bold opacity-75">•</span>
                  )}
                </button>
              </div>

              {moveSuccessNotice && (
                <div className="px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-medium">
                    <Check className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                    <span>{moveSuccessNotice}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setMoveSuccessNotice(null)}
                    aria-label="Dismiss move confirmation"
                    className="p-0.5 text-emerald-700 hover:text-emerald-950 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {pendingSwitchOffer &&
                pendingSwitchOffer.toMode === resolvedTargetMode &&
                !pendingMovePlan &&
                onMoveEntryLayer && (
                  <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 space-y-2 text-xs">
                    <div className="text-amber-950 leading-snug">
                      <span className="font-bold">
                        Switching tabs changes which calendar you’re viewing.
                      </span>{' '}
                      <span className="font-semibold">
                        {pendingSwitchOffer.fromLabel}
                      </span>{' '}
                      still has &ldquo;{pendingSwitchOffer.topicSummary}&rdquo; on{' '}
                      {formatShortDate(dateStr)}.
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() =>
                          initiateLayerMove(
                            pendingSwitchOffer.fromMode,
                            pendingSwitchOffer.toMode,
                            false
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-md cursor-pointer disabled:opacity-50"
                      >
                        <ArrowRightLeft className="w-3 h-3" />
                        <span>
                          Move {pendingSwitchOffer.fromLabel}’s Event to{' '}
                          {pendingSwitchOffer.toLabel}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => setPendingSwitchOffer(null)}
                        className="px-2 py-1 text-[11px] font-medium text-amber-900 hover:text-amber-950 cursor-pointer"
                      >
                        Keep separate
                      </button>
                    </div>
                  </div>
                )}

              {onMoveEntryLayer &&
                effectiveEntry &&
                entryHasAnyContent(effectiveEntry) &&
                !pendingMovePlan && (
                  <div className="pt-2 border-t border-slate-200/80 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-slate-600 inline-flex items-center gap-1.5">
                      <ArrowRightLeft className="w-3.5 h-3.5 text-slate-500" />
                      <span>Reassign this event:</span>
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {isEditingPersonalTeacher && activeTargetTeacher ? (
                        <>
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() =>
                              initiateLayerMove(resolvedTargetMode, 'shared', true)
                            }
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md cursor-pointer disabled:opacity-50"
                          >
                            <Users className="w-3 h-3" />
                            <span>Move to Shared Calendar</span>
                          </button>
                          {availableDestinationTeachers.length > 0 &&
                            effectiveMoveTeacherId && (
                              <div className="inline-flex items-center gap-1">
                                <select
                                  value={effectiveMoveTeacherId}
                                  disabled={saving}
                                  onChange={(e) =>
                                    setMoveTargetTeacherId(e.target.value)
                                  }
                                  aria-label="Destination teacher calendar"
                                  className="px-2 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 rounded-md focus:outline-none focus:border-indigo-600"
                                >
                                  {availableDestinationTeachers.map((ct) => (
                                    <option key={ct.id} value={ct.id}>
                                      {ct.displayName}
                                    </option>
                                  ))}
                                </select>
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() =>
                                    initiateLayerMove(
                                      resolvedTargetMode,
                                      effectiveMoveTeacherId,
                                      true
                                    )
                                  }
                                  className="px-2 py-1 text-[11px] font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-md cursor-pointer disabled:opacity-50"
                                >
                                  Move
                                </button>
                              </div>
                            )}
                        </>
                      ) : availableDestinationTeachers.length === 1 ? (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() =>
                            initiateLayerMove(
                              'shared',
                              availableDestinationTeachers[0].id,
                              true
                            )
                          }
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded-md cursor-pointer disabled:opacity-50"
                        >
                          <span>
                            Move to {availableDestinationTeachers[0].displayName}’s
                            Calendar
                          </span>
                        </button>
                      ) : (
                        availableDestinationTeachers.length > 1 &&
                        effectiveMoveTeacherId && (
                          <div className="inline-flex items-center gap-1">
                            <select
                              value={effectiveMoveTeacherId}
                              disabled={saving}
                              onChange={(e) =>
                                setMoveTargetTeacherId(e.target.value)
                              }
                              aria-label="Destination teacher calendar"
                              className="px-2 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 rounded-md focus:outline-none focus:border-indigo-600"
                            >
                              {availableDestinationTeachers.map((ct) => (
                                <option key={ct.id} value={ct.id}>
                                  {ct.displayName}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() =>
                                initiateLayerMove(
                                  'shared',
                                  effectiveMoveTeacherId,
                                  true
                                )
                              }
                              className="px-2.5 py-1 text-[11px] font-semibold text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded-md cursor-pointer disabled:opacity-50"
                            >
                              Move to Teacher
                            </button>
                          </div>
                        )
                      )}
                    </div>
                  </div>
                )}

              {pendingMovePlan && (
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-300 space-y-2 text-xs">
                  <div className="font-bold text-amber-950">
                    Move &ldquo;{pendingMovePlan.topicSummary}&rdquo; from{' '}
                    {pendingMovePlan.sourceLabel} to{' '}
                    {pendingMovePlan.destinationLabel}
                  </div>
                  {pendingMovePlan.hasMultiDaySeries && (
                    <p className="text-amber-900 leading-snug">
                      This is part of a {pendingMovePlan.allDates.length}-day
                      series ({formatShortDate(pendingMovePlan.allDates[0])} –{' '}
                      {formatShortDate(
                        pendingMovePlan.allDates[
                          pendingMovePlan.allDates.length - 1
                        ]
                      )}
                      ).
                    </p>
                  )}
                  {(pendingMovePlan.hasMultiDaySeries
                    ? pendingMovePlan.conflictAllDates.length > 0
                    : pendingMovePlan.conflictSingleDates.length > 0) && (
                    <p className="text-red-800 font-medium leading-snug">
                      {pendingMovePlan.destinationLabel} already has an event on{' '}
                      {(pendingMovePlan.hasMultiDaySeries
                        ? pendingMovePlan.conflictAllDates
                        : pendingMovePlan.conflictSingleDates
                      )
                        .map(formatShortDate)
                        .join(', ')}
                      . Moving will replace it.
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    {pendingMovePlan.hasMultiDaySeries ? (
                      <>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() =>
                            executeLayerMove(
                              pendingMovePlan,
                              pendingMovePlan.allDates
                            )
                          }
                          className="px-2.5 py-1.5 text-[11px] font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-md cursor-pointer disabled:opacity-50"
                        >
                          {saving
                            ? 'Moving...'
                            : `Move All ${pendingMovePlan.allDates.length} Days`}
                        </button>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() =>
                            executeLayerMove(pendingMovePlan, [
                              pendingMovePlan.anchorDate,
                            ])
                          }
                          className="px-2.5 py-1.5 text-[11px] font-semibold text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded-md cursor-pointer disabled:opacity-50"
                        >
                          Move Only {formatShortDate(pendingMovePlan.anchorDate)}
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() =>
                          executeLayerMove(pendingMovePlan, [
                            pendingMovePlan.anchorDate,
                          ])
                        }
                        className="px-2.5 py-1.5 text-[11px] font-semibold text-white bg-red-600 hover:bg-red-700 rounded-md cursor-pointer disabled:opacity-50"
                      >
                        {saving ? 'Moving...' : 'Replace & Move'}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => setPendingMovePlan(null)}
                      className="px-2 py-1.5 text-[11px] font-medium text-slate-700 hover:text-slate-950 cursor-pointer ml-auto"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {isEditingPersonalTeacher && entry && entryHasAnyContent(entry) && (
                <div className="p-2.5 rounded-lg bg-indigo-50/80 border border-indigo-200 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-bold text-indigo-950">
                      Shared Calendar Event on This Day:
                    </div>
                    <div className="text-indigo-900 truncate mt-0.5">
                      {entry.dayTag ? `[${entry.dayTag}] ` : ''}
                      {entry.topic || 'Shared event'}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleSwitchTargetTab('shared')}
                    className="px-2.5 py-1 text-[11px] font-semibold text-indigo-700 bg-white border border-indigo-200 rounded-md hover:bg-indigo-100 shrink-0 cursor-pointer disabled:opacity-50"
                  >
                    View Shared
                  </button>
                </div>
              )}
            </div>
          )}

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

          {/* Subject-Specific Day Type / Assessment Indicator */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-xs font-semibold text-slate-700">
                Day Type / Assessment Indicator
              </span>
              <span className="text-[11px] text-slate-400">
                Optional — leave unselected for standard instruction
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {allowedDayTagOptions.map((btn) => {
                const active = selectedDayTags.some(
                  (t) => t.toUpperCase() === btn.label.toUpperCase()
                );

                return (
                  <button
                    key={btn.mode}
                    type="button"
                    title={btn.title}
                    onClick={() => toggleDayTagValue(btn.label)}
                    className={`inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? btn.mode === 'lab'
                          ? 'bg-orange-600 text-white border-orange-600'
                          : 'bg-slate-900 text-white border-slate-900'
                        : btn.mode === 'lab'
                        ? 'bg-orange-50/70 text-orange-800 border-orange-200 hover:bg-orange-100'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {btn.mode === 'lab' && <FlaskConical className="w-3.5 h-3.5 shrink-0" />}
                    <span>{btn.label}</span>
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
                    setDateLocked(false);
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

            {isLockableTagActive && (
              <div
                className={`p-3 rounded-xl border transition-colors flex items-start justify-between gap-3 ${
                  dateLocked
                    ? 'bg-blue-50/80 border-blue-300'
                    : 'bg-slate-50 border-slate-200'
                }`}
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <div
                    className={`p-1.5 rounded-lg shrink-0 mt-0.5 ${
                      dateLocked
                        ? 'bg-blue-600 text-white'
                        : 'bg-white border border-slate-200 text-slate-500'
                    }`}
                  >
                    {dateLocked ? (
                      <Lock className="w-3.5 h-3.5" />
                    ) : (
                      <Unlock className="w-3.5 h-3.5" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900">
                      {dateLocked ? 'Assessment Date Locked' : 'Lock Date (Prevent Shifting)'}
                    </div>
                    <p className="text-[11px] text-slate-600 leading-snug mt-0.5">
                      {dateLocked
                        ? 'This assessment date is anchored. Arrange Mode will skip over it instead of bumping or overwriting it.'
                        : 'Optional — prevent Arrange Mode drag-and-drop from bumping or overwriting this BM, PM, or CA date.'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setDateLocked((prev) => !prev)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg border shrink-0 cursor-pointer transition-colors ${
                    dateLocked
                      ? 'bg-blue-600 text-white border-blue-600 hover:bg-blue-700'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                  }`}
                >
                  {dateLocked ? 'Locked' : 'Lock Date'}
                </button>
              </div>
            )}
          </div>

          {/* Shared Science Lab Equipment Picker */}
          {isScienceLabDay && (
            <div className="p-4 rounded-xl bg-orange-50/60 border border-orange-200 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <FlaskConical className="w-4 h-4 text-orange-600 shrink-0" />
                  <div>
                    <h3 className="text-xs font-bold text-slate-900">
                      Shared Lab Equipment ({activeLabEquipmentIds.length} selected)
                    </h3>
                    <p className="text-[11px] text-slate-600">
                      Reserve lab room equipment so colleagues see availability conflicts.
                    </p>
                  </div>
                </div>

                {onCreateLabEquipment &&
                  onUpdateLabEquipment &&
                  onDeleteLabEquipment &&
                  onSeedStarterLabEquipment && (
                    <button
                      type="button"
                      onClick={() => setLabManagerOpen(true)}
                      className="px-2.5 py-1 text-[11px] font-semibold text-orange-800 bg-white hover:bg-orange-100 border border-orange-200 rounded-lg cursor-pointer shrink-0"
                    >
                      {canEditLabEquipment ? 'Manage Lab List' : 'View Lab Inventory'}
                    </button>
                  )}
              </div>

              {/* Lab Room Selector */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-semibold text-slate-700">Lab Room:</span>
                {allowedLabRooms.length > 1 ? (
                  <div className="inline-flex items-center gap-1.5">
                    {allowedLabRooms.map((roomOption) => (
                      <button
                        key={roomOption}
                        type="button"
                        onClick={() => setLabRoom(roomOption)}
                        className={`px-2.5 py-1 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                          labRoom === roomOption
                            ? 'bg-orange-600 text-white border-orange-600'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-orange-50'
                        }`}
                      >
                        {LAB_ROOM_LABELS[roomOption]}
                      </button>
                    ))}
                  </div>
                ) : (
                  <span className="px-2 py-0.5 rounded bg-orange-100 text-orange-900 border border-orange-200 text-xs font-semibold">
                    {LAB_ROOM_LABELS[labRoom]}
                  </span>
                )}
              </div>

              {/* Proactive Lab Double-Booking Warning */}
              {(uniqueEquipmentConflicts.length > 0 || uniqueRoomConflictCourses.length > 0) && (
                <div
                  className={`px-3 py-2.5 rounded-lg border text-[11px] space-y-1 ${
                    uniqueEquipmentConflicts.length > 0
                      ? 'bg-red-50 border-red-300 text-red-900'
                      : 'bg-amber-50 border-amber-300 text-amber-900'
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-bold">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {uniqueEquipmentConflicts.length > 0
                        ? 'Equipment Double-Booking Conflict Detected'
                        : 'Lab Room Overlap Heads-Up'}
                    </span>
                  </div>
                  <p>
                    <span className="font-semibold">
                      {uniqueRoomConflictCourses.join(', ')}
                    </span>{' '}
                    also reserved the {LAB_ROOM_LABELS[labRoom]} on{' '}
                    {targetLabDates.length === 1
                      ? formatShortDate(targetLabDates[0])
                      : 'one or more selected dates'}
                    .
                  </p>
                  {uniqueEquipmentConflicts.length > 0 && (
                    <p className="font-medium">
                      Overlapping equipment: {uniqueEquipmentConflicts.join('; ')}
                    </p>
                  )}
                </div>
              )}

              {/* Equipment Checklist */}
              {roomLabItems.length === 0 ? (
                <div className="p-3 rounded-lg bg-white border border-dashed border-orange-200 text-xs text-slate-600 space-y-2">
                  <p>No items in the {LAB_ROOM_LABELS[labRoom]} inventory yet.</p>
                  {canEditLabEquipment && onSeedStarterLabEquipment && (
                    <button
                      type="button"
                      onClick={() => void onSeedStarterLabEquipment(labRoom)}
                      className="text-xs font-semibold text-orange-700 hover:text-orange-900 underline cursor-pointer"
                    >
                      + Populate common starter equipment for {LAB_ROOM_LABELS[labRoom]}
                    </button>
                  )}
                </div>
              ) : (
                <div className="max-h-48 overflow-y-auto border border-orange-200/80 rounded-lg divide-y divide-slate-100 bg-white">
                  {roomLabItems.map((item) => {
                    const checked = activeLabEquipmentIds.includes(item.id);
                    const overlaps = labConflictsAnalysis.byEquipmentId.get(item.id) || [];
                    const overlapCourseNames = Array.from(
                      new Set(overlaps.map((o) => o.courseName))
                    );

                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => toggleLabEquipment(item.id)}
                        className={`w-full text-left px-3 py-2 flex items-start gap-2.5 transition-colors cursor-pointer ${
                          checked ? 'bg-orange-50/75' : 'bg-white hover:bg-slate-50'
                        }`}
                      >
                        <span
                          className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${
                            checked
                              ? 'bg-orange-600 border-orange-600 text-white'
                              : 'bg-white border-slate-300'
                          }`}
                        >
                          {checked && <Check className="w-3 h-3" />}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs font-semibold text-slate-900">
                              {item.name}
                            </span>
                            {typeof item.quantity === 'number' && item.quantity > 0 && (
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-semibold tabular-nums">
                                Qty: {item.quantity}
                              </span>
                            )}
                            {overlapCourseNames.length > 0 && (
                              <span className="px-1.5 py-0.5 rounded bg-red-100 text-red-900 border border-red-300 text-[10px] font-semibold">
                                Reserved by {overlapCourseNames.join(', ')}
                              </span>
                            )}
                          </div>
                          {item.notes && (
                            <p className="text-[11px] text-slate-500 mt-0.5 line-clamp-1">
                              {item.notes}
                            </p>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Quick Inline Add New Shared Lab Equipment Item (Science Teachers & Admins only) */}
              {canEditLabEquipment && onCreateLabEquipment ? (
                <div className="pt-1 space-y-1.5">
                  <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5">
                    <input
                      type="text"
                      maxLength={VALIDATION_LIMITS.LAB_EQUIPMENT_NAME_MAX}
                      value={quickAddLabName}
                      onChange={(e) => {
                        setQuickAddLabName(e.target.value);
                        if (quickLabError) setQuickLabError(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleQuickAddLabEquipment();
                        }
                      }}
                      placeholder={`+ Add new item to ${LAB_ROOM_LABELS[labRoom]}...`}
                      className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-white border border-orange-200 rounded-lg focus:outline-none focus:border-orange-600"
                    />
                    <input
                      type="number"
                      min={1}
                      max={VALIDATION_LIMITS.LAB_EQUIPMENT_QTY_MAX}
                      value={quickAddLabQty}
                      onChange={(e) => setQuickAddLabQty(e.target.value)}
                      placeholder="Qty"
                      aria-label="New equipment quantity"
                      className="w-16 px-2 py-1.5 text-xs bg-white border border-orange-200 rounded-lg focus:outline-none focus:border-orange-600"
                    />
                    <button
                      type="button"
                      disabled={addingQuickLabItem || !quickAddLabName.trim()}
                      onClick={() => void handleQuickAddLabEquipment()}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-orange-600 hover:bg-orange-700 rounded-lg cursor-pointer disabled:opacity-50 shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {addingQuickLabItem ? 'Adding' : 'Add'}
                    </button>
                  </div>
                  {quickLabError && (
                    <p className="text-[11px] font-medium text-red-700">{quickLabError}</p>
                  )}
                </div>
              ) : (
                <p className="text-[11px] text-orange-800/80">
                  Shared equipment list edits are restricted to Science teachers and Admins.
                </p>
              )}
            </div>
          )}

          {/* Topic & Notes */}
          <div className="space-y-4">
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor="day-topic" className="text-xs font-semibold text-slate-700">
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
                <label htmlFor="day-notes" className="text-xs font-semibold text-slate-700">
                  Lesson Notes (Optional)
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
                placeholder="Activities, accommodations, formative check, or quick pacing note..."
                className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600 resize-y"
              />
            </div>
          </div>

          {/* Lesson Slides, Lab Sheet & Resource Links */}
          <div className="p-3.5 rounded-xl bg-slate-50/80 border border-slate-200 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                <Link2 className="w-4 h-4 text-indigo-600" />
                <span>
                  Lesson Slides &amp; Resource Links ({links.length}/
                  {VALIDATION_LIMITS.ENTRY_LINKS_MAX})
                </span>
              </div>
              <span className="text-[11px] text-slate-400">Optional</span>
            </div>

            {links.length > 0 && (
              <div className="space-y-1.5">
                {links.map((item, idx) => (
                  <div
                    key={`${item.url}-${idx}`}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs"
                  >
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 min-w-0 flex-1 text-indigo-700 hover:text-indigo-900 font-medium"
                    >
                      <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{item.label}</span>
                      <span className="text-[10px] text-slate-400 truncate hidden sm:inline">
                        ({item.url.replace(/^https?:\/\//i, '')})
                      </span>
                    </a>
                    <button
                      type="button"
                      onClick={() => handleRemoveLink(idx)}
                      aria-label={`Remove ${item.label}`}
                      className="p-1 text-slate-400 hover:text-red-600 rounded cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {links.length < VALIDATION_LIMITS.ENTRY_LINKS_MAX && (
              <div className="space-y-1.5">
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-1.5">
                  <input
                    type="text"
                    maxLength={VALIDATION_LIMITS.LINK_LABEL_MAX}
                    value={newLinkLabel}
                    onChange={(e) => setNewLinkLabel(e.target.value)}
                    placeholder="Label (e.g., Slides, Lab Sheet)"
                    className="sm:col-span-4 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                  />
                  <input
                    type="url"
                    maxLength={VALIDATION_LIMITS.LINK_URL_MAX}
                    value={newLinkUrl}
                    onChange={(e) => {
                      setNewLinkUrl(e.target.value);
                      if (linkError) setLinkError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddLink();
                      }
                    }}
                    placeholder="https://docs.google.com/... or video URL"
                    className="sm:col-span-6 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                  />
                  <button
                    type="button"
                    onClick={handleAddLink}
                    className="sm:col-span-2 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add
                  </button>
                </div>
                {linkError && (
                  <p className="text-[11px] font-medium text-red-700">{linkError}</p>
                )}
              </div>
            )}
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
                  {isEditingPersonalTeacher && activeTargetTeacher
                    ? `Saves directly to ${activeTargetTeacher.displayName}'s personal calendar and rolls up automatically into ${calendar.name}.`
                    : 'Scheduled days are tracked automatically in the background and can be verified later in Year Overview.'}
                </p>
              </div>
            )}
          </div>

          {/* Standards Multi-Select */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-800">
                Tagged Standards ({activeSelectedIds.length}/
                {VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX})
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
          {effectiveEntry && (
            <div className="text-xs text-slate-500">
              Last updated by{' '}
              <span className="font-medium text-slate-700">{effectiveEntry.updatedBy}</span>
              {formattedUpdatedAt ? ` on ${formattedUpdatedAt}` : ''}
            </div>
          )}
          {linkError && (
            <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700">
              {linkError}
            </div>
          )}
          {saveError && (
            <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700">
              {saveError}
            </div>
          )}

          {effectiveEntry && confirmDelete && isMultiDaySeries ? (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 space-y-2.5">
              <div className="text-xs font-semibold text-red-900">
                {detectedSeries
                  ? `This day is part of a ${detectedSeries.dates.length}-day series (${formatShortDate(detectedSeries.startDate)} – ${formatShortDate(detectedSeries.endDate)}). Choose what to remove:`
                  : 'Choose what to remove:'}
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
                {detectedSeries && (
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
                {effectiveEntry &&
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
                  disabled={saving}
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer disabled:opacity-50"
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
      </aside>

      {onCreateLabEquipment &&
        onUpdateLabEquipment &&
        onDeleteLabEquipment &&
        onSeedStarterLabEquipment && (
          <LabEquipmentManagerModal
            open={labManagerOpen}
            initialLabRoom={labRoom}
            labEquipment={labEquipment}
            canEdit={canEditLabEquipment}
            onClose={() => setLabManagerOpen(false)}
            onCreateItem={onCreateLabEquipment}
            onUpdateItem={onUpdateLabEquipment}
            onDeleteItem={onDeleteLabEquipment}
            onSeedStarterItems={onSeedStarterLabEquipment}
          />
        )}
    </div>
  );
}

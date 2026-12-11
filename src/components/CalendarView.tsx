import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  ArrowLeftRight,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  FlaskConical,
  GripVertical,
  Layers,
  Link2,
  Loader2,
  Lock,
  MoreHorizontal,
  Plus,
  Printer,
  RotateCcw,
  SlidersHorizontal,
  Table2,
  Users,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import type {
  BatchEntryOperation,
  LessonDockCreateInput,
} from '../services/pacingService';
import type {
  CalendarDoc,
  CourseTeacherDoc,
  CourseUnitDoc,
  EntryDoc,
  LabEquipmentDoc,
  LabRoomId,
  LessonDockItemDoc,
  NgssFilter,
  NonStudentDay,
  SchoolEventDoc,
  SchoolYearConfigDoc,
  StandardDoc,
  SyncState,
  TeacherColorKey,
  TeacherEntryDoc,
  TeacherScope,
} from '../types/pacing';
import {
  buildUndoOperationsFromSnapshot,
  computeCalendarToCalendarMovePlan,
  computeDockToCalendarPlacePlan,
  computeSendCalendarToDockPlan,
  entryHasContentForScope,
  extractDockPayloadFromEntry,
  resolveSourceDatesForArrange,
  type ArrangeDropMode,
  type ArrangeExecutionPlan,
  type ArrangeUndoSnapshot,
  type ArrangeUnitMode,
} from '../utils/arrangeUtils';
import {
  buildMonthGrid,
  buildSchoolYearMonths,
  entryHasAnyContent,
  findLabBookingConflicts,
  formatLongDate,
  formatSchoolYearLabel,
  formatShortDate,
  getDefaultLabRoomForCalendar,
  getDefaultWeekStartForMonth,
  getLockableAssessmentTags,
  getMondayOfWeek,
  getNonStudentCellStyle,
  getQuarterForDate,
  getTodayIso,
  getUnitsForDate,
  hasLabDayTag,
  isCourseUsingTeacherSubCalendars,
  isEntryDateLocked,
  LAB_ROOM_LABELS,
  matchesNgssFilter,
  resolveEntryLabRoom,
  TEACHER_COLOR_THEMES,
  teacherEntryToEntryDoc,
} from '../utils/calendarUtils';
import {
  exportCalendarToGoogleSheets,
  exportCalendarToXlsx,
} from '../utils/exportUtils';
import {
  CopyColleagueBlockModal,
  type CopyColleagueSourceDay,
} from './CopyColleagueBlockModal';
import { CourseComboBadge } from './CourseComboBadge';
import { CourseUnitsModal } from './CourseUnitsModal';
import {
  DayHoverPopover,
  useDayHoverPreview,
  type DayHoverItem,
} from './DayHoverPopover';
import { DayTagBadge, getDayTagTheme } from './DayTagBadge';
import { LabEquipmentManagerModal } from './LabEquipmentManagerModal';
import { LessonDockPanel } from './LessonDockPanel';
import { NgssToggle } from './NgssToggle';
import { SchoolCalendarComparePane } from './SchoolCalendarComparePane';
import { StandardCodePill } from './StandardBadge';
import { WeekAgendaView } from './WeekAgendaView';

interface CalendarViewProps {
  user: User;
  isAdmin?: boolean;
  canEditLabEquipment?: boolean;
  calendar: CalendarDoc | undefined;
  calendars?: CalendarDoc[];
  yearConfig: SchoolYearConfigDoc;
  availableSchoolYears: string[];
  entries: EntryDoc[];
  courseTeachers?: CourseTeacherDoc[];
  teacherEntries?: TeacherEntryDoc[];
  courseUnits?: CourseUnitDoc[];
  viewTeacherId?: string | null;
  onChangeViewTeacherId?: (teacherId: string | null) => void;
  onOpenCourseTeachersModal?: (calendarId: string) => void;
  standards: StandardDoc[];
  labEquipment?: LabEquipmentDoc[];
  lessonDockItems?: LessonDockItemDoc[];
  monthKey: string;
  onChangeMonth: (monthKey: string) => void;
  showWeekends: boolean;
  onToggleWeekends: () => void;
  ngssFilter: NgssFilter;
  onChangeNgssFilter: (next: NgssFilter) => void;
  syncState: SyncState;
  onSelectDate: (dateStr: string, targetTeacherId?: string | 'shared') => void;
  onCopyCoursePacing: (
    sourceSchoolYear: string,
    targetStartDate: string
  ) => Promise<number>;
  onCopyColleagueBlock?: (params: {
    calendarId: string;
    sourceDays: CopyColleagueSourceDay[];
    targetTeacherId: string;
    targetStartDate: string;
    overwriteExisting: boolean;
  }) => Promise<{ copiedCount: number; startDate: string; endDate: string }>;
  onCreateCourseUnit?: (data: {
    calendarId: string;
    teacherId?: string;
    title: string;
    colorKey: TeacherColorKey;
    startDate: string;
    endDate: string;
    notes?: string;
  }) => Promise<string>;
  onUpdateCourseUnit?: (
    unitId: string,
    data: {
      teacherId?: string;
      title: string;
      colorKey: TeacherColorKey;
      startDate: string;
      endDate: string;
      notes?: string;
    }
  ) => Promise<void>;
  onDeleteCourseUnit?: (unitId: string) => Promise<void>;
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
  onExecuteArrangeOperations?: (plan: {
    teacherId?: string;
    entryOps: BatchEntryOperation[];
    dockCreates: LessonDockCreateInput[];
    dockDeletes: string[];
  }) => Promise<void>;
  onDeleteLessonDockItem?: (itemId: string) => Promise<void>;
  schoolEvents?: SchoolEventDoc[];
  onOpenSchoolCalendar?: () => void;
}

export function CalendarView({
  user,
  isAdmin = false,
  canEditLabEquipment = false,
  calendar,
  calendars = [],
  yearConfig,
  availableSchoolYears,
  entries,
  courseTeachers = [],
  teacherEntries = [],
  courseUnits = [],
  viewTeacherId = null,
  onChangeViewTeacherId,
  onOpenCourseTeachersModal,
  standards,
  labEquipment = [],
  lessonDockItems = [],
  monthKey,
  onChangeMonth,
  showWeekends,
  onToggleWeekends,
  ngssFilter,
  onChangeNgssFilter,
  syncState,
  onSelectDate,
  onCopyCoursePacing,
  onCopyColleagueBlock,
  onCreateCourseUnit,
  onUpdateCourseUnit,
  onDeleteCourseUnit,
  onCreateLabEquipment,
  onUpdateLabEquipment,
  onDeleteLabEquipment,
  onSeedStarterLabEquipment,
  onExecuteArrangeOperations,
  onDeleteLessonDockItem,
  schoolEvents = [],
  onOpenSchoolCalendar,
}: CalendarViewProps) {
  const months = useMemo(
    () => buildSchoolYearMonths(yearConfig.startMonth, yearConfig.endMonth),
    [yearConfig.startMonth, yearConfig.endMonth]
  );

  const monthIdx = months.findIndex((m) => m.key === monthKey);
  const currentMonth = months[monthIdx >= 0 ? monthIdx : 0];
  const todayIso = getTodayIso();

  const [viewMode, setViewMode] = useState<'month' | 'week'>('month');
  const [weekAnchorDate, setWeekAnchorDate] = useState<string>(() =>
    getDefaultWeekStartForMonth(currentMonth.key, todayIso)
  );
  const lastWeekSyncMonthRef = useRef<string | null>(null);

  useEffect(() => {
    if (lastWeekSyncMonthRef.current === currentMonth.key) {
      lastWeekSyncMonthRef.current = null;
      return;
    }
    setWeekAnchorDate(getDefaultWeekStartForMonth(currentMonth.key, todayIso));
  }, [currentMonth.key, todayIso]);

  const handleWeekAnchorChange = useCallback(
    (nextDateStr: string) => {
      const nextMonday = getMondayOfWeek(nextDateStr);
      setWeekAnchorDate(nextMonday);

      // Keep parent month dropdown in sync when navigating across month boundaries
      const [y, m, d] = nextMonday.split('-').map(Number);
      const wedDate = new Date(y, (m || 1) - 1, (d || 1) + 2);
      const wedMonthKey = `${wedDate.getFullYear()}-${String(wedDate.getMonth() + 1).padStart(2, '0')}`;
      const mondayMonthKey = nextMonday.slice(0, 7);
      const targetMonthKey = months.some((mo) => mo.key === wedMonthKey)
        ? wedMonthKey
        : months.some((mo) => mo.key === mondayMonthKey)
        ? mondayMonthKey
        : null;

      if (targetMonthKey && targetMonthKey !== currentMonth.key) {
        lastWeekSyncMonthRef.current = targetMonthKey;
        onChangeMonth(targetMonthKey);
      }
    },
    [months, currentMonth.key, onChangeMonth]
  );

  const [displayMenuOpen, setDisplayMenuOpen] = useState(false);
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
  const [exporting, setExporting] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportedSheetResult, setExportedSheetResult] = useState<{
    title: string;
    url: string;
  } | null>(null);
  const displayMenuRef = useRef<HTMLDivElement>(null);
  const toolsMenuRef = useRef<HTMLDivElement>(null);

  const [copyModalOpen, setCopyModalOpen] = useState(false);
  const otherYears = useMemo(
    () => availableSchoolYears.filter((y) => y !== yearConfig.schoolYear),
    [availableSchoolYears, yearConfig.schoolYear]
  );
  const [copySourceYear, setCopySourceYear] = useState(() => otherYears[0] || '');
  const [copyStartDate, setCopyStartDate] = useState(yearConfig.quarters.q1.start);
  const [copyingPacing, setCopyingPacing] = useState(false);
  const [copyNotice, setCopyNotice] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);

  const calCourseTeachers = useMemo(() => {
    if (!calendar) return [];
    return courseTeachers
      .filter((t) => t.calendarId === calendar.id)
      .sort((a, b) => a.order - b.order || a.displayName.localeCompare(b.displayName));
  }, [courseTeachers, calendar]);

  const usesTeacherSubCalendars = Boolean(
    calendar && isCourseUsingTeacherSubCalendars(calendar, calCourseTeachers)
  );

  const resolvedViewTeacherId = useMemo(() => {
    if (!usesTeacherSubCalendars) return null;
    if (viewTeacherId === '__shared__') return '__shared__';
    if (viewTeacherId && calCourseTeachers.some((t) => t.id === viewTeacherId)) {
      return viewTeacherId;
    }
    return null;
  }, [usesTeacherSubCalendars, viewTeacherId, calCourseTeachers]);

  const activeTeacher = useMemo(
    () =>
      resolvedViewTeacherId && resolvedViewTeacherId !== '__shared__'
        ? calCourseTeachers.find((t) => t.id === resolvedViewTeacherId) || null
        : null,
    [resolvedViewTeacherId, calCourseTeachers]
  );

  const isRollUpMode = Boolean(
    usesTeacherSubCalendars && resolvedViewTeacherId === null && calCourseTeachers.length > 0
  );
  const [compareColleagueId, setCompareColleagueId] = useState<string | null>(null);
  const [compareSchoolCalendar, setCompareSchoolCalendar] = useState<boolean>(false);
  const colleagueOptions = useMemo(
    () =>
      activeTeacher
        ? calCourseTeachers.filter((t) => t.id !== activeTeacher.id)
        : [],
    [activeTeacher, calCourseTeachers]
  );
  const compareColleague = useMemo(
    () =>
      activeTeacher && compareColleagueId
        ? colleagueOptions.find((t) => t.id === compareColleagueId) || null
        : null,
    [activeTeacher, compareColleagueId, colleagueOptions]
  );

  // Google Calendar-style overlays, Copy Colleague Block & Units
  const [overlayShowShared, setOverlayShowShared] = useState<boolean>(true);
  const [overlayColleagueIds, setOverlayColleagueIds] = useState<string[]>([]);
  const [copyColleagueTarget, setCopyColleagueTarget] = useState<{
    sourceTeacher: CourseTeacherDoc;
    sourceDate: string;
  } | null>(null);
  const [unitsModalOpen, setUnitsModalOpen] = useState(false);

  const calCourseUnits = useMemo(
    () => (calendar ? courseUnits.filter((u) => u.calendarId === calendar.id) : []),
    [courseUnits, calendar]
  );

  const [labPopupTarget, setLabPopupTarget] = useState<{
    dateStr: string;
    teacherId?: string;
  } | null>(null);
  const [labManagerOpen, setLabManagerOpen] = useState(false);
  const [labManagerRoom, setLabManagerRoom] = useState<LabRoomId>(() =>
    getDefaultLabRoomForCalendar(calendar)
  );

  // Arrange Mode & Lesson Dock state
  type ArrangeSource =
    | { kind: 'calendar'; date: string }
    | { kind: 'dock'; item: LessonDockItemDoc };
  type ArrangeUnitPreference = 'ask' | ArrangeUnitMode;
  type PendingMultiDayChoice = {
    sourceDate: string;
    seriesDates: string[];
    title: string;
    destination: { kind: 'calendar'; targetDate: string } | { kind: 'dock' };
  };

  const [arrangeMode, setArrangeMode] = useState(false);
  const [unitPreference, setUnitPreference] = useState<ArrangeUnitPreference>('ask');
  const [dropMode, setDropMode] = useState<ArrangeDropMode>('swap');
  const [dragSource, setDragSource] = useState<ArrangeSource | null>(null);
  const [pickedSource, setPickedSource] = useState<ArrangeSource | null>(null);
  const [dragOverDate, setDragOverDate] = useState<string | null>(null);
  const [dockDropOver, setDockDropOver] = useState(false);
  const [arrangeBusy, setArrangeBusy] = useState(false);
  const [arrangeNotice, setArrangeNotice] = useState<string | null>(null);
  const [arrangeError, setArrangeError] = useState<string | null>(null);
  const [pendingMultiDayChoice, setPendingMultiDayChoice] =
    useState<PendingMultiDayChoice | null>(null);
  const [rememberMultiDayChoice, setRememberMultiDayChoice] = useState(false);
  const [pendingAssessmentPlan, setPendingAssessmentPlan] =
    useState<ArrangeExecutionPlan | null>(null);
  const [undoStack, setUndoStack] = useState<ArrangeUndoSnapshot[]>([]);

  const {
    preview: dayHoverPreview,
    schedulePreview: scheduleDayHover,
    clearPreview: clearDayHover,
  } = useDayHoverPreview(arrangeMode);

  useEffect(() => {
    setLabPopupTarget(null);
    setCompareColleagueId(null);
    setOverlayColleagueIds([]);
    setCopyColleagueTarget(null);
    setUnitsModalOpen(false);
    setCopyModalOpen(false);
    setCopyNotice(null);
    setCopyError(null);
    setDisplayMenuOpen(false);
    setToolsMenuOpen(false);
    setExportError(null);
    setExportedSheetResult(null);
    setLabManagerOpen(false);
    setLabManagerRoom(getDefaultLabRoomForCalendar(calendar));
    setDragSource(null);
    setPickedSource(null);
    setDragOverDate(null);
    setDockDropOver(false);
    setArrangeNotice(null);
    setArrangeError(null);
    setPendingMultiDayChoice(null);
    setRememberMultiDayChoice(false);
    setPendingAssessmentPlan(null);
  }, [calendar?.id]);

  useEffect(() => {
    setDragSource(null);
    setPickedSource(null);
    setDragOverDate(null);
    setDockDropOver(false);
    setArrangeError(null);
    setPendingMultiDayChoice(null);
    setPendingAssessmentPlan(null);
    clearDayHover();
  }, [resolvedViewTeacherId, clearDayHover]);

  useEffect(() => {
    if (!labPopupTarget || labManagerOpen) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLabPopupTarget(null);
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [labPopupTarget, labManagerOpen]);

  useEffect(() => {
    setCopyStartDate(yearConfig.quarters.q1.start);
    if (!otherYears.includes(copySourceYear)) {
      setCopySourceYear(otherYears[0] || '');
    }
  }, [yearConfig.schoolYear, yearConfig.quarters.q1.start, otherYears, copySourceYear]);

  useEffect(() => {
    setDisplayMenuOpen(false);
    setToolsMenuOpen(false);
  }, [calendar?.id, yearConfig.schoolYear]);

  useEffect(() => {
    if (!displayMenuOpen && !toolsMenuOpen) return;
    function handleOutside(e: MouseEvent) {
      const target = e.target as Node;
      if (displayMenuRef.current && !displayMenuRef.current.contains(target)) {
        setDisplayMenuOpen(false);
      }
      if (toolsMenuRef.current && !toolsMenuRef.current.contains(target)) {
        setToolsMenuOpen(false);
      }
    }
    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setDisplayMenuOpen(false);
        setToolsMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [displayMenuOpen, toolsMenuOpen]);

  const weeks = buildMonthGrid(currentMonth.year, currentMonth.monthIndex, showWeekends);
  const dayHeaders = showWeekends
    ? ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
    : ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];

  const entryMap = new Map<string, EntryDoc>();
  for (const e of entries) {
    if (calendar && e.calendarId === calendar.id) {
      entryMap.set(e.date, e);
    }
  }

  const calTeacherEntries = useMemo(
    () =>
      calendar
        ? teacherEntries.filter((te) => te.calendarId === calendar.id)
        : [],
    [calendar, teacherEntries]
  );

  const teacherEntriesByDate = useMemo(() => {
    const map = new Map<string, Map<string, TeacherEntryDoc>>();
    for (const te of calTeacherEntries) {
      let inner = map.get(te.date);
      if (!inner) {
        inner = new Map<string, TeacherEntryDoc>();
        map.set(te.date, inner);
      }
      inner.set(te.teacherId, te);
    }
    return map;
  }, [calTeacherEntries]);

  const courseHasZeroEntries = entryMap.size === 0 && calTeacherEntries.length === 0;

  const standardMap = new Map<string, StandardDoc>();
  for (const s of standards) {
    if (calendar && s.calendarId === calendar.id) {
      standardMap.set(s.id, s);
    }
  }

  const nonStudentMap = useMemo(() => {
    const map = new Map<string, NonStudentDay>();
    for (const ns of yearConfig.nonStudentDays) {
      map.set(ns.date, ns);
    }
    return map;
  }, [yearConfig.nonStudentDays]);

  const monthQuarters = useMemo(() => {
    const qs = new Set<string>();
    for (const week of weeks) {
      for (const cell of week) {
        if (!cell.isCurrentMonth) continue;
        const q = getQuarterForDate(cell.dateStr, yearConfig.quarters);
        if (q) qs.add(q);
      }
    }
    return Array.from(qs);
  }, [weeks, yearConfig.quarters]);

  const labEquipmentMap = useMemo(() => {
    const map = new Map<string, LabEquipmentDoc>();
    for (const item of labEquipment) {
      map.set(item.id, item);
    }
    return map;
  }, [labEquipment]);

  const calendarById = useMemo(() => {
    const map = new Map<string, CalendarDoc>();
    for (const c of calendars) {
      map.set(c.id, c);
    }
    return map;
  }, [calendars]);

  const labPopupDetails = useMemo(() => {
    if (!labPopupTarget || !calendar?.isScience) return null;
    const targetEntry: EntryDoc | undefined = labPopupTarget.teacherId
      ? (() => {
          const match = teacherEntries.find(
            (te) =>
              te.calendarId === calendar.id &&
              te.teacherId === labPopupTarget.teacherId &&
              te.date === labPopupTarget.dateStr
          );
          return match ? teacherEntryToEntryDoc(match) : undefined;
        })()
      : entries.find(
          (e) => e.calendarId === calendar.id && e.date === labPopupTarget.dateStr
        );
    if (!targetEntry || !hasLabDayTag(targetEntry.dayTag)) return null;

    const targetTeacherDoc = labPopupTarget.teacherId
      ? calCourseTeachers.find((t) => t.id === labPopupTarget.teacherId)
      : undefined;

    const room = resolveEntryLabRoom(targetEntry, calendar);
    const selectedItems = (targetEntry.labEquipmentIds || [])
      .map((id) => labEquipmentMap.get(id))
      .filter((item): item is LabEquipmentDoc => Boolean(item))
      .sort((a, b) => a.name.localeCompare(b.name));
    const selectedIdSet = new Set(selectedItems.map((i) => i.id));

    const overlappingItemCourses = new Map<string, string[]>();
    const sameRoomCourses: Array<{
      key: string;
      courseName: string;
      topic: string;
      items: LabEquipmentDoc[];
    }> = [];

    for (const other of entries) {
      if (other.date !== labPopupTarget.dateStr) continue;
      if (other.calendarId === calendar.id && !labPopupTarget.teacherId) continue;
      const otherCal = calendarById.get(other.calendarId);
      if (!otherCal?.isScience || !hasLabDayTag(other.dayTag)) continue;
      if (resolveEntryLabRoom(other, otherCal) !== room) continue;

      const label =
        other.calendarId === calendar.id
          ? `${otherCal.name} (Shared)`
          : otherCal.name;
      const otherItems = (other.labEquipmentIds || [])
        .map((id) => labEquipmentMap.get(id))
        .filter((item): item is LabEquipmentDoc => Boolean(item))
        .sort((a, b) => a.name.localeCompare(b.name));

      for (const item of otherItems) {
        if (selectedIdSet.has(item.id)) {
          const existing = overlappingItemCourses.get(item.id) || [];
          existing.push(label);
          overlappingItemCourses.set(item.id, existing);
        }
      }

      sameRoomCourses.push({
        key: `shared-${otherCal.id}`,
        courseName: label,
        topic: other.topic || '',
        items: otherItems,
      });
    }

    for (const te of teacherEntries) {
      if (te.date !== labPopupTarget.dateStr) continue;
      if (
        te.calendarId === calendar.id &&
        labPopupTarget.teacherId === te.teacherId
      ) {
        continue;
      }
      const otherCal = calendarById.get(te.calendarId);
      if (!otherCal?.isScience || !hasLabDayTag(te.dayTag)) continue;
      if (resolveEntryLabRoom(te, otherCal) !== room) continue;

      const tDoc = courseTeachers.find((t) => t.id === te.teacherId);
      const label = tDoc ? `${otherCal.name} (${tDoc.shortLabel})` : otherCal.name;
      const otherItems = (te.labEquipmentIds || [])
        .map((id) => labEquipmentMap.get(id))
        .filter((item): item is LabEquipmentDoc => Boolean(item))
        .sort((a, b) => a.name.localeCompare(b.name));

      for (const item of otherItems) {
        if (selectedIdSet.has(item.id)) {
          const existing = overlappingItemCourses.get(item.id) || [];
          existing.push(label);
          overlappingItemCourses.set(item.id, existing);
        }
      }

      sameRoomCourses.push({
        key: `teacher-${te.id}`,
        courseName: label,
        topic: te.topic || '',
        items: otherItems,
      });
    }

    return {
      dateStr: labPopupTarget.dateStr,
      teacherId: labPopupTarget.teacherId,
      teacherName: targetTeacherDoc?.displayName,
      entry: targetEntry,
      room,
      selectedItems,
      overlappingItemCourses,
      sameRoomCourses,
    };
  }, [
    labPopupTarget,
    calendar,
    entries,
    teacherEntries,
    courseTeachers,
    calCourseTeachers,
    labEquipmentMap,
    calendarById,
  ]);

  const canManageLabEquipment = Boolean(
    onCreateLabEquipment &&
      onUpdateLabEquipment &&
      onDeleteLabEquipment &&
      onSeedStarterLabEquipment
  );

  const canUseArrangeMode = Boolean(
    calendar && onExecuteArrangeOperations && onDeleteLessonDockItem
  );
  const arrangeDisabledInRollUp = Boolean(arrangeMode && isRollUpMode);
  const effectiveArrangeScope: TeacherScope = 'all';

  const arrangeEntries = useMemo(() => {
    if (!calendar) return [] as EntryDoc[];
    if (activeTeacher) {
      return calTeacherEntries
        .filter((te) => te.teacherId === activeTeacher.id)
        .map(teacherEntryToEntryDoc);
    }
    return entries.filter((e) => e.calendarId === calendar.id);
  }, [calendar, activeTeacher, calTeacherEntries, entries]);

  const arrangeExternalLockedEntries = useMemo(() => {
    if (!calendar || !activeTeacher) return [] as EntryDoc[];
    return entries.filter(
      (e) => e.calendarId === calendar.id && isEntryDateLocked(e)
    );
  }, [calendar, activeTeacher, entries]);

  const calendarUndoStack = useMemo(
    () =>
      calendar
        ? undoStack.filter(
            (u) =>
              u.calendarId === calendar.id &&
              (activeTeacher ? u.teacherId === activeTeacher.id : !u.teacherId)
          )
        : [],
    [undoStack, calendar, activeTeacher]
  );

  const activeSeriesDates = useMemo(() => {
    const activeCalSource =
      dragSource?.kind === 'calendar'
        ? dragSource.date
        : pickedSource?.kind === 'calendar'
        ? pickedSource.date
        : null;
    if (!arrangeMode || arrangeDisabledInRollUp || !activeCalSource || !calendar) {
      return [] as string[];
    }
    return resolveSourceDatesForArrange({
      calendar,
      anchorDate: activeCalSource,
      entries: arrangeEntries,
      yearConfig,
      unitMode: 'block',
      teacherScope: effectiveArrangeScope,
    });
  }, [
    arrangeMode,
    arrangeDisabledInRollUp,
    dragSource,
    pickedSource,
    calendar,
    arrangeEntries,
    yearConfig,
    effectiveArrangeScope,
  ]);

  const highlightedSourceDates = useMemo(() => {
    const activeCalSource =
      dragSource?.kind === 'calendar'
        ? dragSource.date
        : pickedSource?.kind === 'calendar'
        ? pickedSource.date
        : null;
    if (!arrangeMode || arrangeDisabledInRollUp || !activeCalSource) {
      return new Set<string>();
    }
    if (unitPreference === 'block') {
      return new Set(activeSeriesDates);
    }
    return new Set([activeCalSource]);
  }, [
    arrangeMode,
    arrangeDisabledInRollUp,
    dragSource,
    pickedSource,
    unitPreference,
    activeSeriesDates,
  ]);

  const siblingSeriesDates = useMemo(() => {
    if (
      !arrangeMode ||
      arrangeDisabledInRollUp ||
      unitPreference !== 'ask' ||
      activeSeriesDates.length <= 1
    ) {
      return new Set<string>();
    }
    const set = new Set<string>();
    for (const d of activeSeriesDates) {
      if (!highlightedSourceDates.has(d)) {
        set.add(d);
      }
    }
    return set;
  }, [
    arrangeMode,
    arrangeDisabledInRollUp,
    unitPreference,
    activeSeriesDates,
    highlightedSourceDates,
  ]);

  const commitArrangePlan = useCallback(
    async (plan: ArrangeExecutionPlan) => {
      if (!onExecuteArrangeOperations || !calendar) return;
      setArrangeBusy(true);
      setArrangeError(null);
      try {
        await onExecuteArrangeOperations({
          teacherId: plan.undoSnapshot.teacherId,
          entryOps: plan.entryOps,
          dockCreates: plan.dockCreates,
          dockDeletes: plan.dockDeletes,
        });
        setPendingAssessmentPlan(null);
        setUndoStack((prev) => [plan.undoSnapshot, ...prev.slice(0, 14)]);

        let noticeText = plan.summary;
        if (calendar.isScience) {
          const movedLabDates: string[] = [];
          for (const op of plan.entryOps) {
            if (op.kind === 'set' && hasLabDayTag(op.dayTag)) {
              const conflicts = findLabBookingConflicts({
                dateStr: op.date,
                labRoom: op.labRoom || getDefaultLabRoomForCalendar(calendar),
                labEquipmentIds: op.labEquipmentIds || [],
                currentCalendarId: calendar.id,
                currentTeacherId: plan.undoSnapshot.teacherId,
                calendars,
                entries,
                courseTeachers,
                teacherEntries,
                labEquipment,
              });
              if (conflicts.length > 0) {
                movedLabDates.push(formatShortDate(op.date));
              }
            }
          }
          if (movedLabDates.length > 0) {
            noticeText += ` · Warning: Shared lab room/equipment overlap on ${movedLabDates.join(', ')}.`;
          }
        }
        setArrangeNotice(noticeText);
      } catch (err) {
        setArrangeError(
          err instanceof Error
            ? err.message
            : 'Unable to save calendar arrangement.'
        );
      } finally {
        setArrangeBusy(false);
      }
    },
    [
      onExecuteArrangeOperations,
      calendar,
      calendars,
      entries,
      courseTeachers,
      teacherEntries,
      labEquipment,
    ]
  );

  const runArrangePlan = useCallback(
    async (plan: ArrangeExecutionPlan) => {
      setDragSource(null);
      setPickedSource(null);
      setDragOverDate(null);
      setDockDropOver(false);

      if (plan.blockedReason) {
        setArrangeNotice(null);
        setArrangeError(plan.blockedReason);
        return;
      }

      if (
        plan.entryOps.length === 0 &&
        plan.dockCreates.length === 0 &&
        plan.dockDeletes.length === 0
      ) {
        return;
      }

      if (plan.affectedAssessments.length > 0) {
        setArrangeError(null);
        setPendingAssessmentPlan(plan);
        return;
      }

      await commitArrangePlan(plan);
    },
    [commitArrangePlan]
  );

  const executeCalendarMoveOrDock = useCallback(
    async (
      sourceDate: string,
      destination: { kind: 'calendar'; targetDate: string } | { kind: 'dock' },
      chosenUnit: ArrangeUnitMode
    ) => {
      if (!calendar || arrangeDisabledInRollUp) return;
      if (destination.kind === 'dock') {
        const plan = computeSendCalendarToDockPlan({
          calendar,
          yearConfig,
          entries: arrangeEntries,
          anchorDate: sourceDate,
          unitMode: chosenUnit,
          teacherScope: effectiveArrangeScope,
          teacherId: activeTeacher?.id,
        });
        await runArrangePlan(plan);
        return;
      }

      const plan = computeCalendarToCalendarMovePlan({
        calendar,
        yearConfig,
        entries: arrangeEntries,
        sourceAnchorDate: sourceDate,
        targetStartDate: destination.targetDate,
        unitMode: chosenUnit,
        dropMode,
        teacherScope: effectiveArrangeScope,
        teacherId: activeTeacher?.id,
        externalLockedEntries: arrangeExternalLockedEntries,
      });
      await runArrangePlan(plan);
    },
    [
      calendar,
      arrangeDisabledInRollUp,
      yearConfig,
      arrangeEntries,
      effectiveArrangeScope,
      activeTeacher,
      arrangeExternalLockedEntries,
      dropMode,
      runArrangePlan,
    ]
  );

  const attemptCalendarMoveOrDock = useCallback(
    (
      sourceDate: string,
      destination: { kind: 'calendar'; targetDate: string } | { kind: 'dock' }
    ) => {
      setDragSource(null);
      setPickedSource(null);
      setDragOverDate(null);
      setDockDropOver(false);

      if (!calendar || arrangeDisabledInRollUp) return;
      if (
        destination.kind === 'calendar' &&
        destination.targetDate === sourceDate
      ) {
        return;
      }

      const seriesDates = resolveSourceDatesForArrange({
        calendar,
        anchorDate: sourceDate,
        entries: arrangeEntries,
        yearConfig,
        unitMode: 'block',
        teacherScope: effectiveArrangeScope,
      });

      if (unitPreference === 'ask' && seriesDates.length > 1) {
        const srcEntry = arrangeEntries.find(
          (e) => e.calendarId === calendar.id && e.date === sourceDate
        );
        const extracted = srcEntry
          ? extractDockPayloadFromEntry(srcEntry, effectiveArrangeScope)
          : undefined;
        const lessonTitle =
          extracted?.topic.trim() ||
          extracted?.dayTag.trim() ||
          'Multi-Day Lesson';

        setArrangeError(null);
        setRememberMultiDayChoice(false);
        setPendingMultiDayChoice({
          sourceDate,
          seriesDates,
          title: lessonTitle,
          destination,
        });
        return;
      }

      const chosenUnit: ArrangeUnitMode =
        unitPreference === 'block' ? 'block' : 'single';
      void executeCalendarMoveOrDock(sourceDate, destination, chosenUnit);
    },
    [
      calendar,
      arrangeDisabledInRollUp,
      arrangeEntries,
      yearConfig,
      effectiveArrangeScope,
      unitPreference,
      executeCalendarMoveOrDock,
    ]
  );

  const handleResolveMultiDayChoice = (chosenUnit: ArrangeUnitMode) => {
    if (!pendingMultiDayChoice) return;
    const { sourceDate, destination } = pendingMultiDayChoice;
    setPendingMultiDayChoice(null);
    if (rememberMultiDayChoice) {
      setUnitPreference(chosenUnit);
    }
    setRememberMultiDayChoice(false);
    void executeCalendarMoveOrDock(sourceDate, destination, chosenUnit);
  };

  const handleUndoLastArrange = useCallback(async () => {
    const latest = calendarUndoStack[0];
    if (!latest || !onExecuteArrangeOperations || arrangeBusy) return;
    const ops = buildUndoOperationsFromSnapshot(latest);
    setArrangeBusy(true);
    setArrangeError(null);
    setPickedSource(null);
    try {
      await onExecuteArrangeOperations({
        teacherId: latest.teacherId,
        ...ops,
      });
      setUndoStack((prev) => prev.filter((u) => u.id !== latest.id));
      setArrangeNotice(`Undid: ${latest.label}`);
    } catch (err) {
      setArrangeError(
        err instanceof Error
          ? err.message
          : 'Unable to undo last arrangement.'
      );
    } finally {
      setArrangeBusy(false);
    }
  }, [calendarUndoStack, onExecuteArrangeOperations, arrangeBusy]);

  useEffect(() => {
    if (!arrangeMode) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (pendingMultiDayChoice && !arrangeBusy) {
          setPendingMultiDayChoice(null);
          return;
        }
        if (pendingAssessmentPlan && !arrangeBusy) {
          setPendingAssessmentPlan(null);
          return;
        }
        if (pickedSource) {
          setPickedSource(null);
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
        const target = e.target as HTMLElement | null;
        const tag = target?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        if (
          !arrangeBusy &&
          !pendingMultiDayChoice &&
          !pendingAssessmentPlan &&
          !labPopupTarget &&
          !copyModalOpen &&
          !unitsModalOpen &&
          !copyColleagueTarget &&
          !labManagerOpen &&
          calendarUndoStack.length > 0
        ) {
          e.preventDefault();
          void handleUndoLastArrange();
        }
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [
    arrangeMode,
    arrangeBusy,
    pendingMultiDayChoice,
    pendingAssessmentPlan,
    pickedSource,
    labPopupTarget,
    copyModalOpen,
    unitsModalOpen,
    copyColleagueTarget,
    labManagerOpen,
    calendarUndoStack.length,
    handleUndoLastArrange,
  ]);

  const serializeDragPayload = (source: ArrangeSource): string => {
    if (source.kind === 'calendar') {
      return JSON.stringify({ kind: 'calendar', date: source.date });
    }
    return JSON.stringify({ kind: 'dock', itemId: source.item.id });
  };

  const resolveDropSource = (e: DragEvent<HTMLElement>): ArrangeSource | null => {
    if (dragSource) return dragSource;
    const raw = e.dataTransfer.getData('text/plain');
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as {
        kind?: string;
        date?: string;
        itemId?: string;
      };
      if (parsed.kind === 'calendar' && parsed.date) {
        return { kind: 'calendar', date: parsed.date };
      }
      if (parsed.kind === 'dock' && parsed.itemId) {
        const found = lessonDockItems.find((i) => i.id === parsed.itemId);
        if (found) return { kind: 'dock', item: found };
      }
    } catch {
      // Ignore malformed external drag text
    }
    return null;
  };

  const canPrev = monthIdx > 0;
  const canNext = monthIdx < months.length - 1;

  const handleRunExport = async (
    kind: 'xlsx' | 'sheets',
    scope: 'month' | 'year'
  ) => {
    if (!calendar) return;
    setToolsMenuOpen(false);
    setExportError(null);
    setExportedSheetResult(null);
    setExporting(`${kind}-${scope}`);
    try {
      const ctx = {
        calendar,
        yearConfig,
        entries,
        standards,
        labEquipment,
        courseTeachers: calCourseTeachers,
        teacherEntries,
        viewTeacherId: resolvedViewTeacherId,
        ngssFilter,
        showWeekends,
        scope,
        activeMonthKey: currentMonth.key,
      };
      if (kind === 'xlsx') {
        await exportCalendarToXlsx(ctx);
      } else {
        const res = await exportCalendarToGoogleSheets(user, ctx);
        setExportedSheetResult({ title: res.title, url: res.spreadsheetUrl });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Export failed.';
      setExportError(
        kind === 'sheets'
          ? `${msg} Tip: You can always use "Download .xlsx" and open it in Google Sheets.`
          : msg
      );
    } finally {
      setExporting(null);
    }
  };

  const handleConfirmCopyPacing = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!copySourceYear) return;
    setCopyingPacing(true);
    setCopyNotice(null);
    setCopyError(null);
    try {
      const count = await onCopyCoursePacing(copySourceYear, copyStartDate);
      setCopyModalOpen(false);
      setCopyNotice(
        count > 0
          ? `Copied ${count} instructional ${count === 1 ? 'day' : 'days'} from ${formatSchoolYearLabel(copySourceYear)}, skipping weekends and district non-student days.`
          : `No paced entries were found for this course in ${formatSchoolYearLabel(copySourceYear)}.`
      );
    } catch (err) {
      setCopyError(
        err instanceof Error ? err.message : 'Unable to copy prior year pacing.'
      );
    } finally {
      setCopyingPacing(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Print-Only PLC Header (Month Mode) */}
      {viewMode === 'month' && (
        <div className="hidden print-only mb-3 border-b border-slate-300 pb-2">
          <div className="flex items-baseline justify-between">
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-xl font-bold text-slate-900">
                  {calendar?.name || 'Course'} — {currentMonth.label}
                </h1>
                <CourseComboBadge calendar={calendar} compact />
              </div>
              <p className="text-xs text-slate-600 mt-0.5">
                {yearConfig.label} Middle School Pacing Calendar · {calendar?.category}
              </p>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-slate-700">
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-xs bg-indigo-600 inline-block" /> Essential
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-xs border border-slate-400 bg-white inline-block" /> Supporting
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-xs bg-amber-200 border border-amber-400 inline-block" /> Prerequisite
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Empty New-Year Course Copy Banner */}
      {courseHasZeroEntries && otherYears.length > 0 && (
        <div className="no-print bg-indigo-50/80 border border-indigo-200 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs text-indigo-950">
            <span className="font-semibold">Starting {yearConfig.label} for {calendar?.name}?</span>{' '}
            You can keep a clean slate or copy last year&apos;s pacing sequence mapped automatically
            onto {yearConfig.label} student days.
          </div>
          <button
            type="button"
            onClick={() => {
              setCopyError(null);
              setCopyModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 cursor-pointer shrink-0"
          >
            <Copy className="w-3.5 h-3.5" />
            Copy Pacing from Prior Year
          </button>
        </div>
      )}

      {copyNotice && (
        <div className="no-print bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-emerald-900">
          <span>{copyNotice}</span>
          <button
            type="button"
            onClick={() => setCopyNotice(null)}
            className="text-emerald-700 hover:text-emerald-950 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {exportedSheetResult && (
        <div className="no-print bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-emerald-900">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>
              Created Google Sheet: <strong>{exportedSheetResult.title}</strong>
            </span>
          </div>
          <div className="flex items-center gap-3">
            <a
              href={exportedSheetResult.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800"
            >
              Open in Google Sheets
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
            <button
              type="button"
              onClick={() => setExportedSheetResult(null)}
              className="text-emerald-700 hover:text-emerald-950 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {exportError && (
        <div className="no-print bg-red-50 border border-red-200 rounded-xl px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-red-800">
          <span>{exportError}</span>
          <button
            type="button"
            onClick={() => setExportError(null)}
            className="text-red-700 hover:text-red-950 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Workspace Toolbar */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl px-4 py-3">
        {/* Left: Month Selector + Quarter + Subject Filter */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={!canPrev}
              onClick={() => canPrev && onChangeMonth(months[monthIdx - 1].key)}
              aria-label="Previous month"
              className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <select
              aria-label="Select school year month"
              value={currentMonth.key}
              onChange={(e) => onChangeMonth(e.target.value)}
              className="px-2.5 py-1.5 text-sm font-semibold text-slate-900 bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-600 cursor-pointer"
            >
              {months.map((m) => (
                <option key={m.key} value={m.key}>
                  {m.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              disabled={!canNext}
              onClick={() => canNext && onChangeMonth(months[monthIdx + 1].key)}
              aria-label="Next month"
              className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {monthQuarters.length > 0 && (
            <span className="text-xs font-medium text-slate-500 whitespace-nowrap tabular-nums">
              {monthQuarters.join(' / ')}
            </span>
          )}

          <CourseComboBadge calendar={calendar} />

          {calendar?.isScience && (
            <NgssToggle value={ngssFilter} onChange={onChangeNgssFilter} />
          )}
        </div>

        {/* Right: Sync, Mode Toggle, Arrange, Display Popover, Tools Popover */}
        <div className="flex flex-wrap items-center gap-2">
          {(syncState === 'saving' || syncState === 'saved') && (
            <div className="flex items-center">
              {syncState === 'saving' && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-500">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Saving
                </span>
              )}
              {syncState === 'saved' && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Saved
                </span>
              )}
            </div>
          )}

          {/* Month vs Week / Sub-Plan Toggle */}
          <div
            role="group"
            aria-label="Calendar view mode"
            className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 shrink-0"
          >
            <button
              type="button"
              onClick={() => setViewMode('month')}
              className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                viewMode === 'month'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Month
            </button>
            <button
              type="button"
              onClick={() => {
                setViewMode('week');
                setCompareColleagueId(null);
                setArrangeMode(false);
                setDragSource(null);
                setPickedSource(null);
                setDragOverDate(null);
                setDockDropOver(false);
              }}
              className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                viewMode === 'week'
                  ? 'bg-white text-indigo-700 shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Week / Sub Plan
            </button>
          </div>

          {viewMode === 'month' && canUseArrangeMode && (
            <button
              type="button"
              onClick={() => {
                setArrangeMode((prev) => {
                  const next = !prev;
                  if (next) {
                    setCompareSchoolCalendar(false);
                    setCompareColleagueId(null);
                  }
                  return next;
                });
                setDragSource(null);
                setPickedSource(null);
                setDragOverDate(null);
                setDockDropOver(false);
                setArrangeError(null);
                setPendingMultiDayChoice(null);
                setPendingAssessmentPlan(null);
              }}
              title="Rearrange dates by dragging or clicking lessons and docking displaced events"
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                arrangeMode
                  ? 'bg-indigo-600 text-white border-indigo-600 hover:bg-indigo-700'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-indigo-50 hover:text-indigo-800 hover:border-indigo-300'
              }`}
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              {arrangeMode ? 'Done Arranging' : 'Arrange Dates'}
            </button>
          )}

          {/* Display Popover: Comparisons, Overlays, Weekends, Key */}
          {(() => {
            const activeOverlayCount =
              isAdmin && activeTeacher
                ? colleagueOptions.filter((c) => overlayColleagueIds.includes(c.id)).length
                : 0;
            const activeDisplayCount =
              (compareSchoolCalendar ? 1 : 0) +
              (activeTeacher && compareColleague ? 1 : 0) +
              (showWeekends ? 1 : 0) +
              activeOverlayCount +
              (activeTeacher && !overlayShowShared ? 1 : 0);

            return (
              <div className="relative" ref={displayMenuRef}>
                <button
                  type="button"
                  aria-expanded={displayMenuOpen}
                  onClick={() => {
                    setDisplayMenuOpen((p) => !p);
                    setToolsMenuOpen(false);
                  }}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    displayMenuOpen || activeDisplayCount > 0
                      ? 'bg-indigo-50 text-indigo-800 border-indigo-200 hover:bg-indigo-100'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>Display</span>
                  {activeDisplayCount > 0 && (
                    <span className="tabular-nums text-[11px] font-bold text-indigo-700">
                      ({activeDisplayCount})
                    </span>
                  )}
                </button>

                {displayMenuOpen && (
                  <div className="absolute right-0 mt-1.5 w-72 max-h-[75vh] overflow-y-auto bg-white border border-slate-200 rounded-xl shadow-lg z-40 p-2 space-y-2">
                    <div className="space-y-0.5">
                      <div className="px-2 py-1 text-[11px] font-semibold text-slate-400">
                        Side-by-Side Compare
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setCompareSchoolCalendar((prev) => {
                            const next = !prev;
                            if (next) {
                              setArrangeMode(false);
                              setDragSource(null);
                              setPickedSource(null);
                              setDragOverDate(null);
                              setDockDropOver(false);
                              setCompareColleagueId(null);
                            }
                            return next;
                          });
                          setDisplayMenuOpen(false);
                        }}
                        className={`w-full text-left px-2.5 py-1.5 text-xs font-medium rounded-lg flex items-center justify-between gap-2 cursor-pointer ${
                          compareSchoolCalendar
                            ? 'bg-indigo-50 text-indigo-800 font-semibold'
                            : 'text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <span className="inline-flex items-center gap-2">
                          <CalendarDays className="w-3.5 h-3.5 text-slate-500" />
                          School Calendar
                        </span>
                        {compareSchoolCalendar && <Check className="w-3.5 h-3.5 text-indigo-600" />}
                      </button>

                      {isAdmin && activeTeacher && colleagueOptions.length > 0 && (
                        <div className="px-2.5 py-1.5 space-y-1">
                          <label
                            htmlFor="course-compare-colleague"
                            className="block text-[11px] font-semibold text-slate-500"
                          >
                            Compare Colleague
                          </label>
                          <select
                            id="course-compare-colleague"
                            value={compareColleague?.id || ''}
                            onChange={(e) => {
                              const val = e.target.value || null;
                              setCompareColleagueId(val);
                              if (val) {
                                setCompareSchoolCalendar(false);
                                setViewMode('month');
                                setArrangeMode(false);
                                setDragSource(null);
                                setPickedSource(null);
                                setDragOverDate(null);
                                setDockDropOver(false);
                              }
                              setDisplayMenuOpen(false);
                            }}
                            className="w-full px-2.5 py-1 text-xs font-semibold bg-slate-50 border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:border-indigo-600 cursor-pointer"
                          >
                            <option value="">Off (Single View)</option>
                            {colleagueOptions.map((col) => (
                              <option key={col.id} value={col.id}>
                                vs. {col.displayName}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>

                    {activeTeacher && (
                      <div className="pt-1.5 border-t border-slate-100 space-y-0.5">
                        <div className="px-2 py-1 text-[11px] font-semibold text-slate-400">
                          Overlay on {activeTeacher.shortLabel}
                        </div>
                        <label className="w-full px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 rounded-lg flex items-center gap-2 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={overlayShowShared}
                            onChange={() => setOverlayShowShared((prev) => !prev)}
                            className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                          />
                          <span>Shared Events</span>
                        </label>

                        {isAdmin &&
                          colleagueOptions.map((col) => {
                            const checked = overlayColleagueIds.includes(col.id);
                            const cTheme =
                              TEACHER_COLOR_THEMES[col.colorKey] ||
                              TEACHER_COLOR_THEMES.emerald;
                            return (
                              <label
                                key={col.id}
                                className="w-full px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 rounded-lg flex items-center gap-2 cursor-pointer select-none"
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    setOverlayColleagueIds((prev) =>
                                      prev.includes(col.id)
                                        ? prev.filter((id) => id !== col.id)
                                        : [...prev, col.id]
                                    )
                                  }
                                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                                />
                                <span className={`w-2 h-2 rounded-full shrink-0 ${cTheme.dotBg}`} />
                                <span className="truncate">{col.displayName}</span>
                              </label>
                            );
                          })}
                      </div>
                    )}

                    <div className="pt-1.5 border-t border-slate-100 space-y-0.5">
                      <div className="px-2 py-1 text-[11px] font-semibold text-slate-400">
                        Options
                      </div>
                      <label className="w-full px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 rounded-lg flex items-center gap-2 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={showWeekends}
                          onChange={onToggleWeekends}
                          className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                        />
                        <span>Show Weekends</span>
                      </label>
                    </div>

                    <div className="pt-2 border-t border-slate-100 px-2 pb-1">
                      <div className="text-[11px] font-semibold text-slate-400 mb-1.5">
                        Standards Key
                      </div>
                      <div className="flex flex-wrap items-center gap-2.5 text-[11px] text-slate-600">
                        <span className="inline-flex items-center gap-1">
                          <StandardCodePill code="ESS" type="essential" />
                          <span>Essential</span>
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <StandardCodePill code="SUP" type="supporting" />
                          <span>Supporting</span>
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <StandardCodePill code="PRE" type="prerequisite" />
                          <span>Prereq</span>
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          {/* Tools & Export Menu */}
          <div className="relative" ref={toolsMenuRef}>
            <button
              type="button"
              disabled={Boolean(exporting)}
              aria-expanded={toolsMenuOpen}
              onClick={() => {
                setToolsMenuOpen((p) => !p);
                setDisplayMenuOpen(false);
              }}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 ${
                toolsMenuOpen
                  ? 'bg-slate-100 text-slate-900 border-slate-300'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {exporting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <MoreHorizontal className="w-3.5 h-3.5" />
              )}
              <span>{exporting ? 'Exporting...' : 'Tools'}</span>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
            </button>

            {toolsMenuOpen && (
              <div className="absolute right-0 mt-1.5 w-72 max-h-[75vh] overflow-y-auto bg-white border border-slate-200 rounded-xl shadow-lg z-40 p-2 space-y-1">
                {((calendar && onCreateCourseUnit) ||
                  (calendar?.isScience && canManageLabEquipment) ||
                  (isAdmin && calendar && onOpenCourseTeachersModal)) && (
                  <div className="space-y-0.5 pb-1.5 border-b border-slate-100">
                    <div className="px-2.5 py-1 text-[11px] font-semibold text-slate-400">
                      Course Planning &amp; Setup
                    </div>
                    {calendar && onCreateCourseUnit && (
                      <button
                        type="button"
                        onClick={() => {
                          setToolsMenuOpen(false);
                          setUnitsModalOpen(true);
                        }}
                        className="w-full text-left px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-indigo-50 hover:text-indigo-800 rounded-lg flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <span className="inline-flex items-center gap-2">
                          <Layers className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                          Manage Units
                        </span>
                        <span className="text-[11px] text-slate-500 tabular-nums">
                          {calCourseUnits.length}
                        </span>
                      </button>
                    )}

                    {calendar?.isScience && canManageLabEquipment && (
                      <button
                        type="button"
                        onClick={() => {
                          setToolsMenuOpen(false);
                          setLabManagerRoom(getDefaultLabRoomForCalendar(calendar));
                          setLabManagerOpen(true);
                        }}
                        className="w-full text-left px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-orange-50 hover:text-orange-900 rounded-lg flex items-center gap-2 cursor-pointer"
                      >
                        <FlaskConical className="w-3.5 h-3.5 text-orange-600 shrink-0" />
                        <span>{canEditLabEquipment ? 'Lab Equipment' : 'View Lab Equipment'}</span>
                      </button>
                    )}

                    {isAdmin && calendar && onOpenCourseTeachersModal && (
                      <button
                        type="button"
                        onClick={() => {
                          setToolsMenuOpen(false);
                          onOpenCourseTeachersModal(calendar.id);
                        }}
                        className="w-full text-left px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-indigo-50 hover:text-indigo-800 rounded-lg flex items-center gap-2 cursor-pointer"
                      >
                        <Users className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                        <span>
                          {usesTeacherSubCalendars
                            ? 'Manage Teacher Sub-Calendars'
                            : 'Enable Teacher Sub-Calendars'}
                        </span>
                      </button>
                    )}
                  </div>
                )}

                <div className="space-y-0.5 pt-0.5">
                  <div className="px-2.5 py-1 text-[11px] font-semibold text-slate-400">
                    Google Sheets (in your Drive)
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setToolsMenuOpen(false);
                      void handleRunExport('sheets', 'month');
                    }}
                    className="w-full text-left px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-indigo-50 hover:text-indigo-800 rounded-lg flex items-center gap-2 cursor-pointer"
                  >
                    <Table2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                    <span>Google Sheet — {currentMonth.shortLabel} only</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setToolsMenuOpen(false);
                      void handleRunExport('sheets', 'year');
                    }}
                    className="w-full text-left px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-indigo-50 hover:text-indigo-800 rounded-lg flex items-center gap-2 cursor-pointer"
                  >
                    <Table2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                    <span>Google Sheet — Full Year + Overview</span>
                  </button>
                </div>

                <div className="pt-1 border-t border-slate-100 space-y-0.5">
                  <div className="px-2.5 py-1 text-[11px] font-semibold text-slate-400">
                    Excel &amp; Print
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setToolsMenuOpen(false);
                      void handleRunExport('xlsx', 'month');
                    }}
                    className="w-full text-left px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 rounded-lg flex items-center gap-2 cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 text-indigo-700 shrink-0" />
                    <span>Download .xlsx — {currentMonth.shortLabel} only</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setToolsMenuOpen(false);
                      void handleRunExport('xlsx', 'year');
                    }}
                    className="w-full text-left px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 rounded-lg flex items-center gap-2 cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 text-indigo-700 shrink-0" />
                    <span>Download .xlsx — Full Year + Overview</span>
                  </button>
                  {viewMode === 'month' && (
                    <button
                      type="button"
                      onClick={() => {
                        setToolsMenuOpen(false);
                        window.print();
                      }}
                      className="w-full text-left px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 rounded-lg flex items-center gap-2 cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                      <span>Print Calendar</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Teacher Sub-Calendars Filter Strip (minimalist single line) */}
      {usesTeacherSubCalendars && (isAdmin || calCourseTeachers.length > 0) && calendar && (
        <div className="no-print bg-white border border-slate-200 rounded-xl px-4 py-2.5 flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-semibold text-slate-500 mr-1.5">
            Sub-Calendar:
          </span>
          <button
            type="button"
            onClick={() => onChangeViewTeacherId?.(null)}
            className={`px-2.5 py-1 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
              resolvedViewTeacherId === null
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
          >
            {isAdmin ? 'All Teachers (Roll-Up)' : 'Combined (Shared + Mine)'}
          </button>

          {calCourseTeachers.map((ct) => {
            const theme = TEACHER_COLOR_THEMES[ct.colorKey] || TEACHER_COLOR_THEMES.sky;
            const isSelected = resolvedViewTeacherId === ct.id;
            return (
              <button
                key={ct.id}
                type="button"
                onClick={() => onChangeViewTeacherId?.(ct.id)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                  isSelected
                    ? theme.tabActive
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    isSelected ? 'bg-white' : theme.dotBg
                  }`}
                />
                <span>{ct.displayName}</span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => onChangeViewTeacherId?.('__shared__')}
            className={`px-2.5 py-1 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
              resolvedViewTeacherId === '__shared__'
                ? 'bg-indigo-600 text-white border-indigo-600'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-indigo-50'
            }`}
          >
            Shared Events Only
          </button>
        </div>
      )}

      {/* Arrange Mode Control Strip (Month Mode Only) */}
      {viewMode === 'month' && arrangeMode && calendar && (
        <div className="no-print bg-indigo-50/80 border border-indigo-200 rounded-xl px-4 py-3 space-y-2.5">
          {arrangeDisabledInRollUp ? (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-indigo-950">
              <div className="space-y-0.5">
                <p className="font-bold">
                  Select a Teacher Tab (or Shared Events) to Arrange Dates
                </p>
                <p className="text-[11px] text-indigo-900/80">
                  {isAdmin
                    ? 'All Teachers (Roll-Up) combines every teacher\u2019s pacing into one read-only summary. Pick an individual teacher above to move their dates independently, or pick \u201cShared Events Only\u201d to rearrange subject-wide milestones.'
                    : 'Combined (Shared + Mine) shows your personal pacing together with Shared Events in a read-only summary. Pick your teacher tab above to move your personal dates, or pick \u201cShared Events Only\u201d to rearrange shared milestones.'}
                </p>
              </div>
              {calCourseTeachers[0] && (
                <button
                  type="button"
                  onClick={() => onChangeViewTeacherId?.(calCourseTeachers[0].id)}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer shrink-0"
                >
                  Switch to {calCourseTeachers[0].shortLabel}
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  {/* Ask / Single Day / Whole Block */}
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-bold text-indigo-950 uppercase tracking-wide">
                      Move Unit:
                    </span>
                    <div className="inline-flex rounded-lg border border-indigo-200 bg-white p-0.5">
                      <button
                        type="button"
                        disabled={arrangeBusy}
                        onClick={() => setUnitPreference('ask')}
                        className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                          unitPreference === 'ask'
                            ? 'bg-indigo-600 text-white'
                            : 'text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        Ask on Multi-Day
                      </button>
                      <button
                        type="button"
                        disabled={arrangeBusy}
                        onClick={() => setUnitPreference('single')}
                        className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                          unitPreference === 'single'
                            ? 'bg-indigo-600 text-white'
                            : 'text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        Single Day
                      </button>
                      <button
                        type="button"
                        disabled={arrangeBusy}
                        onClick={() => setUnitPreference('block')}
                        className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                          unitPreference === 'block'
                            ? 'bg-indigo-600 text-white'
                            : 'text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        Whole Block
                      </button>
                    </div>
                  </div>

                  {/* Swap / Bump / Lesson Dock */}
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-bold text-indigo-950 uppercase tracking-wide">
                      On Overlap:
                    </span>
                    <div className="inline-flex rounded-lg border border-indigo-200 bg-white p-0.5">
                      <button
                        type="button"
                        disabled={arrangeBusy}
                        onClick={() => setDropMode('swap')}
                        className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                          dropMode === 'swap'
                            ? 'bg-indigo-600 text-white'
                            : 'text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        Swap Places
                      </button>
                      <button
                        type="button"
                        disabled={arrangeBusy}
                        onClick={() => setDropMode('bump')}
                        className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                          dropMode === 'bump'
                            ? 'bg-indigo-600 text-white'
                            : 'text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        Bump &amp; Shift Dates
                      </button>
                      <button
                        type="button"
                        disabled={arrangeBusy}
                        onClick={() => setDropMode('dock')}
                        className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                          dropMode === 'dock'
                            ? 'bg-indigo-600 text-white'
                            : 'text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        Replace → Lesson Dock
                      </button>
                    </div>
                  </div>

                  {/* End Overlap mode */}
                </div>

                <div className="flex items-center gap-2">
                  {arrangeBusy && (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-700">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Updating...
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={calendarUndoStack.length === 0 || arrangeBusy}
                    onClick={() => void handleUndoLastArrange()}
                    title={
                      calendarUndoStack.length > 0
                        ? `Undo: ${calendarUndoStack[0].label} (Ctrl+Z)`
                        : 'Nothing to undo yet'
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-indigo-200 rounded-lg hover:bg-indigo-100/60 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Undo
                  </button>
                </div>
              </div>

              {pickedSource ? (
                <div className="bg-indigo-600 text-white rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-medium">
                    {pickedSource.kind === 'calendar'
                      ? `Picked up ${
                          unitPreference === 'block' && highlightedSourceDates.size > 1
                            ? `${highlightedSourceDates.size}-day block starting ${formatShortDate(pickedSource.date)}`
                            : activeSeriesDates.length > 1
                            ? `${formatShortDate(pickedSource.date)} (part of ${activeSeriesDates.length}-day series)`
                            : formatShortDate(pickedSource.date)
                        } — click a destination date on the calendar or "Park Selected Lesson Here" in Lesson Dock.`
                      : `Selected "${pickedSource.item.title}" (${pickedSource.item.days.length}d) from Lesson Dock — click a calendar date to place it.`}
                  </span>
                  <button
                    type="button"
                    onClick={() => setPickedSource(null)}
                    className="px-2 py-0.5 rounded bg-white/15 hover:bg-white/25 text-white font-semibold cursor-pointer"
                  >
                    Cancel (Esc)
                  </button>
                </div>
              ) : (
                <p className="text-[11px] text-indigo-900/80">
                  {activeTeacher
                    ? `Arranging ${activeTeacher.displayName}'s personal calendar. ${
                        dropMode === 'swap'
                          ? 'Drag onto another date to swap places, or park in the Lesson Dock.'
                          : dropMode === 'dock'
                          ? 'Overlapping lessons move into the Lesson Dock.'
                          : 'Overlapping lessons ripple forward to the next open day.'
                      } Locked assessments (yours or Subject-Wide Shared) stay fixed.`
                    : `Drag any lesson onto another date or into the Lesson Dock (or click to pick & place). ${
                        dropMode === 'swap'
                          ? 'Dropping onto another lesson swaps their places.'
                          : dropMode === 'dock'
                          ? 'Dropping onto another lesson parks the replaced lesson in the Lesson Dock.'
                          : 'Dropping onto another lesson bumps existing lessons forward.'
                      } Locked BM/PM/CA dates stay fixed, and standards pacing prompts are paused while arranging.`}
                </p>
              )}

              {arrangeError && (
                <div className="bg-red-50 border border-red-200 text-red-800 rounded-lg px-3 py-2 flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium">{arrangeError}</span>
                  <button
                    type="button"
                    onClick={() => setArrangeError(null)}
                    className="text-red-600 hover:text-red-900 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {arrangeNotice && !arrangeError && (
                <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-lg px-3 py-2 flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium">{arrangeNotice}</span>
                  <button
                    type="button"
                    onClick={() => setArrangeNotice(null)}
                    className="text-emerald-700 hover:text-emerald-950 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {viewMode === 'week' ? (
        <div
          className={
            compareSchoolCalendar
              ? 'grid grid-cols-1 xl:grid-cols-2 gap-4 items-start'
              : ''
          }
        >
          <WeekAgendaView
            mode="course"
            yearConfig={yearConfig}
            weekAnchorDate={weekAnchorDate}
            onChangeWeekAnchorDate={handleWeekAnchorChange}
            showWeekends={showWeekends}
            ngssFilter={ngssFilter}
            calendars={calendars}
            entries={entries}
            courseTeachers={courseTeachers}
            teacherEntries={teacherEntries}
            standards={standards}
            labEquipment={labEquipment}
            courseUnits={courseUnits}
            calendar={calendar}
            resolvedViewTeacherId={resolvedViewTeacherId}
            activeTeacher={activeTeacher}
            isRollUpMode={isRollUpMode}
            overlayShowShared={overlayShowShared}
            overlayColleagueIds={overlayColleagueIds}
            onSelectDate={onSelectDate}
          />
          {compareSchoolCalendar && (
            <SchoolCalendarComparePane
              yearConfig={yearConfig}
              schoolEvents={schoolEvents}
              viewMode="week"
              currentMonth={currentMonth}
              weekAnchorDate={weekAnchorDate}
              showWeekends={showWeekends}
              onClose={() => setCompareSchoolCalendar(false)}
              onOpenFullSchoolCalendar={onOpenSchoolCalendar}
            />
          )}
        </div>
      ) : (
        <>
          {/* Calendar Grid + Optional Lesson Dock / Colleague or School Calendar Split Workspace */}
          <div
            className={
              arrangeMode && !arrangeDisabledInRollUp && calendar
                ? 'flex flex-col lg:flex-row gap-4 items-start'
                : (compareSchoolCalendar && !arrangeMode) ||
                  (activeTeacher && compareColleague && !arrangeMode)
                ? 'grid grid-cols-1 xl:grid-cols-2 gap-4 items-start'
                : ''
            }
          >
        {/* Calendar Grid */}
        <div
          className={`${
            arrangeMode && !arrangeDisabledInRollUp && calendar
              ? 'flex-1 min-w-0 w-full'
              : ''
          } bg-white border border-slate-200 rounded-xl overflow-hidden print-calendar-grid`}
        >
          {activeTeacher && compareColleague && (
            <div
              className={`px-4 py-2 border-b border-slate-200 flex items-center justify-between gap-2 ${
                (TEACHER_COLOR_THEMES[activeTeacher.colorKey] || TEACHER_COLOR_THEMES.sky).headerBg
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                    (TEACHER_COLOR_THEMES[activeTeacher.colorKey] || TEACHER_COLOR_THEMES.sky).dotBg
                  }`}
                />
                <span className="text-xs font-bold text-slate-900 truncate">
                  {activeTeacher.displayName} (Your View)
                </span>
              </div>
              <span className="text-[11px] text-slate-500">Click any day to edit</span>
            </div>
          )}
          {/* Weekday Header Row */}
          <div
            className={`grid border-b border-slate-200 bg-slate-50 ${
              showWeekends ? 'grid-cols-7' : 'grid-cols-5'
            }`}
          >
          {dayHeaders.map((day) => (
            <div
              key={day}
              className="px-3 py-2 text-xs font-semibold text-slate-600 border-r last:border-r-0 border-slate-200"
            >
              {day}
            </div>
          ))}
        </div>

        {/* Weeks */}
        <div className="divide-y divide-slate-200">
          {weeks.map((week, wIdx) => (
            <div
              key={wIdx}
              className={`grid ${showWeekends ? 'grid-cols-7' : 'grid-cols-5'} divide-x divide-slate-200`}
            >
              {week.map((cell) => {
                const sharedEntry = entryMap.get(cell.dateStr);
                const dateTeacherMap = teacherEntriesByDate.get(cell.dateStr);
                const activeTeacherRawEntry = activeTeacher
                  ? dateTeacherMap?.get(activeTeacher.id)
                  : undefined;
                const entry = activeTeacher
                  ? activeTeacherRawEntry
                    ? teacherEntryToEntryDoc(activeTeacherRawEntry)
                    : undefined
                  : sharedEntry;

                const nonStudent = nonStudentMap.get(cell.dateStr);
                const nsStyle = nonStudent ? getNonStudentCellStyle(nonStudent) : null;
                const isToday = cell.dateStr === todayIso;
                const dayTheme = getDayTagTheme(
                  entry?.dayTag || (activeTeacher ? sharedEntry?.dayTag : undefined)
                );
                const resolveStdDocs = (ids: string[]) =>
                  ids
                    .map((id) => standardMap.get(id))
                    .filter((s): s is StandardDoc =>
                      Boolean(
                        s &&
                          matchesNgssFilter(
                            s,
                            Boolean(calendar?.isScience),
                            ngssFilter
                          )
                      )
                    );
                const taggedStandards = resolveStdDocs(entry?.standardIds || []);

                const rollUpTeacherCards = isRollUpMode
                  ? calCourseTeachers
                      .map((ct) => {
                        const tEntry = dateTeacherMap?.get(ct.id);
                        if (!tEntry || !entryHasAnyContent(tEntry)) return null;
                        return { teacher: ct, entry: tEntry };
                      })
                      .filter(
                        (
                          item
                        ): item is { teacher: CourseTeacherDoc; entry: TeacherEntryDoc } =>
                          Boolean(item)
                      )
                  : [];

                const cellSurfaceClasses = nsStyle
                  ? nsStyle.cell
                  : dayTheme
                  ? dayTheme.cellClasses
                  : cell.isCurrentMonth
                  ? cell.isWeekend
                    ? 'bg-slate-50/60 hover:bg-slate-100/70'
                    : 'bg-white hover:bg-slate-50/90'
                  : 'bg-slate-50/90 text-slate-400 hover:bg-slate-100/70';

                const topStripe = nsStyle
                  ? nsStyle.stripe
                  : dayTheme
                  ? dayTheme.stripeColorClass
                  : null;

                const isScienceLab = Boolean(
                  calendar?.isScience && hasLabDayTag(entry?.dayTag)
                );
                const cellLabEquipmentCount = isScienceLab
                  ? (entry?.labEquipmentIds || []).filter((id) =>
                      labEquipmentMap.has(id)
                    ).length
                  : 0;
                const cellLabConflicts =
                  isScienceLab && calendar && entry
                    ? findLabBookingConflicts({
                        dateStr: cell.dateStr,
                        labRoom: resolveEntryLabRoom(entry, calendar),
                        labEquipmentIds: entry.labEquipmentIds || [],
                        currentCalendarId: calendar.id,
                        currentTeacherId: activeTeacher?.id,
                        calendars,
                        entries,
                        courseTeachers,
                        teacherEntries,
                        labEquipment,
                      })
                    : [];
                const cellEqConflicts = cellLabConflicts.filter(
                  (c) => c.overlappingEquipmentIds.length > 0
                );

                const dayUnits = getUnitsForDate(
                  cell.dateStr,
                  calCourseUnits.filter((u) => {
                    if (activeTeacher) {
                      return !u.teacherId || u.teacherId === activeTeacher.id;
                    }
                    if (resolvedViewTeacherId === '__shared__') {
                      return !u.teacherId;
                    }
                    return true;
                  })
                );

                const activeOverlayColleagues = activeTeacher
                  ? colleagueOptions
                      .filter((col) => overlayColleagueIds.includes(col.id))
                      .map((col) => {
                        const ovEntry = dateTeacherMap?.get(col.id);
                        if (!ovEntry || !entryHasAnyContent(ovEntry)) return null;
                        return { teacher: col, entry: ovEntry };
                      })
                      .filter(
                        (
                          item
                        ): item is { teacher: CourseTeacherDoc; entry: TeacherEntryDoc } =>
                          Boolean(item)
                      )
                  : [];

                const sharedHasContent = Boolean(
                  sharedEntry && entryHasAnyContent(sharedEntry)
                );
                const sharedIsLocked = isEntryDateLocked(sharedEntry);
                const personalIsLocked = isEntryDateLocked(entry);
                const cellIsLocked = Boolean(
                  personalIsLocked || (activeTeacher && sharedIsLocked)
                );
                const cellHasContentForScope = entryHasContentForScope(
                  entry,
                  effectiveArrangeScope
                );
                const canDragCell = Boolean(
                  arrangeMode &&
                    !arrangeDisabledInRollUp &&
                    !arrangeBusy &&
                    cellHasContentForScope &&
                    !personalIsLocked
                );
                const isHighlightedSource = highlightedSourceDates.has(cell.dateStr);
                const isSiblingSeriesDate = siblingSeriesDates.has(cell.dateStr);
                const isDropHovered =
                  arrangeMode &&
                  !arrangeDisabledInRollUp &&
                  dragOverDate === cell.dateStr &&
                  !isHighlightedSource;

                const buildMainCellHoverPayload = () => {
                  const hoverItems: DayHoverItem[] = [];
                  if (isRollUpMode) {
                    if (sharedHasContent && sharedEntry) {
                      hoverItems.push({
                        key: 'shared',
                        sourceLabel: 'Shared Calendar',
                        dotClassName: 'bg-slate-800',
                        dayTag: sharedEntry.dayTag,
                        topic: sharedEntry.topic,
                        notes: sharedEntry.notes,
                        standardCodes: resolveStdDocs(
                          sharedEntry.standardIds || []
                        ).map((s) => s.code),
                        linkCount: sharedEntry.links?.length ?? 0,
                        dateLocked: sharedIsLocked,
                      });
                    }
                    for (const { teacher: ct, entry: tEntry } of rollUpTeacherCards) {
                      const tTheme =
                        TEACHER_COLOR_THEMES[ct.colorKey] ||
                        TEACHER_COLOR_THEMES.sky;
                      hoverItems.push({
                        key: ct.id,
                        sourceLabel: ct.displayName,
                        dotClassName: tTheme.dotBg,
                        dayTag: tEntry.dayTag,
                        topic: tEntry.topic,
                        notes: tEntry.notes,
                        standardCodes: resolveStdDocs(tEntry.standardIds || []).map(
                          (s) => s.code
                        ),
                        linkCount: tEntry.links?.length ?? 0,
                        dateLocked: isEntryDateLocked(tEntry),
                      });
                    }
                  } else if (activeTeacher) {
                    if (overlayShowShared && sharedHasContent && sharedEntry) {
                      hoverItems.push({
                        key: 'shared',
                        sourceLabel: 'Shared Calendar',
                        dotClassName: 'bg-slate-800',
                        dayTag: sharedEntry.dayTag,
                        topic: sharedEntry.topic,
                        notes: sharedEntry.notes,
                        standardCodes: resolveStdDocs(
                          sharedEntry.standardIds || []
                        ).map((s) => s.code),
                        linkCount: sharedEntry.links?.length ?? 0,
                        dateLocked: sharedIsLocked,
                      });
                    }
                    if (entry && entryHasAnyContent(entry)) {
                      const aTheme =
                        TEACHER_COLOR_THEMES[activeTeacher.colorKey] ||
                        TEACHER_COLOR_THEMES.sky;
                      hoverItems.push({
                        key: activeTeacher.id,
                        sourceLabel: activeTeacher.displayName,
                        dotClassName: aTheme.dotBg,
                        dayTag: entry.dayTag,
                        topic: entry.topic,
                        notes: entry.notes,
                        standardCodes: taggedStandards.map((s) => s.code),
                        linkCount: entry.links?.length ?? 0,
                        dateLocked: personalIsLocked,
                      });
                    }
                    if (isAdmin && activeOverlayColleagues.length > 0) {
                      for (const { teacher: ovT, entry: ovE } of activeOverlayColleagues) {
                        const oTheme =
                          TEACHER_COLOR_THEMES[ovT.colorKey] ||
                          TEACHER_COLOR_THEMES.emerald;
                        hoverItems.push({
                          key: `ov-${ovT.id}`,
                          sourceLabel: `${ovT.displayName} (Overlay)`,
                          dotClassName: oTheme.dotBg,
                          dayTag: ovE.dayTag,
                          topic: ovE.topic,
                          notes: ovE.notes,
                          standardCodes: resolveStdDocs(ovE.standardIds || []).map(
                            (s) => s.code
                          ),
                          linkCount: ovE.links?.length ?? 0,
                          dateLocked: isEntryDateLocked(ovE),
                        });
                      }
                    }
                  } else if (entry && entryHasAnyContent(entry)) {
                    hoverItems.push({
                      key: 'main',
                      sourceLabel: usesTeacherSubCalendars
                        ? 'Shared Calendar'
                        : calendar?.name || 'Lesson',
                      dotClassName: 'bg-indigo-600',
                      dayTag: entry.dayTag,
                      topic: entry.topic,
                      notes: entry.notes,
                      standardCodes: taggedStandards.map((s) => s.code),
                      linkCount: entry.links?.length ?? 0,
                      dateLocked: personalIsLocked,
                    });
                  }

                  return {
                    dateStr: cell.dateStr,
                    nonStudentLabel: nonStudent
                      ? `${
                          nonStudent.type === 'pd'
                            ? 'PD Day'
                            : nonStudent.type === 'holiday'
                            ? 'Holiday'
                            : 'No School'
                        } · ${nonStudent.label}`
                      : undefined,
                    unitTitles: dayUnits.map((u) => u.title),
                    items: hoverItems,
                  };
                };

                const handleCellActivate = () => {
                  clearDayHover();
                  if (!arrangeMode) {
                    if (activeTeacher) {
                      onSelectDate(cell.dateStr, activeTeacher.id);
                    } else {
                      onSelectDate(cell.dateStr, 'shared');
                    }
                    return;
                  }
                  if (arrangeDisabledInRollUp || arrangeBusy || !calendar) return;

                  if (pickedSource) {
                    if (
                      pickedSource.kind === 'calendar' &&
                      pickedSource.date === cell.dateStr
                    ) {
                      setPickedSource(null);
                      return;
                    }
                    if (pickedSource.kind === 'calendar') {
                      attemptCalendarMoveOrDock(pickedSource.date, {
                        kind: 'calendar',
                        targetDate: cell.dateStr,
                      });
                      return;
                    }
                    const plan = computeDockToCalendarPlacePlan({
                      calendar,
                      yearConfig,
                      entries: arrangeEntries,
                      dockItem: pickedSource.item,
                      targetStartDate: cell.dateStr,
                      dropMode,
                      teacherId: activeTeacher?.id,
                      externalLockedEntries: arrangeExternalLockedEntries,
                    });
                    void runArrangePlan(plan);
                    return;
                  }

                  if (personalIsLocked) {
                    const tags = getLockableAssessmentTags(entry?.dayTag).join(' + ');
                    setArrangeError(
                      `${tags} on ${formatShortDate(cell.dateStr)} is date-locked. Click "Done Arranging" to unlock it in the Day Editor.`
                    );
                    return;
                  }

                  if (cellHasContentForScope) {
                    setArrangeError(null);
                    setPickedSource({ kind: 'calendar', date: cell.dateStr });
                  }
                };

                return (
                  <div
                    key={cell.dateStr}
                    role="button"
                    tabIndex={0}
                    draggable={canDragCell}
                    onDragStart={(e) => {
                      if (!canDragCell) {
                        e.preventDefault();
                        return;
                      }
                      const src: ArrangeSource = {
                        kind: 'calendar',
                        date: cell.dateStr,
                      };
                      e.dataTransfer.setData('text/plain', serializeDragPayload(src));
                      e.dataTransfer.effectAllowed = 'move';
                      setDragSource(src);
                      setPickedSource(null);
                      setArrangeError(null);
                    }}
                    onDragEnd={() => {
                      setDragSource(null);
                      setDragOverDate(null);
                      setDockDropOver(false);
                    }}
                    onDragOver={(e) => {
                      if (!arrangeMode || arrangeDisabledInRollUp || arrangeBusy || !calendar) {
                        return;
                      }
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      if (dragOverDate !== cell.dateStr) {
                        setDragOverDate(cell.dateStr);
                      }
                    }}
                    onDragLeave={(e) => {
                      if (
                        dragOverDate === cell.dateStr &&
                        !e.currentTarget.contains(e.relatedTarget as Node | null)
                      ) {
                        setDragOverDate(null);
                      }
                    }}
                    onDrop={(e) => {
                      if (!arrangeMode || arrangeDisabledInRollUp || arrangeBusy || !calendar) {
                        return;
                      }
                      e.preventDefault();
                      setDragOverDate(null);
                      const src = resolveDropSource(e);
                      if (!src) return;
                      if (src.kind === 'calendar') {
                        attemptCalendarMoveOrDock(src.date, {
                          kind: 'calendar',
                          targetDate: cell.dateStr,
                        });
                      } else {
                        const plan = computeDockToCalendarPlacePlan({
                          calendar,
                          yearConfig,
                          entries: arrangeEntries,
                          dockItem: src.item,
                          targetStartDate: cell.dateStr,
                          dropMode,
                          teacherId: activeTeacher?.id,
                          externalLockedEntries: arrangeExternalLockedEntries,
                        });
                        void runArrangePlan(plan);
                      }
                    }}
                    onClick={handleCellActivate}
                    onMouseEnter={(e) =>
                      scheduleDayHover(e.currentTarget, buildMainCellHoverPayload)
                    }
                    onMouseLeave={clearDayHover}
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget) return;
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleCellActivate();
                      }
                    }}
                    className={`print-day-cell relative group text-left min-h-[132px] p-2.5 flex flex-col justify-between transition-colors focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-indigo-600 ${cellSurfaceClasses} ${
                      !cell.isCurrentMonth ? 'opacity-80' : ''
                    } ${
                      canDragCell
                        ? 'cursor-grab active:cursor-grabbing'
                        : arrangeMode && !arrangeDisabledInRollUp && cellIsLocked
                        ? 'cursor-not-allowed'
                        : 'cursor-pointer'
                    } ${
                      isHighlightedSource
                        ? 'ring-2 ring-inset ring-indigo-600 bg-indigo-50/40'
                        : isDropHovered
                        ? cellIsLocked || nonStudent || cell.isWeekend
                          ? 'ring-2 ring-inset ring-red-500 bg-red-50/50'
                          : 'ring-2 ring-inset ring-emerald-500 bg-emerald-50/40'
                        : isSiblingSeriesDate
                        ? 'ring-2 ring-inset ring-indigo-300 bg-indigo-50/25'
                        : ''
                    }`}
                  >
                    {topStripe && (
                      <span
                        aria-hidden="true"
                        className={`absolute top-0 left-0 right-0 h-1 ${topStripe}`}
                      />
                    )}

                    <div className="w-full space-y-1.5">
                      {/* Date Number Row */}
                      <div className="flex items-center justify-between gap-1">
                        <div className="flex items-center gap-1">
                          {arrangeMode && canDragCell && (
                            <GripVertical className="no-print w-3.5 h-3.5 text-slate-400 group-hover:text-indigo-600 shrink-0" />
                          )}
                          <span
                            className={`inline-flex items-center justify-center text-xs font-semibold tabular-nums ${
                              isToday
                                ? 'w-6 h-6 rounded-full bg-indigo-600 text-white'
                                : cell.isCurrentMonth
                                ? 'text-slate-900'
                                : 'text-slate-500'
                            }`}
                          >
                            {cell.dayNumber}
                          </span>
                        </div>

                        <div className="flex items-center gap-1 flex-wrap justify-end">
                          {nsStyle && (
                            <span
                              className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold leading-none whitespace-nowrap ${nsStyle.badge}`}
                            >
                              {nsStyle.short}
                            </span>
                          )}
                          {entry?.dayTag && (
                            <DayTagBadge
                              tag={entry.dayTag}
                              labEquipmentCount={cellLabEquipmentCount}
                              onLabClick={
                                isScienceLab && !arrangeMode
                                  ? () =>
                                      setLabPopupTarget({
                                        dateStr: cell.dateStr,
                                        teacherId: activeTeacher?.id,
                                      })
                                  : undefined
                              }
                            />
                          )}
                          {cellLabConflicts.length > 0 && !isRollUpMode && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setLabPopupTarget({
                                  dateStr: cell.dateStr,
                                  teacherId: activeTeacher?.id,
                                });
                              }}
                              title={
                                cellEqConflicts.length > 0
                                  ? `Equipment conflict with ${cellEqConflicts.map((c) => c.sourceLabel).join(', ')}`
                                  : `Same lab room booked by ${cellLabConflicts.map((c) => c.sourceLabel).join(', ')}`
                              }
                              className={`inline-flex items-center gap-0.5 px-1 py-0.5 rounded border text-[9px] font-bold leading-none cursor-pointer ${
                                cellEqConflicts.length > 0
                                  ? 'bg-red-100 text-red-800 border-red-300'
                                  : 'bg-amber-100 text-amber-800 border-amber-300'
                              }`}
                            >
                              <AlertTriangle className="w-2.5 h-2.5" />
                            </button>
                          )}
                          {personalIsLocked && (
                            <span
                              title="Assessment date is locked"
                              className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded bg-blue-100 text-blue-800 border border-blue-200 text-[10px] font-bold leading-none"
                            >
                              <Lock className="w-2.5 h-2.5" />
                              {arrangeMode && <span>Locked</span>}
                            </span>
                          )}
                          {entry?.notes && (
                            <span title="Has lesson notes" className="text-slate-500">
                              <FileText className="w-3 h-3" />
                            </span>
                          )}
                          {!arrangeMode && (
                            <span className="no-print opacity-0 group-hover:opacity-100 text-slate-500 transition-opacity">
                              <Plus className="w-3.5 h-3.5" />
                            </span>
                          )}
                        </div>
                      </div>

                      {nonStudent && (
                        <p className="text-[11px] font-semibold text-slate-600 leading-snug">
                          {nonStudent.label}
                        </p>
                      )}

                      {/* Color-Coded Unit Container Bands */}
                      {dayUnits.length > 0 && (
                        <div className="space-y-0.5">
                          {dayUnits.slice(0, 2).map((u) => {
                            const uTheme =
                              TEACHER_COLOR_THEMES[u.colorKey] ||
                              TEACHER_COLOR_THEMES.indigo;
                            return (
                              <div
                                key={u.id}
                                data-hover-truncate="true"
                                title={`${u.title} (${formatShortDate(u.startDate)} – ${formatShortDate(u.endDate)})`}
                                className={`px-1.5 py-0.5 rounded border text-[10px] font-bold truncate ${uTheme.badgeBg} ${uTheme.badgeText} ${uTheme.badgeBorder}`}
                              >
                                {u.title}
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {/* Subject-Wide Shared Milestone Banner when inside a single teacher sub-calendar */}
                      {activeTeacher && overlayShowShared && sharedHasContent && sharedEntry && (
                        <div
                          role="button"
                          tabIndex={-1}
                          onClick={(e) => {
                            if (arrangeMode) return;
                            e.stopPropagation();
                            clearDayHover();
                            onSelectDate(cell.dateStr, 'shared');
                          }}
                          title="Subject-Wide Shared Event (click to edit)"
                          className="rounded-md bg-slate-900/90 text-white px-2 py-1 space-y-0.5 hover:bg-slate-800 transition-colors cursor-pointer"
                        >
                          <div className="flex items-center justify-between gap-1 flex-wrap">
                            <span className="text-[9px] font-bold uppercase tracking-wider text-indigo-200">
                              Shared
                            </span>
                            <div className="flex items-center gap-1">
                              {sharedEntry.dayTag && (
                                <DayTagBadge tag={sharedEntry.dayTag} />
                              )}
                              {sharedIsLocked && (
                                <Lock className="w-2.5 h-2.5 text-blue-300 shrink-0" />
                              )}
                            </div>
                          </div>
                          {sharedEntry.topic && (
                            <p
                              data-hover-truncate="true"
                              className="text-[11px] font-medium leading-snug line-clamp-1"
                            >
                              {sharedEntry.topic}
                            </p>
                          )}
                        </div>
                      )}

                      {/* Roll-Up View OR Single-Calendar Cell */}
                      {isRollUpMode ? (
                        <div className="space-y-1.5">
                          {sharedHasContent && sharedEntry && (
                            <div
                              onClick={(e) => {
                                if (arrangeMode) return;
                                e.stopPropagation();
                                clearDayHover();
                                onSelectDate(cell.dateStr, 'shared');
                              }}
                              className="rounded-md border border-slate-300 bg-slate-100/90 hover:border-indigo-400 px-1.5 py-1 space-y-0.5 transition-colors cursor-pointer"
                            >
                              <div className="flex items-center justify-between gap-1">
                                <span className="text-[9px] font-bold uppercase tracking-wide text-slate-700">
                                  Shared
                                </span>
                                {sharedIsLocked && (
                                  <Lock className="w-2.5 h-2.5 text-blue-700" />
                                )}
                              </div>
                              {sharedEntry.topic && (
                                <p
                                  data-hover-truncate="true"
                                  className="text-[11px] font-semibold text-slate-900 leading-snug line-clamp-2"
                                >
                                  {sharedEntry.topic}
                                </p>
                              )}
                              {taggedStandards.length > 0 && (
                                <div className="flex flex-wrap gap-1 pt-0.5">
                                  {taggedStandards.slice(0, 3).map((std) => (
                                    <StandardCodePill
                                      key={`sh-${std.id}`}
                                      code={std.code}
                                      type={std.type}
                                      title={`${std.code}: ${std.description}`}
                                    />
                                  ))}
                                </div>
                              )}
                              {sharedEntry.links && sharedEntry.links.length > 0 && (
                                <div className="flex flex-wrap gap-1 pt-0.5">
                                  {sharedEntry.links.slice(0, 2).map((lnk, lIdx) => (
                                    <a
                                      key={`${lnk.url}-${lIdx}`}
                                      href={lnk.url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        clearDayHover();
                                      }}
                                      className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded bg-white text-indigo-700 border border-indigo-200 text-[9px] font-semibold hover:bg-indigo-50 max-w-full truncate"
                                    >
                                      <Link2 className="w-2.5 h-2.5 shrink-0" />
                                      <span className="truncate">{lnk.label}</span>
                                    </a>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}

                          {rollUpTeacherCards.map(({ teacher: ct, entry: tEntry }) => {
                            const theme =
                              TEACHER_COLOR_THEMES[ct.colorKey] ||
                              TEACHER_COLOR_THEMES.sky;
                            const tStds = resolveStdDocs(tEntry.standardIds || []);
                            const tIsLab = Boolean(
                              calendar?.isScience && hasLabDayTag(tEntry.dayTag)
                            );
                            const tLabCount = tIsLab
                              ? (tEntry.labEquipmentIds || []).filter((id) =>
                                  labEquipmentMap.has(id)
                                ).length
                              : 0;
                            const tLabConflicts =
                              tIsLab && calendar
                                ? findLabBookingConflicts({
                                    dateStr: cell.dateStr,
                                    labRoom: resolveEntryLabRoom(tEntry, calendar),
                                    labEquipmentIds: tEntry.labEquipmentIds || [],
                                    currentCalendarId: calendar.id,
                                    currentTeacherId: ct.id,
                                    calendars,
                                    entries,
                                    courseTeachers,
                                    teacherEntries,
                                    labEquipment,
                                  })
                                : [];
                            return (
                              <div
                                key={ct.id}
                                onClick={(e) => {
                                  if (arrangeMode) return;
                                  e.stopPropagation();
                                  clearDayHover();
                                  onSelectDate(cell.dateStr, ct.id);
                                }}
                                className={`rounded-md border p-1.5 space-y-1 transition-colors cursor-pointer ${theme.cardBg} ${theme.cardBorder} ${theme.cardHoverBorder}`}
                              >
                                <div className="flex items-center justify-between gap-1 flex-wrap">
                                  <span
                                    className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-bold leading-none ${theme.badgeBg} ${theme.badgeText} ${theme.badgeBorder}`}
                                  >
                                    {ct.shortLabel}
                                  </span>
                                  <div className="flex items-center gap-1">
                                    {tEntry.dayTag && (
                                      <DayTagBadge
                                        tag={tEntry.dayTag}
                                        labEquipmentCount={tLabCount}
                                        onLabClick={
                                          tIsLab && !arrangeMode
                                            ? () =>
                                                setLabPopupTarget({
                                                  dateStr: cell.dateStr,
                                                  teacherId: ct.id,
                                                })
                                            : undefined
                                        }
                                      />
                                    )}
                                    {tLabConflicts.length > 0 && (
                                      <span
                                        title={`Lab room/equipment overlap with ${tLabConflicts.map((c) => c.sourceLabel).join(', ')}`}
                                        className="inline-flex items-center px-1 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-300 text-[9px] font-bold"
                                      >
                                        <AlertTriangle className="w-2.5 h-2.5" />
                                      </span>
                                    )}
                                  </div>
                                </div>
                                {tEntry.topic && (
                                  <p
                                    data-hover-truncate="true"
                                    className="text-[11px] font-medium text-slate-900 leading-snug line-clamp-2"
                                  >
                                    {tEntry.topic}
                                  </p>
                                )}
                                {tStds.length > 0 && (
                                  <div className="flex flex-wrap gap-1">
                                    {tStds.slice(0, 4).map((std) => (
                                      <StandardCodePill
                                        key={`${ct.id}-${std.id}`}
                                        code={std.code}
                                        type={std.type}
                                        title={`${ct.displayName} · ${std.code}: ${std.description}`}
                                      />
                                    ))}
                                    {tStds.length > 4 && (
                                      <span className="px-1 py-0.5 rounded bg-white/80 text-slate-600 text-[9px] font-bold tabular-nums">
                                        +{tStds.length - 4}
                                      </span>
                                    )}
                                  </div>
                                )}
                                {tEntry.links && tEntry.links.length > 0 && (
                                  <div className="flex flex-wrap gap-1">
                                    {tEntry.links.slice(0, 2).map((lnk, lIdx) => (
                                      <a
                                        key={`${lnk.url}-${lIdx}`}
                                        href={lnk.url}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          clearDayHover();
                                        }}
                                        className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded bg-white text-indigo-700 border border-indigo-200 text-[9px] font-semibold hover:bg-indigo-50 max-w-full truncate"
                                      >
                                        <Link2 className="w-2.5 h-2.5 shrink-0" />
                                        <span className="truncate">{lnk.label}</span>
                                      </a>
                                    ))}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <>
                          {entry?.topic && (
                            <p
                              data-hover-truncate="true"
                              className="text-xs font-medium text-slate-900 leading-snug line-clamp-2"
                            >
                              {entry.topic}
                            </p>
                          )}
                          {taggedStandards.length > 0 && (
                            <div className="flex flex-wrap gap-1 pt-0.5">
                              {taggedStandards.map((std) => (
                                <StandardCodePill
                                  key={std.id}
                                  code={std.code}
                                  type={std.type}
                                  title={`${std.code}: ${std.description}`}
                                />
                              ))}
                            </div>
                          )}
                          {entry?.links && entry.links.length > 0 && (
                            <div className="flex flex-wrap gap-1 pt-0.5">
                              {entry.links.slice(0, 3).map((lnk, lIdx) => (
                                <a
                                  key={`${lnk.url}-${lIdx}`}
                                  href={lnk.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    clearDayHover();
                                  }}
                                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 text-[9px] font-semibold hover:bg-indigo-100 max-w-full truncate"
                                >
                                  <Link2 className="w-2.5 h-2.5 shrink-0" />
                                  <span className="truncate">{lnk.label}</span>
                                </a>
                              ))}
                            </div>
                          )}

                          {/* Google Calendar-style Colleague Event Overlays inside Active Teacher View */}
                          {isAdmin && activeTeacher &&
                            activeOverlayColleagues.length > 0 && (
                              <div className="space-y-1 pt-1">
                                {activeOverlayColleagues.map(({ teacher: ovT, entry: ovE }) => {
                                  const ovTheme =
                                    TEACHER_COLOR_THEMES[ovT.colorKey] ||
                                    TEACHER_COLOR_THEMES.emerald;
                                  return (
                                    <div
                                      key={ovT.id}
                                      onClick={(e) => {
                                        if (arrangeMode) return;
                                        e.stopPropagation();
                                        clearDayHover();
                                        if (onCopyColleagueBlock) {
                                          setCopyColleagueTarget({
                                            sourceTeacher: ovT,
                                            sourceDate: cell.dateStr,
                                          });
                                        }
                                      }}
                                      title={
                                        onCopyColleagueBlock
                                          ? `Colleague overlay (${ovT.displayName}) — click to copy day or lesson block`
                                          : ovT.displayName
                                      }
                                      className={`rounded-md border border-dashed px-1.5 py-1 space-y-0.5 opacity-90 hover:opacity-100 transition-colors ${
                                        onCopyColleagueBlock && !arrangeMode ? 'cursor-pointer' : ''
                                      } ${ovTheme.cardBg} ${ovTheme.cardBorder} ${ovTheme.cardHoverBorder}`}
                                    >
                                      <div className="flex items-center justify-between gap-1">
                                        <span
                                          className={`px-1 py-0.5 rounded border text-[9px] font-bold leading-none ${ovTheme.badgeBg} ${ovTheme.badgeText} ${ovTheme.badgeBorder}`}
                                        >
                                          {ovT.shortLabel}
                                        </span>
                                        {onCopyColleagueBlock && !arrangeMode && (
                                          <span className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded bg-white text-indigo-700 border border-indigo-200 text-[9px] font-bold">
                                            <Copy className="w-2.5 h-2.5" />
                                            Copy
                                          </span>
                                        )}
                                      </div>
                                      {ovE.topic && (
                                        <p
                                          data-hover-truncate="true"
                                          className="text-[11px] font-medium text-slate-800 leading-snug line-clamp-1"
                                        >
                                          {ovE.topic}
                                        </p>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                        </>
                      )}
                    </div>

                    {/* Subtle Attribution Hint */}
                    {entry?.updatedBy && !isRollUpMode && (
                      <div
                        className={`mt-2 pt-1 text-[10px] truncate w-full ${
                          dayTheme || nsStyle ? 'text-slate-600' : 'text-slate-400'
                        }`}
                      >
                        {entry.updatedBy.split('(')[0].trim()}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        </div>

        {/* Synchronized Side-by-Side Colleague Comparison Grid */}
        {isAdmin && activeTeacher && compareColleague && !arrangeMode && calendar && (
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden print-calendar-grid">
            <div
              className={`px-4 py-2 border-b border-slate-200 flex items-center justify-between gap-2 ${
                (
                  TEACHER_COLOR_THEMES[compareColleague.colorKey] ||
                  TEACHER_COLOR_THEMES.emerald
                ).headerBg
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                    (
                      TEACHER_COLOR_THEMES[compareColleague.colorKey] ||
                      TEACHER_COLOR_THEMES.emerald
                    ).dotBg
                  }`}
                />
                <span className="text-xs font-bold text-slate-900 truncate">
                  {compareColleague.displayName} (Colleague Reference)
                </span>
              </div>
              <button
                type="button"
                onClick={() => setCompareColleagueId(null)}
                className="text-[11px] font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                Close Split
              </button>
            </div>

            <div
              className={`grid border-b border-slate-200 bg-slate-50 ${
                showWeekends ? 'grid-cols-7' : 'grid-cols-5'
              }`}
            >
              {dayHeaders.map((day) => (
                <div
                  key={`comp-${day}`}
                  className="px-3 py-2 text-xs font-semibold text-slate-600 border-r last:border-r-0 border-slate-200"
                >
                  {day}
                </div>
              ))}
            </div>

            <div className="divide-y divide-slate-200">
              {weeks.map((week, wIdx) => (
                <div
                  key={`comp-w-${wIdx}`}
                  className={`grid ${showWeekends ? 'grid-cols-7' : 'grid-cols-5'} divide-x divide-slate-200`}
                >
                  {week.map((cell) => {
                    const colRaw = teacherEntriesByDate
                      .get(cell.dateStr)
                      ?.get(compareColleague.id);
                    const sharedEntry = entryMap.get(cell.dateStr);
                    const colEntry = colRaw ? teacherEntryToEntryDoc(colRaw) : undefined;
                    const nonStudent = nonStudentMap.get(cell.dateStr);
                    const nsStyle = nonStudent ? getNonStudentCellStyle(nonStudent) : null;
                    const isToday = cell.dateStr === todayIso;
                    const colTheme = getDayTagTheme(
                      colEntry?.dayTag || sharedEntry?.dayTag
                    );
                    const colStds = (colEntry?.standardIds || [])
                      .map((id) => standardMap.get(id))
                      .filter((s): s is StandardDoc =>
                        Boolean(
                          s && matchesNgssFilter(s, Boolean(calendar.isScience), ngssFilter)
                        )
                      );
                    const colIsLab = Boolean(
                      calendar.isScience && hasLabDayTag(colEntry?.dayTag)
                    );
                    const colLabCount = colIsLab
                      ? (colEntry?.labEquipmentIds || []).filter((id) =>
                          labEquipmentMap.has(id)
                        ).length
                      : 0;
                    const sharedHasContent = Boolean(
                      sharedEntry && entryHasAnyContent(sharedEntry)
                    );

                    const cellSurface = nsStyle
                      ? nsStyle.cell
                      : colTheme
                      ? colTheme.cellClasses
                      : cell.isCurrentMonth
                      ? cell.isWeekend
                        ? 'bg-slate-50/60'
                        : 'bg-white'
                      : 'bg-slate-50/90 text-slate-400';

                    const stripe = nsStyle
                      ? nsStyle.stripe
                      : colTheme
                      ? colTheme.stripeColorClass
                      : null;

                    const buildCompareHoverPayload = () => {
                      const items: DayHoverItem[] = [];
                      if (sharedHasContent && sharedEntry) {
                        items.push({
                          key: 'shared',
                          sourceLabel: 'Shared Calendar',
                          dotClassName: 'bg-slate-800',
                          dayTag: sharedEntry.dayTag,
                          topic: sharedEntry.topic,
                          notes: sharedEntry.notes,
                          standardCodes: (sharedEntry.standardIds || [])
                            .map((id) => standardMap.get(id))
                            .filter((s): s is StandardDoc =>
                              Boolean(
                                s &&
                                  matchesNgssFilter(
                                    s,
                                    Boolean(calendar.isScience),
                                    ngssFilter
                                  )
                              )
                            )
                            .map((s) => s.code),
                          linkCount: sharedEntry.links?.length ?? 0,
                          dateLocked: isEntryDateLocked(sharedEntry),
                        });
                      }
                      if (colEntry && entryHasAnyContent(colEntry)) {
                        const cTheme =
                          TEACHER_COLOR_THEMES[compareColleague.colorKey] ||
                          TEACHER_COLOR_THEMES.emerald;
                        items.push({
                          key: compareColleague.id,
                          sourceLabel: compareColleague.displayName,
                          dotClassName: cTheme.dotBg,
                          dayTag: colEntry.dayTag,
                          topic: colEntry.topic,
                          notes: colEntry.notes,
                          standardCodes: colStds.map((s) => s.code),
                          linkCount: colEntry.links?.length ?? 0,
                          dateLocked: isEntryDateLocked(colEntry),
                        });
                      }
                      return {
                        dateStr: cell.dateStr,
                        nonStudentLabel: nonStudent
                          ? `${
                              nonStudent.type === 'pd'
                                ? 'PD Day'
                                : nonStudent.type === 'holiday'
                                ? 'Holiday'
                                : 'No School'
                            } · ${nonStudent.label}`
                          : undefined,
                        items,
                      };
                    };

                    return (
                      <div
                        key={`comp-${cell.dateStr}`}
                        onClick={() => {
                          clearDayHover();
                          onSelectDate(cell.dateStr, compareColleague.id);
                        }}
                        onMouseEnter={(e) =>
                          scheduleDayHover(e.currentTarget, buildCompareHoverPayload)
                        }
                        onMouseLeave={clearDayHover}
                        className={`relative min-h-[132px] p-2.5 flex flex-col justify-between cursor-pointer hover:bg-slate-50/80 ${cellSurface} ${
                          !cell.isCurrentMonth ? 'opacity-80' : ''
                        }`}
                      >
                        {stripe && (
                          <span
                            aria-hidden="true"
                            className={`absolute top-0 left-0 right-0 h-1 ${stripe}`}
                          />
                        )}
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-1">
                            <span
                              className={`inline-flex items-center justify-center text-xs font-semibold tabular-nums ${
                                isToday
                                  ? 'w-6 h-6 rounded-full bg-indigo-600 text-white'
                                  : cell.isCurrentMonth
                                  ? 'text-slate-900'
                                  : 'text-slate-500'
                              }`}
                            >
                              {cell.dayNumber}
                            </span>
                            <div className="flex items-center gap-1 flex-wrap justify-end">
                              {nsStyle && (
                                <span
                                  className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold leading-none whitespace-nowrap ${nsStyle.badge}`}
                                >
                                  {nsStyle.short}
                                </span>
                              )}
                              {colEntry?.dayTag && (
                                <DayTagBadge
                                  tag={colEntry.dayTag}
                                  labEquipmentCount={colLabCount}
                                  onLabClick={
                                    colIsLab
                                      ? () =>
                                          setLabPopupTarget({
                                            dateStr: cell.dateStr,
                                            teacherId: compareColleague.id,
                                          })
                                      : undefined
                                  }
                                />
                              )}
                            </div>
                          </div>

                          {nonStudent && (
                            <p className="text-[11px] font-semibold text-slate-600 leading-snug">
                              {nonStudent.label}
                            </p>
                          )}

                          {sharedHasContent && sharedEntry && (
                            <div
                              data-hover-truncate="true"
                              className="rounded bg-slate-900/85 text-white px-1.5 py-0.5 text-[10px] truncate"
                            >
                              Shared: {sharedEntry.topic || sharedEntry.dayTag || 'Event'}
                            </div>
                          )}

                          {colEntry?.topic && (
                            <p
                              data-hover-truncate="true"
                              className="text-xs font-medium text-slate-900 leading-snug line-clamp-2"
                            >
                              {colEntry.topic}
                            </p>
                          )}

                          {colStds.length > 0 && (
                            <div className="flex flex-wrap gap-1 pt-0.5">
                              {colStds.map((std) => (
                                <StandardCodePill
                                  key={`cstd-${std.id}`}
                                  code={std.code}
                                  type={std.type}
                                  title={`${std.code}: ${std.description}`}
                                />
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Synchronized Side-by-Side School Calendar Reference */}
        {compareSchoolCalendar && !arrangeMode && !compareColleague && (
          <SchoolCalendarComparePane
            yearConfig={yearConfig}
            schoolEvents={schoolEvents}
            viewMode="month"
            currentMonth={currentMonth}
            weekAnchorDate={weekAnchorDate}
            showWeekends={showWeekends}
            onClose={() => setCompareSchoolCalendar(false)}
            onOpenFullSchoolCalendar={onOpenSchoolCalendar}
          />
        )}

        {arrangeMode && !arrangeDisabledInRollUp && calendar && onDeleteLessonDockItem && (
          <LessonDockPanel
            calendar={calendar}
            items={lessonDockItems}
            courseTeachers={calCourseTeachers}
            activeTeacherId={resolvedViewTeacherId}
            standardMap={standardMap}
            pickedDockId={
              pickedSource?.kind === 'dock' ? pickedSource.item.id : null
            }
            hasPickedCalendarSource={pickedSource?.kind === 'calendar'}
            isDraggingFromCalendar={dragSource?.kind === 'calendar'}
            dockDropOver={dockDropOver}
            busy={arrangeBusy}
            onDockDragOver={(e) => {
              if (arrangeBusy || dragSource?.kind === 'dock') return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              if (!dockDropOver) setDockDropOver(true);
            }}
            onDockDragLeave={() => setDockDropOver(false)}
            onDockDrop={(e) => {
              e.preventDefault();
              setDockDropOver(false);
              if (arrangeBusy || !calendar) return;
              const src = resolveDropSource(e);
              if (!src || src.kind !== 'calendar') return;
              attemptCalendarMoveOrDock(src.date, { kind: 'dock' });
            }}
            onCardDragStart={(e, item) => {
              if (arrangeBusy) {
                e.preventDefault();
                return;
              }
              const src: ArrangeSource = { kind: 'dock', item };
              e.dataTransfer.setData('text/plain', serializeDragPayload(src));
              e.dataTransfer.effectAllowed = 'move';
              setDragSource(src);
              setPickedSource(null);
              setArrangeError(null);
            }}
            onCardDragEnd={() => {
              setDragSource(null);
              setDragOverDate(null);
              setDockDropOver(false);
            }}
            onPickDockItem={(item) => {
              if (arrangeBusy) return;
              setArrangeError(null);
              setPickedSource((prev) =>
                prev?.kind === 'dock' && prev.item.id === item.id
                  ? null
                  : { kind: 'dock', item }
              );
            }}
            onParkPickedCalendarLesson={() => {
              if (
                arrangeBusy ||
                !calendar ||
                pickedSource?.kind !== 'calendar'
              ) {
                return;
              }
              attemptCalendarMoveOrDock(pickedSource.date, { kind: 'dock' });
            }}
            onDeleteDockItem={onDeleteLessonDockItem}
          />
        )}
      </div>
        </>
      )}

      {/* Copy Pacing Modal */}
      {copyModalOpen && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => !copyingPacing && setCopyModalOpen(false)}
          />
          <form
            onSubmit={handleConfirmCopyPacing}
            className="relative z-10 w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-xl p-6 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Copy Pacing from Prior Year
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Transfers your lesson blocks and tagged standards sequentially onto{' '}
                  {yearConfig.label} student days, skipping weekends and marked holidays/PD days.
                </p>
              </div>
              <button
                type="button"
                disabled={copyingPacing}
                onClick={() => setCopyModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer disabled:opacity-40"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Copy From School Year
                </label>
                <select
                  value={copySourceYear}
                  onChange={(e) => setCopySourceYear(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white"
                >
                  {otherYears.map((y) => (
                    <option key={y} value={y}>
                      {formatSchoolYearLabel(y)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  First Student Day in {yearConfig.label}
                </label>
                <input
                  type="date"
                  required
                  value={copyStartDate}
                  onChange={(e) => setCopyStartDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white"
                />
              </div>
            </div>

            {copyError && (
              <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700">
                {copyError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={copyingPacing}
                onClick={() => setCopyModalOpen(false)}
                className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={copyingPacing || !copySourceYear}
                className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 cursor-pointer disabled:opacity-50"
              >
                {copyingPacing ? 'Copying...' : 'Copy Pacing Plan'}
              </button>
            </div>
          </form>
        </div>
      )}
      {/* Lab Equipment Day Popup Modal */}
      {labPopupDetails && calendar && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-slate-900/45"
            onClick={() => setLabPopupTarget(null)}
            aria-hidden="true"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Reserved Shared Lab Equipment"
            className="relative z-10 w-full max-w-lg bg-white border border-slate-200 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
          >
            <div className="px-5 py-4 border-b border-slate-200 bg-orange-50/75 flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <div className="p-2 rounded-lg bg-orange-600 text-white shrink-0">
                  <FlaskConical className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-base font-bold text-slate-900">
                      Shared Lab Equipment
                    </h2>
                    <span className="px-2 py-0.5 rounded bg-orange-100 text-orange-900 border border-orange-200 text-[11px] font-bold">
                      {LAB_ROOM_LABELS[labPopupDetails.room]}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 mt-0.5">
                    {calendar.name}
                    {labPopupDetails.teacherName ? ` (${labPopupDetails.teacherName})` : ''} ·{' '}
                    {formatLongDate(labPopupDetails.dateStr)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setLabPopupTarget(null)}
                aria-label="Close lab popup"
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-white rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
              {(labPopupDetails.entry.topic || labPopupDetails.entry.notes) && (
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                  {labPopupDetails.entry.topic && (
                    <p className="text-xs font-semibold text-slate-900">
                      {labPopupDetails.entry.topic}
                    </p>
                  )}
                  {labPopupDetails.entry.notes && (
                    <p className="text-xs text-slate-600 whitespace-pre-line">
                      {labPopupDetails.entry.notes}
                    </p>
                  )}
                </div>
              )}

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wide">
                    Reserved Equipment ({labPopupDetails.selectedItems.length})
                  </h3>
                </div>

                {labPopupDetails.selectedItems.length === 0 ? (
                  <div className="p-4 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 text-center space-y-1">
                    <p className="text-xs font-medium text-slate-700">
                      No shared equipment items checked for this lab yet.
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Click &ldquo;Edit Day &amp; Equipment&rdquo; below to reserve items from the{' '}
                      {LAB_ROOM_LABELS[labPopupDetails.room]} list.
                    </p>
                  </div>
                ) : (
                  <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden">
                    {labPopupDetails.selectedItems.map((item) => {
                      const conflictCourses =
                        labPopupDetails.overlappingItemCourses.get(item.id) || [];
                      return (
                        <div
                          key={item.id}
                          className="px-3.5 py-2.5 bg-white flex items-start justify-between gap-3"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-xs font-semibold text-slate-900">
                                {item.name}
                              </span>
                              {typeof item.quantity === 'number' && item.quantity > 0 && (
                                <span className="px-1.5 py-0.5 rounded bg-orange-50 text-orange-800 border border-orange-200 text-[10px] font-bold tabular-nums">
                                  Qty: {item.quantity}
                                </span>
                              )}
                            </div>
                            {item.notes && (
                              <p className="text-[11px] text-slate-500 mt-0.5">
                                {item.notes}
                              </p>
                            )}
                            {conflictCourses.length > 0 && (
                              <p className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5 mt-1.5">
                                <AlertTriangle className="w-3 h-3 shrink-0 text-amber-600" />
                                Also reserved on this day by {conflictCourses.join(', ')}
                              </p>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {labPopupDetails.sameRoomCourses.length > 0 && (
                <div className="p-3 rounded-xl bg-amber-50/85 border border-amber-200 space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-amber-900">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    <span>
                      Same-Day {LAB_ROOM_LABELS[labPopupDetails.room]} Activity
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    {labPopupDetails.sameRoomCourses.map((other) => (
                      <div
                        key={other.key}
                        className="text-xs text-amber-950 bg-white/80 border border-amber-200/80 rounded-lg px-2.5 py-2 space-y-0.5"
                      >
                        <div className="font-semibold">
                          {other.courseName}
                          {other.topic ? (
                            <span className="font-normal text-slate-700">
                              {' '}
                              — {other.topic}
                            </span>
                          ) : null}
                        </div>
                        <div className="text-[11px] text-slate-600">
                          {other.items.length > 0
                            ? `Equipment: ${other.items.map((i) => i.name).join(', ')}`
                            : 'No equipment items selected'}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                {canManageLabEquipment && (
                  <button
                    type="button"
                    onClick={() => {
                      setLabManagerRoom(labPopupDetails.room);
                      setLabManagerOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-orange-800 bg-orange-50 hover:bg-orange-100 border border-orange-200 rounded-lg transition-colors cursor-pointer"
                  >
                    <FlaskConical className="w-3.5 h-3.5" />
                    Manage Equipment List
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setLabPopupTarget(null)}
                  className="px-3.5 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const targetDate = labPopupDetails.dateStr;
                    const targetTeacherId = labPopupDetails.teacherId || 'shared';
                    setLabPopupTarget(null);
                    onSelectDate(targetDate, targetTeacherId);
                  }}
                  className="px-3.5 py-1.5 text-xs font-semibold text-white bg-orange-600 hover:bg-orange-700 rounded-lg cursor-pointer"
                >
                  Edit Day &amp; Equipment
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {canManageLabEquipment && (
        <LabEquipmentManagerModal
          open={labManagerOpen}
          canEdit={canEditLabEquipment}
          initialLabRoom={labManagerRoom}
          labEquipment={labEquipment}
          onClose={() => setLabManagerOpen(false)}
          onCreateItem={onCreateLabEquipment!}
          onUpdateItem={onUpdateLabEquipment!}
          onDeleteItem={onDeleteLabEquipment!}
          onSeedStarterItems={onSeedStarterLabEquipment!}
        />
      )}

      {/* Multi-Day Series Move Prompt Modal */}
      {pendingMultiDayChoice && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-slate-900/45"
            onClick={() => !arrangeBusy && setPendingMultiDayChoice(null)}
            aria-hidden="true"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Move Single Day or Entire Series"
            className="relative z-10 w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-2xl overflow-hidden flex flex-col"
          >
            <div className="px-5 py-4 border-b border-slate-200 bg-indigo-50/85 flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <div className="p-2 rounded-lg bg-indigo-600 text-white shrink-0">
                  <Layers className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-base font-bold text-slate-900">
                    Move 1 Day or All {pendingMultiDayChoice.seriesDates.length} Days?
                  </h2>
                  <p className="text-xs text-slate-600 mt-0.5 truncate">
                    {pendingMultiDayChoice.title}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={arrangeBusy}
                onClick={() => setPendingMultiDayChoice(null)}
                aria-label="Cancel move"
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-white rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 py-4 space-y-3.5">
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1 text-xs">
                <p className="text-slate-700">
                  <span className="font-semibold text-slate-900">
                    {formatShortDate(pendingMultiDayChoice.sourceDate)}
                  </span>{' '}
                  is part of a{' '}
                  <span className="font-semibold text-indigo-700">
                    {pendingMultiDayChoice.seriesDates.length}-day series
                  </span>{' '}
                  spanning{' '}
                  <span className="font-semibold text-slate-900">
                    {formatShortDate(pendingMultiDayChoice.seriesDates[0])} –{' '}
                    {formatShortDate(
                      pendingMultiDayChoice.seriesDates[
                        pendingMultiDayChoice.seriesDates.length - 1
                      ]
                    )}
                  </span>
                  .
                </p>
                <p className="text-[11px] text-slate-500">
                  Destination:{' '}
                  <span className="font-semibold text-slate-700">
                    {pendingMultiDayChoice.destination.kind === 'dock'
                      ? 'Lesson Dock'
                      : formatLongDate(
                          pendingMultiDayChoice.destination.targetDate
                        )}
                  </span>
                </p>
              </div>

              <div className="space-y-2">
                <button
                  type="button"
                  disabled={arrangeBusy}
                  onClick={() => handleResolveMultiDayChoice('block')}
                  className="w-full px-4 py-2.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg flex items-center justify-between gap-2 cursor-pointer disabled:opacity-50"
                >
                  <span>
                    Move All {pendingMultiDayChoice.seriesDates.length} Days in Series
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-white/20 text-[10px] font-bold">
                    Whole Block
                  </span>
                </button>

                <button
                  type="button"
                  disabled={arrangeBusy}
                  onClick={() => handleResolveMultiDayChoice('single')}
                  className="w-full px-4 py-2.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center justify-between gap-2 cursor-pointer disabled:opacity-50"
                >
                  <span>
                    Move Only {formatShortDate(pendingMultiDayChoice.sourceDate)} (1 Day)
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200 text-[10px] font-bold">
                    Single Day
                  </span>
                </button>
              </div>

              <label className="flex items-center gap-2 text-[11px] text-slate-600 cursor-pointer select-none pt-1">
                <input
                  type="checkbox"
                  checked={rememberMultiDayChoice}
                  onChange={(e) => setRememberMultiDayChoice(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>
                  Remember this choice while arranging (switch via Move Unit above)
                </span>
              </label>
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end">
              <button
                type="button"
                disabled={arrangeBusy}
                onClick={() => setPendingMultiDayChoice(null)}
                className="px-3.5 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Assessment Push-Back / Dock Confirmation Modal */}
      {pendingAssessmentPlan && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-slate-900/45"
            onClick={() => !arrangeBusy && setPendingAssessmentPlan(null)}
            aria-hidden="true"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Confirm Assessment Date Shift"
            className="relative z-10 w-full max-w-lg bg-white border border-slate-200 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
          >
            <div className="px-5 py-4 border-b border-slate-200 bg-amber-50/85 flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <div className="p-2 rounded-lg bg-amber-600 text-white shrink-0">
                  <AlertTriangle className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-base font-bold text-slate-900">
                    Assessment Date Shift Confirmation
                  </h2>
                  <p className="text-xs text-slate-600 mt-0.5">
                    {pendingAssessmentPlan.summary}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={arrangeBusy}
                onClick={() => setPendingAssessmentPlan(null)}
                aria-label="Cancel confirmation"
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-white rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
              <p className="text-xs text-slate-700">
                This arrangement affects the following unlocked benchmark,
                progress monitoring, or common assessment date(s):
              </p>

              <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden">
                {pendingAssessmentPlan.affectedAssessments.map((item, idx) => (
                  <div
                    key={`${item.date}-${idx}`}
                    className="px-3.5 py-2.5 bg-white flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <DayTagBadge tag={item.tags.join(' + ')} />
                        <span className="text-xs font-semibold text-slate-900 truncate">
                          {item.topic || 'Assessment'}
                        </span>
                      </div>
                    </div>
                    <div className="text-xs font-semibold shrink-0 tabular-nums">
                      {item.outcome === 'moved-to-dock' ? (
                        <span className="text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded">
                          {formatShortDate(item.date)} → Lesson Dock
                        </span>
                      ) : (
                        <span className="text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded">
                          {formatShortDate(item.date)} →{' '}
                          {item.newDate
                            ? formatShortDate(item.newDate)
                            : 'Later date'}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              <p className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                Tip: To prevent a BM, PM, or CA date from shifting or being replaced
                in future moves, open that day outside Arrange Mode and enable{' '}
                <span className="font-semibold text-slate-700">Lock Date</span>.
              </p>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={arrangeBusy}
                onClick={() => setPendingAssessmentPlan(null)}
                className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={arrangeBusy}
                onClick={() => void commitArrangePlan(pendingAssessmentPlan)}
                className="px-4 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg cursor-pointer disabled:opacity-50"
              >
                {arrangeBusy ? 'Applying Move...' : 'Confirm Move'}
              </button>
            </div>
          </div>
        </div>
      )}

      {onCreateCourseUnit && onUpdateCourseUnit && onDeleteCourseUnit && (
        <CourseUnitsModal
          open={unitsModalOpen}
          calendar={calendar}
          yearConfig={yearConfig}
          courseTeachers={calCourseTeachers}
          courseUnits={calCourseUnits}
          initialTeacherId={activeTeacher?.id}
          onClose={() => setUnitsModalOpen(false)}
          onCreateUnit={onCreateCourseUnit}
          onUpdateUnit={onUpdateCourseUnit}
          onDeleteUnit={onDeleteCourseUnit}
        />
      )}

      {isAdmin && onCopyColleagueBlock && copyColleagueTarget && activeTeacher && (
        <CopyColleagueBlockModal
          open={Boolean(copyColleagueTarget)}
          calendar={calendar}
          yearConfig={yearConfig}
          sourceTeacher={copyColleagueTarget.sourceTeacher}
          sourceDate={copyColleagueTarget.sourceDate}
          allTeacherEntries={teacherEntries}
          standards={standards.filter((s) => !calendar || s.calendarId === calendar.id)}
          targetTeachers={[activeTeacher]}
          defaultTargetTeacherId={activeTeacher.id}
          onClose={() => setCopyColleagueTarget(null)}
          onCopy={onCopyColleagueBlock}
        />
      )}

      <DayHoverPopover preview={dayHoverPreview} />
    </div>
  );
}

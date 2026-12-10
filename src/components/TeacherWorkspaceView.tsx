import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  ArrowLeft,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Copy,
  ExternalLink,
  FileText,
  FlaskConical,
  Layers,
  Link2,
  Loader2,
  Lock,
  MoreHorizontal,
  Plus,
  SlidersHorizontal,
  Users,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CalendarDoc,
  CourseTeacherDoc,
  CourseUnitDoc,
  EntryDoc,
  LabEquipmentDoc,
  NgssFilter,
  NonStudentDay,
  SchoolEventDoc,
  SchoolYearConfigDoc,
  StandardDoc,
  SyncState,
  TeacherColorKey,
  TeacherEntryDoc,
} from '../types/pacing';
import {
  buildMonthGrid,
  buildSchoolYearMonths,
  entryHasAnyContent,
  findLabBookingConflicts,
  formatLongDate,
  getDefaultWeekStartForMonth,
  getMondayOfWeek,
  getNonStudentCellStyle,
  getQuarterForDate,
  getTodayIso,
  getUnitsForDate,
  hasLabDayTag,
  isCourseUsingTeacherSubCalendars,
  isEntryDateLocked,
  matchesNgssFilter,
  resolveEntryLabRoom,
  TEACHER_COLOR_THEMES,
} from '../utils/calendarUtils';
import {
  CopyColleagueBlockModal,
  type CopyColleagueSourceDay,
} from './CopyColleagueBlockModal';
import { CourseUnitsModal } from './CourseUnitsModal';
import {
  DayHoverPopover,
  useDayHoverPreview,
  type DayHoverItem,
} from './DayHoverPopover';
import { DayTagBadge, getDayTagTheme } from './DayTagBadge';
import { NgssToggle } from './NgssToggle';
import { SchoolCalendarComparePane } from './SchoolCalendarComparePane';
import { StandardCodePill } from './StandardBadge';
import { WeekAgendaView } from './WeekAgendaView';

interface TeacherAssignment {
  teacherDoc: CourseTeacherDoc;
  calendar: CalendarDoc;
  colleagues: CourseTeacherDoc[];
}

interface TeacherProfileGroup {
  teacherKey: string;
  displayName: string;
  shortLabel: string;
  colorKey: CourseTeacherDoc['colorKey'];
  assignments: TeacherAssignment[];
}

interface TeacherWorkspaceViewProps {
  user: User;
  isAdmin?: boolean;
  yearConfig: SchoolYearConfigDoc;
  calendars: CalendarDoc[];
  courseTeachers: CourseTeacherDoc[];
  entries: EntryDoc[];
  teacherEntries: TeacherEntryDoc[];
  standards: StandardDoc[];
  labEquipment?: LabEquipmentDoc[];
  courseUnits?: CourseUnitDoc[];
  monthKey: string;
  onChangeMonth: (monthKey: string) => void;
  showWeekends: boolean;
  onToggleWeekends: () => void;
  ngssFilter: NgssFilter;
  onChangeNgssFilter: (next: NgssFilter) => void;
  syncState: SyncState;
  onOpenDayEditor: (
    calendarId: string,
    dateStr: string,
    targetTeacherId: string | 'shared'
  ) => void;
  onSelectCourseCalendar: (calendarId: string) => void;
  onOpenCourseTeachersModal?: (calendarId: string) => void;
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
  schoolEvents?: SchoolEventDoc[];
  onOpenSchoolCalendar?: () => void;
}

export function TeacherWorkspaceView({
  user,
  isAdmin = false,
  yearConfig,
  calendars,
  courseTeachers,
  entries,
  teacherEntries,
  standards,
  labEquipment = [],
  courseUnits = [],
  monthKey,
  onChangeMonth,
  showWeekends,
  onToggleWeekends,
  ngssFilter,
  onChangeNgssFilter,
  syncState,
  onOpenDayEditor,
  onSelectCourseCalendar,
  onOpenCourseTeachersModal,
  onCopyColleagueBlock,
  onCreateCourseUnit,
  onUpdateCourseUnit,
  onDeleteCourseUnit,
  schoolEvents = [],
  onOpenSchoolCalendar,
}: TeacherWorkspaceViewProps) {
  const calendarById = useMemo(() => {
    const map = new Map<string, CalendarDoc>();
    for (const c of calendars) map.set(c.id, c);
    return map;
  }, [calendars]);

  const standardById = useMemo(() => {
    const map = new Map<string, StandardDoc>();
    for (const s of standards) map.set(s.id, s);
    return map;
  }, [standards]);

  const labEquipmentSet = useMemo(
    () => new Set(labEquipment.map((i) => i.id)),
    [labEquipment]
  );

  // Build grouped teacher workspaces across all courses with sub-calendars enabled (or teachers present)
  const teacherGroups = useMemo<TeacherProfileGroup[]>(() => {
    const byCalendar = new Map<string, CourseTeacherDoc[]>();
    for (const ct of courseTeachers) {
      if (ct.schoolYear !== yearConfig.schoolYear) continue;
      const list = byCalendar.get(ct.calendarId) || [];
      list.push(ct);
      byCalendar.set(ct.calendarId, list);
    }

    const groups = new Map<string, TeacherProfileGroup>();
    for (const cal of calendars) {
      const calTeachers = (byCalendar.get(cal.id) || []).sort(
        (a, b) => a.order - b.order || a.displayName.localeCompare(b.displayName)
      );
      if (calTeachers.length === 0) continue;
      if (!isCourseUsingTeacherSubCalendars(cal, calTeachers)) continue;

      for (const ct of calTeachers) {
        const colleagues = calTeachers.filter((other) => other.id !== ct.id);
        const existing = groups.get(ct.teacherKey);
        if (existing) {
          existing.assignments.push({
            teacherDoc: ct,
            calendar: cal,
            colleagues,
          });
        } else {
          groups.set(ct.teacherKey, {
            teacherKey: ct.teacherKey,
            displayName: ct.displayName,
            shortLabel: ct.shortLabel,
            colorKey: ct.colorKey,
            assignments: [
              {
                teacherDoc: ct,
                calendar: cal,
                colleagues,
              },
            ],
          });
        }
      }
    }

    const result = Array.from(groups.values());
    result.forEach((g) =>
      g.assignments.sort((a, b) => a.calendar.order - b.calendar.order)
    );
    return result.sort((a, b) => a.displayName.localeCompare(b.displayName));
  }, [calendars, courseTeachers, yearConfig.schoolYear]);

  // Match signed-in user by name/email as sensible initial default
  const matchedTeacherKeyForUser = useMemo(() => {
    if (teacherGroups.length === 0) return '';
    const displayNameLower = (user.displayName || '').toLowerCase();
    const emailLocal = (user.email || '').split('@')[0].toLowerCase();
    const match = teacherGroups.find((g) => {
      const tLower = g.displayName.toLowerCase();
      const parts = tLower
        .replace(/^(mr\.?|mrs\.?|ms\.?|miss|mx\.?|dr\.?|coach)\s+/i, '')
        .split(/\s+/)
        .filter((p) => p.length >= 2);
      if (displayNameLower && displayNameLower.includes(tLower)) return true;
      if (displayNameLower && parts.some((p) => displayNameLower.includes(p))) return true;
      if (emailLocal && parts.some((p) => emailLocal.includes(p))) return true;
      return false;
    });
    return match ? match.teacherKey : teacherGroups[0].teacherKey;
  }, [teacherGroups, user.displayName, user.email]);

  const [selectedTeacherKey, setSelectedTeacherKey] = useState<string>('');
  const [selectedCourseId, setSelectedCourseId] = useState<string>('all');
  const [compareColleagueOpen, setCompareColleagueOpen] = useState<boolean>(false);
  const [compareSchoolCalendar, setCompareSchoolCalendar] = useState<boolean>(false);
  const [compareCourseId, setCompareCourseId] = useState<string>('');
  const [compareColleagueId, setCompareColleagueId] = useState<string>('');
  const [onboardingCourseId, setOnboardingCourseId] = useState<string>('');
  const [displayMenuOpen, setDisplayMenuOpen] = useState(false);
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
  const [toolsAssignSubmenu, setToolsAssignSubmenu] = useState(false);
  const displayMenuRef = useRef<HTMLDivElement>(null);
  const toolsMenuRef = useRef<HTMLDivElement>(null);
  const [dayCoursePickerDate, setDayCoursePickerDate] = useState<string | null>(null);

  // Google Calendar-style overlays, Copy Colleague Lesson Block & Units
  const [showSharedOverlay, setShowSharedOverlay] = useState<boolean>(true);
  const [overlayColleagueKeys, setOverlayColleagueKeys] = useState<string[]>([]);
  const [copyModalState, setCopyModalState] = useState<{
    calendar: CalendarDoc;
    sourceTeacher: CourseTeacherDoc;
    sourceDate: string;
    targetTeacher: CourseTeacherDoc;
  } | null>(null);
  const [unitsModalCalendarId, setUnitsModalCalendarId] = useState<string | null>(null);

  const {
    preview: dayHoverPreview,
    schedulePreview: scheduleDayHover,
    clearPreview: clearDayHover,
  } = useDayHoverPreview(false);

  useEffect(() => {
    setOverlayColleagueKeys([]);
    setCopyModalState(null);
    setDayCoursePickerDate(null);
    setUnitsModalCalendarId(null);
    setDisplayMenuOpen(false);
    setToolsMenuOpen(false);
    setToolsAssignSubmenu(false);
    setCompareColleagueOpen(false);
    clearDayHover();
  }, [yearConfig.schoolYear, selectedTeacherKey, clearDayHover]);

  useEffect(() => {
    if (!displayMenuOpen && !toolsMenuOpen) return;
    const handleDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (displayMenuRef.current && !displayMenuRef.current.contains(target)) {
        setDisplayMenuOpen(false);
      }
      if (toolsMenuRef.current && !toolsMenuRef.current.contains(target)) {
        setToolsMenuOpen(false);
        setToolsAssignSubmenu(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDisplayMenuOpen(false);
        setToolsMenuOpen(false);
        setToolsAssignSubmenu(false);
      }
    };
    document.addEventListener('mousedown', handleDown);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleDown);
      document.removeEventListener('keydown', handleKey);
    };
  }, [displayMenuOpen, toolsMenuOpen]);

  useEffect(() => {
    if (!isAdmin) {
      setOverlayColleagueKeys([]);
      setCopyModalState(null);
      setCompareColleagueOpen(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    if (!dayCoursePickerDate) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDayCoursePickerDate(null);
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [dayCoursePickerDate]);

  useEffect(() => {
    if (teacherGroups.length === 0) {
      setSelectedTeacherKey('');
      return;
    }
    setSelectedTeacherKey((prev) =>
      prev && teacherGroups.some((g) => g.teacherKey === prev)
        ? prev
        : matchedTeacherKeyForUser
    );
  }, [teacherGroups, matchedTeacherKeyForUser]);

  const activeGroup = useMemo(
    () => teacherGroups.find((g) => g.teacherKey === selectedTeacherKey) || teacherGroups[0],
    [teacherGroups, selectedTeacherKey]
  );

  useEffect(() => {
    if (!activeGroup) {
      setSelectedCourseId('all');
      setCompareColleagueOpen(false);
      return;
    }
    setSelectedCourseId((prev) =>
      prev === 'all' || activeGroup.assignments.some((a) => a.calendar.id === prev)
        ? prev
        : 'all'
    );
  }, [activeGroup]);

  const assignmentsWithColleagues = useMemo(
    () =>
      activeGroup
        ? activeGroup.assignments.filter((a) => a.colleagues.length > 0)
        : [],
    [activeGroup]
  );

  useEffect(() => {
    if (assignmentsWithColleagues.length === 0) {
      setCompareColleagueOpen(false);
      setCompareCourseId('');
      setCompareColleagueId('');
      return;
    }
    const preferredFromFilter =
      selectedCourseId !== 'all'
        ? assignmentsWithColleagues.find((a) => a.calendar.id === selectedCourseId)
        : undefined;
    const nextCourse =
      preferredFromFilter ||
      assignmentsWithColleagues.find((a) => a.calendar.id === compareCourseId) ||
      assignmentsWithColleagues[0];
    setCompareCourseId(nextCourse.calendar.id);
    setCompareColleagueId((prev) =>
      nextCourse.colleagues.some((c) => c.id === prev)
        ? prev
        : nextCourse.colleagues[0].id
    );
  }, [assignmentsWithColleagues, selectedCourseId, compareCourseId]);

  const eligibleNonPeCalendars = useMemo(
    () => calendars.slice().sort((a, b) => a.order - b.order),
    [calendars]
  );

  useEffect(() => {
    if (eligibleNonPeCalendars.length === 0) return;
    setOnboardingCourseId((prev) =>
      prev && eligibleNonPeCalendars.some((c) => c.id === prev)
        ? prev
        : eligibleNonPeCalendars[0].id
    );
  }, [eligibleNonPeCalendars]);

  const months = useMemo(
    () => buildSchoolYearMonths(yearConfig.startMonth, yearConfig.endMonth),
    [yearConfig.startMonth, yearConfig.endMonth]
  );
  const monthIdx = months.findIndex((m) => m.key === monthKey);
  const currentMonth = months[monthIdx >= 0 ? monthIdx : 0];
  const canPrev = monthIdx > 0;
  const canNext = monthIdx < months.length - 1;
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

  const weeks = useMemo(
    () => buildMonthGrid(currentMonth.year, currentMonth.monthIndex, showWeekends),
    [currentMonth.year, currentMonth.monthIndex, showWeekends]
  );
  const dayHeaders = showWeekends
    ? ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
    : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
  const fullDayHeaders = showWeekends
    ? ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
    : ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];

  const nonStudentMap = useMemo(() => {
    const map = new Map<string, NonStudentDay>();
    for (const ns of yearConfig.nonStudentDays) map.set(ns.date, ns);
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

  const visibleAssignments = useMemo(() => {
    if (!activeGroup) return [];
    if (selectedCourseId === 'all') return activeGroup.assignments;
    return activeGroup.assignments.filter((a) => a.calendar.id === selectedCourseId);
  }, [activeGroup, selectedCourseId]);

  const visibleCalendarIds = useMemo(
    () => new Set(visibleAssignments.map((a) => a.calendar.id)),
    [visibleAssignments]
  );

  const assignmentByCalendarId = useMemo(() => {
    const map = new Map<string, TeacherAssignment>();
    for (const a of visibleAssignments) {
      map.set(a.calendar.id, a);
    }
    return map;
  }, [visibleAssignments]);

  const showNgssControl = useMemo(
    () => visibleAssignments.some((a) => a.calendar.isScience),
    [visibleAssignments]
  );

  // Map date -> shared subject-wide entries + teacher's personal entries + toggled colleague overlays
  const overlayColleagueKeySet = useMemo(
    () => new Set(overlayColleagueKeys),
    [overlayColleagueKeys]
  );

  const visibleColleagueOptions = useMemo(() => {
    const list: Array<{
      key: string;
      calendar: CalendarDoc;
      colleague: CourseTeacherDoc;
      targetTeacher: CourseTeacherDoc;
    }> = [];
    for (const a of visibleAssignments) {
      for (const col of a.colleagues) {
        list.push({
          key: `${a.calendar.id}::${col.id}`,
          calendar: a.calendar,
          colleague: col,
          targetTeacher: a.teacherDoc,
        });
      }
    }
    return list;
  }, [visibleAssignments]);

  const activeColleagueOptionByKey = useMemo(
    () => new Map(visibleColleagueOptions.map((opt) => [opt.key, opt])),
    [visibleColleagueOptions]
  );

  const entriesByDate = useMemo(() => {
    const sharedByDate = new Map<string, EntryDoc[]>();
    const mineByDate = new Map<string, TeacherEntryDoc[]>();
    const overlayByDate = new Map<
      string,
      Array<{
        key: string;
        calendar: CalendarDoc;
        colleague: CourseTeacherDoc;
        targetTeacher: CourseTeacherDoc;
        entry: TeacherEntryDoc;
      }>
    >();

    for (const e of entries) {
      if (!visibleCalendarIds.has(e.calendarId) || !entryHasAnyContent(e)) continue;
      const list = sharedByDate.get(e.date) || [];
      list.push(e);
      sharedByDate.set(e.date, list);
    }

    for (const te of teacherEntries) {
      const matchAssignment = assignmentByCalendarId.get(te.calendarId);
      if (!matchAssignment || !entryHasAnyContent(te)) continue;
      if (te.teacherId === matchAssignment.teacherDoc.id) {
        const list = mineByDate.get(te.date) || [];
        list.push(te);
        mineByDate.set(te.date, list);
      } else if (isAdmin) {
        const oKey = `${te.calendarId}::${te.teacherId}`;
        if (overlayColleagueKeySet.has(oKey)) {
          const opt = activeColleagueOptionByKey.get(oKey);
          if (opt) {
            const list = overlayByDate.get(te.date) || [];
            list.push({
              key: oKey,
              calendar: opt.calendar,
              colleague: opt.colleague,
              targetTeacher: opt.targetTeacher,
              entry: te,
            });
            overlayByDate.set(te.date, list);
          }
        }
      }
    }

    for (const list of sharedByDate.values()) {
      list.sort(
        (a, b) =>
          (calendarById.get(a.calendarId)?.order ?? 0) -
          (calendarById.get(b.calendarId)?.order ?? 0)
      );
    }
    for (const list of mineByDate.values()) {
      list.sort(
        (a, b) =>
          (calendarById.get(a.calendarId)?.order ?? 0) -
          (calendarById.get(b.calendarId)?.order ?? 0)
      );
    }
    for (const list of overlayByDate.values()) {
      list.sort(
        (a, b) =>
          a.calendar.order - b.calendar.order ||
          a.colleague.order - b.colleague.order
      );
    }

    return { sharedByDate, mineByDate, overlayByDate };
  }, [
    isAdmin,
    entries,
    teacherEntries,
    visibleCalendarIds,
    assignmentByCalendarId,
    calendarById,
    overlayColleagueKeySet,
    activeColleagueOptionByKey,
  ]);

  // Data for Colleague Comparison mode
  const activeCompareAssignment = useMemo(
    () =>
      assignmentsWithColleagues.find((a) => a.calendar.id === compareCourseId) ||
      assignmentsWithColleagues[0],
    [assignmentsWithColleagues, compareCourseId]
  );
  const activeColleague = useMemo(
    () =>
      activeCompareAssignment?.colleagues.find((c) => c.id === compareColleagueId) ||
      activeCompareAssignment?.colleagues[0],
    [activeCompareAssignment, compareColleagueId]
  );

  const compareMaps = useMemo(() => {
    const sharedMap = new Map<string, EntryDoc>();
    const mineMap = new Map<string, TeacherEntryDoc>();
    const colleagueMap = new Map<string, TeacherEntryDoc>();
    if (!activeCompareAssignment) {
      return { sharedMap, mineMap, colleagueMap };
    }
    const calId = activeCompareAssignment.calendar.id;
    for (const e of entries) {
      if (e.calendarId === calId && entryHasAnyContent(e)) sharedMap.set(e.date, e);
    }
    for (const te of teacherEntries) {
      if (te.calendarId !== calId || !entryHasAnyContent(te)) continue;
      if (te.teacherId === activeCompareAssignment.teacherDoc.id) {
        mineMap.set(te.date, te);
      } else if (activeColleague && te.teacherId === activeColleague.id) {
        colleagueMap.set(te.date, te);
      }
    }
    return { sharedMap, mineMap, colleagueMap };
  }, [activeCompareAssignment, activeColleague, entries, teacherEntries]);

  // Empty Onboarding View
  if (teacherGroups.length === 0) {
    return (
      <div className="max-w-3xl mx-auto bg-white border border-slate-200 rounded-xl p-8 text-center space-y-5">
        <div className="w-12 h-12 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center mx-auto border border-indigo-100">
          <Users className="w-6 h-6" />
        </div>
        <div className="space-y-2">
          <h1 className="text-xl font-bold text-slate-900">
            Teacher Workspace View ({yearConfig.label})
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed max-w-xl mx-auto">
            {isAdmin
              ? 'Let teachers see and manage all of the grade levels and courses they teach (for example, 7th Grade Math & 8th Grade Math) inside one personal calendar\u2014while automatically rolling up into each course\u2019s main calendar.'
              : `No personal teacher sub-calendars are linked to ${user.email || 'your account'} for ${yearConfig.label} yet. Ask an administrator to link your district email in Manage Teachers, or open any course calendar from the sidebar to view the course and edit Shared Events.`}
          </p>
        </div>

        {isAdmin && onOpenCourseTeachersModal && eligibleNonPeCalendars.length > 0 && (
          <div className="max-w-md mx-auto pt-2 space-y-3">
            <div className="text-left">
              <label
                htmlFor="onboarding-course-select"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                Choose a course to enable Teacher Sub-Calendars:
              </label>
              <select
                id="onboarding-course-select"
                value={onboardingCourseId}
                onChange={(e) => setOnboardingCourseId(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
              >
                {eligibleNonPeCalendars.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.category})
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={() =>
                onboardingCourseId && onOpenCourseTeachersModal(onboardingCourseId)
              }
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Set Up Teacher Sub-Calendars
            </button>
          </div>
        )}
      </div>
    );
  }

  const activeTheme =
    TEACHER_COLOR_THEMES[activeGroup.colorKey] || TEACHER_COLOR_THEMES.sky;
  const colleagueTheme = activeColleague
    ? TEACHER_COLOR_THEMES[activeColleague.colorKey] || TEACHER_COLOR_THEMES.emerald
    : TEACHER_COLOR_THEMES.emerald;

  const isSplitCompare =
    isAdmin && compareColleagueOpen && Boolean(activeCompareAssignment && activeColleague);

  const handleEmptyOrMultiCourseDayClick = (dateStr: string) => {
    if (visibleAssignments.length === 1) {
      const only = visibleAssignments[0];
      onOpenDayEditor(only.calendar.id, dateStr, only.teacherDoc.id);
      return;
    }
    setDayCoursePickerDate(dateStr);
  };

  const visibleActiveOverlayCount =
    isAdmin && !isSplitCompare
      ? visibleColleagueOptions.filter((opt) => overlayColleagueKeySet.has(opt.key)).length
      : 0;

  const activeDisplayCount =
    (compareSchoolCalendar ? 1 : 0) +
    (isSplitCompare ? 1 : 0) +
    (showWeekends ? 1 : 0) +
    visibleActiveOverlayCount +
    (!isSplitCompare && !showSharedOverlay ? 1 : 0);

  const unitCalendarId =
    selectedCourseId !== 'all'
      ? selectedCourseId
      : visibleAssignments.length === 1
      ? visibleAssignments[0].calendar.id
      : null;

  const hasToolsItems = Boolean(
    (unitCalendarId && onCreateCourseUnit) ||
      activeGroup.assignments.length > 0 ||
      (isAdmin && onOpenCourseTeachersModal)
  );

  return (
    <div className="space-y-4">
      {/* Teacher Workspace Header & Controls */}
      <div className="no-print bg-white border border-slate-200 rounded-xl px-4 py-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Left: Teacher selector + Course filter tabs */}
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <div className="flex items-center gap-2">
              <span
                className={`w-2.5 h-2.5 rounded-full shrink-0 ${activeTheme.dotBg}`}
              />
              {isAdmin || teacherGroups.length > 1 ? (
                <>
                  <label htmlFor="teacher-view-selector" className="sr-only">
                    Select Teacher Workspace
                  </label>
                  <select
                    id="teacher-view-selector"
                    value={activeGroup.teacherKey}
                    onChange={(e) => setSelectedTeacherKey(e.target.value)}
                    className="px-2.5 py-1.5 text-sm font-bold text-slate-900 bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600 cursor-pointer"
                  >
                    {teacherGroups.map((g) => (
                      <option key={g.teacherKey} value={g.teacherKey}>
                        {g.displayName} ({g.assignments.length}{' '}
                        {g.assignments.length === 1 ? 'course' : 'courses'})
                      </option>
                    ))}
                  </select>
                </>
              ) : (
                <span className="text-sm font-bold text-slate-900 whitespace-nowrap">
                  {activeGroup.displayName}
                </span>
              )}
            </div>

            {!isSplitCompare && activeGroup.assignments.length === 1 && (
              <span className="text-xs font-medium text-slate-500 whitespace-nowrap">
                · {activeGroup.assignments[0].calendar.name}
              </span>
            )}

            {!isSplitCompare && activeGroup.assignments.length > 1 && (
              <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-0.5 rounded-lg border border-slate-200">
                <button
                  type="button"
                  onClick={() => setSelectedCourseId('all')}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                    selectedCourseId === 'all'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  All Courses ({activeGroup.assignments.length})
                </button>

                {activeGroup.assignments.map((a) => {
                  const active = selectedCourseId === a.calendar.id;
                  return (
                    <button
                      key={a.teacherDoc.id}
                      type="button"
                      onClick={() => setSelectedCourseId(a.calendar.id)}
                      className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                        active
                          ? 'bg-white text-indigo-700 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {a.calendar.name}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right: Month Nav + Mode + Display Popover + Tools Popover */}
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

            {showNgssControl && (
              <NgssToggle value={ngssFilter} onChange={onChangeNgssFilter} />
            )}

            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={!canPrev}
                onClick={() => canPrev && onChangeMonth(months[monthIdx - 1].key)}
                aria-label="Previous month"
                className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-35 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              <select
                aria-label="Select month"
                value={currentMonth.key}
                onChange={(e) => onChangeMonth(e.target.value)}
                className="px-2.5 py-1.5 text-xs font-semibold text-slate-900 bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-600 cursor-pointer"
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
                className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-35 cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            {monthQuarters.length > 0 && (
              <span className="text-xs font-medium text-slate-500 whitespace-nowrap tabular-nums">
                {monthQuarters.join(' / ')}
              </span>
            )}

            <div
              role="group"
              aria-label="Teacher calendar view mode"
              className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 shrink-0"
            >
              <button
                type="button"
                onClick={() => setViewMode('month')}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  viewMode === 'month' && !isSplitCompare
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Month
              </button>
              <button
                type="button"
                onClick={() => {
                  setCompareColleagueOpen(false);
                  setViewMode('week');
                }}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  viewMode === 'week' && !isSplitCompare
                    ? 'bg-white text-indigo-700 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Week / Sub Plan
              </button>
            </div>

            {/* Display Popover: Overlays, Comparisons, Weekends */}
            <div className="relative" ref={displayMenuRef}>
              <button
                type="button"
                aria-expanded={displayMenuOpen}
                onClick={() => {
                  setDisplayMenuOpen((prev) => !prev);
                  setToolsMenuOpen(false);
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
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
                          if (next) setCompareColleagueOpen(false);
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

                    {isAdmin && assignmentsWithColleagues.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setCompareColleagueOpen((prev) => {
                            const next = !prev;
                            if (next) {
                              setCompareSchoolCalendar(false);
                              setViewMode('month');
                            }
                            return next;
                          });
                          setDisplayMenuOpen(false);
                        }}
                        className={`w-full text-left px-2.5 py-1.5 text-xs font-medium rounded-lg flex items-center justify-between gap-2 cursor-pointer ${
                          isSplitCompare
                            ? 'bg-indigo-50 text-indigo-800 font-semibold'
                            : 'text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <span className="inline-flex items-center gap-2">
                          <Columns2 className="w-3.5 h-3.5 text-slate-500" />
                          Compare Colleague
                        </span>
                        {isSplitCompare && <Check className="w-3.5 h-3.5 text-indigo-600" />}
                      </button>
                    )}
                  </div>

                  {!isSplitCompare && (
                    <div className="pt-1.5 border-t border-slate-100 space-y-0.5">
                      <div className="px-2 py-1 text-[11px] font-semibold text-slate-400">
                        Calendar Overlays
                      </div>
                      <label className="w-full px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 rounded-lg flex items-center gap-2 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={showSharedOverlay}
                          onChange={() => setShowSharedOverlay((prev) => !prev)}
                          className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                        />
                        <span>Shared Milestones</span>
                      </label>

                      {isAdmin &&
                        visibleColleagueOptions.map((opt) => {
                          const checked = overlayColleagueKeySet.has(opt.key);
                          const colTheme =
                            TEACHER_COLOR_THEMES[opt.colleague.colorKey] ||
                            TEACHER_COLOR_THEMES.emerald;
                          return (
                            <label
                              key={opt.key}
                              className="w-full px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 rounded-lg flex items-center gap-2 cursor-pointer select-none"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setOverlayColleagueKeys((prev) =>
                                    prev.includes(opt.key)
                                      ? prev.filter((k) => k !== opt.key)
                                      : [...prev, opt.key]
                                  )
                                }
                                className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                              />
                              <span className={`w-2 h-2 rounded-full shrink-0 ${colTheme.dotBg}`} />
                              <span className="truncate">
                                {opt.colleague.displayName}
                                {visibleAssignments.length > 1 ? ` · ${opt.calendar.name}` : ''}
                              </span>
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
                </div>
              )}
            </div>

            {/* Tools Menu: Units, Open Course Calendar, Admin Assign/Manage */}
            {hasToolsItems && (
              <div className="relative" ref={toolsMenuRef}>
                <button
                  type="button"
                  aria-label="Workspace actions"
                  aria-expanded={toolsMenuOpen}
                  onClick={() => {
                    setToolsMenuOpen((prev) => {
                      const next = !prev;
                      if (!next) setToolsAssignSubmenu(false);
                      return next;
                    });
                    setDisplayMenuOpen(false);
                  }}
                  className={`inline-flex items-center justify-center p-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                    toolsMenuOpen
                      ? 'bg-slate-100 text-slate-900 border-slate-300'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  <MoreHorizontal className="w-4 h-4" />
                </button>

                {toolsMenuOpen && (
                  <div className="absolute right-0 mt-1.5 w-72 bg-white border border-slate-200 rounded-xl shadow-lg z-40 p-2 space-y-1 max-h-96 overflow-y-auto">
                    {toolsAssignSubmenu ? (
                      <>
                        <div className="flex items-center gap-2 px-1.5 py-1 border-b border-slate-100 pb-1.5">
                          <button
                            type="button"
                            onClick={() => setToolsAssignSubmenu(false)}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-700 hover:text-indigo-800 cursor-pointer"
                          >
                            <ArrowLeft className="w-3.5 h-3.5" />
                            Back
                          </button>
                          <span className="text-xs font-semibold text-slate-500 truncate">
                            Manage Teachers
                          </span>
                        </div>
                        <div className="space-y-0.5 pt-1">
                          {eligibleNonPeCalendars.map((c) => {
                            const alreadyAssigned = activeGroup.assignments.some(
                              (a) => a.calendar.id === c.id
                            );
                            return (
                              <button
                                key={c.id}
                                type="button"
                                onClick={() => {
                                  setToolsMenuOpen(false);
                                  setToolsAssignSubmenu(false);
                                  onOpenCourseTeachersModal?.(c.id);
                                }}
                                className="w-full text-left px-2.5 py-1.5 text-xs rounded-lg hover:bg-indigo-50 flex items-center justify-between gap-2 cursor-pointer"
                              >
                                <span className="font-medium text-slate-800 truncate">
                                  {c.name}
                                </span>
                                {alreadyAssigned && (
                                  <span className="text-[11px] font-semibold text-emerald-700 shrink-0">
                                    Assigned
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </>
                    ) : (
                      <>
                        {unitCalendarId && onCreateCourseUnit && (
                          <button
                            type="button"
                            onClick={() => {
                              setToolsMenuOpen(false);
                              setUnitsModalCalendarId(unitCalendarId);
                            }}
                            className="w-full text-left px-2.5 py-2 text-xs font-medium text-slate-800 hover:bg-indigo-50 hover:text-indigo-800 rounded-lg flex items-center justify-between gap-2 cursor-pointer"
                          >
                            <span className="inline-flex items-center gap-2">
                              <Layers className="w-3.5 h-3.5 text-indigo-600" />
                              Manage Units
                            </span>
                            <span className="text-[11px] text-slate-500 tabular-nums">
                              {courseUnits.filter((u) => u.calendarId === unitCalendarId).length}
                            </span>
                          </button>
                        )}

                        {activeGroup.assignments.length > 0 && (
                          <div className="pt-1 border-t border-slate-100 space-y-0.5">
                            <div className="px-2.5 py-1 text-[11px] font-semibold text-slate-400">
                              Open Full Course Calendar
                            </div>
                            {activeGroup.assignments.map((a) => (
                              <button
                                key={`open-${a.teacherDoc.id}`}
                                type="button"
                                onClick={() => {
                                  setToolsMenuOpen(false);
                                  onSelectCourseCalendar(a.calendar.id);
                                }}
                                className="w-full text-left px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-indigo-700 rounded-lg flex items-center justify-between gap-2 cursor-pointer"
                              >
                                <span className="truncate">{a.calendar.name}</span>
                                <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              </button>
                            ))}
                          </div>
                        )}

                        {isAdmin && onOpenCourseTeachersModal && (
                          <div className="pt-1 border-t border-slate-100">
                            <button
                              type="button"
                              onClick={() => setToolsAssignSubmenu(true)}
                              className="w-full text-left px-2.5 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-50 rounded-lg flex items-center justify-between gap-2 cursor-pointer"
                            >
                              <span className="inline-flex items-center gap-2">
                                <Users className="w-3.5 h-3.5" />
                                Assign Course / Manage Teachers
                              </span>
                              <ChevronRight className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Colleague Comparison Selector Bar (only shown while actively comparing) */}
        {isSplitCompare && activeCompareAssignment && activeColleague && (
          <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              <span className="font-semibold text-indigo-900">Comparing:</span>

              {assignmentsWithColleagues.length > 1 ? (
                <select
                  aria-label="Comparison course"
                  value={activeCompareAssignment.calendar.id}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setCompareCourseId(nextId);
                    if (selectedCourseId !== 'all') {
                      setSelectedCourseId(nextId);
                    }
                  }}
                  className="px-2.5 py-1 text-xs font-semibold bg-slate-50 border border-slate-300 rounded-lg"
                >
                  {assignmentsWithColleagues.map((a) => (
                    <option key={a.calendar.id} value={a.calendar.id}>
                      {a.calendar.name}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="text-xs font-semibold text-slate-800">
                  {activeCompareAssignment.calendar.name}
                </span>
              )}

              <span className="text-slate-400">vs.</span>

              <select
                aria-label="Colleague to compare"
                value={activeColleague.id}
                onChange={(e) => setCompareColleagueId(e.target.value)}
                className="px-2.5 py-1 text-xs font-semibold bg-slate-50 border border-slate-300 rounded-lg"
              >
                {activeCompareAssignment.colleagues.map((col) => (
                  <option key={col.id} value={col.id}>
                    {col.displayName} ({col.shortLabel})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => onSelectCourseCalendar(activeCompareAssignment.calendar.id)}
                className="text-xs font-semibold text-indigo-700 hover:text-indigo-800 inline-flex items-center gap-1 cursor-pointer"
              >
                Open Course Calendar
                <ExternalLink className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setCompareColleagueOpen(false)}
                className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                Exit Compare
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Main Grid: Synchronized Side-by-Side Comparison, Weekly Sub Plan, OR Unified Multi-Course Teacher Grid */}
      {isSplitCompare && activeCompareAssignment && activeColleague ? (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {[
            {
              key: 'mine',
              title: `${activeCompareAssignment.teacherDoc.displayName} (You)`,
              shortLabel: activeCompareAssignment.teacherDoc.shortLabel,
              theme:
                TEACHER_COLOR_THEMES[activeCompareAssignment.teacherDoc.colorKey] ||
                TEACHER_COLOR_THEMES.sky,
              teacherId: activeCompareAssignment.teacherDoc.id,
              personalMap: compareMaps.mineMap,
            },
            {
              key: 'colleague',
              title: `${activeColleague.displayName} (Colleague)`,
              shortLabel: activeColleague.shortLabel,
              theme: colleagueTheme,
              teacherId: activeColleague.id,
              personalMap: compareMaps.colleagueMap,
            },
          ].map((pane) => (
            <div
              key={pane.key}
              className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col"
            >
              <div
                className={`px-4 py-2.5 border-b border-slate-200 flex items-center justify-between gap-2 ${pane.theme.headerBg}`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${pane.theme.dotBg}`} />
                  <h2 className="text-xs font-bold text-slate-900 truncate">{pane.title}</h2>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${pane.theme.badgeBg} ${pane.theme.badgeText} ${pane.theme.badgeBorder}`}
                  >
                    {pane.shortLabel}
                  </span>
                </div>
                <span className="text-[11px] font-semibold text-slate-500">
                  {activeCompareAssignment.calendar.name}
                </span>
              </div>

              <div
                className={`grid border-b border-slate-200 bg-slate-50 ${
                  showWeekends ? 'grid-cols-7' : 'grid-cols-5'
                }`}
              >
                {dayHeaders.map((day) => (
                  <div
                    key={day}
                    className="px-2 py-1.5 text-[11px] font-semibold text-slate-600 border-r last:border-r-0 border-slate-200"
                  >
                    {day}
                  </div>
                ))}
              </div>

              <div className="divide-y divide-slate-200">
                {weeks.map((week, wIdx) => (
                  <div
                    key={wIdx}
                    className={`grid ${
                      showWeekends ? 'grid-cols-7' : 'grid-cols-5'
                    } divide-x divide-slate-200`}
                  >
                    {week.map((cell) => {
                      const sharedEntry = compareMaps.sharedMap.get(cell.dateStr);
                      const personalEntry = pane.personalMap.get(cell.dateStr);
                      const nonStudent = nonStudentMap.get(cell.dateStr);
                      const nsStyle = nonStudent ? getNonStudentCellStyle(nonStudent) : null;
                      const isToday = cell.dateStr === todayIso;
                      const primaryTag = personalEntry?.dayTag || sharedEntry?.dayTag;
                      const dayTheme = getDayTagTheme(primaryTag);

                      const resolvedStds = (personalEntry?.standardIds || [])
                        .map((id) => standardById.get(id))
                        .filter((s): s is StandardDoc =>
                          Boolean(
                            s &&
                              matchesNgssFilter(
                                s,
                                activeCompareAssignment.calendar.isScience,
                                ngssFilter
                              )
                          )
                        );
                      const sharedStds = (sharedEntry?.standardIds || [])
                        .map((id) => standardById.get(id))
                        .filter((s): s is StandardDoc =>
                          Boolean(
                            s &&
                              matchesNgssFilter(
                                s,
                                activeCompareAssignment.calendar.isScience,
                                ngssFilter
                              )
                          )
                        );

                      const cellClasses = nsStyle
                        ? nsStyle.cell
                        : dayTheme
                        ? dayTheme.cellClasses
                        : cell.isCurrentMonth
                        ? cell.isWeekend
                          ? 'bg-slate-50/60 hover:bg-slate-100/70'
                          : 'bg-white hover:bg-slate-50/90'
                        : 'bg-slate-50/90 text-slate-400 hover:bg-slate-100/70';

                      const buildSplitHoverPayload = () => {
                        const items: DayHoverItem[] = [];
                        if (sharedEntry && entryHasAnyContent(sharedEntry)) {
                          items.push({
                            key: 'shared',
                            sourceLabel: 'Shared Calendar',
                            dotClassName: 'bg-slate-800',
                            dayTag: sharedEntry.dayTag,
                            topic: sharedEntry.topic,
                            notes: sharedEntry.notes,
                            standardCodes: sharedStds.map((s) => s.code),
                            linkCount: sharedEntry.links?.length ?? 0,
                            dateLocked: isEntryDateLocked(sharedEntry),
                          });
                        }
                        if (personalEntry && entryHasAnyContent(personalEntry)) {
                          items.push({
                            key: pane.key,
                            sourceLabel: pane.title,
                            dotClassName: pane.theme.dotBg,
                            dayTag: personalEntry.dayTag,
                            topic: personalEntry.topic,
                            notes: personalEntry.notes,
                            standardCodes: resolvedStds.map((s) => s.code),
                            linkCount: personalEntry.links?.length ?? 0,
                            dateLocked: isEntryDateLocked(personalEntry),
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
                        <button
                          key={cell.dateStr}
                          type="button"
                          onClick={() => {
                            clearDayHover();
                            onOpenDayEditor(
                              activeCompareAssignment.calendar.id,
                              cell.dateStr,
                              pane.teacherId
                            );
                          }}
                          onMouseEnter={(e) =>
                            scheduleDayHover(e.currentTarget, buildSplitHoverPayload)
                          }
                          onMouseLeave={clearDayHover}
                          className={`relative text-left min-h-[112px] p-2 flex flex-col justify-between transition-colors cursor-pointer ${cellClasses} ${
                            !cell.isCurrentMonth ? 'opacity-80' : ''
                          }`}
                        >
                          <div className="w-full space-y-1">
                            <div className="flex items-center justify-between gap-1">
                              <span
                                className={`inline-flex items-center justify-center text-[11px] font-semibold tabular-nums ${
                                  isToday
                                    ? 'w-5 h-5 rounded-full bg-indigo-600 text-white'
                                    : 'text-slate-800'
                                }`}
                              >
                                {cell.dayNumber}
                              </span>
                              <div className="flex items-center gap-1 flex-wrap justify-end">
                                {nsStyle && (
                                  <span
                                    className={`px-1 py-0.5 rounded text-[9px] font-semibold leading-none ${nsStyle.badge}`}
                                  >
                                    {nsStyle.short}
                                  </span>
                                )}
                                {personalEntry?.dayTag && (
                                  <DayTagBadge
                                    tag={personalEntry.dayTag}
                                    labEquipmentCount={
                                      activeCompareAssignment.calendar.isScience &&
                                      hasLabDayTag(personalEntry.dayTag)
                                        ? (personalEntry.labEquipmentIds || []).filter((id) =>
                                            labEquipmentSet.has(id)
                                          ).length
                                        : 0
                                    }
                                  />
                                )}
                              </div>
                            </div>

                            {nonStudent && (
                              <p
                                data-hover-truncate="true"
                                className="text-[10px] font-semibold text-slate-600 line-clamp-1"
                              >
                                {nonStudent.label}
                              </p>
                            )}

                            {sharedEntry && (
                              <div className="px-1.5 py-1 rounded bg-slate-900/5 border border-slate-300/70 space-y-0.5">
                                <div className="flex items-center gap-1 flex-wrap">
                                  <span className="px-1 py-0.5 rounded bg-slate-800 text-white text-[9px] font-bold leading-none">
                                    Shared
                                  </span>
                                  {sharedEntry.dayTag && (
                                    <DayTagBadge tag={sharedEntry.dayTag} />
                                  )}
                                  {isEntryDateLocked(sharedEntry) && (
                                    <Lock className="w-2.5 h-2.5 text-blue-700" />
                                  )}
                                </div>
                                {sharedEntry.topic && (
                                  <p
                                    data-hover-truncate="true"
                                    className="text-[11px] font-semibold text-slate-800 line-clamp-1"
                                  >
                                    {sharedEntry.topic}
                                  </p>
                                )}
                                {sharedStds.length > 0 && (
                                  <div className="flex flex-wrap gap-0.5">
                                    {sharedStds.slice(0, 2).map((s) => (
                                      <StandardCodePill
                                        key={s.id}
                                        code={s.code}
                                        type={s.type}
                                      />
                                    ))}
                                  </div>
                                )}
                              </div>
                            )}

                            {personalEntry?.topic && (
                              <p
                                data-hover-truncate="true"
                                className="text-[11px] font-medium text-slate-900 leading-snug line-clamp-2"
                              >
                                {personalEntry.topic}
                              </p>
                            )}
                            {resolvedStds.length > 0 && (
                              <div className="flex flex-wrap gap-1 pt-0.5">
                                {resolvedStds.slice(0, 3).map((std) => (
                                  <StandardCodePill
                                    key={std.id}
                                    code={std.code}
                                    type={std.type}
                                    title={std.description}
                                  />
                                ))}
                              </div>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : viewMode === 'week' ? (
        <div
          className={
            compareSchoolCalendar
              ? 'grid grid-cols-1 xl:grid-cols-2 gap-4 items-start'
              : ''
          }
        >
          <WeekAgendaView
            mode="teacher"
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
            teacherDisplayName={activeGroup.displayName}
            teacherAssignments={visibleAssignments}
            showSharedOverlay={showSharedOverlay}
            teacherColleagueOverlays={
              isAdmin
                ? visibleColleagueOptions
                    .filter((opt) => overlayColleagueKeySet.has(opt.key))
                    .map((opt) => ({
                      calendar: opt.calendar,
                      colleague: opt.colleague,
                    }))
                : []
            }
            onOpenTeacherDay={onOpenDayEditor}
            onOpenEmptyTeacherDay={(dateStr) => {
              if (visibleAssignments.length === 1) {
                const only = visibleAssignments[0];
                onOpenDayEditor(only.calendar.id, dateStr, only.teacherDoc.id);
              } else if (visibleAssignments.length > 1) {
                setDayCoursePickerDate(dateStr);
              }
            }}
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
        <div
          className={
            compareSchoolCalendar
              ? 'grid grid-cols-1 xl:grid-cols-2 gap-4 items-start'
              : ''
          }
        >
        {/* Unified Multi-Course Calendar for Active Teacher */}
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div
            className={`grid border-b border-slate-200 bg-slate-50 ${
              showWeekends ? 'grid-cols-7' : 'grid-cols-5'
            }`}
          >
            {fullDayHeaders.map((day) => (
              <div
                key={day}
                className="px-3 py-2 text-xs font-semibold text-slate-600 border-r last:border-r-0 border-slate-200"
              >
                {day}
              </div>
            ))}
          </div>

          <div className="divide-y divide-slate-200">
            {weeks.map((week, wIdx) => (
              <div
                key={wIdx}
                className={`grid ${
                  showWeekends ? 'grid-cols-7' : 'grid-cols-5'
                } divide-x divide-slate-200`}
              >
                {week.map((cell) => {
                  const dayShared = showSharedOverlay
                    ? entriesByDate.sharedByDate.get(cell.dateStr) || []
                    : [];
                  const dayMine = entriesByDate.mineByDate.get(cell.dateStr) || [];
                  const dayOverlays = entriesByDate.overlayByDate.get(cell.dateStr) || [];
                  const dayUnits = getUnitsForDate(
                    cell.dateStr,
                    courseUnits.filter((u) => {
                      const a = assignmentByCalendarId.get(u.calendarId);
                      if (!a) return false;
                      return !u.teacherId || u.teacherId === a.teacherDoc.id;
                    })
                  );
                  const nonStudent = nonStudentMap.get(cell.dateStr);
                  const nsStyle = nonStudent ? getNonStudentCellStyle(nonStudent) : null;
                  const isToday = cell.dateStr === todayIso;

                  const singleDayTheme =
                    dayMine.length === 1 && dayShared.length === 0
                      ? getDayTagTheme(dayMine[0].dayTag)
                      : dayMine.length === 0 && dayShared.length === 1
                      ? getDayTagTheme(dayShared[0].dayTag)
                      : null;

                  const cellSurface = nsStyle
                    ? nsStyle.cell
                    : singleDayTheme
                    ? singleDayTheme.cellClasses
                    : cell.isCurrentMonth
                    ? cell.isWeekend
                      ? 'bg-slate-50/60 hover:bg-slate-100/70'
                      : 'bg-white hover:bg-slate-50/80'
                    : 'bg-slate-50/90 text-slate-400 hover:bg-slate-100/70';

                  const buildUnifiedHoverPayload = () => {
                    const items: DayHoverItem[] = [];
                    for (const se of dayShared) {
                      const cal = calendarById.get(se.calendarId);
                      if (!cal) continue;
                      const stdCodes = (se.standardIds || [])
                        .map((id) => standardById.get(id))
                        .filter((s): s is StandardDoc =>
                          Boolean(s && matchesNgssFilter(s, cal.isScience, ngssFilter))
                        )
                        .map((s) => s.code);
                      items.push({
                        key: `sh-${se.id}`,
                        sourceLabel: `${cal.name} · Shared`,
                        dotClassName: 'bg-slate-800',
                        dayTag: se.dayTag,
                        topic: se.topic,
                        notes: se.notes,
                        standardCodes: stdCodes,
                        linkCount: se.links?.length ?? 0,
                        dateLocked: isEntryDateLocked(se),
                      });
                    }
                    for (const te of dayMine) {
                      const cal = calendarById.get(te.calendarId);
                      const assignment = assignmentByCalendarId.get(te.calendarId);
                      if (!cal || !assignment) continue;
                      const cTheme =
                        TEACHER_COLOR_THEMES[assignment.teacherDoc.colorKey] ||
                        TEACHER_COLOR_THEMES.sky;
                      const stdCodes = (te.standardIds || [])
                        .map((id) => standardById.get(id))
                        .filter((s): s is StandardDoc =>
                          Boolean(s && matchesNgssFilter(s, cal.isScience, ngssFilter))
                        )
                        .map((s) => s.code);
                      items.push({
                        key: te.id,
                        sourceLabel: cal.name,
                        dotClassName: cTheme.dotBg,
                        dayTag: te.dayTag,
                        topic: te.topic,
                        notes: te.notes,
                        standardCodes: stdCodes,
                        linkCount: te.links?.length ?? 0,
                        dateLocked: isEntryDateLocked(te),
                      });
                    }
                    if (isAdmin) {
                      for (const ov of dayOverlays) {
                        const oTheme =
                          TEACHER_COLOR_THEMES[ov.colleague.colorKey] ||
                          TEACHER_COLOR_THEMES.emerald;
                        items.push({
                          key: ov.key,
                          sourceLabel: `${ov.colleague.displayName} · ${ov.calendar.name} (Overlay)`,
                          dotClassName: oTheme.dotBg,
                          dayTag: ov.entry.dayTag,
                          topic: ov.entry.topic,
                          notes: ov.entry.notes,
                          standardCodes: (ov.entry.standardIds || [])
                            .map((id) => standardById.get(id))
                            .filter((s): s is StandardDoc =>
                              Boolean(
                                s &&
                                  matchesNgssFilter(
                                    s,
                                    ov.calendar.isScience,
                                    ngssFilter
                                  )
                              )
                            )
                            .map((s) => s.code),
                          linkCount: ov.entry.links?.length ?? 0,
                          dateLocked: isEntryDateLocked(ov.entry),
                        });
                      }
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
                      unitTitles: dayUnits.map((u) => {
                        const calName = calendarById.get(u.calendarId)?.name;
                        return calName ? `${calName}: ${u.title}` : u.title;
                      }),
                      items,
                    };
                  };

                  return (
                    <div
                      key={cell.dateStr}
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        clearDayHover();
                        handleEmptyOrMultiCourseDayClick(cell.dateStr);
                      }}
                      onMouseEnter={(e) =>
                        scheduleDayHover(e.currentTarget, buildUnifiedHoverPayload)
                      }
                      onMouseLeave={clearDayHover}
                      onKeyDown={(e) => {
                        if (e.target !== e.currentTarget) return;
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          clearDayHover();
                          handleEmptyOrMultiCourseDayClick(cell.dateStr);
                        }
                      }}
                      className={`group relative text-left min-h-[138px] p-2.5 flex flex-col justify-between transition-colors cursor-pointer ${cellSurface} ${
                        !cell.isCurrentMonth ? 'opacity-80' : ''
                      }`}
                    >
                      <div className="w-full space-y-1.5">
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

                          <div className="flex items-center gap-1">
                            {nsStyle && (
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-semibold leading-none ${nsStyle.badge}`}
                              >
                                {nsStyle.short}
                              </span>
                            )}
                            <span className="opacity-0 group-hover:opacity-100 text-slate-500 transition-opacity">
                              <Plus className="w-3.5 h-3.5" />
                            </span>
                          </div>
                        </div>

                        {nonStudent && (
                          <p className="text-[11px] font-semibold text-slate-600 leading-snug">
                            {nonStudent.label}
                          </p>
                        )}

                        {/* Unit Container Color Bands */}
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
                                  title={`${u.title} (${u.startDate} – ${u.endDate})`}
                                  className={`px-1.5 py-0.5 rounded border text-[10px] font-bold truncate ${uTheme.badgeBg} ${uTheme.badgeText} ${uTheme.badgeBorder}`}
                                >
                                  {u.title}
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {/* Shared Subject-Wide Milestones */}
                        {dayShared.map((se) => {
                          const cal = calendarById.get(se.calendarId);
                          if (!cal) return null;
                          const stds = (se.standardIds || [])
                            .map((id) => standardById.get(id))
                            .filter((s): s is StandardDoc =>
                              Boolean(s && matchesNgssFilter(s, cal.isScience, ngssFilter))
                            );
                          return (
                            <div
                              key={`shared-${se.id}`}
                              role="button"
                              tabIndex={-1}
                              onClick={(e) => {
                                e.stopPropagation();
                                clearDayHover();
                                onOpenDayEditor(se.calendarId, cell.dateStr, 'shared');
                              }}
                              className="w-full text-left p-1.5 rounded-lg bg-slate-900/5 border border-slate-300/80 hover:border-indigo-400 transition-colors space-y-1 cursor-pointer"
                            >
                              <div className="flex items-center justify-between gap-1 flex-wrap">
                                <div className="flex items-center gap-1 flex-wrap">
                                  <span className="px-1.5 py-0.5 rounded bg-slate-800 text-white text-[9px] font-bold leading-none">
                                    Shared
                                  </span>
                                  {visibleAssignments.length > 1 && (
                                    <span className="text-[10px] font-semibold text-slate-700 truncate max-w-[120px]">
                                      {cal.name}
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-1">
                                  {se.dayTag && <DayTagBadge tag={se.dayTag} />}
                                  {isEntryDateLocked(se) && (
                                    <Lock className="w-2.5 h-2.5 text-blue-700" />
                                  )}
                                </div>
                              </div>
                              {se.topic && (
                                <p
                                  data-hover-truncate="true"
                                  className="text-[11px] font-semibold text-slate-900 line-clamp-2 leading-snug"
                                >
                                  {se.topic}
                                </p>
                              )}
                              {stds.length > 0 && (
                                <div className="flex flex-wrap gap-1">
                                  {stds.slice(0, 3).map((std) => (
                                    <StandardCodePill
                                      key={std.id}
                                      code={std.code}
                                      type={std.type}
                                      title={std.description}
                                    />
                                  ))}
                                </div>
                              )}
                              {se.links && se.links.length > 0 && (
                                <div className="flex flex-wrap gap-1 pt-0.5">
                                  {se.links.slice(0, 2).map((lnk, lIdx) => (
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
                            </div>
                          );
                        })}

                        {/* Personal Course Entries */}
                        {dayMine.map((te) => {
                          const cal = calendarById.get(te.calendarId);
                          const assignment = assignmentByCalendarId.get(te.calendarId);
                          if (!cal || !assignment) return null;
                          const cTheme =
                            TEACHER_COLOR_THEMES[assignment.teacherDoc.colorKey] ||
                            TEACHER_COLOR_THEMES.sky;
                          const stds = (te.standardIds || [])
                            .map((id) => standardById.get(id))
                            .filter((s): s is StandardDoc =>
                              Boolean(s && matchesNgssFilter(s, cal.isScience, ngssFilter))
                            );
                          const isLab = cal.isScience && hasLabDayTag(te.dayTag);
                          const labCount = isLab
                            ? (te.labEquipmentIds || []).filter((id) =>
                                labEquipmentSet.has(id)
                              ).length
                            : 0;
                          const labConflicts = isLab
                            ? findLabBookingConflicts({
                                dateStr: cell.dateStr,
                                labRoom: resolveEntryLabRoom(te, cal),
                                labEquipmentIds: te.labEquipmentIds || [],
                                currentCalendarId: cal.id,
                                currentTeacherId: assignment.teacherDoc.id,
                                calendars,
                                entries,
                                courseTeachers,
                                teacherEntries,
                                labEquipment,
                              })
                            : [];
                          const eqConflicts = labConflicts.filter(
                            (c) => c.overlappingEquipmentIds.length > 0
                          );

                          return (
                            <div
                              key={te.id}
                              role="button"
                              tabIndex={-1}
                              onClick={(e) => {
                                e.stopPropagation();
                                clearDayHover();
                                onOpenDayEditor(
                                  te.calendarId,
                                  cell.dateStr,
                                  assignment.teacherDoc.id
                                );
                              }}
                              className={`w-full text-left p-1.5 rounded-lg border transition-colors space-y-1 cursor-pointer ${cTheme.cardBg} ${cTheme.cardBorder} ${cTheme.cardHoverBorder}`}
                            >
                              <div className="flex items-center justify-between gap-1 flex-wrap">
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold border truncate max-w-[140px] ${cTheme.badgeBg} ${cTheme.badgeText} ${cTheme.badgeBorder}`}
                                >
                                  {cal.name}
                                </span>
                                <div className="flex items-center gap-1 flex-wrap">
                                  {te.dayTag && (
                                    <DayTagBadge
                                      tag={te.dayTag}
                                      labEquipmentCount={labCount}
                                    />
                                  )}
                                  {labConflicts.length > 0 && (
                                    <span
                                      title={
                                        eqConflicts.length > 0
                                          ? `Equipment overlap with ${eqConflicts.map((c) => c.sourceLabel).join(', ')}`
                                          : `Same lab room booked by ${labConflicts.map((c) => c.sourceLabel).join(', ')}`
                                      }
                                      className={`inline-flex items-center gap-0.5 px-1 py-0.5 rounded text-[9px] font-bold border ${
                                        eqConflicts.length > 0
                                          ? 'bg-red-100 text-red-800 border-red-300'
                                          : 'bg-amber-100 text-amber-800 border-amber-300'
                                      }`}
                                    >
                                      <AlertTriangle className="w-2.5 h-2.5" />
                                    </span>
                                  )}
                                  {isEntryDateLocked(te) && (
                                    <Lock className="w-2.5 h-2.5 text-blue-700" />
                                  )}
                                  {te.notes && (
                                    <FileText className="w-2.5 h-2.5 text-slate-500" />
                                  )}
                                </div>
                              </div>
                              {te.topic && (
                                <p
                                  data-hover-truncate="true"
                                  className="text-xs font-medium text-slate-900 leading-snug line-clamp-2"
                                >
                                  {te.topic}
                                </p>
                              )}
                              {stds.length > 0 && (
                                <div className="flex flex-wrap gap-1">
                                  {stds.map((std) => (
                                    <StandardCodePill
                                      key={std.id}
                                      code={std.code}
                                      type={std.type}
                                      title={`${std.code}: ${std.description}`}
                                    />
                                  ))}
                                </div>
                              )}
                              {te.links && te.links.length > 0 && (
                                <div className="flex flex-wrap gap-1 pt-0.5">
                                  {te.links.slice(0, 2).map((lnk, lIdx) => (
                                    <a
                                      key={`${lnk.url}-${lIdx}`}
                                      href={lnk.url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        clearDayHover();
                                      }}
                                      className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-white/90 text-indigo-700 border border-indigo-200 text-[9px] font-semibold hover:bg-indigo-50 max-w-full truncate"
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

                        {/* Toggled Colleague Overlays (Click to Copy Block) */}
                        {isAdmin &&
                          dayOverlays.map((ov) => {
                            const oTheme =
                              TEACHER_COLOR_THEMES[ov.colleague.colorKey] ||
                              TEACHER_COLOR_THEMES.emerald;
                            return (
                              <div
                                key={ov.key}
                                role={onCopyColleagueBlock ? 'button' : undefined}
                                tabIndex={onCopyColleagueBlock ? -1 : undefined}
                                onClick={
                                  onCopyColleagueBlock
                                    ? (e) => {
                                        e.stopPropagation();
                                        clearDayHover();
                                        setCopyModalState({
                                          calendar: ov.calendar,
                                          sourceTeacher: ov.colleague,
                                          sourceDate: cell.dateStr,
                                          targetTeacher: ov.targetTeacher,
                                        });
                                      }
                                    : undefined
                                }
                                title={
                                  onCopyColleagueBlock
                                    ? `Colleague overlay (${ov.colleague.displayName}) — click to copy day or block to your calendar`
                                    : ov.colleague.displayName
                                }
                                className={`w-full text-left p-1.5 rounded-lg border border-dashed transition-colors space-y-0.5 opacity-90 hover:opacity-100 ${
                                  onCopyColleagueBlock ? 'cursor-pointer' : ''
                                } ${oTheme.cardBg} ${oTheme.cardBorder} ${oTheme.cardHoverBorder}`}
                              >
                              <div className="flex items-center justify-between gap-1 flex-wrap">
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[9px] font-bold border ${oTheme.badgeBg} ${oTheme.badgeText} ${oTheme.badgeBorder}`}
                                >
                                  {ov.colleague.shortLabel}
                                  {visibleAssignments.length > 1
                                    ? ` · ${ov.calendar.name}`
                                    : ''}
                                </span>
                                <div className="flex items-center gap-1">
                                  {ov.entry.dayTag && (
                                    <DayTagBadge tag={ov.entry.dayTag} />
                                  )}
                                  {onCopyColleagueBlock && (
                                    <span className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded bg-white text-indigo-700 border border-indigo-200 text-[9px] font-bold">
                                      <Copy className="w-2.5 h-2.5" />
                                      Copy
                                    </span>
                                  )}
                                </div>
                              </div>
                              {ov.entry.topic && (
                                <p
                                  data-hover-truncate="true"
                                  className="text-[11px] font-medium text-slate-800 leading-snug line-clamp-2"
                                >
                                  {ov.entry.topic}
                                </p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
        {compareSchoolCalendar && (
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
        </div>
      )}

      {/* Quick Course Picker when clicking an empty/multi-course day in All My Courses mode */}
      {dayCoursePickerDate && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setDayCoursePickerDate(null)}
            aria-hidden="true"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Choose Course to Edit"
            className="relative z-10 w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Add / Edit Event on {formatLongDate(dayCoursePickerDate)}
                </h2>
                <p className="text-xs text-slate-500">
                  Choose which of {activeGroup.displayName}&apos;s courses to open:
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDayCoursePickerDate(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-2 max-h-80 overflow-y-auto">
              {visibleAssignments.map((a) => {
                const tTheme =
                  TEACHER_COLOR_THEMES[a.teacherDoc.colorKey] || TEACHER_COLOR_THEMES.sky;
                const existingPersonal = teacherEntries.find(
                  (te) =>
                    te.calendarId === a.calendar.id &&
                    te.teacherId === a.teacherDoc.id &&
                    te.date === dayCoursePickerDate
                );
                return (
                  <button
                    key={a.teacherDoc.id}
                    type="button"
                    onClick={() => {
                      const d = dayCoursePickerDate;
                      setDayCoursePickerDate(null);
                      onOpenDayEditor(a.calendar.id, d, a.teacherDoc.id);
                    }}
                    className={`w-full text-left p-3 rounded-xl border transition-colors flex items-center justify-between gap-2 cursor-pointer ${tTheme.cardBg} ${tTheme.cardBorder} ${tTheme.cardHoverBorder}`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${tTheme.dotBg}`} />
                        <span className="text-sm font-bold text-slate-900 truncate">
                          {a.calendar.name}
                        </span>
                        {a.calendar.isScience && (
                          <FlaskConical className="w-3.5 h-3.5 text-orange-600 shrink-0" />
                        )}
                      </div>
                      <p className="text-xs text-slate-600 mt-0.5 truncate pl-4">
                        {existingPersonal?.topic
                          ? existingPersonal.topic
                          : 'Click to add personal lesson'}
                      </p>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold border shrink-0 ${tTheme.badgeBg} ${tTheme.badgeText} ${tTheme.badgeBorder}`}
                    >
                      {a.teacherDoc.shortLabel}
                    </span>
                  </button>
                );
              })}

              <div className="pt-2 border-t border-slate-100">
                <div className="text-[11px] font-semibold text-slate-500 mb-1.5">
                  Or edit Subject-Wide Shared Milestone (Visible to All Teachers):
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {visibleAssignments.map((a) => (
                    <button
                      key={`shared-pick-${a.calendar.id}`}
                      type="button"
                      onClick={() => {
                        const d = dayCoursePickerDate;
                        setDayCoursePickerDate(null);
                        onOpenDayEditor(a.calendar.id, d, 'shared');
                      }}
                      className="px-2.5 py-1 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                    >
                      Shared: {a.calendar.name}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {isAdmin && onCopyColleagueBlock && copyModalState && (
        <CopyColleagueBlockModal
          open={Boolean(copyModalState)}
          calendar={copyModalState.calendar}
          yearConfig={yearConfig}
          sourceTeacher={copyModalState.sourceTeacher}
          sourceDate={copyModalState.sourceDate}
          allTeacherEntries={teacherEntries}
          standards={standards.filter((s) => s.calendarId === copyModalState.calendar.id)}
          targetTeachers={[copyModalState.targetTeacher]}
          defaultTargetTeacherId={copyModalState.targetTeacher.id}
          onClose={() => setCopyModalState(null)}
          onCopy={onCopyColleagueBlock}
        />
      )}

      {onCreateCourseUnit && onUpdateCourseUnit && onDeleteCourseUnit && (
        <CourseUnitsModal
          open={Boolean(unitsModalCalendarId)}
          calendar={
            unitsModalCalendarId ? calendarById.get(unitsModalCalendarId) : undefined
          }
          yearConfig={yearConfig}
          courseTeachers={
            unitsModalCalendarId
              ? courseTeachers.filter((t) => t.calendarId === unitsModalCalendarId)
              : []
          }
          courseUnits={
            unitsModalCalendarId
              ? courseUnits.filter((u) => u.calendarId === unitsModalCalendarId)
              : []
          }
          initialTeacherId={
            unitsModalCalendarId
              ? assignmentByCalendarId.get(unitsModalCalendarId)?.teacherDoc.id
              : undefined
          }
          onClose={() => setUnitsModalCalendarId(null)}
          onCreateUnit={onCreateCourseUnit}
          onUpdateUnit={onUpdateCourseUnit}
          onDeleteUnit={onDeleteCourseUnit}
        />
      )}

      <DayHoverPopover preview={dayHoverPreview} />
    </div>
  );
}

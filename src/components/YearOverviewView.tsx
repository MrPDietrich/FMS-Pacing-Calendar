import {
  AlertTriangle,
  Calendar,
  CalendarCheck2,
  CheckCircle2,
  Edit3,
  Info,
  Layers,
  RotateCcw,
  Search,
  Settings,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type {
  CalendarDoc,
  CourseTeacherDoc,
  CourseUnitDoc,
  EntryDoc,
  NgssFilter,
  SchoolYearConfigDoc,
  StandardDoc,
  StandardType,
  TeacherEntryDoc,
} from '../types/pacing';
import {
  buildEffectiveEntriesForTeacher,
  entryHasAnyContent,
  formatShortDate,
  getInstructionalDaysInWindow,
  getQuarterForDate,
  getStandardVerificationInfo,
  isCourseUsingTeacherSubCalendars,
  matchesNgssFilter,
  TEACHER_COLOR_THEMES,
  teacherEntryToEntryDoc,
  type QuarterId,
} from '../utils/calendarUtils';
import { CourseComboBadge } from './CourseComboBadge';
import { DayTagBadge, formatDayTags, parseDayTags } from './DayTagBadge';
import { EditPacingPlanModal } from './EditPacingPlanModal';
import { NgssToggle } from './NgssToggle';
import { StandardCodePill } from './StandardBadge';

type VerificationFilter =
  | 'all'
  | 'needs_verification'
  | 'verified'
  | 'changed'
  | 'unverified'
  | 'unscheduled';

interface YearOverviewViewProps {
  isAdmin?: boolean;
  calendar: CalendarDoc | undefined;
  yearConfig: SchoolYearConfigDoc;
  standards: StandardDoc[];
  entries: EntryDoc[];
  courseTeachers?: CourseTeacherDoc[];
  teacherEntries?: TeacherEntryDoc[];
  courseUnits?: CourseUnitDoc[];
  viewTeacherId?: string | null;
  onChangeViewTeacherId?: (teacherId: string | null) => void;
  ngssFilter: NgssFilter;
  onChangeNgssFilter: (next: NgssFilter) => void;
  onJumpToDate: (dateStr: string, targetTeacherId?: string) => void;
  onOpenDistrictSettings: () => void;
  onUpdatePacingPlan: (
    standardId: string,
    plannedDays: number | null,
    pacingNote?: string
  ) => Promise<void>;
  onVerifyStandardActualDays: (
    standardId: string,
    verifiedDays: number | null,
    options?: {
      plannedDays?: number | null;
      pacingNote?: string;
    }
  ) => Promise<void>;
  onBatchVerifyStandards: (
    items: Array<{ standardId: string; verifiedDays: number }>
  ) => Promise<number>;
  onResetStandardRecord: (
    standardId: string,
    options: {
      removeCalendarEntries: boolean;
      deleteSoloDayEntries: boolean;
      teacherScope?: string | null;
    }
  ) => Promise<void>;
}

interface QuarterCellStats {
  dates: string[];
  tags: string[];
}

export function YearOverviewView({
  isAdmin = false,
  calendar,
  yearConfig,
  standards,
  entries,
  courseTeachers = [],
  teacherEntries = [],
  courseUnits = [],
  viewTeacherId,
  onChangeViewTeacherId,
  ngssFilter,
  onChangeNgssFilter,
  onJumpToDate,
  onOpenDistrictSettings,
  onUpdatePacingPlan,
  onVerifyStandardActualDays,
  onBatchVerifyStandards,
  onResetStandardRecord,
}: YearOverviewViewProps) {
  const [typeFilter, setTypeFilter] = useState<'all' | Exclude<StandardType, 'unassigned'>>('all');
  const [gradeFilter, setGradeFilter] = useState('all');
  const [verificationFilter, setVerificationFilter] = useState<VerificationFilter>('all');
  const [unitFilter, setUnitFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [localScope, setLocalScope] = useState<string | null>(null);
  const [editingPlanStd, setEditingPlanStd] = useState<StandardDoc | null>(null);
  const [resettingStd, setResettingStd] = useState<StandardDoc | null>(null);
  const [resetMode, setResetMode] = useState<'clear_all' | 'keep_entries_reset_plan'>('clear_all');
  const [deleteSoloDayEntries, setDeleteSoloDayEntries] = useState(true);
  const [resettingBusy, setResettingBusy] = useState(false);
  const [verifyingStdId, setVerifyingStdId] = useState<string | null>(null);
  const [batchVerifying, setBatchVerifying] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [resetError, setResetError] = useState<string | null>(null);

  useEffect(() => {
    setTypeFilter('all');
    setGradeFilter('all');
    setVerificationFilter('all');
    setUnitFilter('all');
    setSearchQuery('');
    setEditingPlanStd(null);
    setResettingStd(null);
    setActionError(null);
    setResetError(null);
  }, [calendar?.id]);

  useEffect(() => {
    if (!resettingStd) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !resettingBusy) {
        setResettingStd(null);
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [resettingStd, resettingBusy]);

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

  const rawScope =
    onChangeViewTeacherId !== undefined ? viewTeacherId ?? null : localScope;

  const setScope = (next: string | null) => {
    if (onChangeViewTeacherId) {
      onChangeViewTeacherId(next);
    } else {
      setLocalScope(next);
    }
  };

  const activeTeacher = useMemo(() => {
    if (!usesSubCalendars || !rawScope || rawScope === '__shared__') return undefined;
    return calCourseTeachers.find((t) => t.id === rawScope);
  }, [usesSubCalendars, rawScope, calCourseTeachers]);

  const effectiveScope: string | null = !usesSubCalendars
    ? null
    : rawScope === '__shared__'
    ? '__shared__'
    : activeTeacher
    ? activeTeacher.id
    : null;

  const sharedEntries = useMemo(() => {
    if (!calendar) return [];
    return entries.filter((e) => e.calendarId === calendar.id && entryHasAnyContent(e));
  }, [entries, calendar]);

  const effectiveCourseEntries = useMemo(() => {
    if (!calendar) return [];
    if (!usesSubCalendars) {
      return entries.filter((e) => e.calendarId === calendar.id);
    }
    if (effectiveScope === '__shared__') {
      return sharedEntries;
    }
    if (activeTeacher) {
      return buildEffectiveEntriesForTeacher(
        calendar.id,
        activeTeacher.id,
        sharedEntries,
        teacherEntries
      );
    }
    // Combined roll-up across shared + all active teacher sub-calendars, deduplicated by date
    const activeTeacherIds = new Set(calCourseTeachers.map((t) => t.id));
    const byDate = new Map<string, EntryDoc>();
    const mergeIntoDate = (src: EntryDoc) => {
      const existing = byDate.get(src.date);
      if (!existing) {
        byDate.set(src.date, {
          ...src,
          standardIds: Array.from(new Set(src.standardIds)),
          dayTag: formatDayTags(parseDayTags(src.dayTag)),
        });
        return;
      }
      const stdSet = new Set([...existing.standardIds, ...src.standardIds]);
      const combinedTags = formatDayTags([
        ...parseDayTags(existing.dayTag),
        ...parseDayTags(src.dayTag),
      ]);
      byDate.set(src.date, {
        ...existing,
        standardIds: Array.from(stdSet),
        dayTag: combinedTags || undefined,
      });
    };

    for (const se of sharedEntries) {
      mergeIntoDate(se);
    }
    for (const te of teacherEntries) {
      if (te.calendarId !== calendar.id || !activeTeacherIds.has(te.teacherId)) continue;
      if (!entryHasAnyContent(te)) continue;
      mergeIntoDate(teacherEntryToEntryDoc(te));
    }

    return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
  }, [
    calendar,
    usesSubCalendars,
    effectiveScope,
    activeTeacher,
    entries,
    sharedEntries,
    teacherEntries,
    calCourseTeachers,
  ]);

  const quarterMeta = useMemo(() => {
    const { q1, q2, q3, q4 } = yearConfig.quarters;
    return [
      {
        id: 'Q1' as QuarterId,
        semester: 'Semester 1',
        label: 'Quarter 1',
        range: q1,
        instDays: getInstructionalDaysInWindow(q1.start, q1.end, yearConfig.nonStudentDays).length,
      },
      {
        id: 'Q2' as QuarterId,
        semester: 'Semester 1',
        label: 'Quarter 2',
        range: q2,
        instDays: getInstructionalDaysInWindow(q2.start, q2.end, yearConfig.nonStudentDays).length,
      },
      {
        id: 'Q3' as QuarterId,
        semester: 'Semester 2',
        label: 'Quarter 3',
        range: q3,
        instDays: getInstructionalDaysInWindow(q3.start, q3.end, yearConfig.nonStudentDays).length,
      },
      {
        id: 'Q4' as QuarterId,
        semester: 'Semester 2',
        label: 'Quarter 4',
        range: q4,
        instDays: getInstructionalDaysInWindow(q4.start, q4.end, yearConfig.nonStudentDays).length,
      },
    ];
  }, [yearConfig]);

  const baseActiveStandards = useMemo(() => {
    if (!calendar) return [];
    return standards
      .filter((s) => {
        if (s.calendarId !== calendar.id || s.type === 'unassigned') return false;
        if (!matchesNgssFilter(s, calendar.isScience, ngssFilter)) return false;
        return true;
      })
      .sort((a, b) => {
        const order: Record<StandardType, number> = {
          essential: 0,
          supporting: 1,
          prerequisite: 2,
          unassigned: 3,
        };
        if (order[a.type] !== order[b.type]) return order[a.type] - order[b.type];
        return a.code.localeCompare(b.code);
      });
  }, [standards, calendar, ngssFilter]);

  const statsByStandard = useMemo(() => {
    const map = new Map<
      string,
      {
        quarters: Record<QuarterId, QuarterCellStats>;
        allDates: string[];
      }
    >();
    if (!calendar) return map;

    for (const entry of effectiveCourseEntries) {
      const q = getQuarterForDate(entry.date, yearConfig.quarters);
      for (const stdId of entry.standardIds) {
        let rec = map.get(stdId);
        if (!rec) {
          rec = {
            quarters: {
              Q1: { dates: [], tags: [] },
              Q2: { dates: [], tags: [] },
              Q3: { dates: [], tags: [] },
              Q4: { dates: [], tags: [] },
            },
            allDates: [],
          };
          map.set(stdId, rec);
        }
        if (!rec.allDates.includes(entry.date)) {
          rec.allDates.push(entry.date);
        }
        if (q) {
          if (!rec.quarters[q].dates.includes(entry.date)) {
            rec.quarters[q].dates.push(entry.date);
          }
          for (const tag of parseDayTags(entry.dayTag)) {
            if (
              !rec.quarters[q].tags.some(
                (existing) => existing.toUpperCase() === tag.toUpperCase()
              )
            ) {
              rec.quarters[q].tags.push(tag);
            }
          }
        }
      }
    }

    for (const rec of map.values()) {
      rec.allDates.sort();
      (['Q1', 'Q2', 'Q3', 'Q4'] as QuarterId[]).forEach((q) => rec.quarters[q].dates.sort());
    }

    return map;
  }, [effectiveCourseEntries, calendar, yearConfig.quarters]);

  const actualDaysByStandard = useMemo(() => {
    const map = new Map<string, number>();
    for (const [stdId, rec] of statsByStandard.entries()) {
      map.set(stdId, rec.allDates.length);
    }
    return map;
  }, [statsByStandard]);

  const relevantUnits = useMemo(() => {
    if (!calendar) return [] as CourseUnitDoc[];
    return courseUnits
      .filter((u) => {
        if (u.calendarId !== calendar.id) return false;
        if (!usesSubCalendars || effectiveScope === null) return true;
        if (effectiveScope === '__shared__') return !u.teacherId;
        return !u.teacherId || u.teacherId === effectiveScope;
      })
      .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.title.localeCompare(b.title));
  }, [calendar, courseUnits, usesSubCalendars, effectiveScope]);

  const unitsByStandard = useMemo(() => {
    const map = new Map<string, CourseUnitDoc[]>();
    if (relevantUnits.length === 0) return map;
    for (const std of baseActiveStandards) {
      const rec = statsByStandard.get(std.id);
      if (!rec || rec.allDates.length === 0) continue;
      const matching = relevantUnits.filter((u) =>
        rec.allDates.some((d) => d >= u.startDate && d <= u.endDate)
      );
      if (matching.length > 0) {
        map.set(std.id, matching);
      }
    }
    return map;
  }, [relevantUnits, baseActiveStandards, statsByStandard]);

  const effectiveUnitFilter =
    unitFilter === 'all' || relevantUnits.some((u) => u.id === unitFilter)
      ? unitFilter
      : 'all';

  const verificationSummary = useMemo(() => {
    let verified = 0;
    let changed = 0;
    let unverified = 0;
    let unscheduled = 0;

    for (const std of baseActiveStandards) {
      const actual = actualDaysByStandard.get(std.id) || 0;
      const v = getStandardVerificationInfo(std, actual);
      if (v.state === 'verified') verified++;
      else if (v.state === 'changed') changed++;
      else if (v.state === 'unverified') unverified++;
      else unscheduled++;
    }

    return {
      total: baseActiveStandards.length,
      verified,
      changed,
      unverified,
      unscheduled,
      needsVerification: changed + unverified,
    };
  }, [baseActiveStandards, actualDaysByStandard]);

  const availableGrades = useMemo(
    () => Array.from(new Set(baseActiveStandards.map((s) => s.gradeLevel))).sort(),
    [baseActiveStandards]
  );

  const effectiveGradeFilter =
    gradeFilter === 'all' || availableGrades.includes(gradeFilter)
      ? gradeFilter
      : 'all';

  const courseStandards = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return baseActiveStandards.filter((s) => {
      if (typeFilter !== 'all' && s.type !== typeFilter) return false;
      if (effectiveGradeFilter !== 'all' && s.gradeLevel !== effectiveGradeFilter) {
        return false;
      }
      if (effectiveUnitFilter !== 'all') {
        const matchedUnits = unitsByStandard.get(s.id) || [];
        if (!matchedUnits.some((u) => u.id === effectiveUnitFilter)) {
          return false;
        }
      }
      if (verificationFilter !== 'all') {
        const actual = actualDaysByStandard.get(s.id) || 0;
        const v = getStandardVerificationInfo(s, actual);
        if (verificationFilter === 'needs_verification') {
          if (v.state !== 'changed' && v.state !== 'unverified') return false;
        } else if (v.state !== verificationFilter) {
          return false;
        }
      }
      if (!q) return true;
      return (
        s.code.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.domain.toLowerCase().includes(q) ||
        (s.pacingNote || '').toLowerCase().includes(q)
      );
    });
  }, [
    baseActiveStandards,
    typeFilter,
    effectiveGradeFilter,
    effectiveUnitFilter,
    unitsByStandard,
    verificationFilter,
    searchQuery,
    actualDaysByStandard,
  ]);

  const pendingVerifyItems = useMemo(() => {
    const list: Array<{ standardId: string; verifiedDays: number }> = [];
    for (const std of courseStandards) {
      const actual = actualDaysByStandard.get(std.id) || 0;
      const v = getStandardVerificationInfo(std, actual);
      if (actual > 0 && (v.state === 'unverified' || v.state === 'changed')) {
        list.push({ standardId: std.id, verifiedDays: actual });
      }
    }
    return list;
  }, [courseStandards, actualDaysByStandard]);

  const quarterCoverageTotals = useMemo(() => {
    const totals: Record<QuarterId | 'S1' | 'S2' | 'YEAR', number> = {
      Q1: 0,
      Q2: 0,
      Q3: 0,
      Q4: 0,
      S1: 0,
      S2: 0,
      YEAR: 0,
    };

    for (const std of baseActiveStandards) {
      const rec = statsByStandard.get(std.id);
      if (!rec) continue;
      const q1 = rec.quarters.Q1.dates.length > 0;
      const q2 = rec.quarters.Q2.dates.length > 0;
      const q3 = rec.quarters.Q3.dates.length > 0;
      const q4 = rec.quarters.Q4.dates.length > 0;
      if (q1) totals.Q1++;
      if (q2) totals.Q2++;
      if (q3) totals.Q3++;
      if (q4) totals.Q4++;
      if (q1 || q2) totals.S1++;
      if (q3 || q4) totals.S2++;
      if (rec.allDates.length > 0) totals.YEAR++;
    }
    return totals;
  }, [baseActiveStandards, statsByStandard]);

  const resettingStdRecords = useMemo(() => {
    if (!calendar || !resettingStd) return [] as Array<{ date: string; standardIds: string[] }>;
    const list: Array<{ date: string; standardIds: string[] }> = [];
    if (!usesSubCalendars || effectiveScope === null || effectiveScope === '__shared__') {
      for (const e of entries) {
        if (e.calendarId === calendar.id && e.standardIds.includes(resettingStd.id)) {
          list.push({ date: e.date, standardIds: e.standardIds });
        }
      }
    }
    if (usesSubCalendars && effectiveScope !== '__shared__') {
      const activeTeacherIds = new Set(calCourseTeachers.map((t) => t.id));
      for (const te of teacherEntries) {
        if (te.calendarId !== calendar.id || !activeTeacherIds.has(te.teacherId)) continue;
        if (activeTeacher && te.teacherId !== activeTeacher.id) continue;
        if (te.standardIds.includes(resettingStd.id)) {
          list.push({ date: te.date, standardIds: te.standardIds });
        }
      }
    }
    return list.sort((a, b) => a.date.localeCompare(b.date));
  }, [
    calendar,
    resettingStd,
    usesSubCalendars,
    effectiveScope,
    entries,
    teacherEntries,
    calCourseTeachers,
    activeTeacher,
  ]);

  const resettingStdEntries = useMemo(() => {
    const byDate = new Map<string, { date: string; standardIds: string[] }>();
    for (const r of resettingStdRecords) {
      if (!byDate.has(r.date)) {
        byDate.set(r.date, r);
      }
    }
    return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
  }, [resettingStdRecords]);

  const resettingSoloCount = useMemo(() => {
    if (!resettingStd) return 0;
    return resettingStdRecords.filter(
      (r) => r.standardIds.filter((id) => id !== resettingStd.id).length === 0
    ).length;
  }, [resettingStd, resettingStdRecords]);

  if (!calendar) return null;

  const openResetModal = (std: StandardDoc) => {
    setResettingStd(std);
    setResetMode('clear_all');
    setDeleteSoloDayEntries(true);
    setResetError(null);
  };

  const handleConfirmReset = async () => {
    if (!resettingStd) return;
    setResetError(null);
    setResettingBusy(true);
    try {
      await onResetStandardRecord(resettingStd.id, {
        removeCalendarEntries:
          resettingStdRecords.length === 0 || resetMode === 'clear_all',
        deleteSoloDayEntries,
        teacherScope: usesSubCalendars ? effectiveScope : null,
      });
      setResettingStd(null);
    } catch (err) {
      setResetError(
        err instanceof Error ? err.message : 'Unable to reset standard record.'
      );
    } finally {
      setResettingBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Semester/Quarter Timeline Banner */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-lg font-bold text-slate-900">
                {calendar.name} — {yearConfig.label} Whole-Year Standards Overview
              </h1>
              <CourseComboBadge calendar={calendar} />
              {activeTeacher && (
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md border text-xs font-bold ${
                    (
                      TEACHER_COLOR_THEMES[activeTeacher.colorKey] ||
                      TEACHER_COLOR_THEMES.sky
                    ).badgeBg
                  } ${
                    (
                      TEACHER_COLOR_THEMES[activeTeacher.colorKey] ||
                      TEACHER_COLOR_THEMES.sky
                    ).badgeText
                  } ${
                    (
                      TEACHER_COLOR_THEMES[activeTeacher.colorKey] ||
                      TEACHER_COLOR_THEMES.sky
                    ).badgeBorder
                  }`}
                >
                  {activeTeacher.displayName}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              See when each standard is taught across Semester 1 (Q1–Q2) and Semester 2 (Q3–Q4),
              including assessment milestones and pacing gaps.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {calendar.isScience && (
              <NgssToggle value={ngssFilter} onChange={onChangeNgssFilter} />
            )}
            <button
              type="button"
              onClick={onOpenDistrictSettings}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              <Settings className="w-3.5 h-3.5" />
              Quarter & Break Dates
            </button>
          </div>
        </div>

        {/* Teacher Sub-Calendar Filter Strip */}
        {usesSubCalendars && (
          <div className="flex flex-wrap items-center gap-1.5 pt-3 border-t border-slate-100">
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 mr-1">
              <Users className="w-3.5 h-3.5" />
              Teacher Scope:
            </span>
            <button
              type="button"
              onClick={() => setScope(null)}
              className={`px-2.5 py-1 text-xs font-semibold rounded-md border transition-colors cursor-pointer ${
                effectiveScope === null
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {isAdmin ? 'All Teachers (Combined)' : 'Combined (Shared + Mine)'}
            </button>
            {calCourseTeachers.map((teacher) => {
              const tTheme =
                TEACHER_COLOR_THEMES[teacher.colorKey] || TEACHER_COLOR_THEMES.sky;
              const isActive = effectiveScope === teacher.id;
              return (
                <button
                  key={teacher.id}
                  type="button"
                  onClick={() => setScope(teacher.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-md border transition-colors cursor-pointer ${
                    isActive
                      ? tTheme.tabActive
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      isActive ? 'bg-white' : tTheme.dotBg
                    }`}
                  />
                  {teacher.displayName}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setScope('__shared__')}
              className={`px-2.5 py-1 text-xs font-semibold rounded-md border transition-colors cursor-pointer ${
                effectiveScope === '__shared__'
                  ? 'bg-slate-800 text-white border-slate-800'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              Shared Events Only
            </button>
          </div>
        )}

        {/* Semester 1 & Semester 2 Cards */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-3 border-t border-slate-100">
          {/* Semester 1 */}
          <div className="border border-indigo-200 bg-indigo-50/40 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="text-xs font-bold text-indigo-950 uppercase tracking-wide">
                Semester 1 (Q1 + Q2)
              </div>
              <span className="text-xs font-semibold text-indigo-800 tabular-nums">
                {quarterCoverageTotals.S1} of {baseActiveStandards.length} standards covered
              </span>
            </div>
            <div className="grid grid-cols-2 gap-3">
              {quarterMeta.slice(0, 2).map((q) => (
                <div key={q.id} className="bg-white border border-indigo-100 rounded-lg p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-900">{q.id}</span>
                    <span className="text-[11px] font-medium text-slate-500 tabular-nums">
                      {q.instDays} school days
                    </span>
                  </div>
                  <div className="text-[11px] font-mono text-slate-600 mt-1">
                    {formatShortDate(q.range.start)} – {formatShortDate(q.range.end)}
                  </div>
                  <div className="text-xs font-semibold text-indigo-700 mt-1.5 tabular-nums">
                    {quarterCoverageTotals[q.id]} standards tagged
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Semester 2 */}
          <div className="border border-emerald-200 bg-emerald-50/40 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="text-xs font-bold text-emerald-950 uppercase tracking-wide">
                Semester 2 (Q3 + Q4)
              </div>
              <span className="text-xs font-semibold text-emerald-800 tabular-nums">
                {quarterCoverageTotals.S2} of {baseActiveStandards.length} standards covered
              </span>
            </div>
            <div className="grid grid-cols-2 gap-3">
              {quarterMeta.slice(2, 4).map((q) => (
                <div key={q.id} className="bg-white border border-emerald-100 rounded-lg p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-900">{q.id}</span>
                    <span className="text-[11px] font-medium text-slate-500 tabular-nums">
                      {q.instDays} school days
                    </span>
                  </div>
                  <div className="text-[11px] font-mono text-slate-600 mt-1">
                    {formatShortDate(q.range.start)} – {formatShortDate(q.range.end)}
                  </div>
                  <div className="text-xs font-semibold text-emerald-700 mt-1.5 tabular-nums">
                    {quarterCoverageTotals[q.id]} standards tagged
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Background Schedule Tracking & Verify/Finalize Summary */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2 text-xs text-slate-600">
            <Info className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              <span className="font-semibold text-slate-800">Schedule Verification:</span>{' '}
              Scheduled days update automatically as you adjust the calendar. When ready, review
              any <span className="font-semibold text-indigo-700">Pending</span> or{' '}
              <span className="font-semibold text-amber-800">Changed</span> standards and click{' '}
              <span className="font-semibold text-emerald-700">Verify</span> to record the final
              instructional days. Click any Planned target to edit your initial plan.
            </p>
          </div>
          {pendingVerifyItems.length > 0 && (
            <button
              type="button"
              disabled={batchVerifying}
              onClick={async () => {
                setActionError(null);
                setBatchVerifying(true);
                try {
                  await onBatchVerifyStandards(pendingVerifyItems);
                } catch (err) {
                  setActionError(
                    err instanceof Error
                      ? err.message
                      : 'Unable to verify scheduled standards.'
                  );
                } finally {
                  setBatchVerifying(false);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg cursor-pointer disabled:opacity-50 shrink-0"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {batchVerifying
                ? 'Verifying...'
                : `Verify All Shown (${pendingVerifyItems.length})`}
            </button>
          )}
        </div>

        {actionError && (
          <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 flex items-center justify-between gap-2 text-xs font-medium text-red-700">
            <span>{actionError}</span>
            <button
              type="button"
              onClick={() => setActionError(null)}
              className="text-red-500 hover:text-red-800 cursor-pointer shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <button
            type="button"
            onClick={() => setVerificationFilter('all')}
            className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
              verificationFilter === 'all'
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-slate-50 border-slate-200 hover:bg-slate-100 text-slate-900'
            }`}
          >
            <div
              className={`text-[11px] font-medium ${
                verificationFilter === 'all' ? 'text-slate-300' : 'text-slate-500'
              }`}
            >
              Active Standards
            </div>
            <div className="text-base font-bold tabular-nums mt-0.5">
              {verificationSummary.total}
            </div>
          </button>

          <button
            type="button"
            onClick={() =>
              setVerificationFilter((prev) => (prev === 'verified' ? 'all' : 'verified'))
            }
            className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
              verificationFilter === 'verified'
                ? 'bg-emerald-100 border-emerald-500 text-emerald-950'
                : 'bg-emerald-50/60 border-emerald-200 hover:bg-emerald-100/70 text-emerald-950'
            }`}
          >
            <div className="text-[11px] font-medium text-emerald-800">
              Verified Complete
            </div>
            <div className="text-base font-bold tabular-nums mt-0.5">
              {verificationSummary.verified}
            </div>
          </button>

          <button
            type="button"
            onClick={() =>
              setVerificationFilter((prev) => (prev === 'changed' ? 'all' : 'changed'))
            }
            className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
              verificationFilter === 'changed'
                ? 'bg-amber-100 border-amber-500 text-amber-950'
                : 'bg-amber-50/60 border-amber-200 hover:bg-amber-100/70 text-amber-950'
            }`}
          >
            <div className="text-[11px] font-medium text-amber-800">
              Schedule Changed
            </div>
            <div className="text-base font-bold tabular-nums mt-0.5">
              {verificationSummary.changed}
            </div>
          </button>

          <button
            type="button"
            onClick={() =>
              setVerificationFilter((prev) => (prev === 'unverified' ? 'all' : 'unverified'))
            }
            className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
              verificationFilter === 'unverified'
                ? 'bg-indigo-100 border-indigo-500 text-indigo-950'
                : 'bg-indigo-50/60 border-indigo-200 hover:bg-indigo-100/70 text-indigo-950'
            }`}
          >
            <div className="text-[11px] font-medium text-indigo-800">
              Pending Verification
            </div>
            <div className="text-base font-bold tabular-nums mt-0.5">
              {verificationSummary.unverified}
            </div>
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: 'All Active Standards' },
                { id: 'essential', label: 'Essential' },
                { id: 'supporting', label: 'Supporting' },
                { id: 'prerequisite', label: 'Prerequisite' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setTypeFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                  typeFilter === tab.id
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {relevantUnits.length > 0 && (
              <select
                aria-label="Filter by Unit"
                value={effectiveUnitFilter}
                onChange={(e) => setUnitFilter(e.target.value)}
                className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-600"
              >
                <option value="all">All Units</option>
                {relevantUnits.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.title}
                  </option>
                ))}
              </select>
            )}

            <select
              aria-label="Filter by Verification Status"
              value={verificationFilter}
              onChange={(e) => setVerificationFilter(e.target.value as VerificationFilter)}
              className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-600"
            >
              <option value="all">All Statuses</option>
              <option value="needs_verification">
                Needs Verification ({verificationSummary.needsVerification})
              </option>
              <option value="verified">Verified ({verificationSummary.verified})</option>
              <option value="changed">Changed ({verificationSummary.changed})</option>
              <option value="unverified">Pending ({verificationSummary.unverified})</option>
              <option value="unscheduled">Not Scheduled ({verificationSummary.unscheduled})</option>
            </select>

            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter code, domain, notes..."
                className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-indigo-600"
              />
            </div>
          </div>
        </div>

        {availableGrades.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-2.5 border-t border-slate-100">
            <span className="text-[11px] font-semibold text-slate-500 mr-1">
              Grade Level:
            </span>
            <button
              type="button"
              onClick={() => setGradeFilter('all')}
              className={`px-2.5 py-1 text-xs font-semibold rounded-md border transition-colors cursor-pointer ${
                effectiveGradeFilter === 'all'
                  ? 'bg-indigo-600 text-white border-indigo-600'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              All Grades ({baseActiveStandards.length})
            </button>
            {availableGrades.map((grade) => {
              const gCount = baseActiveStandards.filter(
                (s) => s.gradeLevel === grade
              ).length;
              return (
                <button
                  key={grade}
                  type="button"
                  onClick={() => setGradeFilter(grade)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md border transition-colors cursor-pointer tabular-nums ${
                    effectiveGradeFilter === grade
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  Grade {grade} ({gCount})
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Whole-Year Scope & Sequence Matrix */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[1120px]">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                <th rowSpan={2} className="px-4 py-2.5 border-r border-slate-200 w-[300px]">
                  Standard
                </th>
                <th
                  colSpan={3}
                  className="px-3 py-1.5 text-center border-r border-slate-200 bg-indigo-50/70 text-indigo-900"
                >
                  Semester 1
                </th>
                <th
                  colSpan={3}
                  className="px-3 py-1.5 text-center border-r border-slate-200 bg-emerald-50/70 text-emerald-900"
                >
                  Semester 2
                </th>
                <th
                  colSpan={4}
                  className="px-3 py-1.5 text-center bg-slate-100 text-slate-800"
                >
                  Schedule &amp; Verification
                </th>
              </tr>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                <th className="px-3 py-2 border-r border-slate-200 bg-indigo-50/30">Q1</th>
                <th className="px-3 py-2 border-r border-slate-200 bg-indigo-50/30">Q2</th>
                <th className="px-2 py-2 text-center border-r border-slate-200 bg-indigo-50/60">
                  S1
                </th>
                <th className="px-3 py-2 border-r border-slate-200 bg-emerald-50/30">Q3</th>
                <th className="px-3 py-2 border-r border-slate-200 bg-emerald-50/30">Q4</th>
                <th className="px-2 py-2 text-center border-r border-slate-200 bg-emerald-50/60">
                  S2
                </th>
                <th className="px-2.5 py-2 text-center border-r border-slate-200 w-24">
                  Planned
                </th>
                <th className="px-2.5 py-2 text-center border-r border-slate-200 w-24">
                  Scheduled
                </th>
                <th className="px-2.5 py-2 text-center border-r border-slate-200 w-44">
                  Verification
                </th>
                <th className="px-2 py-2 text-center w-16">Clear</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {courseStandards.map((std) => {
                const rec = statsByStandard.get(std.id);
                const totalDays = rec?.allDates.length || 0;
                const s1Days =
                  (rec?.quarters.Q1.dates.length || 0) + (rec?.quarters.Q2.dates.length || 0);
                const s2Days =
                  (rec?.quarters.Q3.dates.length || 0) + (rec?.quarters.Q4.dates.length || 0);
                const isEssentialGap = std.type === 'essential' && totalDays === 0;
                const verification = getStandardVerificationInfo(std, totalDays);
                const matchedUnits = unitsByStandard.get(std.id) || [];

                const renderQuarterCell = (qId: QuarterId) => {
                  const qStat = rec?.quarters[qId];
                  if (!qStat || qStat.dates.length === 0) {
                    return <span className="text-slate-300">—</span>;
                  }
                  const first = qStat.dates[0];
                  const last = qStat.dates[qStat.dates.length - 1];
                  return (
                    <div className="space-y-1">
                      <button
                        type="button"
                        onClick={() =>
                          onJumpToDate(
                            first,
                            effectiveScope === '__shared__'
                              ? 'shared'
                              : effectiveScope ?? undefined
                          )
                        }
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 font-medium text-slate-800 transition-colors cursor-pointer"
                        title="Jump to first scheduled date in this quarter"
                      >
                        <Calendar className="w-3 h-3 text-slate-500" />
                        <span className="tabular-nums font-semibold">{qStat.dates.length}d</span>
                        <span className="text-[10px] text-slate-500">
                          {first === last
                            ? formatShortDate(first)
                            : `${formatShortDate(first)}–${formatShortDate(last)}`}
                        </span>
                      </button>
                      {qStat.tags.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {qStat.tags.slice(0, 3).map((tag) => (
                            <DayTagBadge key={tag} tag={tag} />
                          ))}
                        </div>
                      )}
                    </div>
                  );
                };

                return (
                  <tr
                    key={std.id}
                    className={isEssentialGap ? 'bg-amber-50/50' : 'hover:bg-slate-50/60'}
                  >
                    <td className="px-4 py-3 border-r border-slate-200 align-top">
                      <div className="flex items-center gap-2 flex-wrap">
                        <StandardCodePill code={std.code} type={std.type} />
                        <span className="text-[11px] text-slate-500">
                          Gr {std.gradeLevel} · {std.domain}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-700 line-clamp-2 leading-snug">
                        {std.description}
                      </p>
                      {matchedUnits.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {matchedUnits.map((unit) => {
                            const theme =
                              TEACHER_COLOR_THEMES[unit.colorKey] || TEACHER_COLOR_THEMES.indigo;
                            return (
                              <span
                                key={unit.id}
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-semibold ${theme.badgeBg} ${theme.badgeText} ${theme.badgeBorder}`}
                              >
                                <Layers className="w-2.5 h-2.5" />
                                {unit.title}
                              </span>
                            );
                          })}
                        </div>
                      )}
                      {std.pacingNote && (
                        <p className="mt-1.5 text-[11px] text-indigo-900 bg-indigo-50/80 border border-indigo-100 rounded px-2 py-0.5 inline-block">
                          <span className="font-semibold">Note:</span> {std.pacingNote}
                        </p>
                      )}
                    </td>

                    <td className="px-3 py-3 border-r border-slate-100 align-top">
                      {renderQuarterCell('Q1')}
                    </td>
                    <td className="px-3 py-3 border-r border-slate-100 align-top">
                      {renderQuarterCell('Q2')}
                    </td>
                    <td className="px-2 py-3 border-r border-slate-200 text-center align-top font-semibold tabular-nums text-indigo-800 bg-indigo-50/20">
                      {s1Days > 0 ? `${s1Days}d` : '—'}
                    </td>

                    <td className="px-3 py-3 border-r border-slate-100 align-top">
                      {renderQuarterCell('Q3')}
                    </td>
                    <td className="px-3 py-3 border-r border-slate-100 align-top">
                      {renderQuarterCell('Q4')}
                    </td>
                    <td className="px-2 py-3 border-r border-slate-200 text-center align-top font-semibold tabular-nums text-emerald-800 bg-emerald-50/20">
                      {s2Days > 0 ? `${s2Days}d` : '—'}
                    </td>

                    <td className="px-2.5 py-3 border-r border-slate-100 text-center align-top tabular-nums font-medium text-slate-700">
                      <button
                        type="button"
                        onClick={() => setEditingPlanStd(std)}
                        title="Click to edit Planned Days target"
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border transition-colors cursor-pointer ${
                          typeof std.plannedDays === 'number'
                            ? 'bg-white border-slate-200 text-slate-800 hover:border-indigo-400 hover:text-indigo-700 font-semibold'
                            : 'bg-slate-50 border-dashed border-slate-300 text-slate-500 hover:border-indigo-400 hover:text-indigo-700 text-[11px]'
                        }`}
                      >
                        {typeof std.plannedDays === 'number' ? `${std.plannedDays}d` : 'Set plan'}
                      </button>
                    </td>

                    <td className="px-2.5 py-3 border-r border-slate-100 text-center align-top">
                      {isEssentialGap ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 text-amber-900 font-semibold text-[11px]">
                          <AlertTriangle className="w-3 h-3" />
                          0d
                        </span>
                      ) : totalDays > 0 ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 text-slate-800 font-semibold tabular-nums">
                          <CalendarCheck2 className="w-3 h-3 text-slate-500" />
                          {totalDays}d
                        </span>
                      ) : (
                        <span className="text-slate-400 tabular-nums">0d</span>
                      )}
                    </td>

                    <td className="px-2.5 py-3 border-r border-slate-100 text-center align-top">
                      <div className="inline-flex flex-col items-center gap-1">
                        <div className="inline-flex items-center gap-1">
                          {verification.state === 'verified' ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-semibold text-[11px] tabular-nums">
                              <CheckCircle2 className="w-3 h-3" />
                              Verified {verification.verifiedDays}d
                            </span>
                          ) : verification.state === 'changed' ? (
                            <span
                              title="Scheduled calendar days changed since last verification"
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 text-amber-900 font-semibold text-[11px] tabular-nums"
                            >
                              {verification.label}
                            </span>
                          ) : verification.state === 'unverified' ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 font-semibold text-[11px] tabular-nums">
                              {verification.label}
                            </span>
                          ) : (
                            <span className="text-[11px] text-slate-400">Not scheduled</span>
                          )}
                          <button
                            type="button"
                            onClick={() => setEditingPlanStd(std)}
                            title="Edit plan, verified days, or reflection note"
                            className="p-1 text-slate-400 hover:text-indigo-700 hover:bg-indigo-50 rounded cursor-pointer"
                          >
                            <Edit3 className="w-3 h-3" />
                          </button>
                        </div>

                        {totalDays > 0 &&
                          (verification.state === 'unverified' ||
                            verification.state === 'changed') && (
                            <button
                              type="button"
                              disabled={verifyingStdId === std.id}
                              onClick={async () => {
                                setActionError(null);
                                setVerifyingStdId(std.id);
                                try {
                                  await onVerifyStandardActualDays(std.id, totalDays);
                                } catch (err) {
                                  setActionError(
                                    err instanceof Error
                                      ? err.message
                                      : `Unable to verify ${std.code}.`
                                  );
                                } finally {
                                  setVerifyingStdId(null);
                                }
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-[11px] cursor-pointer disabled:opacity-50"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              {verifyingStdId === std.id ? 'Saving...' : `Verify ${totalDays}d`}
                            </button>
                          )}
                      </div>
                    </td>

                    <td className="px-2 py-3 text-center align-top">
                      {verification.verifiedDays !== null ||
                      totalDays > 0 ||
                      (std.plannedDays !== null && std.plannedDays !== undefined) ||
                      Boolean(std.pacingNote) ? (
                        <button
                          type="button"
                          onClick={() => openResetModal(std)}
                          title="Delete calendar entries & reset plan record for this standard"
                          aria-label={`Clear or reset entries and plan record for ${std.code}`}
                          className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      ) : (
                        <span className="text-slate-300">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}

              {courseStandards.length === 0 && (
                <tr>
                  <td colSpan={11} className="px-6 py-10 text-center text-xs text-slate-500">
                    No active standards match the current filter. Classify standards in the
                    Standards tab or reset filters above.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Edit Planned Days, Verify Actual Days & Reflection Note Modal */}
      <EditPacingPlanModal
        standard={editingPlanStd}
        actualDays={editingPlanStd ? actualDaysByStandard.get(editingPlanStd.id) || 0 : 0}
        allowVerify
        onClose={() => setEditingPlanStd(null)}
        onSave={async (stdId, plannedDays, pacingNote, verifiedDays) => {
          if (verifiedDays !== undefined) {
            await onVerifyStandardActualDays(stdId, verifiedDays, {
              plannedDays,
              pacingNote,
            });
          } else {
            await onUpdatePacingPlan(stdId, plannedDays, pacingNote);
          }
        }}
      />

      {/* Delete / Reset Standard Entries & Plan Record Modal */}
      {resettingStd && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => !resettingBusy && setResettingStd(null)}
            aria-hidden="true"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Clear or reset record for ${resettingStd.code}`}
            className="relative z-10 w-full max-w-lg bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden"
          >
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2">
                <Trash2 className="w-4 h-4 text-red-600" />
                <h2 className="text-base font-bold text-slate-900">
                  Clear / Reset Standard Record
                </h2>
              </div>
              <button
                type="button"
                disabled={resettingBusy}
                onClick={() => setResettingStd(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 rounded-lg cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-1.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <StandardCodePill code={resettingStd.code} type={resettingStd.type} />
                  <span className="text-xs font-medium text-slate-600 tabular-nums">
                    Scheduled: {resettingStdEntries.length}{' '}
                    {resettingStdEntries.length === 1 ? 'day' : 'days'} · Saved plan:{' '}
                    {typeof resettingStd.plannedDays === 'number'
                      ? `${resettingStd.plannedDays}d`
                      : 'None'}
                  </span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {resettingStd.description}
                </p>
                {resettingStdEntries.length > 0 && (
                  <p className="text-[11px] text-slate-500">
                    Dates:{' '}
                    {resettingStdEntries
                      .slice(0, 6)
                      .map((e) => formatShortDate(e.date))
                      .join(', ')}
                    {resettingStdEntries.length > 6
                      ? ` + ${resettingStdEntries.length - 6} more`
                      : ''}
                  </p>
                )}
              </div>

              {resettingStdEntries.length > 0 ? (
                <div className="space-y-2.5">
                  <button
                    type="button"
                    onClick={() => setResetMode('clear_all')}
                    className={`w-full text-left p-3.5 rounded-xl border-2 transition-colors cursor-pointer ${
                      resetMode === 'clear_all'
                        ? 'border-red-600 bg-red-50/50'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                      <Trash2 className="w-3.5 h-3.5 text-red-600 shrink-0" />
                      <span>
                        Delete all {resettingStdEntries.length} scheduled calendar{' '}
                        {resettingStdEntries.length === 1 ? 'entry' : 'entries'} &amp; reset
                        plan
                      </span>
                    </div>
                    <p className="mt-1 pl-5 text-[11px] text-slate-600 leading-relaxed">
                      Removes {resettingStd.code} from the calendar and clears its saved plan
                      and notes so the next time you add it, it starts completely fresh.
                    </p>
                  </button>

                  {resetMode === 'clear_all' && resettingSoloCount > 0 && (
                    <label className="flex items-start gap-2.5 px-3.5 py-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={deleteSoloDayEntries}
                        onChange={(e) => setDeleteSoloDayEntries(e.target.checked)}
                        className="mt-0.5 rounded border-slate-300 text-red-600 focus:ring-red-500"
                      />
                      <span>
                        Also clear full calendar day entries that only have this standard (
                        {resettingSoloCount} of {resettingStdRecords.length}{' '}
                        {resettingStdRecords.length === 1 ? 'entry' : 'entries'}). Days
                        with other standards will only untag {resettingStd.code}.
                      </span>
                    </label>
                  )}

                  <button
                    type="button"
                    onClick={() => setResetMode('keep_entries_reset_plan')}
                    className={`w-full text-left p-3.5 rounded-xl border-2 transition-colors cursor-pointer ${
                      resetMode === 'keep_entries_reset_plan'
                        ? 'border-indigo-600 bg-indigo-50/50'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                      <RotateCcw className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                      <span>
                        Keep calendar days, reset plan to {resettingStdEntries.length}d (On
                        Plan)
                      </span>
                    </div>
                    <p className="mt-1 pl-5 text-[11px] text-slate-600 leading-relaxed">
                      Keeps all {resettingStdEntries.length} scheduled calendar days intact and
                      sets the plan baseline to {resettingStdEntries.length}d.
                    </p>
                  </button>
                </div>
              ) : (
                <p className="text-xs text-slate-600 leading-relaxed">
                  This will clear the saved plan, verification status, and reflection note for{' '}
                  <span className="font-semibold text-slate-800">{resettingStd.code}</span>.
                </p>
              )}
              {resetError && (
                <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700">
                  {resetError}
                </div>
              )}
            </div>

            <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={resettingBusy}
                onClick={() => setResettingStd(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={resettingBusy}
                onClick={handleConfirmReset}
                className={`px-4 py-2 text-xs font-semibold text-white rounded-lg transition-colors cursor-pointer disabled:opacity-50 ${
                  resettingStdEntries.length > 0 && resetMode === 'keep_entries_reset_plan'
                    ? 'bg-indigo-600 hover:bg-indigo-700'
                    : 'bg-red-600 hover:bg-red-700'
                }`}
              >
                {resettingBusy
                  ? 'Clearing...'
                  : resettingStdEntries.length === 0
                  ? 'Reset Plan Record'
                  : resetMode === 'clear_all'
                  ? 'Delete Entries & Reset'
                  : `Reset Plan to ${resettingStdEntries.length}d`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

import { AlertTriangle, Calendar, CheckCircle2, Columns2, Users } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type {
  CalendarDoc,
  CourseTeacherDoc,
  EntryDoc,
  NgssFilter,
  SchoolYearConfigDoc,
  StandardDoc,
  StandardType,
  TeacherEntryDoc,
} from '../types/pacing';
import {
  buildEffectiveEntriesForTeacher,
  buildSchoolYearMonths,
  entryHasAnyContent,
  formatShortDate,
  isCourseUsingTeacherSubCalendars,
  matchesNgssFilter,
  TEACHER_COLOR_THEMES,
} from '../utils/calendarUtils';
import { CourseComboBadge } from './CourseComboBadge';
import { NgssToggle } from './NgssToggle';
import { StandardCodePill } from './StandardBadge';

interface CoverageSummaryViewProps {
  isAdmin?: boolean;
  calendar: CalendarDoc | undefined;
  yearConfig: SchoolYearConfigDoc;
  standards: StandardDoc[];
  entries: EntryDoc[];
  courseTeachers?: CourseTeacherDoc[];
  teacherEntries?: TeacherEntryDoc[];
  viewTeacherId?: string | null;
  onChangeViewTeacherId?: (teacherId: string | null) => void;
  ngssFilter: NgssFilter;
  onChangeNgssFilter: (next: NgssFilter) => void;
  onJumpToDate: (dateStr: string, targetTeacherId?: string) => void;
}

const SECTIONS: { type: Exclude<StandardType, 'unassigned'>; title: string; subtitle: string }[] = [
  {
    type: 'essential',
    title: 'Essential Standards',
    subtitle: 'Guaranteed core standards — zero-day pacing gaps are highlighted for PLC review.',
  },
  {
    type: 'supporting',
    title: 'Supporting Standards',
    subtitle: 'Standards that reinforce and connect to essential units.',
  },
  {
    type: 'prerequisite',
    title: 'Prerequisite (Previous Grade) Standards',
    subtitle: 'Prior-grade foundational standards targeted for scaffolding or intervention.',
  },
];

function computeTaggedDatesMap(scopedEntries: EntryDoc[]): Map<string, string[]> {
  const dateSets = new Map<string, Set<string>>();
  for (const entry of scopedEntries) {
    for (const stdId of entry.standardIds) {
      const set = dateSets.get(stdId) || new Set<string>();
      set.add(entry.date);
      dateSets.set(stdId, set);
    }
  }
  const map = new Map<string, string[]>();
  for (const [stdId, set] of dateSets.entries()) {
    map.set(stdId, Array.from(set).sort());
  }
  return map;
}

export function CoverageSummaryView({
  isAdmin = false,
  calendar,
  yearConfig,
  standards,
  entries,
  courseTeachers = [],
  teacherEntries = [],
  viewTeacherId,
  onChangeViewTeacherId,
  ngssFilter,
  onChangeNgssFilter,
  onJumpToDate,
}: CoverageSummaryViewProps) {
  const [gradeFilter, setGradeFilter] = useState('all');
  const [localScope, setLocalScope] = useState<string | null>(null);
  const [compareTeachersMode, setCompareTeachersMode] = useState(false);

  useEffect(() => {
    setGradeFilter('all');
    setCompareTeachersMode(false);
  }, [calendar?.id]);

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

  const months = useMemo(
    () => buildSchoolYearMonths(yearConfig.startMonth, yearConfig.endMonth),
    [yearConfig.startMonth, yearConfig.endMonth]
  );

  const baseCourseStandards = useMemo(() => {
    if (!calendar) return [];
    return standards.filter(
      (s) =>
        s.calendarId === calendar.id &&
        s.type !== 'unassigned' &&
        matchesNgssFilter(s, calendar.isScience, ngssFilter)
    );
  }, [standards, calendar, ngssFilter]);

  const availableGrades = useMemo(
    () => Array.from(new Set(baseCourseStandards.map((s) => s.gradeLevel))).sort(),
    [baseCourseStandards]
  );

  const effectiveGradeFilter =
    gradeFilter === 'all' || availableGrades.includes(gradeFilter)
      ? gradeFilter
      : 'all';

  const courseStandards = useMemo(() => {
    if (effectiveGradeFilter === 'all') return baseCourseStandards;
    return baseCourseStandards.filter((s) => s.gradeLevel === effectiveGradeFilter);
  }, [baseCourseStandards, effectiveGradeFilter]);

  const sharedEntries = useMemo(() => {
    if (!calendar) return [];
    return entries.filter((e) => e.calendarId === calendar.id && entryHasAnyContent(e));
  }, [entries, calendar]);

  const teacherMapsById = useMemo(() => {
    const result = new Map<string, Map<string, string[]>>();
    if (!calendar || !usesSubCalendars) return result;
    for (const teacher of calCourseTeachers) {
      const effective = buildEffectiveEntriesForTeacher(
        calendar.id,
        teacher.id,
        sharedEntries,
        teacherEntries
      );
      result.set(teacher.id, computeTaggedDatesMap(effective));
    }
    return result;
  }, [calendar, usesSubCalendars, calCourseTeachers, sharedEntries, teacherEntries]);

  const sharedDatesMap = useMemo(
    () => computeTaggedDatesMap(sharedEntries),
    [sharedEntries]
  );

  const taggedDatesByStandard = useMemo(() => {
    if (!calendar) return new Map<string, string[]>();
    if (!usesSubCalendars) {
      return computeTaggedDatesMap(entries.filter((e) => e.calendarId === calendar.id));
    }
    if (effectiveScope === '__shared__') {
      return sharedDatesMap;
    }
    if (activeTeacher) {
      return teacherMapsById.get(activeTeacher.id) || new Map<string, string[]>();
    }
    // Combined roll-up across shared + all active teacher sub-calendars
    const activeTeacherIds = new Set(calCourseTeachers.map((t) => t.id));
    const dateSets = new Map<string, Set<string>>();
    for (const e of sharedEntries) {
      for (const stdId of e.standardIds) {
        const set = dateSets.get(stdId) || new Set<string>();
        set.add(e.date);
        dateSets.set(stdId, set);
      }
    }
    for (const te of teacherEntries) {
      if (te.calendarId !== calendar.id || !activeTeacherIds.has(te.teacherId)) continue;
      for (const stdId of te.standardIds || []) {
        const set = dateSets.get(stdId) || new Set<string>();
        set.add(te.date);
        dateSets.set(stdId, set);
      }
    }
    const combined = new Map<string, string[]>();
    for (const [stdId, set] of dateSets.entries()) {
      combined.set(stdId, Array.from(set).sort());
    }
    return combined;
  }, [
    calendar,
    usesSubCalendars,
    effectiveScope,
    activeTeacher,
    sharedEntries,
    sharedDatesMap,
    teacherMapsById,
    calCourseTeachers,
    teacherEntries,
    entries,
  ]);

  if (!calendar) return null;

  const essentialStandards = courseStandards.filter((s) => s.type === 'essential');
  const essentialCoveredCount = essentialStandards.filter(
    (s) => (taggedDatesByStandard.get(s.id)?.length || 0) > 0
  ).length;
  const essentialGapCount = essentialStandards.length - essentialCoveredCount;
  const essentialPct =
    essentialStandards.length > 0
      ? Math.round((essentialCoveredCount / essentialStandards.length) * 100)
      : 0;

  const spanText =
    months.length > 0
      ? `${months[0].label} – ${months[months.length - 1].label}`
      : yearConfig.label;

  const showCompareMatrix =
    isAdmin && usesSubCalendars && calCourseTeachers.length >= 2 && compareTeachersMode;

  return (
    <div className="space-y-5">
      {/* Header & Summary Strip */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-lg font-bold text-slate-900">
                {calendar.name} — {yearConfig.label} Coverage Summary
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
              Tracks total instructional days tagged across {spanText}.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isAdmin && usesSubCalendars && calCourseTeachers.length >= 2 && (
              <button
                type="button"
                onClick={() => setCompareTeachersMode((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                  compareTeachersMode
                    ? 'bg-indigo-600 text-white border-indigo-600 hover:bg-indigo-700'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-indigo-50 hover:text-indigo-800 hover:border-indigo-300'
                }`}
              >
                <Columns2 className="w-3.5 h-3.5" />
                {compareTeachersMode ? 'Single List View' : 'Compare Teachers'}
              </button>
            )}
            {calendar.isScience && (
              <NgssToggle value={ngssFilter} onChange={onChangeNgssFilter} />
            )}
          </div>
        </div>

        {/* Teacher Sub-Calendar Filter Strip */}
        {usesSubCalendars && (
          <div className="flex flex-wrap items-center gap-1.5 pt-3 border-t border-slate-100">
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 mr-1">
              <Users className="w-3.5 h-3.5" />
              Teacher Scope:
            </span>
            {!showCompareMatrix && (
              <>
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
              </>
            )}
            {showCompareMatrix && (
              <span className="text-xs text-indigo-800 font-medium">
                Side-by-side standards coverage across {calCourseTeachers.length} teachers (each
                teacher includes shared subject-wide milestones).
              </span>
            )}
          </div>
        )}

        {availableGrades.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-3 border-t border-slate-100">
            <span className="text-[11px] font-semibold text-slate-500 mr-1">
              Grade Level:
            </span>
            <button
              type="button"
              onClick={() => setGradeFilter('all')}
              className={`px-2.5 py-1 text-xs font-semibold rounded-md border transition-colors cursor-pointer ${
                effectiveGradeFilter === 'all'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              All Grades ({baseCourseStandards.length})
            </button>
            {availableGrades.map((grade) => {
              const gCount = baseCourseStandards.filter(
                (s) => s.gradeLevel === grade
              ).length;
              return (
                <button
                  key={grade}
                  type="button"
                  onClick={() => setGradeFilter(grade)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md border transition-colors cursor-pointer tabular-nums ${
                    effectiveGradeFilter === grade
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  Grade {grade} ({gCount})
                </button>
              );
            })}
          </div>
        )}

        {showCompareMatrix ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-4 border-t border-slate-100">
            {calCourseTeachers.map((teacher) => {
              const tTheme =
                TEACHER_COLOR_THEMES[teacher.colorKey] || TEACHER_COLOR_THEMES.sky;
              const tMap = teacherMapsById.get(teacher.id) || new Map<string, string[]>();
              const tEssentialCovered = essentialStandards.filter(
                (s) => (tMap.get(s.id)?.length || 0) > 0
              ).length;
              const tPct =
                essentialStandards.length > 0
                  ? Math.round((tEssentialCovered / essentialStandards.length) * 100)
                  : 0;
              return (
                <div
                  key={teacher.id}
                  className={`p-3.5 rounded-xl border ${tTheme.cardBg} ${tTheme.cardBorder}`}
                >
                  <div className="flex items-center gap-2">
                    <span className={`w-2.5 h-2.5 rounded-full ${tTheme.dotBg}`} />
                    <span className="text-xs font-bold text-slate-900 truncate">
                      {teacher.displayName}
                    </span>
                  </div>
                  <div className="mt-1.5 text-xl font-bold text-slate-900 tabular-nums">
                    {tPct}%{' '}
                    <span className="text-xs font-medium text-slate-600">essential</span>
                  </div>
                  <div className="text-xs text-slate-600 tabular-nums">
                    {tEssentialCovered} of {essentialStandards.length} covered
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 pt-4 border-t border-slate-100">
            <div>
              <div className="text-xs font-medium text-slate-500">Essential Coverage</div>
              <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
                {essentialPct}%
              </div>
              <div className="text-xs text-slate-500 tabular-nums">
                {essentialCoveredCount} of {essentialStandards.length} tagged
              </div>
            </div>

            <div>
              <div className="text-xs font-medium text-slate-500">Essential Pacing Gaps</div>
              <div
                className={`mt-1 text-2xl font-bold tabular-nums ${
                  essentialGapCount > 0 ? 'text-amber-700' : 'text-emerald-700'
                }`}
              >
                {essentialGapCount}
              </div>
              <div className="text-xs text-slate-500">
                {essentialGapCount > 0
                  ? 'Essential standards with 0 days'
                  : 'All essentials scheduled'}
              </div>
            </div>

            <div>
              <div className="text-xs font-medium text-slate-500">Supporting Standards</div>
              <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
                {courseStandards.filter((s) => s.type === 'supporting').length}
              </div>
              <div className="text-xs text-slate-500 tabular-nums">
                {
                  courseStandards.filter(
                    (s) =>
                      s.type === 'supporting' &&
                      (taggedDatesByStandard.get(s.id)?.length || 0) > 0
                  ).length
                }{' '}
                scheduled
              </div>
            </div>

            <div>
              <div className="text-xs font-medium text-slate-500">Prerequisite Standards</div>
              <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
                {courseStandards.filter((s) => s.type === 'prerequisite').length}
              </div>
              <div className="text-xs text-slate-500 tabular-nums">
                {
                  courseStandards.filter(
                    (s) =>
                      s.type === 'prerequisite' &&
                      (taggedDatesByStandard.get(s.id)?.length || 0) > 0
                  ).length
                }{' '}
                scheduled
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Classification Sections */}
      {SECTIONS.map((sec) => {
        const items = courseStandards.filter((s) => s.type === sec.type);
        return (
          <div
            key={sec.type}
            className="bg-white border border-slate-200 rounded-xl overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between gap-4">
              <div>
                <h2 className="text-sm font-bold text-slate-900">{sec.title}</h2>
                <p className="text-xs text-slate-500">{sec.subtitle}</p>
              </div>
              <span className="text-xs font-semibold text-slate-600 tabular-nums">
                {items.length} {items.length === 1 ? 'standard' : 'standards'}
              </span>
            </div>

            {items.length === 0 ? (
              <div className="p-6 text-xs text-slate-500 text-center">
                No standards classified as {sec.title.toLowerCase()} yet. Classify them in the
                Standards tab.
              </div>
            ) : showCompareMatrix ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[760px]">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold text-slate-600">
                      <th className="px-4 py-2.5 border-r border-slate-200 w-[340px]">
                        Standard
                      </th>
                      {calCourseTeachers.map((teacher) => {
                        const tTheme =
                          TEACHER_COLOR_THEMES[teacher.colorKey] ||
                          TEACHER_COLOR_THEMES.sky;
                        return (
                          <th
                            key={teacher.id}
                            className={`px-3 py-2.5 border-r border-slate-200 ${tTheme.headerBg}`}
                          >
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`w-2 h-2 rounded-full ${tTheme.dotBg}`}
                              />
                              <span className="text-slate-900">{teacher.displayName}</span>
                            </div>
                          </th>
                        );
                      })}
                      <th className="px-3 py-2.5 bg-slate-100/80 text-slate-700">
                        Shared
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {items.map((std) => {
                      const sharedDates = sharedDatesMap.get(std.id) || [];
                      return (
                        <tr key={std.id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-3 border-r border-slate-200 align-top">
                            <div className="flex items-center flex-wrap gap-2">
                              <StandardCodePill code={std.code} type={std.type} />
                              <span className="text-[11px] text-slate-500">
                                Grade {std.gradeLevel} · {std.domain}
                              </span>
                            </div>
                            <p className="mt-1 text-xs text-slate-700 leading-snug line-clamp-2">
                              {std.description}
                            </p>
                          </td>

                          {calCourseTeachers.map((teacher) => {
                            const dates =
                              teacherMapsById.get(teacher.id)?.get(std.id) || [];
                            const isGap =
                              sec.type === 'essential' && dates.length === 0;
                            return (
                              <td
                                key={teacher.id}
                                className={`px-3 py-3 border-r border-slate-100 align-top ${
                                  isGap ? 'bg-amber-50/50' : ''
                                }`}
                              >
                                {isGap ? (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 border border-amber-300 text-[11px] font-semibold text-amber-900">
                                    <AlertTriangle className="w-3 h-3 text-amber-700" />
                                    0 days
                                  </span>
                                ) : dates.length > 0 ? (
                                  <div className="space-y-1">
                                    <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 tabular-nums">
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                      {dates.length} {dates.length === 1 ? 'day' : 'days'}
                                    </span>
                                    <div className="flex flex-wrap gap-1">
                                      {dates.slice(0, 3).map((d) => (
                                        <button
                                          key={d}
                                          type="button"
                                          onClick={() => {
                                            setScope(teacher.id);
                                            onJumpToDate(d, teacher.id);
                                          }}
                                          className="px-1.5 py-0.5 text-[10px] font-mono text-slate-700 bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 border border-slate-200 rounded cursor-pointer"
                                        >
                                          {formatShortDate(d)}
                                        </button>
                                      ))}
                                      {dates.length > 3 && (
                                        <span className="text-[10px] text-slate-500">
                                          +{dates.length - 3}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                ) : (
                                  <span className="text-slate-400">0 days</span>
                                )}
                              </td>
                            );
                          })}

                          <td className="px-3 py-3 align-top text-slate-600 tabular-nums">
                            {sharedDates.length > 0 ? (
                              <span className="font-semibold text-slate-800">
                                {sharedDates.length}d
                              </span>
                            ) : (
                              <span className="text-slate-300">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {items.map((std) => {
                  const dates = taggedDatesByStandard.get(std.id) || [];
                  const isEssentialGap = sec.type === 'essential' && dates.length === 0;

                  return (
                    <div
                      key={std.id}
                      className={`px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 ${
                        isEssentialGap ? 'bg-amber-50/60' : ''
                      }`}
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center flex-wrap gap-2">
                          <StandardCodePill code={std.code} type={std.type} />
                          <span className="text-xs text-slate-500">
                            Grade {std.gradeLevel} · {std.domain}
                          </span>
                        </div>
                        <p className="text-sm text-slate-800 leading-relaxed">
                          {std.description}
                        </p>
                      </div>

                      <div className="flex flex-col sm:flex-row sm:items-center gap-3 shrink-0 lg:max-w-md">
                        {isEssentialGap ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-amber-100 border border-amber-300 text-xs font-semibold text-amber-900 tabular-nums whitespace-nowrap">
                            <AlertTriangle className="w-3.5 h-3.5 text-amber-700" />
                            0 days · Pacing gap
                          </span>
                        ) : dates.length > 0 ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 tabular-nums mr-1 whitespace-nowrap">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              {dates.length} {dates.length === 1 ? 'day' : 'days'}
                            </span>
                            {dates.slice(0, 6).map((d) => (
                              <button
                                key={d}
                                type="button"
                                onClick={() =>
                                  onJumpToDate(
                                    d,
                                    effectiveScope === '__shared__'
                                      ? 'shared'
                                      : effectiveScope ?? undefined
                                  )
                                }
                                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono text-slate-700 bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 border border-slate-200 rounded cursor-pointer"
                              >
                                <Calendar className="w-2.5 h-2.5" />
                                {formatShortDate(d)}
                              </button>
                            ))}
                            {dates.length > 6 && (
                              <span className="text-[11px] text-slate-500 tabular-nums">
                                +{dates.length - 6} more
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400 tabular-nums whitespace-nowrap">
                            0 days tagged
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

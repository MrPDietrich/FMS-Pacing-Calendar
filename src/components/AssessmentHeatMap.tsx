import { Calendar, ChevronRight, Flame, Layers, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  CALENDAR_CATEGORIES,
  type CalendarDoc,
  type CourseTeacherDoc,
  type EntryDoc,
  type SchoolYearConfigDoc,
  type TeacherEntryDoc,
} from '../types/pacing';
import {
  formatShortDate,
  getQuarterForDate,
  getSchoolYearDateBounds,
  isCourseUsingTeacherSubCalendars,
  TEACHER_COLOR_THEMES,
  teacherEntryToEntryDoc,
  type QuarterId,
} from '../utils/calendarUtils';
import { CourseComboBadge } from './CourseComboBadge';
import { DayTagBadge, parseDayTags } from './DayTagBadge';

export type HeatMapTagFilter =
  | 'ALL'
  | 'ASSESSMENTS_ONLY'
  | 'CFA'
  | 'PM'
  | 'BM'
  | 'CA'
  | 'LAB';

interface AssessmentHeatMapProps {
  yearConfig: SchoolYearConfigDoc;
  calendars: CalendarDoc[];
  entries: EntryDoc[];
  courseTeachers?: CourseTeacherDoc[];
  teacherEntries?: TeacherEntryDoc[];
  onJumpToCalendarDate?: (
    calendarId: string,
    monthKey: string,
    dateStr?: string,
    targetTeacherId?: string | 'shared'
  ) => void;
}

interface WeekBucket {
  id: string; // monday YYYY-MM-DD
  startDate: string;
  endDate: string;
  label: string;
  monthKey: string;
  quarter: QuarterId | null;
  dates: string[];
  allNonStudent: boolean;
}

interface HeatMapDetailItem {
  key: string;
  calendarId: string;
  date: string;
  topic: string;
  dayTag: string;
  matchingTags: string[];
  teacher?: CourseTeacherDoc;
  isSharedMilestone?: boolean;
}

const TAG_FILTER_OPTIONS: Array<{ value: HeatMapTagFilter; label: string }> = [
  { value: 'ALL', label: 'All Assessments & Labs' },
  { value: 'ASSESSMENTS_ONLY', label: 'All Assessments (CFA, PM, BM, CA)' },
  { value: 'CFA', label: 'CFA' },
  { value: 'PM', label: 'PM' },
  { value: 'BM', label: 'BM' },
  { value: 'CA', label: 'CA' },
  { value: 'LAB', label: 'Lab' },
];

function parseIsoDateLocal(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function toIsoDateLocal(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getMatchedHeatmapTags(rawTag: string | undefined, filter: HeatMapTagFilter): string[] {
  const tags = parseDayTags(rawTag);
  if (tags.length === 0) return [];
  return tags.filter((tag) => {
    const upper = tag.trim().toUpperCase();
    const isCfa = upper === 'CFA';
    const isPm = upper === 'PM' || upper.startsWith('PM ');
    const isBm = upper === 'BM' || upper.startsWith('BM ');
    const isCa = upper === 'CA';
    const isLegacyAssessment = upper === 'ASSESSMENT' || upper === 'ASSESSMENTS';
    const isLab = upper === 'LAB';

    if (filter === 'CFA') return isCfa;
    if (filter === 'PM') return isPm;
    if (filter === 'BM') return isBm;
    if (filter === 'CA') return isCa;
    if (filter === 'LAB') return isLab;
    if (filter === 'ASSESSMENTS_ONLY') {
      return isCfa || isPm || isBm || isCa || isLegacyAssessment;
    }
    return isCfa || isPm || isBm || isCa || isLegacyAssessment || isLab;
  });
}

function buildInstructionalWeeks(yearConfig: SchoolYearConfigDoc): WeekBucket[] {
  const { minDate, maxDate } = getSchoolYearDateBounds(yearConfig);
  const nonStudentSet = new Set(yearConfig.nonStudentDays.map((d) => d.date));

  const startCandidates = [minDate, yearConfig.quarters.q1.start].filter(Boolean).sort();
  const endCandidates = [maxDate, yearConfig.quarters.q4.end].filter(Boolean).sort();
  const effectiveStart = startCandidates[0] || minDate;
  const effectiveEnd = endCandidates[endCandidates.length - 1] || maxDate;

  const cursor = parseIsoDateLocal(effectiveStart);
  const day = cursor.getDay(); // 0 Sun .. 6 Sat
  const mondayOffset = day === 0 ? -6 : 1 - day;
  cursor.setDate(cursor.getDate() + mondayOffset);

  const endObj = parseIsoDateLocal(effectiveEnd);
  const weeks: WeekBucket[] = [];
  let safety = 0;

  while (cursor <= endObj && safety < 60) {
    const mon = new Date(cursor);
    const dates: string[] = [];
    for (let i = 0; i < 5; i++) {
      const d = new Date(mon);
      d.setDate(mon.getDate() + i);
      dates.push(toIsoDateLocal(d));
    }
    const startDate = dates[0];
    const endDate = dates[4];
    const allNonStudent = dates.every((d) => nonStudentSet.has(d));
    const midQuarter =
      getQuarterForDate(dates[2], yearConfig.quarters) ||
      getQuarterForDate(startDate, yearConfig.quarters) ||
      getQuarterForDate(endDate, yearConfig.quarters);

    weeks.push({
      id: startDate,
      startDate,
      endDate,
      label: formatShortDate(startDate),
      monthKey: startDate.slice(0, 7),
      quarter: midQuarter,
      dates,
      allNonStudent,
    });

    cursor.setDate(cursor.getDate() + 7);
    safety++;
  }

  return weeks;
}

export function AssessmentHeatMap({
  yearConfig,
  calendars,
  entries,
  courseTeachers = [],
  teacherEntries = [],
  onJumpToCalendarDate,
}: AssessmentHeatMapProps) {
  const [tagFilter, setTagFilter] = useState<HeatMapTagFilter>('ALL');
  const [departmentFilter, setDepartmentFilter] = useState<string>('all');
  const [quarterFilter, setQuarterFilter] = useState<'ALL' | QuarterId>('ALL');
  const [selectedCell, setSelectedCell] = useState<{
    calendarId: string;
    weekId: string;
  } | null>(null);

  useEffect(() => {
    setSelectedCell(null);
  }, [yearConfig.schoolYear]);

  const allWeeks = useMemo(() => buildInstructionalWeeks(yearConfig), [yearConfig]);

  const visibleWeeks = useMemo(() => {
    if (quarterFilter === 'ALL') return allWeeks;
    return allWeeks.filter((w) => w.quarter === quarterFilter);
  }, [allWeeks, quarterFilter]);

  const sortedCalendars = useMemo(() => {
    return calendars
      .filter((c) => departmentFilter === 'all' || c.category === departmentFilter)
      .sort((a, b) => a.order - b.order);
  }, [calendars, departmentFilter]);

  const teachersByCalendar = useMemo(() => {
    const map = new Map<string, CourseTeacherDoc[]>();
    for (const ct of courseTeachers) {
      const list = map.get(ct.calendarId) || [];
      list.push(ct);
      map.set(ct.calendarId, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.order - b.order || a.displayName.localeCompare(b.displayName));
    }
    return map;
  }, [courseTeachers]);

  const teacherById = useMemo(() => {
    const map = new Map<string, CourseTeacherDoc>();
    for (const ct of courseTeachers) {
      map.set(ct.id, ct);
    }
    return map;
  }, [courseTeachers]);

  const weekIdByDate = useMemo(() => {
    const map = new Map<string, string>();
    for (const w of allWeeks) {
      for (const d of w.dates) {
        map.set(d, w.id);
      }
      // Also map Saturday and Sunday of the same week so weekend events are not dropped
      const mon = parseIsoDateLocal(w.startDate);
      for (const offset of [5, 6]) {
        const weekendDay = new Date(mon);
        weekendDay.setDate(mon.getDate() + offset);
        map.set(toIsoDateLocal(weekendDay), w.id);
      }
    }
    return map;
  }, [allWeeks]);

  // Build map: `${calendarId}::${weekId}` -> HeatMapDetailItem[]
  const cellItemsMap = useMemo(() => {
    const map = new Map<string, HeatMapDetailItem[]>();
    const calMap = new Map(calendars.map((c) => [c.id, c]));

    const pushItem = (item: HeatMapDetailItem) => {
      const weekId = weekIdByDate.get(item.date);
      if (!weekId) return;
      const key = `${item.calendarId}::${weekId}`;
      const list = map.get(key) || [];
      list.push(item);
      map.set(key, list);
    };

    for (const e of entries) {
      const cal = calMap.get(e.calendarId);
      if (!cal) continue;
      const matchingTags = getMatchedHeatmapTags(e.dayTag, tagFilter);
      if (matchingTags.length === 0) continue;
      const calTeachers = teachersByCalendar.get(cal.id) || [];
      const isSharedMilestone =
        isCourseUsingTeacherSubCalendars(cal, calTeachers) && calTeachers.length > 0;

      pushItem({
        key: `shared::${e.id}`,
        calendarId: cal.id,
        date: e.date,
        topic: e.topic,
        dayTag: e.dayTag || '',
        matchingTags,
        isSharedMilestone,
      });
    }

    for (const te of teacherEntries) {
      const cal = calMap.get(te.calendarId);
      const teacher = teacherById.get(te.teacherId);
      if (!cal || !teacher) continue;
      const calTeachers = teachersByCalendar.get(cal.id) || [];
      if (!isCourseUsingTeacherSubCalendars(cal, calTeachers)) continue;

      const asEntry = teacherEntryToEntryDoc(te);
      const matchingTags = getMatchedHeatmapTags(asEntry.dayTag, tagFilter);
      if (matchingTags.length === 0) continue;

      pushItem({
        key: `teacher::${te.id}`,
        calendarId: cal.id,
        date: te.date,
        topic: te.topic,
        dayTag: te.dayTag || '',
        matchingTags,
        teacher,
        isSharedMilestone: false,
      });
    }

    for (const list of map.values()) {
      list.sort((a, b) => {
        if (a.date !== b.date) return a.date.localeCompare(b.date);
        return (a.teacher?.order ?? -1) - (b.teacher?.order ?? -1);
      });
    }

    return map;
  }, [calendars, entries, teacherEntries, teachersByCalendar, teacherById, weekIdByDate, tagFilter]);

  const weeklyTotals = useMemo(() => {
    const map = new Map<string, number>();
    for (const w of visibleWeeks) {
      let sum = 0;
      for (const cal of sortedCalendars) {
        const items = cellItemsMap.get(`${cal.id}::${w.id}`);
        if (items) sum += items.length;
      }
      map.set(w.id, sum);
    }
    return map;
  }, [visibleWeeks, sortedCalendars, cellItemsMap]);

  const totalMatchingEvents = useMemo(() => {
    let sum = 0;
    for (const count of weeklyTotals.values()) sum += count;
    return sum;
  }, [weeklyTotals]);

  const peakWeek = useMemo(() => {
    let bestWeek: WeekBucket | null = null;
    let bestCount = 0;
    for (const w of visibleWeeks) {
      const c = weeklyTotals.get(w.id) || 0;
      if (c > bestCount) {
        bestCount = c;
        bestWeek = w;
      }
    }
    return bestWeek && bestCount > 0 ? { week: bestWeek, count: bestCount } : null;
  }, [visibleWeeks, weeklyTotals]);

  const activeSelection = useMemo(() => {
    if (!selectedCell) return null;
    const calendar = calendars.find((c) => c.id === selectedCell.calendarId);
    const week = allWeeks.find((w) => w.id === selectedCell.weekId);
    if (!calendar || !week) return null;
    const items = cellItemsMap.get(`${calendar.id}::${week.id}`) || [];
    if (items.length === 0) return null;
    return { calendar, week, items };
  }, [selectedCell, calendars, allWeeks, cellItemsMap]);

  return (
    <div className="space-y-4">
      {/* Header & Controls */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Flame className="w-5 h-5 text-amber-600" />
              Grade-Level Assessment &amp; Lab Heat Map
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Spot heavy testing weeks across courses at a glance. Click any highlighted cell to
              inspect exact dates and jump straight to that course calendar.
            </p>
          </div>

          {/* Summary Stats */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 font-semibold tabular-nums">
              {totalMatchingEvents} {totalMatchingEvents === 1 ? 'event' : 'events'} shown
            </span>
            {peakWeek && (
              <span className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 font-semibold tabular-nums">
                Busiest week: {peakWeek.week.label} ({peakWeek.count})
              </span>
            )}
          </div>
        </div>

        {/* Filters */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-3 border-t border-slate-100">
          <div>
            <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wide mb-1">
              Assessment / Lab Type
            </label>
            <select
              aria-label="Filter heat map by assessment or lab tag"
              value={tagFilter}
              onChange={(e) => {
                setTagFilter(e.target.value as HeatMapTagFilter);
                setSelectedCell(null);
              }}
              className="w-full px-3 py-2 text-xs font-semibold text-slate-800 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-indigo-600 cursor-pointer"
            >
              {TAG_FILTER_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wide mb-1">
              Department / Grade Level
            </label>
            <select
              aria-label="Filter heat map by department or grade"
              value={departmentFilter}
              onChange={(e) => {
                setDepartmentFilter(e.target.value);
                setSelectedCell(null);
              }}
              className="w-full px-3 py-2 text-xs font-semibold text-slate-800 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-indigo-600 cursor-pointer"
            >
              <option value="all">All Departments ({calendars.length})</option>
              {CALENDAR_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wide mb-1">
              Quarter Focus
            </label>
            <div className="flex items-center gap-1">
              {(['ALL', 'Q1', 'Q2', 'Q3', 'Q4'] as const).map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => {
                    setQuarterFilter(q);
                    setSelectedCell(null);
                  }}
                  className={`flex-1 py-2 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                    quarterFilter === q
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {q === 'ALL' ? 'Full Year' : q}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Heat Scale Legend */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 text-[11px] text-slate-600">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-semibold text-slate-700">Weekly Intensity:</span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-4 h-4 rounded border border-slate-200 bg-slate-50 inline-block" />
              0 scheduled
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-4 h-4 rounded border border-indigo-200 bg-indigo-100 inline-block" />
              1 event
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-4 h-4 rounded border border-amber-300 bg-amber-100 inline-block" />
              2 events
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-4 h-4 rounded border border-rose-300 bg-rose-100 inline-block" />
              3+ events (heavy week)
            </span>
          </div>
          <span className="text-slate-400">
            Includes shared milestones and teacher sub-calendar dates
          </span>
        </div>
      </div>

      {/* Heat Map Matrix */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {sortedCalendars.length === 0 || visibleWeeks.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            No courses or instructional weeks match the selected filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="border-collapse text-xs w-full min-w-[780px]">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200">
                  <th className="sticky left-0 z-20 bg-slate-50 px-4 py-2.5 text-left text-[11px] font-bold text-slate-700 border-r border-slate-200 min-w-[220px]">
                    Course / Department
                  </th>
                  {visibleWeeks.map((w) => (
                    <th
                      key={w.id}
                      title={`Week of ${formatShortDate(w.startDate)} – ${formatShortDate(w.endDate)}${
                        w.quarter ? ` (${w.quarter})` : ''
                      }${w.allNonStudent ? ' · Non-student break' : ''}`}
                      className={`px-1 py-2 text-center font-semibold border-r border-slate-100 min-w-[44px] ${
                        w.allNonStudent ? 'bg-slate-100/70 text-slate-400' : 'text-slate-600'
                      }`}
                    >
                      <div className="text-[10px] leading-tight whitespace-nowrap">
                        {w.label}
                      </div>
                      {w.quarter && (
                        <div className="text-[9px] font-bold text-slate-400 leading-none mt-0.5">
                          {w.quarter}
                        </div>
                      )}
                    </th>
                  ))}
                  <th className="px-3 py-2 text-center text-[11px] font-bold text-slate-700 bg-slate-50 min-w-[60px]">
                    Total
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sortedCalendars.map((cal) => {
                  let rowTotal = 0;
                  return (
                    <tr key={cal.id} className="hover:bg-slate-50/50">
                      <td className="sticky left-0 z-10 bg-white px-4 py-2 border-r border-slate-200">
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 truncate">
                              {cal.name}
                            </div>
                            <div className="text-[10px] text-slate-500 flex items-center gap-1.5">
                              <span>{cal.category}</span>
                              <CourseComboBadge calendar={cal} compact />
                            </div>
                          </div>
                        </div>
                      </td>

                      {visibleWeeks.map((w) => {
                        const items = cellItemsMap.get(`${cal.id}::${w.id}`) || [];
                        const count = items.length;
                        rowTotal += count;
                        const isSelected =
                          selectedCell?.calendarId === cal.id && selectedCell?.weekId === w.id;

                        const cellTone =
                          count === 0
                            ? w.allNonStudent
                              ? 'bg-slate-100/60 text-slate-300'
                              : 'bg-slate-50/40 text-slate-300'
                            : count === 1
                            ? 'bg-indigo-100 text-indigo-900 hover:bg-indigo-200/80 border-indigo-200'
                            : count === 2
                            ? 'bg-amber-100 text-amber-950 hover:bg-amber-200/80 border-amber-300'
                            : 'bg-rose-100 text-rose-950 hover:bg-rose-200/80 border-rose-300 font-bold';

                        return (
                          <td
                            key={w.id}
                            className="p-0.5 border-r border-slate-100 text-center align-middle"
                          >
                            <button
                              type="button"
                              disabled={count === 0}
                              onClick={() => {
                                if (count === 0) return;
                                setSelectedCell(
                                  isSelected
                                    ? null
                                    : { calendarId: cal.id, weekId: w.id }
                                );
                              }}
                              title={
                                count > 0
                                  ? `${cal.name} · Week of ${w.label}: ${count} ${
                                      count === 1 ? 'event' : 'events'
                                    } (${items
                                      .map((i) => i.matchingTags.join('+'))
                                      .join(', ')})`
                                  : `${cal.name} · Week of ${w.label}: None`
                              }
                              className={`w-full h-7 rounded border border-transparent text-[11px] tabular-nums flex items-center justify-center transition-all ${cellTone} ${
                                count > 0 ? 'cursor-pointer' : 'cursor-default'
                              } ${isSelected ? 'ring-2 ring-slate-900 ring-offset-1' : ''}`}
                            >
                              {count > 0 ? count : '·'}
                            </button>
                          </td>
                        );
                      })}

                      <td className="px-3 py-2 text-center font-bold text-slate-700 tabular-nums bg-slate-50/40">
                        {rowTotal}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="bg-slate-50 border-t-2 border-slate-200 font-bold text-slate-700">
                  <td className="sticky left-0 z-10 bg-slate-50 px-4 py-2.5 border-r border-slate-200 text-xs">
                    All Shown Courses Total
                  </td>
                  {visibleWeeks.map((w) => {
                    const total = weeklyTotals.get(w.id) || 0;
                    const badgeClass =
                      total >= 6
                        ? 'text-rose-700 bg-rose-50'
                        : total >= 3
                        ? 'text-amber-800 bg-amber-50'
                        : total >= 1
                        ? 'text-indigo-700'
                        : 'text-slate-300';
                    return (
                      <td
                        key={w.id}
                        className={`px-1 py-2 text-center text-[11px] tabular-nums border-r border-slate-100 ${badgeClass}`}
                      >
                        {total > 0 ? total : '0'}
                      </td>
                    );
                  })}
                  <td className="px-3 py-2 text-center text-xs tabular-nums text-slate-900">
                    {totalMatchingEvents}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {/* Selected Cell Details Card */}
      {activeSelection && (
        <div className="bg-white border border-indigo-200 rounded-xl overflow-hidden shadow-xs">
          <div className="px-5 py-3 bg-indigo-50/75 border-b border-indigo-100 flex items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <Layers className="w-4 h-4 text-indigo-700 shrink-0" />
              <h3 className="text-sm font-bold text-slate-900">
                {activeSelection.calendar.name} — Week of{' '}
                {formatShortDate(activeSelection.week.startDate)}–
                {formatShortDate(activeSelection.week.endDate)}
              </h3>
              {activeSelection.week.quarter && (
                <span className="px-2 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[11px] font-bold">
                  {activeSelection.week.quarter}
                </span>
              )}
              <span className="text-xs text-slate-600 tabular-nums">
                ({activeSelection.items.length}{' '}
                {activeSelection.items.length === 1 ? 'event' : 'events'})
              </span>
            </div>
            <button
              type="button"
              onClick={() => setSelectedCell(null)}
              aria-label="Close week details"
              className="p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="divide-y divide-slate-100">
            {activeSelection.items.map((item) => {
              const teacherTheme = item.teacher
                ? TEACHER_COLOR_THEMES[item.teacher.colorKey] || TEACHER_COLOR_THEMES.sky
                : null;
              return (
                <div
                  key={item.key}
                  className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1 text-xs font-bold text-slate-900 tabular-nums">
                        <Calendar className="w-3.5 h-3.5 text-slate-400" />
                        {formatShortDate(item.date)}
                      </span>
                      <DayTagBadge tag={item.dayTag} />
                      {item.teacher && teacherTheme && (
                        <span
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-bold leading-none ${teacherTheme.badgeBg} ${teacherTheme.badgeText} ${teacherTheme.badgeBorder}`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${teacherTheme.dotBg}`}
                          />
                          {item.teacher.displayName}
                        </span>
                      )}
                      {item.isSharedMilestone && !item.teacher && (
                        <span className="px-1.5 py-0.5 rounded bg-slate-800 text-white text-[10px] font-bold leading-none">
                          Shared Milestone
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-700 font-medium">
                      {item.topic || 'Untitled event'}
                    </p>
                  </div>

                  {onJumpToCalendarDate && (
                    <button
                      type="button"
                      onClick={() =>
                        onJumpToCalendarDate(
                          item.calendarId,
                          item.date.slice(0, 7),
                          item.date,
                          item.teacher
                            ? item.teacher.id
                            : item.isSharedMilestone
                            ? 'shared'
                            : undefined
                        )
                      }
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg shrink-0 cursor-pointer"
                    >
                      Jump to Date
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

import {
  BookOpen,
  Calendar as CalendarIcon,
  CalendarDays,
  ChevronRight,
  GraduationCap,
  MapPin,
  Search,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  CalendarDoc,
  CourseTeacherDoc,
  EntryDoc,
  SchoolEventDoc,
  SchoolYearConfigDoc,
  StandardDoc,
  TeacherEntryDoc,
  ViewTab,
} from '../types/pacing';
import {
  analyzeSchoolEventSchedule,
  entryHasAnyContent,
  formatShortDate,
  getSchoolEventTagTheme,
  isCourseUsingTeacherSubCalendars,
  normalizeSchoolEventHexColor,
  TEACHER_COLOR_THEMES,
} from '../utils/calendarUtils';
import { CourseComboBadge } from './CourseComboBadge';
import { DayTagBadge } from './DayTagBadge';
import { StandardCodePill } from './StandardBadge';

interface GlobalSearchModalProps {
  open: boolean;
  onClose: () => void;
  yearConfig: SchoolYearConfigDoc;
  calendars: CalendarDoc[];
  standards: StandardDoc[];
  entries: EntryDoc[];
  courseTeachers: CourseTeacherDoc[];
  teacherEntries: TeacherEntryDoc[];
  schoolEvents?: SchoolEventDoc[];
  onSelectCourseTab: (calendarId: string, tab: ViewTab) => void;
  onJumpToDay: (
    calendarId: string,
    dateStr: string,
    targetTeacherId?: string | 'shared'
  ) => void;
  onJumpToSchoolEvent?: (dateStr: string, eventId?: string) => void;
}

type SearchScope =
  | 'all'
  | 'pacing'
  | 'school'
  | 'courses'
  | 'standards'
  | 'lessons';

interface CourseSearchResult {
  kind: 'course';
  id: string;
  calendar: CalendarDoc;
  teachers: CourseTeacherDoc[];
  standardsCount: number;
  pacedDaysCount: number;
}

interface StandardSearchResult {
  kind: 'standard';
  id: string;
  standard: StandardDoc;
  calendar: CalendarDoc;
}

interface LessonSearchResult {
  kind: 'lesson';
  id: string;
  calendar: CalendarDoc;
  dateStr: string;
  topic: string;
  notes: string;
  dayTag?: string;
  targetTeacherId?: string | 'shared';
  ownerLabel?: string;
  ownerBadgeClass?: string;
  attachedStandards: StandardDoc[];
  linkLabels: string[];
}

interface SchoolEventSearchResult {
  kind: 'school-event';
  id: string;
  event: SchoolEventDoc;
  scheduleLabel: string;
}

type AnySearchResult =
  | CourseSearchResult
  | StandardSearchResult
  | LessonSearchResult
  | SchoolEventSearchResult;

function matchesAllTerms(haystack: string, terms: string[]): boolean {
  if (terms.length === 0) return true;
  const lower = haystack.toLowerCase();
  return terms.every((t) => lower.includes(t));
}

export function GlobalSearchModal({
  open,
  onClose,
  yearConfig,
  calendars,
  standards,
  entries,
  courseTeachers,
  teacherEntries,
  schoolEvents = [],
  onSelectCourseTab,
  onJumpToDay,
  onJumpToSchoolEvent,
}: GlobalSearchModalProps) {
  const [queryText, setQueryText] = useState('');
  const [scope, setScope] = useState<SearchScope>('all');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const resultsContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setActiveIndex(0);
    const id = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 10);
    return () => window.clearTimeout(id);
  }, [open]);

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

  const teacherById = useMemo(() => {
    const map = new Map<string, CourseTeacherDoc>();
    for (const t of courseTeachers) map.set(t.id, t);
    return map;
  }, [courseTeachers]);

  const teachersByCalId = useMemo(() => {
    const map = new Map<string, CourseTeacherDoc[]>();
    for (const t of courseTeachers) {
      const list = map.get(t.calendarId) || [];
      list.push(t);
      map.set(t.calendarId, list);
    }
    return map;
  }, [courseTeachers]);

  const nonStudentDateSet = useMemo(
    () => new Set((yearConfig.nonStudentDays || []).map((d) => d.date)),
    [yearConfig.nonStudentDays]
  );

  const terms = useMemo(
    () =>
      queryText
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean),
    [queryText]
  );

  const searchResults = useMemo(() => {
    const courseMatches: CourseSearchResult[] = [];
    const standardMatches: StandardSearchResult[] = [];
    const lessonMatches: LessonSearchResult[] = [];
    const schoolEventMatches: SchoolEventSearchResult[] = [];

    const stdCountByCal = new Map<string, number>();
    for (const s of standards) {
      stdCountByCal.set(s.calendarId, (stdCountByCal.get(s.calendarId) || 0) + 1);
    }

    const pacedDateSetByCal = new Map<string, Set<string>>();
    for (const e of entries) {
      if (!entryHasAnyContent(e)) continue;
      let set = pacedDateSetByCal.get(e.calendarId);
      if (!set) {
        set = new Set<string>();
        pacedDateSetByCal.set(e.calendarId, set);
      }
      set.add(e.date);
    }
    for (const te of teacherEntries) {
      if (!entryHasAnyContent(te)) continue;
      let set = pacedDateSetByCal.get(te.calendarId);
      if (!set) {
        set = new Set<string>();
        pacedDateSetByCal.set(te.calendarId, set);
      }
      set.add(te.date);
    }

    // 1. Courses
    const sortedCals = calendars.slice().sort((a, b) => a.order - b.order);
    for (const cal of sortedCals) {
      const calTeachers = (teachersByCalId.get(cal.id) || []).sort(
        (a, b) => a.order - b.order
      );
      const teacherHay = calTeachers
        .map((t) => `${t.displayName} ${t.shortLabel}`)
        .join(' ');
      const comboHay = cal.isCombo ? `combo ${cal.comboGrades || ''}` : '';
      const hay = `${cal.name} ${cal.category} ${comboHay} ${teacherHay} ${
        cal.isScience ? 'ngss science' : ''
      }`;
      if (matchesAllTerms(hay, terms)) {
        courseMatches.push({
          kind: 'course',
          id: `course-${cal.id}`,
          calendar: cal,
          teachers: calTeachers,
          standardsCount: stdCountByCal.get(cal.id) || 0,
          pacedDaysCount: pacedDateSetByCal.get(cal.id)?.size || 0,
        });
      }
    }

    // Only run deep standards + lesson scans when query has >= 1 character
    if (terms.length > 0) {
      // 2. Standards
      for (const std of standards) {
        const cal = calendarById.get(std.calendarId);
        if (!cal) continue;
        const hay = `${std.code} ${std.domain} ${std.description} grade ${std.gradeLevel} ${std.type} ${cal.name} ${cal.category}`;
        if (matchesAllTerms(hay, terms)) {
          standardMatches.push({
            kind: 'standard',
            id: `std-${std.id}`,
            standard: std,
            calendar: cal,
          });
        }
      }

      // 3. Scheduled Course & Shared Milestone Entries
      for (const entry of entries) {
        if (!entryHasAnyContent(entry)) continue;
        const cal = calendarById.get(entry.calendarId);
        if (!cal) continue;
        const calTeachers = teachersByCalId.get(cal.id) || [];
        const usesSubCals = isCourseUsingTeacherSubCalendars(cal, calTeachers);
        const attachedStandards = (entry.standardIds || [])
          .map((id) => standardById.get(id))
          .filter((s): s is StandardDoc => Boolean(s));
        const linkLabels = (entry.links || []).map((l) => l.label);
        const shortDate = formatShortDate(entry.date);
        const hay = `${entry.topic || ''} ${entry.notes || ''} ${entry.dayTag || ''} ${
          entry.date
        } ${shortDate} ${cal.name} ${cal.category} ${
          usesSubCals ? 'shared milestone' : ''
        } ${attachedStandards.map((s) => `${s.code} ${s.domain}`).join(' ')} ${linkLabels.join(' ')}`;

        if (matchesAllTerms(hay, terms)) {
          lessonMatches.push({
            kind: 'lesson',
            id: `entry-${entry.id}`,
            calendar: cal,
            dateStr: entry.date,
            topic: entry.topic || '',
            notes: entry.notes || '',
            dayTag: entry.dayTag,
            targetTeacherId: usesSubCals ? 'shared' : undefined,
            ownerLabel: usesSubCals ? 'Shared Milestone' : undefined,
            ownerBadgeClass: usesSubCals
              ? 'bg-slate-800 text-white border-slate-800'
              : undefined,
            attachedStandards,
            linkLabels,
          });
        }
      }

      // 4. Individual Teacher Sub-Calendar Entries
      for (const te of teacherEntries) {
        if (!entryHasAnyContent(te)) continue;
        const cal = calendarById.get(te.calendarId);
        if (!cal) continue;
        const teacherDoc = teacherById.get(te.teacherId);
        const attachedStandards = (te.standardIds || [])
          .map((id) => standardById.get(id))
          .filter((s): s is StandardDoc => Boolean(s));
        const linkLabels = (te.links || []).map((l) => l.label);
        const shortDate = formatShortDate(te.date);
        const hay = `${te.topic || ''} ${te.notes || ''} ${te.dayTag || ''} ${te.date} ${shortDate} ${
          cal.name
        } ${cal.category} ${teacherDoc?.displayName || ''} ${
          teacherDoc?.shortLabel || ''
        } ${attachedStandards.map((s) => `${s.code} ${s.domain}`).join(' ')} ${linkLabels.join(' ')}`;

        if (matchesAllTerms(hay, terms)) {
          const theme = teacherDoc
            ? TEACHER_COLOR_THEMES[teacherDoc.colorKey] || TEACHER_COLOR_THEMES.sky
            : TEACHER_COLOR_THEMES.sky;
          lessonMatches.push({
            kind: 'lesson',
            id: `tentry-${te.id}`,
            calendar: cal,
            dateStr: te.date,
            topic: te.topic || '',
            notes: te.notes || '',
            dayTag: te.dayTag,
            targetTeacherId: te.teacherId,
            ownerLabel: teacherDoc?.displayName || 'Teacher Plan',
            ownerBadgeClass: `${theme.badgeBg} ${theme.badgeText} ${theme.badgeBorder}`,
            attachedStandards,
            linkLabels,
          });
        }
      }

      lessonMatches.sort((a, b) => a.dateStr.localeCompare(b.dateStr));
      standardMatches.sort((a, b) =>
        a.standard.code.localeCompare(b.standard.code)
      );
    }

    // 5. School Calendar Events (available both when browsing School Calendar scope and typing queries)
    const sortedSchoolEvents = schoolEvents
      .slice()
      .sort(
        (a, b) =>
          a.startDate.localeCompare(b.startDate) || a.title.localeCompare(b.title)
      );
    for (const ev of sortedSchoolEvents) {
      const schedule = analyzeSchoolEventSchedule(ev.dates, nonStudentDateSet);
      const scheduleLabel =
        (ev.dates || []).length > 1
          ? schedule.summaryLabel
          : formatShortDate(ev.startDate);
      const weekdayFullNames = schedule.weekdays
        .map((w) => ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][w] || '')
        .join(' ');
      const startShort = formatShortDate(ev.startDate);
      const endShort =
        ev.endDate !== ev.startDate ? formatShortDate(ev.endDate) : '';
      const dateHay = `${ev.startDate} ${ev.endDate} ${startShort} ${endShort} ${schedule.summaryLabel} ${weekdayFullNames} ${
        schedule.kind === 'repeat' ? 'repeat repeating recurring' : ''
      } ${(ev.dates || []).join(' ')}`;
      const linkHay = (ev.links || []).map((l) => l.label).join(' ');
      const hay = `${ev.title} ${ev.location || ''} ${(ev.tags || []).join(' ')} ${ev.notes || ''} ${dateHay} ${linkHay} school calendar`;
      if (matchesAllTerms(hay, terms)) {
        schoolEventMatches.push({
          kind: 'school-event',
          id: `school-${ev.id}`,
          event: ev,
          scheduleLabel,
        });
      }
    }

    return {
      courses: courseMatches,
      standards: standardMatches,
      lessons: lessonMatches,
      schoolEvents: schoolEventMatches,
    };
  }, [
    calendars,
    standards,
    entries,
    teacherEntries,
    schoolEvents,
    nonStudentDateSet,
    teachersByCalId,
    calendarById,
    standardById,
    teacherById,
    terms,
  ]);

  const visibleCourses = useMemo(
    () =>
      scope === 'all' || scope === 'pacing'
        ? searchResults.courses.slice(0, terms.length === 0 ? 8 : 6)
        : scope === 'courses'
        ? searchResults.courses.slice(0, 25)
        : [],
    [scope, searchResults.courses, terms.length]
  );

  const visibleStandards = useMemo(
    () =>
      scope === 'all' || scope === 'pacing'
        ? searchResults.standards.slice(0, 10)
        : scope === 'standards'
        ? searchResults.standards.slice(0, 35)
        : [],
    [scope, searchResults.standards]
  );

  const visibleLessons = useMemo(
    () =>
      scope === 'all' || scope === 'pacing'
        ? searchResults.lessons.slice(0, 12)
        : scope === 'lessons'
        ? searchResults.lessons.slice(0, 35)
        : [],
    [scope, searchResults.lessons]
  );

  const visibleSchoolEvents = useMemo(
    () =>
      scope === 'school'
        ? searchResults.schoolEvents.slice(0, 40)
        : scope === 'all' && terms.length > 0
        ? searchResults.schoolEvents.slice(0, 10)
        : [],
    [scope, searchResults.schoolEvents, terms.length]
  );

  const flatResults = useMemo<AnySearchResult[]>(
    () => [
      ...visibleCourses,
      ...visibleStandards,
      ...visibleLessons,
      ...visibleSchoolEvents,
    ],
    [visibleCourses, visibleStandards, visibleLessons, visibleSchoolEvents]
  );

  useEffect(() => {
    setActiveIndex(0);
  }, [queryText, scope]);

  const triggerResult = (item: AnySearchResult) => {
    if (item.kind === 'course') {
      onSelectCourseTab(item.calendar.id, 'calendar');
    } else if (item.kind === 'standard') {
      onSelectCourseTab(item.calendar.id, 'triage');
    } else if (item.kind === 'school-event') {
      onJumpToSchoolEvent?.(item.event.startDate, item.event.id);
    } else {
      onJumpToDay(item.calendar.id, item.dateStr, item.targetTeacherId);
    }
    onClose();
  };

  const triggerResultRef = useRef(triggerResult);
  triggerResultRef.current = triggerResult;

  useEffect(() => {
    if (!open) return;
    const el = resultsContainerRef.current?.querySelector(
      `[data-search-result-idx="${activeIndex}"]`
    ) as HTMLElement | null;
    el?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === 'ArrowDown') {
        if (flatResults.length === 0) return;
        e.preventDefault();
        setActiveIndex((prev) => (prev + 1) % flatResults.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        if (flatResults.length === 0) return;
        e.preventDefault();
        setActiveIndex((prev) => (prev - 1 + flatResults.length) % flatResults.length);
        return;
      }
      if (e.key === 'Enter' && flatResults.length > 0) {
        const selected = flatResults[activeIndex] || flatResults[0];
        if (selected) {
          e.preventDefault();
          triggerResultRef.current(selected);
        }
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, flatResults, activeIndex, onClose]);

  if (!open) return null;

  const indexMap = new Map<string, number>();
  flatResults.forEach((item, idx) => indexMap.set(item.id, idx));

  const scopeTabs: { id: SearchScope; label: string; count?: number }[] = [
    {
      id: 'all',
      label: 'All Results',
      count:
        terms.length > 0
          ? searchResults.courses.length +
            searchResults.standards.length +
            searchResults.lessons.length +
            searchResults.schoolEvents.length
          : searchResults.courses.length,
    },
    {
      id: 'pacing',
      label: 'Pacing Calendars',
      count:
        terms.length > 0
          ? searchResults.courses.length +
            searchResults.standards.length +
            searchResults.lessons.length
          : searchResults.courses.length,
    },
    {
      id: 'school',
      label: 'School Calendar',
      count: searchResults.schoolEvents.length,
    },
    { id: 'courses', label: 'Courses', count: searchResults.courses.length },
    { id: 'standards', label: 'Standards', count: searchResults.standards.length },
    {
      id: 'lessons',
      label: 'Lessons & Assessments',
      count: searchResults.lessons.length,
    },
  ];

  return (
    <div className="no-print fixed inset-0 z-50 flex items-start justify-center p-4 pt-12 sm:pt-16">
      <div
        className="fixed inset-0 bg-slate-900/45"
        onClick={onClose}
        aria-hidden="true"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label="Global Pacing Search"
        className="relative z-10 w-full max-w-3xl bg-white border border-slate-200 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[82vh]"
      >
        {/* Search Bar */}
        <div className="px-4 py-3 border-b border-slate-200 flex items-center gap-2.5 bg-white">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder={`Search ${yearConfig.label} courses, standards, lessons, or school events (PBIS, SBAC)...`}
            className="flex-1 text-sm text-slate-900 placeholder:text-slate-400 bg-transparent focus:outline-none"
          />
          {queryText && (
            <button
              type="button"
              onClick={() => setQueryText('')}
              aria-label="Clear search"
              className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="px-2 py-1 text-[11px] font-semibold text-slate-500 bg-slate-100 hover:bg-slate-200 rounded border border-slate-200 cursor-pointer"
          >
            Esc
          </button>
        </div>

        {/* Scope Filter Bar */}
        <div className="px-4 py-2 border-b border-slate-100 bg-slate-50 flex flex-wrap items-center gap-1.5">
          {scopeTabs.map((tab) => {
            const active = scope === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setScope(tab.id)}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md border transition-colors cursor-pointer tabular-nums ${
                  active
                    ? 'bg-white text-slate-900 border-slate-300 shadow-xs'
                    : 'text-slate-600 border-transparent hover:bg-white/70'
                }`}
              >
                {tab.label}
                {typeof tab.count === 'number' && (
                  <span className="ml-1.5 text-[11px] text-slate-400">
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Results Body */}
        <div
          ref={resultsContainerRef}
          className="flex-1 overflow-y-auto divide-y divide-slate-100"
        >
          {terms.length === 0 && scope !== 'courses' && scope !== 'school' && (
            <div className="px-4 py-3 bg-indigo-50/50 border-b border-indigo-100 text-xs text-indigo-900">
              Type a keyword, standard code (e.g. <span className="font-mono font-semibold">L.7.1.a</span> or{' '}
              <span className="font-mono font-semibold">8.EE</span>), tag (e.g.{' '}
              <span className="font-mono font-semibold">BM1</span> or{' '}
              <span className="font-mono font-semibold">PBIS</span>), or date (e.g.{' '}
              <span className="font-mono font-semibold">Oct 14</span>) to jump straight there.
            </div>
          )}

          {flatResults.length === 0 ? (
            <div className="px-6 py-12 text-center space-y-1">
              <p className="text-sm font-semibold text-slate-800">
                {terms.length === 0
                  ? scope === 'standards'
                    ? `Search ${yearConfig.label} Standards`
                    : scope === 'school'
                    ? `No School Calendar events scheduled yet in ${yearConfig.label}`
                    : `Search ${yearConfig.label} Lessons & Assessments`
                  : `No matches in ${yearConfig.label}`}
              </p>
              <p className="text-xs text-slate-500">
                {terms.length === 0
                  ? scope === 'school'
                    ? 'Events added to the School Calendar will appear here for quick lookup.'
                    : 'Start typing above to filter across every course.'
                  : 'Try fewer keywords or switch to All Results above.'}
              </p>
            </div>
          ) : (
            <>
              {/* Courses Section */}
              {visibleCourses.length > 0 && (
                <div className="p-2">
                  <div className="px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-slate-400 flex items-center gap-1.5">
                    <GraduationCap className="w-3.5 h-3.5" />
                    Courses ({searchResults.courses.length})
                  </div>
                  <div className="space-y-1 mt-1">
                    {visibleCourses.map((item) => {
                      const idx = indexMap.get(item.id) ?? -1;
                      const isActive = idx === activeIndex;
                      return (
                        <div
                          key={item.id}
                          data-search-result-idx={idx}
                          onMouseEnter={() => idx >= 0 && setActiveIndex(idx)}
                          className={`flex items-center justify-between gap-3 px-3 py-2 rounded-lg transition-colors ${
                            isActive ? 'bg-indigo-50' : 'hover:bg-slate-50'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => triggerResult(item)}
                            className="flex-1 min-w-0 text-left cursor-pointer"
                          >
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-sm font-semibold text-slate-900">
                                {item.calendar.name}
                              </span>
                              <CourseComboBadge calendar={item.calendar} compact />
                              <span className="text-xs text-slate-500">
                                {item.calendar.category}
                              </span>
                            </div>
                            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                              {item.standardsCount} standards · {item.pacedDaysCount} paced{' '}
                              {item.pacedDaysCount === 1 ? 'day' : 'days'}
                              {item.teachers.length > 0
                                ? ` · ${item.teachers.map((t) => t.displayName).join(', ')}`
                                : ''}
                            </p>
                          </button>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                onSelectCourseTab(item.calendar.id, 'calendar');
                                onClose();
                              }}
                              className="px-2.5 py-1 text-xs font-semibold text-indigo-700 bg-white border border-indigo-200 hover:bg-indigo-100 rounded-md cursor-pointer"
                            >
                              Calendar
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                onSelectCourseTab(item.calendar.id, 'triage');
                                onClose();
                              }}
                              className="px-2.5 py-1 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md cursor-pointer"
                            >
                              Standards
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Standards Section */}
              {visibleStandards.length > 0 && (
                <div className="p-2">
                  <div className="px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-slate-400 flex items-center gap-1.5">
                    <BookOpen className="w-3.5 h-3.5" />
                    Standards ({searchResults.standards.length})
                  </div>
                  <div className="space-y-1 mt-1">
                    {visibleStandards.map((item) => {
                      const idx = indexMap.get(item.id) ?? -1;
                      const isActive = idx === activeIndex;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          data-search-result-idx={idx}
                          onMouseEnter={() => idx >= 0 && setActiveIndex(idx)}
                          onClick={() => triggerResult(item)}
                          className={`w-full text-left px-3 py-2 rounded-lg transition-colors flex items-start justify-between gap-3 cursor-pointer ${
                            isActive ? 'bg-indigo-50' : 'hover:bg-slate-50'
                          }`}
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <StandardCodePill
                                code={item.standard.code}
                                type={item.standard.type}
                              />
                              <span className="text-xs font-semibold text-slate-800">
                                {item.calendar.name}
                              </span>
                              <span className="text-xs text-slate-500">
                                {item.standard.domain} · Grade {item.standard.gradeLevel}
                              </span>
                            </div>
                            <p className="text-xs text-slate-600 line-clamp-2">
                              {item.standard.description}
                            </p>
                          </div>
                          <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-indigo-700 shrink-0 mt-0.5">
                            Standards
                            <ChevronRight className="w-3.5 h-3.5" />
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Lessons & Assessments Section */}
              {visibleLessons.length > 0 && (
                <div className="p-2">
                  <div className="px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-slate-400 flex items-center gap-1.5">
                    <CalendarIcon className="w-3.5 h-3.5" />
                    Lessons &amp; Assessments ({searchResults.lessons.length})
                  </div>
                  <div className="space-y-1 mt-1">
                    {visibleLessons.map((item) => {
                      const idx = indexMap.get(item.id) ?? -1;
                      const isActive = idx === activeIndex;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          data-search-result-idx={idx}
                          onMouseEnter={() => idx >= 0 && setActiveIndex(idx)}
                          onClick={() => triggerResult(item)}
                          className={`w-full text-left px-3 py-2 rounded-lg transition-colors flex items-start justify-between gap-3 cursor-pointer ${
                            isActive ? 'bg-indigo-50' : 'hover:bg-slate-50'
                          }`}
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-xs font-bold text-indigo-700 tabular-nums">
                                {formatShortDate(item.dateStr)}
                              </span>
                              <span className="text-xs font-semibold text-slate-800">
                                {item.calendar.name}
                              </span>
                              {item.ownerLabel && (
                                <span
                                  className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${item.ownerBadgeClass}`}
                                >
                                  {item.ownerLabel}
                                </span>
                              )}
                              {item.dayTag && <DayTagBadge tag={item.dayTag} />}
                            </div>
                            {item.topic && (
                              <p className="text-xs font-semibold text-slate-900">
                                {item.topic}
                              </p>
                            )}
                            {item.notes && (
                              <p className="text-xs text-slate-600 line-clamp-2">
                                {item.notes}
                              </p>
                            )}
                            {(item.attachedStandards.length > 0 ||
                              item.linkLabels.length > 0) && (
                              <div className="flex flex-wrap items-center gap-1 pt-0.5">
                                {item.attachedStandards.slice(0, 5).map((std) => (
                                  <StandardCodePill
                                    key={std.id}
                                    code={std.code}
                                    type={std.type}
                                  />
                                ))}
                                {item.linkLabels.map((lbl, i) => (
                                  <span
                                    key={`${lbl}-${i}`}
                                    className="text-[11px] text-indigo-700 font-medium"
                                  >
                                    · {lbl}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                          <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-indigo-700 shrink-0 mt-0.5">
                            Open Day
                            <ChevronRight className="w-3.5 h-3.5" />
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* School Calendar Section */}
              {visibleSchoolEvents.length > 0 && (
                <div className="p-2">
                  <div className="px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-slate-400 flex items-center gap-1.5">
                    <CalendarDays className="w-3.5 h-3.5" />
                    School Calendar Events ({searchResults.schoolEvents.length})
                  </div>
                  <div className="space-y-1 mt-1">
                    {visibleSchoolEvents.map((item) => {
                      const idx = indexMap.get(item.id) ?? -1;
                      const isActive = idx === activeIndex;
                      const ev = item.event;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          data-search-result-idx={idx}
                          onMouseEnter={() => idx >= 0 && setActiveIndex(idx)}
                          onClick={() => triggerResult(item)}
                          className={`w-full text-left px-3 py-2 rounded-lg transition-colors flex items-start justify-between gap-3 cursor-pointer ${
                            isActive ? 'bg-indigo-50' : 'hover:bg-slate-50'
                          }`}
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              {normalizeSchoolEventHexColor(ev.color) && (
                                <span
                                  aria-hidden="true"
                                  style={{
                                    backgroundColor:
                                      normalizeSchoolEventHexColor(ev.color) || undefined,
                                  }}
                                  className="w-2.5 h-2.5 rounded-full shrink-0"
                                />
                              )}
                              <span className="text-xs font-bold text-indigo-700 tabular-nums">
                                {item.scheduleLabel}
                              </span>
                              {(ev.tags || []).map((tag) => {
                                const tTheme = getSchoolEventTagTheme(tag);
                                return (
                                  <span
                                    key={tag}
                                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold leading-none ${tTheme.badgeClasses}`}
                                  >
                                    {tag}
                                  </span>
                                );
                              })}
                              {ev.location && (
                                <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                                  <MapPin className="w-3 h-3" />
                                  {ev.location}
                                </span>
                              )}
                            </div>
                            <p className="text-xs font-semibold text-slate-900">
                              {ev.title}
                            </p>
                            {ev.notes && (
                              <p className="text-xs text-slate-600 line-clamp-2">
                                {ev.notes}
                              </p>
                            )}
                          </div>
                          <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-indigo-700 shrink-0 mt-0.5">
                            School Calendar
                            <ChevronRight className="w-3.5 h-3.5" />
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer Hints */}
        <div className="px-4 py-2 border-t border-slate-100 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
          <div className="flex items-center gap-3">
            <span>
              <strong className="font-semibold text-slate-700">↑↓</strong> Navigate
            </span>
            <span>
              <strong className="font-semibold text-slate-700">Enter</strong> Open
            </span>
            <span>
              <strong className="font-semibold text-slate-700">Esc</strong> Close
            </span>
          </div>
          <span>Active year: {yearConfig.label}</span>
        </div>
      </div>
    </div>
  );
}

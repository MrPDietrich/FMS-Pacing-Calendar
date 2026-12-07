import {
  AlertCircle,
  ArrowLeftRight,
  Calendar,
  CalendarDays,
  ChevronRight,
  Clock,
  Flame,
  Layers,
  Search,
  Settings,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  CALENDAR_CATEGORIES,
  type CalendarCategory,
  type CalendarDoc,
  type CourseTeacherDoc,
  type EntryDoc,
  type LabEquipmentDoc,
  type SchoolYearConfigDoc,
  type StandardDoc,
  type TeacherEntryDoc,
  type ViewTab,
} from '../types/pacing';
import {
  findContiguousEntrySeries,
  findContiguousTeacherEntrySeries,
  formatLongDate,
  formatShortDate,
  getEffectiveComboInfo,
  getQuarterForDate,
  getSchoolYearDateBounds,
  getTodayIso,
  hasLabDayTag,
  isCourseUsingTeacherSubCalendars,
  isPeSharedTeachersCourse,
  LAB_ROOM_SHORT_LABELS,
  parsePeTeacherTopics,
  resolveEntryLabRoom,
  resolvePeSharedTeachers,
  resolvePeTeacherStandardIds,
  TEACHER_COLOR_THEMES,
  teacherEntryToEntryDoc,
  type EntrySeriesInfo,
} from '../utils/calendarUtils';
import { CourseComboBadge } from './CourseComboBadge';
import { DayTagBadge, parseDayTags } from './DayTagBadge';
import { StandardCodePill } from './StandardBadge';

interface LandingDirectoryViewProps {
  yearConfig: SchoolYearConfigDoc;
  calendars: CalendarDoc[];
  standards: StandardDoc[];
  entries: EntryDoc[];
  courseTeachers?: CourseTeacherDoc[];
  teacherEntries?: TeacherEntryDoc[];
  labEquipment?: LabEquipmentDoc[];
  onSelectCourse: (calendarId: string, targetTab?: ViewTab) => void;
  onJumpToCourseDate: (
    calendarId: string,
    dateStr: string,
    targetTeacherId?: string | 'shared'
  ) => void;
  onOpenSettings: () => void;
  onOpenCompare: () => void;
  onOpenHeatMap?: () => void;
}

interface DepartmentTheme {
  cardBorder: string;
  headerBg: string;
  headerTitle: string;
  headerCount: string;
  rowHover: string;
  titleHover: string;
  chevronHover: string;
  linkHover: string;
  badgeClasses: string;
}

const DEPARTMENT_THEMES: Record<CalendarCategory, DepartmentTheme> = {
  '6th Grade Core': {
    cardBorder: 'border-indigo-200 border-t-[3px] border-t-indigo-600',
    headerBg: 'bg-indigo-50/85 border-b border-indigo-200/80',
    headerTitle: 'text-indigo-950',
    headerCount: 'text-indigo-700',
    rowHover: 'hover:bg-indigo-50/45',
    titleHover: 'group-hover:text-indigo-700',
    chevronHover: 'group-hover:text-indigo-600',
    linkHover: 'hover:text-indigo-700',
    badgeClasses: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  },
  '7th Grade Core': {
    cardBorder: 'border-emerald-200 border-t-[3px] border-t-emerald-600',
    headerBg: 'bg-emerald-50/85 border-b border-emerald-200/80',
    headerTitle: 'text-emerald-950',
    headerCount: 'text-emerald-700',
    rowHover: 'hover:bg-emerald-50/45',
    titleHover: 'group-hover:text-emerald-700',
    chevronHover: 'group-hover:text-emerald-600',
    linkHover: 'hover:text-emerald-700',
    badgeClasses: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  '8th Grade Core': {
    cardBorder: 'border-sky-200 border-t-[3px] border-t-sky-600',
    headerBg: 'bg-sky-50/85 border-b border-sky-200/80',
    headerTitle: 'text-sky-950',
    headerCount: 'text-sky-700',
    rowHover: 'hover:bg-sky-50/45',
    titleHover: 'group-hover:text-sky-700',
    chevronHover: 'group-hover:text-sky-600',
    linkHover: 'hover:text-sky-700',
    badgeClasses: 'bg-sky-50 text-sky-800 border-sky-200',
  },
  VAPA: {
    cardBorder: 'border-violet-200 border-t-[3px] border-t-violet-600',
    headerBg: 'bg-violet-50/85 border-b border-violet-200/80',
    headerTitle: 'text-violet-950',
    headerCount: 'text-violet-700',
    rowHover: 'hover:bg-violet-50/45',
    titleHover: 'group-hover:text-violet-700',
    chevronHover: 'group-hover:text-violet-600',
    linkHover: 'hover:text-violet-700',
    badgeClasses: 'bg-violet-50 text-violet-800 border-violet-200',
  },
  PE: {
    cardBorder: 'border-amber-200 border-t-[3px] border-t-amber-500',
    headerBg: 'bg-amber-50/85 border-b border-amber-200/80',
    headerTitle: 'text-amber-950',
    headerCount: 'text-amber-800',
    rowHover: 'hover:bg-amber-50/45',
    titleHover: 'group-hover:text-amber-800',
    chevronHover: 'group-hover:text-amber-700',
    linkHover: 'hover:text-amber-800',
    badgeClasses: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  SDC: {
    cardBorder: 'border-teal-200 border-t-[3px] border-t-teal-600',
    headerBg: 'bg-teal-50/85 border-b border-teal-200/80',
    headerTitle: 'text-teal-950',
    headerCount: 'text-teal-700',
    rowHover: 'hover:bg-teal-50/45',
    titleHover: 'group-hover:text-teal-700',
    chevronHover: 'group-hover:text-teal-600',
    linkHover: 'hover:text-teal-700',
    badgeClasses: 'bg-teal-50 text-teal-800 border-teal-200',
  },
};

const STANDARD_DAY_TAG_OPTIONS = [
  'CFA',
  'CA',
  'Lab',
  'Flex Day',
  'Activity',
  'Reteach',
  'Review',
] as const;

const PRESET_DAY_TAG_SET = new Set([
  'BM',
  'PM',
  'ASSESSMENT',
  'ASSESSMENTS',
  ...STANDARD_DAY_TAG_OPTIONS.map((t) => t.toUpperCase()),
]);

const INITIAL_RESULT_LIMIT = 80;

function hasScheduledContent(entry: EntryDoc): boolean {
  return Boolean(
    entry.topic.trim() ||
      entry.notes.trim() ||
      (entry.dayTag || '').trim() ||
      entry.standardIds.length > 0 ||
      (entry.labEquipmentIds?.length || 0) > 0
  );
}

function matchesDayTagFilter(tag: string | undefined, filterValue: string): boolean {
  if (filterValue === 'all') return true;
  const tags = parseDayTags(tag);
  if (tags.length === 0) return false;
  return tags.some((item) => {
    const upper = item.toUpperCase();
    if (filterValue === '__ALL_ASSESSMENTS__') {
      return (
        upper === 'ASSESSMENT' ||
        upper === 'ASSESSMENTS' ||
        upper === 'CFA' ||
        upper === 'CA' ||
        upper.startsWith('BM') ||
        upper.startsWith('PM')
      );
    }
    if (filterValue === '__ALL_BM__') {
      return upper.startsWith('BM');
    }
    if (filterValue === '__ALL_PM__') {
      return upper.startsWith('PM');
    }
    return upper === filterValue.toUpperCase();
  });
}

function getWeekdayShort(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return '';
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short' });
}

function isWeekendDate(dateStr: string): boolean {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return false;
  const dow = new Date(y, m - 1, d).getDay();
  return dow === 0 || dow === 6;
}

interface MatchedEntryRow {
  entry: EntryDoc;
  calendar: CalendarDoc;
  teacher?: CourseTeacherDoc;
  isSharedMilestone?: boolean;
  resolvedStandards: StandardDoc[];
  quarter: string | null;
  seriesStartDate: string;
  seriesEndDate: string;
  seriesDayCount: number;
}

export function LandingDirectoryView({
  yearConfig,
  calendars,
  standards,
  entries,
  courseTeachers = [],
  teacherEntries = [],
  labEquipment = [],
  onSelectCourse,
  onJumpToCourseDate,
  onOpenSettings,
  onOpenCompare,
  onOpenHeatMap,
}: LandingDirectoryViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedDate, setSelectedDate] = useState('');
  const [selectedDayTag, setSelectedDayTag] = useState<string>('all');
  const [selectedDepartment, setSelectedDepartment] = useState<string>('all');
  const [resultGrouping, setResultGrouping] = useState<'timeline' | 'course'>('timeline');
  const [showUnscheduledForDate, setShowUnscheduledForDate] = useState(false);
  const [showAllResults, setShowAllResults] = useState(false);

  const { minDate, maxDate } = useMemo(
    () => getSchoolYearDateBounds(yearConfig),
    [yearConfig]
  );

  // Clear stale date filter if the user switches to a different school year
  useEffect(() => {
    setSelectedDate((prev) => {
      if (!prev) return '';
      return prev >= minDate && prev <= maxDate ? prev : '';
    });
    setShowUnscheduledForDate(false);
    setShowAllResults(false);
  }, [yearConfig.schoolYear, minDate, maxDate]);

  const calendarById = useMemo(() => {
    const map = new Map<string, CalendarDoc>();
    for (const cal of calendars) {
      map.set(cal.id, cal);
    }
    return map;
  }, [calendars]);

  const standardById = useMemo(() => {
    const map = new Map<string, StandardDoc>();
    for (const std of standards) {
      map.set(std.id, std);
    }
    return map;
  }, [standards]);

  const labEquipmentById = useMemo(() => {
    const map = new Map<string, LabEquipmentDoc>();
    for (const item of labEquipment) {
      map.set(item.id, item);
    }
    return map;
  }, [labEquipment]);

  const nonStudentDayByDate = useMemo(() => {
    const map = new Map<string, SchoolYearConfigDoc['nonStudentDays'][number]>();
    for (const item of yearConfig.nonStudentDays) {
      map.set(item.date, item);
    }
    return map;
  }, [yearConfig.nonStudentDays]);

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

  const customDayTags = useMemo(() => {
    const extras = new Set<string>();
    for (const e of entries) {
      for (const clean of parseDayTags(e.dayTag)) {
        if (!PRESET_DAY_TAG_SET.has(clean.toUpperCase())) {
          extras.add(clean);
        }
      }
    }
    for (const te of teacherEntries) {
      for (const clean of parseDayTags(te.dayTag)) {
        if (!PRESET_DAY_TAG_SET.has(clean.toUpperCase())) {
          extras.add(clean);
        }
      }
    }
    return Array.from(extras).sort((a, b) => a.localeCompare(b));
  }, [entries, teacherEntries]);

  const statsByCalendar = useMemo(() => {
    const stdCount = new Map<string, number>();
    const essentialCount = new Map<string, number>();
    const scheduledDatesByCal = new Map<string, Set<string>>();

    for (const s of standards) {
      stdCount.set(s.calendarId, (stdCount.get(s.calendarId) || 0) + 1);
      if (s.type === 'essential') {
        essentialCount.set(s.calendarId, (essentialCount.get(s.calendarId) || 0) + 1);
      }
    }

    for (const e of entries) {
      if (hasScheduledContent(e)) {
        const set = scheduledDatesByCal.get(e.calendarId) || new Set<string>();
        set.add(e.date);
        scheduledDatesByCal.set(e.calendarId, set);
      }
    }

    for (const te of teacherEntries) {
      const cal = calendarById.get(te.calendarId);
      const teacher = teacherById.get(te.teacherId);
      const calTeachers = teachersByCalendar.get(te.calendarId) || [];
      if (!cal || !teacher || !isCourseUsingTeacherSubCalendars(cal, calTeachers)) continue;
      if (hasScheduledContent(teacherEntryToEntryDoc(te))) {
        const set = scheduledDatesByCal.get(te.calendarId) || new Set<string>();
        set.add(te.date);
        scheduledDatesByCal.set(te.calendarId, set);
      }
    }

    const entryCount = new Map<string, number>();
    for (const [calId, dates] of scheduledDatesByCal.entries()) {
      entryCount.set(calId, dates.size);
    }

    return { stdCount, essentialCount, entryCount };
  }, [standards, entries, teacherEntries, calendarById, teacherById, teachersByCalendar]);

  const comboCourseCount = useMemo(
    () => calendars.filter((c) => getEffectiveComboInfo(c).isCombo).length,
    [calendars]
  );

  // Filter directory cards below (by department + search text when relevant)
  const filteredCalendars = useMemo(() => {
    const tokens = searchQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return calendars.filter((c) => {
      const comboInfo = getEffectiveComboInfo(c);
      if (selectedDepartment === '__COMBO__') {
        if (!comboInfo.isCombo) return false;
      } else if (selectedDepartment !== 'all' && c.category !== selectedDepartment) {
        return false;
      }
      if (tokens.length === 0) return true;
      const comboHay = comboInfo.isCombo ? `combo ${comboInfo.comboGrades}` : '';
      const peHay = isPeSharedTeachersCourse(c)
        ? (() => {
            const t = resolvePeSharedTeachers(c);
            return `${t.teacher1Name} ${t.teacher1Short} ${t.teacher2Name} ${t.teacher2Short}`;
          })()
        : '';
      const subTeachers = teachersByCalendar.get(c.id) || [];
      const subTeacherHay = isCourseUsingTeacherSubCalendars(c, subTeachers)
        ? subTeachers.map((t) => `${t.displayName} ${t.shortLabel}`).join(' ')
        : '';
      const hay = `${c.name} ${c.category} ${comboHay} ${peHay} ${subTeacherHay}`.toLowerCase();
      return tokens.every((t) => hay.includes(t));
    });
  }, [calendars, searchQuery, selectedDepartment, teachersByCalendar]);

  // Determine whether cross-calendar entry search should be displayed
  const trimmedQuery = searchQuery.trim();
  const hasEntryFilter =
    Boolean(selectedDate) || selectedDayTag !== 'all' || trimmedQuery.length > 0;

  const entrySearchData = useMemo(() => {
    if (!hasEntryFilter) {
      return {
        rows: [] as MatchedEntryRow[],
        unscheduledCalendars: [] as CalendarDoc[],
        shouldShowPanel: false,
      };
    }

    const tokens = trimmedQuery.toLowerCase().split(/\s+/).filter(Boolean);
    const activeEntries = entries.filter(hasScheduledContent);

    const entriesByCalendar = new Map<string, EntryDoc[]>();
    const entryByCalendarAndDate = new Map<string, EntryDoc>();
    for (const e of activeEntries) {
      const list = entriesByCalendar.get(e.calendarId) || [];
      list.push(e);
      entriesByCalendar.set(e.calendarId, list);
      entryByCalendarAndDate.set(`${e.calendarId}::${e.date}`, e);
    }

    const teacherEntriesByKey = new Map<string, TeacherEntryDoc[]>();
    const teacherEntryByKeyAndDate = new Map<string, TeacherEntryDoc>();
    for (const te of teacherEntries) {
      const asEntry = teacherEntryToEntryDoc(te);
      if (!hasScheduledContent(asEntry)) continue;
      const key = `${te.calendarId}::${te.teacherId}`;
      const list = teacherEntriesByKey.get(key) || [];
      list.push(te);
      teacherEntriesByKey.set(key, list);
      teacherEntryByKeyAndDate.set(`${key}::${te.date}`, te);
    }

    const seriesCache = new Map<string, EntrySeriesInfo>();
    const getSeriesFor = (calId: string, dateStr: string, teacherId?: string): EntrySeriesInfo => {
      const scope = teacherId || 'shared';
      const cacheKey = `${calId}::${scope}::${dateStr}`;
      const cached = seriesCache.get(cacheKey);
      if (cached) return cached;
      const info = teacherId
        ? findContiguousTeacherEntrySeries(
            calId,
            teacherId,
            dateStr,
            teacherEntriesByKey.get(`${calId}::${teacherId}`) || [],
            yearConfig.nonStudentDays
          )
        : findContiguousEntrySeries(
            calId,
            dateStr,
            entriesByCalendar.get(calId) || [],
            yearConfig.nonStudentDays
          );
      for (const d of info.dates) {
        seriesCache.set(`${calId}::${scope}::${d}`, info);
      }
      return info;
    };

    const seenSeriesKeys = new Set<string>();
    const matched: MatchedEntryRow[] = [];

    const considerRecord = (
      entry: EntryDoc,
      cal: CalendarDoc,
      teacher?: CourseTeacherDoc,
      isSharedMilestone?: boolean
    ) => {
      if (selectedDepartment === '__COMBO__') {
        if (!getEffectiveComboInfo(cal).isCombo) return;
      } else if (selectedDepartment !== 'all' && cal.category !== selectedDepartment) {
        return;
      }
      if (selectedDate && entry.date !== selectedDate) return;
      if (!matchesDayTagFilter(entry.dayTag, selectedDayTag)) return;

      const resolvedStandards: StandardDoc[] = [];
      for (const sid of entry.standardIds) {
        const s = standardById.get(sid);
        if (s) resolvedStandards.push(s);
      }

      if (tokens.length > 0) {
        const isPeShared = !teacher && isPeSharedTeachersCourse(cal);
        const peTeachers = isPeShared ? resolvePeSharedTeachers(cal) : undefined;
        const peParsed = isPeShared ? parsePeTeacherTopics(entry.topic, peTeachers) : null;
        const peStdSplit = isPeShared ? resolvePeTeacherStandardIds(entry, peTeachers) : null;
        const teacherAliases = teacher
          ? `${teacher.displayName} ${teacher.shortLabel}`
          : isSharedMilestone
          ? 'shared milestone'
          : peTeachers
          ? [
              peParsed?.johnson || (peStdSplit && peStdSplit.johnsonIds.length > 0)
                ? `${peTeachers.teacher1Name} ${peTeachers.teacher1Short}`
                : '',
              peParsed?.sancen || (peStdSplit && peStdSplit.sancenIds.length > 0)
                ? `${peTeachers.teacher2Name} ${peTeachers.teacher2Short}`
                : '',
            ]
              .filter(Boolean)
              .join(' ')
          : '';
        const labNames =
          cal.isScience && hasLabDayTag(entry.dayTag)
            ? [
                LAB_ROOM_SHORT_LABELS[resolveEntryLabRoom(entry, cal)],
                ...(entry.labEquipmentIds || [])
                  .map((id) => labEquipmentById.get(id)?.name || '')
                  .filter(Boolean),
              ].join(' ')
            : '';
        const entryContentHay = [
          entry.dayTag || '',
          entry.topic,
          teacherAliases,
          labNames,
          entry.notes,
          entry.date,
          formatShortDate(entry.date),
          ...resolvedStandards.map((s) => `${s.code} ${s.domain} ${s.description}`),
        ]
          .join(' ')
          .toLowerCase();

        const fullHay = `${cal.name} ${cal.category} ${entryContentHay}`.toLowerCase();

        if (!tokens.every((t) => fullHay.includes(t))) return;

        if (!selectedDate && selectedDayTag === 'all') {
          const matchesEntrySpecificContent = tokens.some((t) =>
            entryContentHay.includes(t)
          );
          if (!matchesEntrySpecificContent) return;
        }
      }

      const series = getSeriesFor(cal.id, entry.date, teacher?.id);
      const scope = teacher ? teacher.id : 'shared';
      const seriesKey = `${cal.id}::${scope}::${series.startDate}::${series.endDate}`;
      if (!selectedDate && seenSeriesKeys.has(seriesKey)) {
        return;
      }
      seenSeriesKeys.add(seriesKey);

      let anchorEntry = entry;
      if (!selectedDate) {
        if (teacher) {
          const startTe = teacherEntryByKeyAndDate.get(
            `${cal.id}::${teacher.id}::${series.startDate}`
          );
          if (startTe) anchorEntry = teacherEntryToEntryDoc(startTe);
        } else {
          anchorEntry = entryByCalendarAndDate.get(`${cal.id}::${series.startDate}`) || entry;
        }
      }

      const startQuarter = getQuarterForDate(series.startDate, yearConfig.quarters);
      const endQuarter = getQuarterForDate(series.endDate, yearConfig.quarters);
      const quarterLabel =
        series.dates.length > 1 && startQuarter && endQuarter && startQuarter !== endQuarter
          ? `${startQuarter}–${endQuarter}`
          : getQuarterForDate(anchorEntry.date, yearConfig.quarters);

      matched.push({
        entry: anchorEntry,
        calendar: cal,
        teacher,
        isSharedMilestone,
        resolvedStandards,
        quarter: quarterLabel,
        seriesStartDate: series.startDate,
        seriesEndDate: series.endDate,
        seriesDayCount: series.dates.length,
      });
    };

    for (const entry of activeEntries) {
      const cal = calendarById.get(entry.calendarId);
      if (!cal) continue;
      const calTeachers = teachersByCalendar.get(cal.id) || [];
      const isSharedMilestone =
        isCourseUsingTeacherSubCalendars(cal, calTeachers) && calTeachers.length > 0;
      considerRecord(entry, cal, undefined, isSharedMilestone);
    }

    for (const te of teacherEntries) {
      const cal = calendarById.get(te.calendarId);
      const teacher = teacherById.get(te.teacherId);
      if (!cal || !teacher) continue;
      const calTeachers = teachersByCalendar.get(cal.id) || [];
      if (!isCourseUsingTeacherSubCalendars(cal, calTeachers)) continue;
      const asEntry = teacherEntryToEntryDoc(te);
      if (!hasScheduledContent(asEntry)) continue;
      considerRecord(asEntry, cal, teacher, false);
    }

    matched.sort((a, b) => {
      if (a.entry.date !== b.entry.date) {
        return a.entry.date.localeCompare(b.entry.date);
      }
      const catDiff =
        CALENDAR_CATEGORIES.indexOf(a.calendar.category) -
        CALENDAR_CATEGORIES.indexOf(b.calendar.category);
      if (catDiff !== 0) return catDiff;
      if (a.calendar.order !== b.calendar.order) {
        return a.calendar.order - b.calendar.order;
      }
      return (a.teacher?.order ?? -1) - (b.teacher?.order ?? -1);
    });

    const validSelectedDate = /^\d{4}-\d{2}-\d{2}$/.test(selectedDate)
      ? selectedDate
      : '';

    const scheduledAnyOnDateIds = new Set<string>();
    if (validSelectedDate) {
      for (const e of activeEntries) {
        if (e.date === validSelectedDate) scheduledAnyOnDateIds.add(e.calendarId);
      }
      for (const te of teacherEntries) {
        if (te.date !== validSelectedDate) continue;
        const cal = calendarById.get(te.calendarId);
        const teacher = teacherById.get(te.teacherId);
        const calTeachers = teachersByCalendar.get(te.calendarId) || [];
        if (
          cal &&
          teacher &&
          isCourseUsingTeacherSubCalendars(cal, calTeachers) &&
          hasScheduledContent(teacherEntryToEntryDoc(te))
        ) {
          scheduledAnyOnDateIds.add(te.calendarId);
        }
      }
    }

    const unscheduledCalendars =
      validSelectedDate && selectedDayTag === 'all' && trimmedQuery.length === 0
        ? calendars
            .filter((cal) => {
              if (selectedDepartment === '__COMBO__') {
                if (!getEffectiveComboInfo(cal).isCombo) return false;
              } else if (selectedDepartment !== 'all' && cal.category !== selectedDepartment) {
                return false;
              }
              return !scheduledAnyOnDateIds.has(cal.id);
            })
            .sort((a, b) => {
              const catDiff =
                CALENDAR_CATEGORIES.indexOf(a.category) -
                CALENDAR_CATEGORIES.indexOf(b.category);
              if (catDiff !== 0) return catDiff;
              return a.order - b.order;
            })
        : [];

    // Show panel if date or dayTag filter is active, OR if query matched entry content,
    // OR if query didn't match any course name (so we show a helpful "0 matching entries" message).
    const shouldShowPanel =
      Boolean(selectedDate) ||
      selectedDayTag !== 'all' ||
      matched.length > 0 ||
      filteredCalendars.length === 0;

    return {
      rows: matched,
      unscheduledCalendars,
      shouldShowPanel,
    };
  }, [
    hasEntryFilter,
    trimmedQuery,
    entries,
    teacherEntries,
    calendarById,
    teacherById,
    teachersByCalendar,
    standardById,
    selectedDepartment,
    selectedDate,
    selectedDayTag,
    yearConfig.quarters,
    yearConfig.nonStudentDays,
    calendars,
    filteredCalendars.length,
    labEquipmentById,
  ]);

  const totalMatchedDays = useMemo(
    () => entrySearchData.rows.reduce((sum, r) => sum + r.seriesDayCount, 0),
    [entrySearchData.rows]
  );

  const groupedByCourse = useMemo(() => {
    const map = new Map<
      string,
      { calendar: CalendarDoc; items: MatchedEntryRow[]; totalDays: number }
    >();
    for (const row of entrySearchData.rows) {
      const existing = map.get(row.calendar.id);
      if (existing) {
        existing.items.push(row);
        existing.totalDays += row.seriesDayCount;
      } else {
        map.set(row.calendar.id, {
          calendar: row.calendar,
          items: [row],
          totalDays: row.seriesDayCount,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => {
      const catDiff =
        CALENDAR_CATEGORIES.indexOf(a.calendar.category) -
        CALENDAR_CATEGORIES.indexOf(b.calendar.category);
      if (catDiff !== 0) return catDiff;
      return a.calendar.order - b.calendar.order;
    });
  }, [entrySearchData.rows]);

  const uniqueCourseMatchCount = groupedByCourse.length;
  const visibleRows = showAllResults
    ? entrySearchData.rows
    : entrySearchData.rows.slice(0, INITIAL_RESULT_LIMIT);

  const selectedDateNonStudent = selectedDate
    ? nonStudentDayByDate.get(selectedDate)
    : undefined;
  const selectedDateQuarter = selectedDate
    ? getQuarterForDate(selectedDate, yearConfig.quarters)
    : null;
  const selectedDateIsWeekend = selectedDate ? isWeekendDate(selectedDate) : false;

  const hasAnyFilter =
    Boolean(selectedDate) ||
    selectedDayTag !== 'all' ||
    selectedDepartment !== 'all' ||
    trimmedQuery.length > 0;

  const clearAllFilters = () => {
    setSearchQuery('');
    setSelectedDate('');
    setSelectedDayTag('all');
    setSelectedDepartment('all');
    setShowUnscheduledForDate(false);
    setShowAllResults(false);
  };

  const { q1, q2, q3, q4 } = yearConfig.quarters;

  return (
    <div className="space-y-5">
      {/* Directory Header & Cross-Calendar Search */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-xl font-bold tracking-tight text-slate-900">
              {yearConfig.label} Department Pacing Calendars
            </h1>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums">
              <span>{calendars.length} Active Courses</span>
              <span aria-hidden="true">·</span>
              <span>{CALENDAR_CATEGORIES.length} Departments</span>
              <span aria-hidden="true">·</span>
              <span>
                Search across all calendars by date, assessment (BM, PM, CFA, CA), lab, standard, or topic
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {onOpenHeatMap && (
              <button
                type="button"
                onClick={onOpenHeatMap}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg hover:bg-amber-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Flame className="w-3.5 h-3.5" />
                Assessment Heat Map
              </button>
            )}

            <button
              type="button"
              onClick={onOpenCompare}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              Compare Years
            </button>

            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Settings className="w-3.5 h-3.5" />
              Manage & Settings
            </button>
          </div>
        </div>

        {/* Dynamic Multi-Calendar Search Controls */}
        <div className="pt-4 border-t border-slate-100 space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center">
            {/* Keyword / Assessment / Standard / Course Search */}
            <div className="relative md:col-span-5">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                aria-label="Search across all calendars by topic, assessment, standard, or course"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setShowAllResults(false);
                }}
                placeholder="Search BM, PM, CFA, standard (7.EE.4), topic, or course..."
                className="w-full pl-9 pr-8 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-indigo-600"
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label="Clear search text"
                  onClick={() => {
                    setSearchQuery('');
                    setShowAllResults(false);
                  }}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Specific Date Lookup */}
            <div className="md:col-span-3 flex items-center gap-1.5">
              <div className="relative flex-1">
                <input
                  type="date"
                  aria-label="Filter all courses by date"
                  value={selectedDate}
                  min={minDate}
                  max={maxDate}
                  onChange={(e) => {
                    setSelectedDate(e.target.value);
                    setShowUnscheduledForDate(false);
                    setShowAllResults(false);
                  }}
                  className="w-full px-2.5 py-2 text-xs font-medium text-slate-800 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-indigo-600"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedDate(getTodayIso());
                  setShowUnscheduledForDate(false);
                  setShowAllResults(false);
                }}
                title="See what's happening across all courses today"
                className="px-2.5 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg whitespace-nowrap cursor-pointer"
              >
                Today
              </button>
            </div>

            {/* Assessment / Day Type Filter */}
            <div className="md:col-span-2">
              <select
                aria-label="Filter by assessment or day type"
                value={selectedDayTag}
                onChange={(e) => {
                  setSelectedDayTag(e.target.value);
                  setShowAllResults(false);
                }}
                className="w-full px-2.5 py-2 text-xs font-medium text-slate-800 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-indigo-600 cursor-pointer"
              >
                <option value="all">All Day Types</option>
                <option value="__ALL_ASSESSMENTS__">All Assessments (BM, PM, CFA, CA)</option>
                <option value="__ALL_BM__">BM (Benchmark)</option>
                <option value="__ALL_PM__">PM (Progress Monitoring)</option>
                {STANDARD_DAY_TAG_OPTIONS.map((tag) => (
                  <option key={tag} value={tag}>
                    {tag}
                  </option>
                ))}
                {customDayTags.map((tag) => (
                  <option key={tag} value={tag}>
                    {tag}
                  </option>
                ))}
              </select>
            </div>

            {/* Department Filter */}
            <div className="md:col-span-2 flex items-center gap-1.5">
              <select
                aria-label="Filter by department"
                value={selectedDepartment}
                onChange={(e) => {
                  setSelectedDepartment(e.target.value);
                  setShowAllResults(false);
                }}
                className="w-full px-2.5 py-2 text-xs font-medium text-slate-800 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-indigo-600 cursor-pointer"
              >
                <option value="all">All Departments</option>
                {comboCourseCount > 0 && (
                  <option value="__COMBO__">
                    Combo-Grade Classes ({comboCourseCount})
                  </option>
                )}
                {CALENDAR_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {hasAnyFilter && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={clearAllFilters}
                className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-700 hover:text-indigo-800 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                Clear all filters
              </button>
            </div>
          )}
        </div>

        {/* District Quarter & Non-Student Day Summary Strip */}
        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
              <CalendarDays className="w-3.5 h-3.5 text-indigo-600" />
              Grading Periods:
            </span>
            <span>
              <strong className="text-indigo-800">S1</strong>: Q1 ({formatShortDate(q1.start)}–
              {formatShortDate(q1.end)}) · Q2 ({formatShortDate(q2.start)}–
              {formatShortDate(q2.end)})
            </span>
            <span className="text-slate-300">|</span>
            <span>
              <strong className="text-emerald-800">S2</strong>: Q3 ({formatShortDate(q3.start)}–
              {formatShortDate(q3.end)}) · Q4 ({formatShortDate(q4.start)}–
              {formatShortDate(q4.end)})
            </span>
          </div>
          <span className="text-slate-500 tabular-nums">
            {yearConfig.nonStudentDays.length} district PD / holiday / break{' '}
            {yearConfig.nonStudentDays.length === 1 ? 'day' : 'days'} marked
          </span>
        </div>
      </div>

      {/* Cross-Calendar Dynamic Search Results Panel */}
      {entrySearchData.shouldShowPanel && (
        <section
          aria-label="Across All Courses Search Results"
          className="bg-white border border-indigo-200 rounded-xl overflow-hidden shadow-xs"
        >
          <div className="px-5 py-3.5 bg-indigo-50/70 border-b border-indigo-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Calendar className="w-4 h-4 text-indigo-700 shrink-0" />
                <h2 className="text-sm font-bold text-slate-900">
                  {/^\d{4}-\d{2}-\d{2}$/.test(selectedDate)
                    ? `Across All Courses — ${formatLongDate(selectedDate)}`
                    : 'Across All Courses — Calendar Search Results'}
                </h2>
                {selectedDate && (selectedDate < minDate || selectedDate > maxDate) && (
                  <span className="px-1.5 py-0.5 text-[11px] font-semibold rounded bg-amber-100 text-amber-900">
                    Outside {yearConfig.label} dates
                  </span>
                )}
                {selectedDateQuarter && (
                  <span className="px-1.5 py-0.5 text-[11px] font-bold rounded bg-indigo-100 text-indigo-800">
                    {selectedDateQuarter}
                  </span>
                )}
                {selectedDateIsWeekend && (
                  <span className="px-1.5 py-0.5 text-[11px] font-semibold rounded bg-slate-200 text-slate-700">
                    Weekend
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-600 tabular-nums">
                {entrySearchData.rows.length === 0
                  ? 'No matching calendar entries found for the current filters.'
                  : selectedDate
                  ? entrySearchData.rows.length === uniqueCourseMatchCount
                    ? `${uniqueCourseMatchCount} ${
                        uniqueCourseMatchCount === 1 ? 'course has' : 'courses have'
                      } an entry scheduled on this date`
                    : `${entrySearchData.rows.length} scheduled ${
                        entrySearchData.rows.length === 1 ? 'entry' : 'entries'
                      } across ${uniqueCourseMatchCount} ${
                        uniqueCourseMatchCount === 1 ? 'course' : 'courses'
                      } on this date`
                  : totalMatchedDays > entrySearchData.rows.length
                  ? `${entrySearchData.rows.length} ${
                      entrySearchData.rows.length === 1 ? 'matching event' : 'matching events'
                    } (${totalMatchedDays} scheduled days) across ${uniqueCourseMatchCount} ${
                      uniqueCourseMatchCount === 1 ? 'course' : 'courses'
                    }`
                  : `${entrySearchData.rows.length} ${
                      entrySearchData.rows.length === 1 ? 'matching event' : 'matching events'
                    } across ${uniqueCourseMatchCount} ${
                      uniqueCourseMatchCount === 1 ? 'course' : 'courses'
                    }`}
              </p>
            </div>

            {!selectedDate && entrySearchData.rows.length > 0 && (
              <div className="inline-flex items-center p-1 bg-white border border-slate-200 rounded-lg shrink-0 self-start sm:self-auto">
                <button
                  type="button"
                  onClick={() => setResultGrouping('timeline')}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                    resultGrouping === 'timeline'
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Clock className="w-3.5 h-3.5" />
                  Timeline
                </button>
                <button
                  type="button"
                  onClick={() => setResultGrouping('course')}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                    resultGrouping === 'course'
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" />
                  By Course
                </button>
              </div>
            )}
          </div>

          {/* Non-student day banner if a specific date is selected */}
          {selectedDateNonStudent && (
            <div className="px-5 py-2.5 bg-amber-50 border-b border-amber-200 flex items-center gap-2 text-xs text-amber-950">
              <AlertCircle className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                <strong>
                  {selectedDateNonStudent.type === 'pd'
                    ? 'District PD Day (Non-Student)'
                    : selectedDateNonStudent.type === 'break'
                    ? 'District Break (No School)'
                    : 'District Holiday (No School)'}
                  :
                </strong>{' '}
                {selectedDateNonStudent.label}
              </span>
            </div>
          )}

          {/* Results Content */}
          {entrySearchData.rows.length > 0 && (
            <>
              {!selectedDate && resultGrouping === 'course' ? (
                <div className="divide-y divide-slate-200">
                  {groupedByCourse.map(({ calendar, items, totalDays }) => {
                    const deptTheme = DEPARTMENT_THEMES[calendar.category];
                    return (
                      <div key={calendar.id} className="p-4 sm:px-5 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => onSelectCourse(calendar.id, 'calendar')}
                              className="text-sm font-bold text-slate-900 hover:text-indigo-700 cursor-pointer"
                            >
                              {calendar.name}
                            </button>
                            <CourseComboBadge calendar={calendar} compact />
                            <span
                              className={`px-2 py-0.5 text-[11px] font-semibold rounded border ${deptTheme.badgeClasses}`}
                            >
                              {calendar.category}
                            </span>
                            <span className="text-xs text-slate-500 tabular-nums">
                              {items.length} {items.length === 1 ? 'event' : 'events'}
                              {totalDays > items.length ? ` (${totalDays} days)` : ''}
                            </span>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
                          {items.map(
                            ({
                              entry,
                              teacher,
                              isSharedMilestone,
                              resolvedStandards,
                              quarter,
                              seriesStartDate,
                              seriesEndDate,
                              seriesDayCount,
                            }) => {
                              const teacherTheme = teacher
                                ? TEACHER_COLOR_THEMES[teacher.colorKey] ||
                                  TEACHER_COLOR_THEMES.sky
                                : null;
                              return (
                                <button
                                  key={`${calendar.id}::${teacher?.id || 'shared'}::${seriesStartDate}::${seriesEndDate}::${entry.date}`}
                                  type="button"
                                  onClick={() =>
                                    onJumpToCourseDate(
                                      calendar.id,
                                      entry.date,
                                      teacher ? teacher.id : isSharedMilestone ? 'shared' : undefined
                                    )
                                  }
                                  className="text-left p-3 rounded-lg border border-slate-200 bg-slate-50/70 hover:bg-indigo-50/50 hover:border-indigo-300 transition-colors flex items-start justify-between gap-3 cursor-pointer"
                                >
                                  <div className="min-w-0 space-y-1.5 flex-1">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="text-xs font-bold text-slate-900 tabular-nums">
                                        {seriesDayCount > 1
                                          ? `${getWeekdayShort(seriesStartDate)}, ${formatShortDate(seriesStartDate)} – ${getWeekdayShort(seriesEndDate)}, ${formatShortDate(seriesEndDate)}`
                                          : `${getWeekdayShort(entry.date)}, ${formatShortDate(entry.date)}`}
                                      </span>
                                      {teacher && teacherTheme && (
                                        <span
                                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-bold leading-none ${teacherTheme.badgeBg} ${teacherTheme.badgeText} ${teacherTheme.badgeBorder}`}
                                          title={teacher.displayName}
                                        >
                                          <span
                                            className={`w-1.5 h-1.5 rounded-full ${teacherTheme.dotBg}`}
                                          />
                                          {teacher.shortLabel}
                                        </span>
                                      )}
                                      {isSharedMilestone && !teacher && (
                                        <span className="px-1.5 py-0.5 rounded bg-slate-800 text-white text-[10px] font-bold leading-none">
                                          Shared
                                        </span>
                                      )}
                                      {seriesDayCount > 1 && (
                                        <span className="text-[10px] font-semibold text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded border border-indigo-200 tabular-nums">
                                          {seriesDayCount} days
                                        </span>
                                      )}
                                      {quarter && (
                                        <span className="text-[10px] font-semibold text-slate-500 bg-white px-1.5 py-0.5 rounded border border-slate-200">
                                          {quarter}
                                        </span>
                                      )}
                                      {entry.dayTag && (
                                        <DayTagBadge
                                          tag={entry.dayTag}
                                          labEquipmentCount={
                                            calendar.isScience && hasLabDayTag(entry.dayTag)
                                              ? (entry.labEquipmentIds || []).filter((id) =>
                                                  labEquipmentById.has(id)
                                                ).length
                                              : 0
                                          }
                                        />
                                      )}
                                    </div>

                                  {(() => {
                                    const isPeShared = isPeSharedTeachersCourse(calendar);
                                    const peTeachers = isPeShared
                                      ? resolvePeSharedTeachers(calendar)
                                      : undefined;
                                    const peParsed =
                                      isPeShared && entry.topic
                                        ? parsePeTeacherTopics(entry.topic, peTeachers)
                                        : null;
                                    const peStdSplit = isPeShared
                                      ? resolvePeTeacherStandardIds(entry, peTeachers)
                                      : null;
                                    const resolveList = (ids: string[]) =>
                                      ids
                                        .map((id) => standardById.get(id))
                                        .filter((s): s is StandardDoc => Boolean(s));
                                    const jStds = peStdSplit
                                      ? resolveList(peStdSplit.johnsonIds)
                                      : [];
                                    const sStds = peStdSplit
                                      ? resolveList(peStdSplit.sancenIds)
                                      : [];
                                    const sharedStds = peStdSplit
                                      ? resolveList(peStdSplit.unassignedSharedIds)
                                      : [];
                                    const showPeSplit =
                                      isPeShared &&
                                      Boolean(
                                        peParsed?.hasTeacherEntries ||
                                          jStds.length > 0 ||
                                          sStds.length > 0
                                      );

                                    if (showPeSplit && peTeachers) {
                                      return (
                                        <div className="space-y-1.5">
                                          {peParsed?.other && (
                                            <div className="text-xs font-semibold text-slate-800">
                                              {peParsed.other}
                                            </div>
                                          )}
                                          {(peParsed?.johnson || jStds.length > 0) && (
                                            <div className="space-y-1">
                                              <div className="flex items-start gap-1.5 text-xs">
                                                <span className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-900 border border-sky-200 text-[10px] font-bold leading-none shrink-0 mt-0.5">
                                                  {peTeachers.teacher1Short}
                                                </span>
                                                {peParsed?.johnson && (
                                                  <span className="font-semibold text-slate-800">
                                                    {peParsed.johnson}
                                                  </span>
                                                )}
                                              </div>
                                              {jStds.length > 0 && (
                                                <div className="flex flex-wrap items-center gap-1 pl-1">
                                                  {jStds.slice(0, 4).map((std) => (
                                                    <StandardCodePill
                                                      key={`j-${std.id}`}
                                                      code={std.code}
                                                      type={std.type}
                                                      title={`${peTeachers.teacher1Name} · ${std.description}`}
                                                    />
                                                  ))}
                                                  {jStds.length > 4 && (
                                                    <span className="text-[11px] font-medium text-slate-500">
                                                      +{jStds.length - 4} more
                                                    </span>
                                                  )}
                                                </div>
                                              )}
                                            </div>
                                          )}
                                          {(peParsed?.sancen || sStds.length > 0) && (
                                            <div className="space-y-1">
                                              <div className="flex items-start gap-1.5 text-xs">
                                                <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 border border-emerald-200 text-[10px] font-bold leading-none shrink-0 mt-0.5">
                                                  {peTeachers.teacher2Short}
                                                </span>
                                                {peParsed?.sancen && (
                                                  <span className="font-semibold text-slate-800">
                                                    {peParsed.sancen}
                                                  </span>
                                                )}
                                              </div>
                                              {sStds.length > 0 && (
                                                <div className="flex flex-wrap items-center gap-1 pl-1">
                                                  {sStds.slice(0, 4).map((std) => (
                                                    <StandardCodePill
                                                      key={`s-${std.id}`}
                                                      code={std.code}
                                                      type={std.type}
                                                      title={`${peTeachers.teacher2Name} · ${std.description}`}
                                                    />
                                                  ))}
                                                  {sStds.length > 4 && (
                                                    <span className="text-[11px] font-medium text-slate-500">
                                                      +{sStds.length - 4} more
                                                    </span>
                                                  )}
                                                </div>
                                              )}
                                            </div>
                                          )}
                                          {entry.notes && (
                                            <p className="text-xs text-slate-600 line-clamp-2">
                                              {entry.notes}
                                            </p>
                                          )}
                                          {sharedStds.length > 0 && (
                                            <div className="flex flex-wrap items-center gap-1 pt-0.5">
                                              {sharedStds.slice(0, 4).map((std) => (
                                                <StandardCodePill
                                                  key={std.id}
                                                  code={std.code}
                                                  type={std.type}
                                                  title={std.description}
                                                />
                                              ))}
                                              {sharedStds.length > 4 && (
                                                <span className="text-[11px] font-medium text-slate-500">
                                                  +{sharedStds.length - 4} more
                                                </span>
                                              )}
                                            </div>
                                          )}
                                        </div>
                                      );
                                    }

                                    return (
                                      <>
                                        {entry.topic && (
                                          <div className="text-xs font-semibold text-slate-800">
                                            {entry.topic}
                                          </div>
                                        )}
                                        {entry.notes && (
                                          <p className="text-xs text-slate-600 line-clamp-2">
                                            {entry.notes}
                                          </p>
                                        )}
                                        {resolvedStandards.length > 0 && (
                                          <div className="flex flex-wrap items-center gap-1 pt-0.5">
                                            {resolvedStandards.slice(0, 4).map((std) => (
                                              <StandardCodePill
                                                key={std.id}
                                                code={std.code}
                                                type={std.type}
                                                title={std.description}
                                              />
                                            ))}
                                            {resolvedStandards.length > 4 && (
                                              <span className="text-[11px] font-medium text-slate-500">
                                                +{resolvedStandards.length - 4} more
                                              </span>
                                            )}
                                          </div>
                                        )}
                                      </>
                                    );
                                  })()}
                                </div>

                                  <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-indigo-700 shrink-0 mt-0.5">
                                    Open
                                    <ChevronRight className="w-3.5 h-3.5" />
                                  </span>
                                </button>
                              );
                            }
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {visibleRows.map(
                    ({
                      entry,
                      calendar,
                      teacher,
                      isSharedMilestone,
                      resolvedStandards,
                      quarter,
                      seriesStartDate,
                      seriesEndDate,
                      seriesDayCount,
                    }) => {
                      const deptTheme = DEPARTMENT_THEMES[calendar.category];
                      const teacherTheme = teacher
                        ? TEACHER_COLOR_THEMES[teacher.colorKey] ||
                          TEACHER_COLOR_THEMES.sky
                        : null;
                      return (
                        <div
                          key={`${calendar.id}::${teacher?.id || 'shared'}::${seriesStartDate}::${seriesEndDate}::${entry.date}`}
                          className="px-5 py-3.5 hover:bg-slate-50/90 transition-colors flex flex-col sm:flex-row sm:items-start justify-between gap-3"
                        >
                          <div className="min-w-0 flex-1 space-y-1.5">
                            <div className="flex flex-wrap items-center gap-2">
                              {!selectedDate ? (
                                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-bold text-slate-900 bg-slate-100 border border-slate-200 rounded tabular-nums">
                                  {seriesDayCount > 1
                                    ? `${getWeekdayShort(seriesStartDate)}, ${formatShortDate(seriesStartDate)} – ${getWeekdayShort(seriesEndDate)}, ${formatShortDate(seriesEndDate)} · ${seriesDayCount} days`
                                    : `${getWeekdayShort(entry.date)}, ${formatShortDate(entry.date)}`}
                                  {quarter ? ` · ${quarter}` : ''}
                                </span>
                              ) : (
                                seriesDayCount > 1 && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-indigo-800 bg-indigo-50 border border-indigo-200 rounded tabular-nums">
                                    Part of {seriesDayCount}-day event ({formatShortDate(seriesStartDate)} – {formatShortDate(seriesEndDate)})
                                  </span>
                                )
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  onJumpToCourseDate(
                                    calendar.id,
                                    entry.date,
                                    teacher ? teacher.id : isSharedMilestone ? 'shared' : undefined
                                  )
                                }
                                className="text-sm font-bold text-slate-900 hover:text-indigo-700 cursor-pointer"
                              >
                                {calendar.name}
                              </button>
                              <CourseComboBadge calendar={calendar} compact />
                              {teacher && teacherTheme && (
                                <span
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-bold leading-none ${teacherTheme.badgeBg} ${teacherTheme.badgeText} ${teacherTheme.badgeBorder}`}
                                  title={teacher.displayName}
                                >
                                  <span
                                    className={`w-1.5 h-1.5 rounded-full ${teacherTheme.dotBg}`}
                                  />
                                  {teacher.displayName}
                                </span>
                              )}
                              {isSharedMilestone && !teacher && (
                                <span className="px-2 py-0.5 rounded bg-slate-800 text-white text-[11px] font-bold leading-none">
                                  Shared Event
                                </span>
                              )}
                              <span
                                className={`px-2 py-0.5 text-[11px] font-semibold rounded border ${deptTheme.badgeClasses}`}
                              >
                                {calendar.category}
                              </span>
                              {entry.dayTag && (
                                <DayTagBadge
                                  tag={entry.dayTag}
                                  labEquipmentCount={
                                    calendar.isScience && hasLabDayTag(entry.dayTag)
                                      ? (entry.labEquipmentIds || []).filter((id) =>
                                          labEquipmentById.has(id)
                                        ).length
                                      : 0
                                  }
                                />
                              )}
                            </div>

                            {(() => {
                              const isPeShared = !teacher && isPeSharedTeachersCourse(calendar);
                              const peTeachers = isPeShared
                                ? resolvePeSharedTeachers(calendar)
                                : undefined;
                              const peParsed =
                                isPeShared && entry.topic
                                  ? parsePeTeacherTopics(entry.topic, peTeachers)
                                  : null;
                              const peStdSplit = isPeShared
                                ? resolvePeTeacherStandardIds(entry, peTeachers)
                                : null;
                              const resolveList = (ids: string[]) =>
                                ids
                                  .map((id) => standardById.get(id))
                                  .filter((s): s is StandardDoc => Boolean(s));
                              const jStds = peStdSplit
                                ? resolveList(peStdSplit.johnsonIds)
                                : [];
                              const sStds = peStdSplit
                                ? resolveList(peStdSplit.sancenIds)
                                : [];
                              const sharedStds = peStdSplit
                                ? resolveList(peStdSplit.unassignedSharedIds)
                                : [];
                              const showPeSplit =
                                isPeShared &&
                                Boolean(
                                  peParsed?.hasTeacherEntries ||
                                    jStds.length > 0 ||
                                    sStds.length > 0
                                );

                              if (showPeSplit && peTeachers) {
                                return (
                                  <div className="space-y-1.5">
                                    {peParsed?.other && (
                                      <div className="text-xs font-semibold text-slate-800">
                                        {peParsed.other}
                                      </div>
                                    )}
                                    {(peParsed?.johnson || jStds.length > 0) && (
                                      <div className="space-y-1">
                                        <div className="flex items-start gap-1.5 text-xs">
                                          <span className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-900 border border-sky-200 text-[10px] font-bold leading-none shrink-0 mt-0.5">
                                            {peTeachers.teacher1Short}
                                          </span>
                                          {peParsed?.johnson && (
                                            <span className="font-semibold text-slate-800">
                                              {peParsed.johnson}
                                            </span>
                                          )}
                                        </div>
                                        {jStds.length > 0 && (
                                          <div className="flex flex-wrap items-center gap-1 pl-1">
                                            {jStds.slice(0, 6).map((std) => (
                                              <StandardCodePill
                                                key={`j-${std.id}`}
                                                code={std.code}
                                                type={std.type}
                                                title={`${peTeachers.teacher1Name} · ${std.description}`}
                                              />
                                            ))}
                                            {jStds.length > 6 && (
                                              <span className="text-[11px] font-medium text-slate-500">
                                                +{jStds.length - 6} more
                                              </span>
                                            )}
                                          </div>
                                        )}
                                      </div>
                                    )}
                                    {(peParsed?.sancen || sStds.length > 0) && (
                                      <div className="space-y-1">
                                        <div className="flex items-start gap-1.5 text-xs">
                                          <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 border border-emerald-200 text-[10px] font-bold leading-none shrink-0 mt-0.5">
                                            {peTeachers.teacher2Short}
                                          </span>
                                          {peParsed?.sancen && (
                                            <span className="font-semibold text-slate-800">
                                              {peParsed.sancen}
                                            </span>
                                          )}
                                        </div>
                                        {sStds.length > 0 && (
                                          <div className="flex flex-wrap items-center gap-1 pl-1">
                                            {sStds.slice(0, 6).map((std) => (
                                              <StandardCodePill
                                                key={`s-${std.id}`}
                                                code={std.code}
                                                type={std.type}
                                                title={`${peTeachers.teacher2Name} · ${std.description}`}
                                              />
                                            ))}
                                            {sStds.length > 6 && (
                                              <span className="text-[11px] font-medium text-slate-500">
                                                +{sStds.length - 6} more
                                              </span>
                                            )}
                                          </div>
                                        )}
                                      </div>
                                    )}
                                    {entry.notes && (
                                      <p className="text-xs text-slate-600 line-clamp-2">
                                        {entry.notes}
                                      </p>
                                    )}
                                    {sharedStds.length > 0 && (
                                      <div className="flex flex-wrap items-center gap-1 pt-0.5">
                                        {sharedStds.slice(0, 6).map((std) => (
                                          <StandardCodePill
                                            key={std.id}
                                            code={std.code}
                                            type={std.type}
                                            title={std.description}
                                          />
                                        ))}
                                        {sharedStds.length > 6 && (
                                          <span className="text-[11px] font-medium text-slate-500">
                                            +{sharedStds.length - 6} more
                                          </span>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                );
                              }

                              return (
                                <>
                                  {entry.topic ? (
                                    <div className="text-xs font-semibold text-slate-800">
                                      {entry.topic}
                                    </div>
                                  ) : (
                                    <div className="text-xs italic text-slate-400">
                                      No lesson topic title entered
                                    </div>
                                  )}

                                  {entry.notes && (
                                    <p className="text-xs text-slate-600 line-clamp-2">
                                      {entry.notes}
                                    </p>
                                  )}

                                  {resolvedStandards.length > 0 && (
                                    <div className="flex flex-wrap items-center gap-1 pt-0.5">
                                      {resolvedStandards.slice(0, 6).map((std) => (
                                        <StandardCodePill
                                          key={std.id}
                                          code={std.code}
                                          type={std.type}
                                          title={std.description}
                                        />
                                      ))}
                                      {resolvedStandards.length > 6 && (
                                        <span className="text-[11px] font-medium text-slate-500">
                                          +{resolvedStandards.length - 6} more
                                        </span>
                                      )}
                                    </div>
                                  )}
                                </>
                              );
                            })()}
                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              onJumpToCourseDate(
                                calendar.id,
                                entry.date,
                                teacher ? teacher.id : isSharedMilestone ? 'shared' : undefined
                              )
                            }
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg whitespace-nowrap shrink-0 self-start cursor-pointer"
                          >
                            {seriesDayCount > 1 ? 'Open Event' : 'Open Day'}
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    }
                  )}

                  {!showAllResults && entrySearchData.rows.length > INITIAL_RESULT_LIMIT && (
                    <div className="px-5 py-3 bg-slate-50 text-center">
                      <button
                        type="button"
                        onClick={() => setShowAllResults(true)}
                        className="text-xs font-semibold text-indigo-700 hover:text-indigo-800 cursor-pointer"
                      >
                        Show all {entrySearchData.rows.length}{' '}
                        {selectedDate ? 'matching courses' : 'matching events'} (showing first{' '}
                        {INITIAL_RESULT_LIMIT})
                      </button>
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {/* Optional Unscheduled Courses list when checking a specific date */}
          {selectedDate && entrySearchData.unscheduledCalendars.length > 0 && (
            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 space-y-2">
              <button
                type="button"
                onClick={() => setShowUnscheduledForDate((prev) => !prev)}
                className="text-xs font-semibold text-slate-700 hover:text-indigo-700 cursor-pointer"
              >
                {showUnscheduledForDate ? 'Hide' : 'Show'}{' '}
                {entrySearchData.unscheduledCalendars.length}{' '}
                {entrySearchData.unscheduledCalendars.length === 1 ? 'course' : 'courses'} with no
                entry scheduled on {formatShortDate(selectedDate)}
              </button>

              {showUnscheduledForDate && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {entrySearchData.unscheduledCalendars.map((cal) => (
                    <button
                      key={cal.id}
                      type="button"
                      onClick={() => onJumpToCourseDate(cal.id, selectedDate)}
                      title={`Open ${cal.name} on ${formatShortDate(selectedDate)}`}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white hover:bg-indigo-50 hover:text-indigo-700 border border-slate-200 rounded-md cursor-pointer"
                    >
                      <span>{cal.name}</span>
                      <span className="text-[10px] text-slate-400">({cal.category})</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Department Columns / Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5 items-start">
        {CALENDAR_CATEGORIES.map((category) => {
          const items = filteredCalendars
            .filter((c) => c.category === category)
            .sort((a, b) => a.order - b.order);

          if (items.length === 0) return null;

          const theme = DEPARTMENT_THEMES[category];

          return (
            <section
              key={category}
              className={`bg-white border rounded-xl overflow-hidden ${theme.cardBorder}`}
            >
              <div
                className={`px-5 py-3.5 flex items-center justify-between gap-2 ${theme.headerBg}`}
              >
                <h2 className={`text-sm font-bold ${theme.headerTitle}`}>{category}</h2>
                <span className={`text-xs font-semibold tabular-nums ${theme.headerCount}`}>
                  {items.length} {items.length === 1 ? 'course' : 'courses'}
                </span>
              </div>

              <div className="divide-y divide-slate-100">
                {items.map((cal) => {
                  const essentials = statsByCalendar.essentialCount.get(cal.id) || 0;
                  const totalStds = statsByCalendar.stdCount.get(cal.id) || 0;
                  const pacedDays = statsByCalendar.entryCount.get(cal.id) || 0;
                  const calTeachers = teachersByCalendar.get(cal.id) || [];
                  const usesSubCals =
                    isCourseUsingTeacherSubCalendars(cal, calTeachers) && calTeachers.length > 0;

                  return (
                    <div key={cal.id} className={`group transition-colors ${theme.rowHover}`}>
                      <button
                        type="button"
                        onClick={() => onSelectCourse(cal.id, 'calendar')}
                        className="w-full text-left px-5 py-3.5 flex items-center justify-between gap-3 cursor-pointer focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-indigo-600"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`text-sm font-semibold text-slate-900 transition-colors truncate ${theme.titleHover}`}
                            >
                              {cal.name}
                            </span>
                            <CourseComboBadge calendar={cal} compact />
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500 tabular-nums">
                            <span>{essentials} essential</span>
                            <span aria-hidden="true">·</span>
                            <span>{totalStds} standards</span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {pacedDays} {pacedDays === 1 ? 'day' : 'days'} paced
                            </span>
                            {cal.isScience && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>CA NGSS</span>
                              </>
                            )}
                          </div>
                          {usesSubCals && (
                            <div className="flex flex-wrap items-center gap-1 pt-0.5">
                              {calTeachers.map((t) => {
                                const tTheme =
                                  TEACHER_COLOR_THEMES[t.colorKey] || TEACHER_COLOR_THEMES.sky;
                                return (
                                  <span
                                    key={t.id}
                                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-semibold leading-none ${tTheme.badgeBg} ${tTheme.badgeText} ${tTheme.badgeBorder}`}
                                  >
                                    <span
                                      className={`w-1.5 h-1.5 rounded-full ${tTheme.dotBg}`}
                                    />
                                    {t.shortLabel}
                                  </span>
                                );
                              })}
                            </div>
                          )}
                        </div>

                        <ChevronRight
                          className={`w-4 h-4 text-slate-400 shrink-0 transition-transform group-hover:translate-x-0.5 ${theme.chevronHover}`}
                        />
                      </button>

                      {/* Quick Sub-view Links */}
                      <div className="px-5 pb-2.5 flex flex-wrap items-center gap-2.5 text-[11px] font-medium text-slate-500">
                        <button
                          type="button"
                          onClick={() => onSelectCourse(cal.id, 'calendar')}
                          className={`cursor-pointer ${theme.linkHover}`}
                        >
                          Calendar
                        </button>
                        <span aria-hidden="true" className="text-slate-300">
                          ·
                        </span>
                        <button
                          type="button"
                          onClick={() => onSelectCourse(cal.id, 'triage')}
                          className={`cursor-pointer ${theme.linkHover}`}
                        >
                          Standards
                        </button>
                        <span aria-hidden="true" className="text-slate-300">
                          ·
                        </span>
                        <button
                          type="button"
                          onClick={() => onSelectCourse(cal.id, 'overview')}
                          className={`cursor-pointer ${theme.linkHover}`}
                        >
                          Year Overview
                        </button>
                        <span aria-hidden="true" className="text-slate-300">
                          ·
                        </span>
                        <button
                          type="button"
                          onClick={() => onSelectCourse(cal.id, 'coverage')}
                          className={`cursor-pointer ${theme.linkHover}`}
                        >
                          Coverage
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>

      {filteredCalendars.length === 0 && !entrySearchData.shouldShowPanel && (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
          <p className="text-sm text-slate-600">
            No courses match &ldquo;{searchQuery}&rdquo;.
          </p>
          <button
            type="button"
            onClick={clearAllFilters}
            className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 cursor-pointer"
          >
            Clear search
          </button>
        </div>
      )}
    </div>
  );
}

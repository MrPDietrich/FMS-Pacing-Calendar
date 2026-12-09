import {
  ArrowLeftRight,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Flame,
  Loader2,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { Fragment, useEffect, useMemo, useState } from 'react';
import { fetchYearBundle, type YearBundle } from '../services/pacingService';
import type {
  CalendarDoc,
  CourseTeacherDoc,
  EntryDoc,
  SchoolYearConfigDoc,
  StandardDoc,
  TeacherEntryDoc,
} from '../types/pacing';
import {
  buildEffectiveEntriesForTeacher,
  entryHasAnyContent,
  formatComboLabel,
  formatSchoolYearLabel,
  getCourseKey,
  getEffectivePlannedDays,
  getQuarterForDate,
  isCourseUsingTeacherSubCalendars,
  teacherEntryToEntryDoc,
  type QuarterId,
} from '../utils/calendarUtils';
import { AssessmentHeatMap } from './AssessmentHeatMap';
import { CourseComboBadge } from './CourseComboBadge';
import { DayTagBadge, formatDayTags, parseDayTags } from './DayTagBadge';
import { StandardCodePill } from './StandardBadge';

interface ComparisonViewProps {
  isAdmin?: boolean;
  userEmail?: string | null;
  availableSchoolYears: string[];
  defaultYearA: string;
  defaultCalendarIdA: string | null;
  yearConfig: SchoolYearConfigDoc;
  calendars: CalendarDoc[];
  entries: EntryDoc[];
  courseTeachers?: CourseTeacherDoc[];
  teacherEntries?: TeacherEntryDoc[];
  initialMode?: 'compare' | 'heatmap';
  onJumpToCalendarDate?: (
    calendarId: string,
    monthKey: string,
    dateStr?: string,
    targetTeacherId?: string | 'shared'
  ) => void;
  onOpenNewYearSettings: () => void;
}

const DAY_TAG_GROUPS: { key: string; label: string; matcher: (tag: string) => boolean }[] = [
  { key: 'CFA', label: 'CFA', matcher: (t) => t === 'CFA' },
  { key: 'CA', label: 'CA', matcher: (t) => t === 'CA' },
  { key: 'ASSESSMENT', label: 'Assessment', matcher: (t) => t === 'ASSESSMENT' || t === 'ASSESSMENTS' },
  { key: 'PM', label: 'PM', matcher: (t) => t.startsWith('PM') },
  { key: 'BM', label: 'BM', matcher: (t) => t.startsWith('BM') },
  { key: 'LAB', label: 'Lab', matcher: (t) => t === 'LAB' },
  { key: 'FLEX', label: 'Flex Day', matcher: (t) => t === 'FLEX DAY' },
  { key: 'ACTIVITY', label: 'Activity', matcher: (t) => t === 'ACTIVITY' },
  { key: 'RETEACH', label: 'Reteach', matcher: (t) => t === 'RETEACH' },
  { key: 'REVIEW', label: 'Review', matcher: (t) => t === 'REVIEW' },
];

interface DomainAggregate {
  domain: string;
  uniqueDates: Set<string>;
  qDates: Record<QuarterId, Set<string>>;
  tags: string[];
  totalStandards: number;
  coveredStandards: number;
  essentialCount: number;
}

interface CalendarMetrics {
  qCovered: Record<QuarterId | 'S1' | 'S2' | 'YEAR', Set<string>>;
  qEssentialCovered: Record<QuarterId | 'S1' | 'S2' | 'YEAR', Set<string>>;
  totalActiveStandards: number;
  totalPacedDays: number;
  tagCounts: Record<string, number>;
  domainStatsByKey: Map<string, DomainAggregate>;
  stdStatsByCode: Map<
    string,
    {
      code: string;
      type: StandardDoc['type'];
      domain: string;
      qDays: Record<QuarterId, number>;
      totalDays: number;
      plannedDays: number | null;
      tags: string[];
    }
  >;
}

function computeCalendarMetrics(
  calendar: CalendarDoc | undefined,
  bundle: YearBundle | undefined,
  scopeWindow: 'YEAR' | 'S1' | 'S2' | QuarterId,
  teacherScope: string = ''
): CalendarMetrics | null {
  if (!calendar || !bundle) return null;

  const calStandards = bundle.standards.filter(
    (s) => s.calendarId === calendar.id && s.type !== 'unassigned'
  );
  const stdById = new Map<string, StandardDoc>();
  const domainStatsByKey = new Map<string, DomainAggregate>();
  const stdStatsByCode = new Map<
    string,
    {
      code: string;
      type: StandardDoc['type'];
      domain: string;
      qDays: Record<QuarterId, number>;
      totalDays: number;
      plannedDays: number | null;
      tags: string[];
    }
  >();

  for (const s of calStandards) {
    stdById.set(s.id, s);
    const key = s.code.trim().toUpperCase();
    if (!stdStatsByCode.has(key)) {
      stdStatsByCode.set(key, {
        code: s.code,
        type: s.type,
        domain: s.domain,
        qDays: { Q1: 0, Q2: 0, Q3: 0, Q4: 0 },
        totalDays: 0,
        plannedDays: typeof s.plannedDays === 'number' ? s.plannedDays : null,
        tags: [],
      });
      const dLabel = s.domain.trim() || 'General';
      const dKey = dLabel.toLowerCase();
      let dStat = domainStatsByKey.get(dKey);
      if (!dStat) {
        dStat = {
          domain: dLabel,
          uniqueDates: new Set(),
          qDates: {
            Q1: new Set(),
            Q2: new Set(),
            Q3: new Set(),
            Q4: new Set(),
          },
          tags: [],
          totalStandards: 0,
          coveredStandards: 0,
          essentialCount: 0,
        };
        domainStatsByKey.set(dKey, dStat);
      }
      dStat.totalStandards++;
      if (s.type === 'essential') dStat.essentialCount++;
    }
  }

  const calTeachers = (bundle.courseTeachers || []).filter(
    (t) => t.calendarId === calendar.id
  );
  const usesSubCalendars =
    isCourseUsingTeacherSubCalendars(calendar, calTeachers) && calTeachers.length > 0;
  const sharedCalEntries = bundle.entries.filter((e) => e.calendarId === calendar.id);

  const calEntries: EntryDoc[] = (() => {
    if (!usesSubCalendars) return sharedCalEntries;
    if (teacherScope === '__shared__') return sharedCalEntries;
    if (teacherScope && calTeachers.some((t) => t.id === teacherScope)) {
      return buildEffectiveEntriesForTeacher(
        calendar.id,
        teacherScope,
        sharedCalEntries,
        bundle.teacherEntries || []
      );
    }
    const activeTeacherIds = new Set(calTeachers.map((t) => t.id));
    const byDate = new Map<string, EntryDoc>();
    const mergeIntoDate = (src: EntryDoc) => {
      if (!entryHasAnyContent(src)) return;
      const existing = byDate.get(src.date);
      if (!existing) {
        byDate.set(src.date, {
          ...src,
          standardIds: Array.from(new Set(src.standardIds)),
          dayTag: formatDayTags(parseDayTags(src.dayTag)) || undefined,
        });
        return;
      }
      const mergedStds = Array.from(new Set([...existing.standardIds, ...src.standardIds]));
      const mergedTag = formatDayTags([
        ...parseDayTags(existing.dayTag),
        ...parseDayTags(src.dayTag),
      ]);
      byDate.set(src.date, {
        ...existing,
        topic: existing.topic || src.topic,
        standardIds: mergedStds,
        dayTag: mergedTag || undefined,
      });
    };

    for (const se of sharedCalEntries) mergeIntoDate(se);
    for (const te of bundle.teacherEntries || []) {
      if (te.calendarId !== calendar.id || !activeTeacherIds.has(te.teacherId)) continue;
      mergeIntoDate(teacherEntryToEntryDoc(te));
    }
    return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
  })();

  const qCovered: Record<QuarterId | 'S1' | 'S2' | 'YEAR', Set<string>> = {
    Q1: new Set(),
    Q2: new Set(),
    Q3: new Set(),
    Q4: new Set(),
    S1: new Set(),
    S2: new Set(),
    YEAR: new Set(),
  };
  const qEssentialCovered: Record<QuarterId | 'S1' | 'S2' | 'YEAR', Set<string>> = {
    Q1: new Set(),
    Q2: new Set(),
    Q3: new Set(),
    Q4: new Set(),
    S1: new Set(),
    S2: new Set(),
    YEAR: new Set(),
  };

  const tagCounts: Record<string, number> = {};
  for (const g of DAY_TAG_GROUPS) tagCounts[g.key] = 0;

  let totalPacedDays = 0;

  for (const entry of calEntries) {
    const q = getQuarterForDate(entry.date, bundle.config.quarters);
    const inScope =
      scopeWindow === 'YEAR' ||
      (scopeWindow === 'S1' && (q === 'Q1' || q === 'Q2')) ||
      (scopeWindow === 'S2' && (q === 'Q3' || q === 'Q4')) ||
      scopeWindow === q;

    if (entry.topic || entry.dayTag || entry.standardIds.length > 0) {
      if (inScope) totalPacedDays++;
    }

    const parsedTags = parseDayTags(entry.dayTag);

    if (inScope && parsedTags.length > 0) {
      for (const g of DAY_TAG_GROUPS) {
        if (parsedTags.some((t) => g.matcher(t.toUpperCase()))) {
          tagCounts[g.key]++;
        }
      }
    }

    const entryDomainKeys = new Set<string>();
    for (const stdId of entry.standardIds) {
      const std = stdById.get(stdId);
      if (!std) continue;
      const codeKey = std.code.trim().toUpperCase();
      const dKey = (std.domain.trim() || 'General').toLowerCase();
      entryDomainKeys.add(dKey);
      qCovered.YEAR.add(codeKey);
      if (std.type === 'essential') qEssentialCovered.YEAR.add(codeKey);

      if (q) {
        qCovered[q].add(codeKey);
        if (std.type === 'essential') qEssentialCovered[q].add(codeKey);
        if (q === 'Q1' || q === 'Q2') {
          qCovered.S1.add(codeKey);
          if (std.type === 'essential') qEssentialCovered.S1.add(codeKey);
        } else {
          qCovered.S2.add(codeKey);
          if (std.type === 'essential') qEssentialCovered.S2.add(codeKey);
        }
      }

      const stat = stdStatsByCode.get(codeKey);
      if (stat) {
        stat.totalDays++;
        if (q) stat.qDays[q]++;
        for (const t of parsedTags) {
          if (!stat.tags.some((existing) => existing.toUpperCase() === t.toUpperCase())) {
            stat.tags.push(t);
          }
        }
      }
    }

    for (const dKey of entryDomainKeys) {
      const dStat = domainStatsByKey.get(dKey);
      if (!dStat) continue;
      dStat.uniqueDates.add(entry.date);
      if (q) dStat.qDates[q].add(entry.date);
      for (const t of parsedTags) {
        if (!dStat.tags.some((existing) => existing.toUpperCase() === t.toUpperCase())) {
          dStat.tags.push(t);
        }
      }
    }
  }

  for (const stat of stdStatsByCode.values()) {
    stat.plannedDays = getEffectivePlannedDays(stat.plannedDays, stat.totalDays);
    if (stat.totalDays > 0) {
      const dKey = (stat.domain.trim() || 'General').toLowerCase();
      const dStat = domainStatsByKey.get(dKey);
      if (dStat) dStat.coveredStandards++;
    }
  }

  return {
    qCovered,
    qEssentialCovered,
    totalActiveStandards: stdStatsByCode.size,
    totalPacedDays,
    tagCounts,
    domainStatsByKey,
    stdStatsByCode,
  };
}

export function ComparisonView({
  isAdmin = false,
  userEmail = null,
  availableSchoolYears,
  defaultYearA,
  defaultCalendarIdA,
  yearConfig,
  calendars,
  entries,
  courseTeachers = [],
  teacherEntries = [],
  initialMode = 'compare',
  onJumpToCalendarDate,
  onOpenNewYearSettings,
}: ComparisonViewProps) {
  const [mode, setMode] = useState<'compare' | 'heatmap'>(initialMode);
  const [yearA, setYearA] = useState(defaultYearA);
  const [yearB, setYearB] = useState(() => {
    const other = availableSchoolYears.find((y) => y !== defaultYearA);
    return other || defaultYearA;
  });

  const [calIdA, setCalIdA] = useState(defaultCalendarIdA || '');
  const [calIdB, setCalIdB] = useState('');
  const [teacherScopeA, setTeacherScopeA] = useState('');
  const [teacherScopeB, setTeacherScopeB] = useState('');
  const [scopeWindow, setScopeWindow] = useState<'YEAR' | 'S1' | 'S2' | QuarterId>('YEAR');
  const [expandedDomains, setExpandedDomains] = useState<Set<string>>(() => new Set());

  const [bundlesByYear, setBundlesByYear] = useState<Record<string, YearBundle>>({});
  const [loadingYears, setLoadingYears] = useState<Record<string, boolean>>({});
  const [errorYears, setErrorYears] = useState<Record<string, string>>({});

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    if (availableSchoolYears.length === 0) return;
    if (!availableSchoolYears.includes(yearA)) {
      setYearA(availableSchoolYears[0]);
    }
    if (!availableSchoolYears.includes(yearB)) {
      setYearB(availableSchoolYears.find((y) => y !== yearA) || availableSchoolYears[0]);
    }
  }, [availableSchoolYears, yearA, yearB]);

  useEffect(() => {
    setBundlesByYear({});
    setErrorYears({});
  }, [isAdmin, userEmail]);

  useEffect(() => {
    const needed = Array.from(new Set([yearA, yearB])).filter(
      (y) =>
        y &&
        availableSchoolYears.includes(y) &&
        !bundlesByYear[y] &&
        !loadingYears[y] &&
        !errorYears[y]
    );
    if (needed.length === 0) return;

    needed.forEach((y) => {
      setLoadingYears((prev) => ({ ...prev, [y]: true }));
      void fetchYearBundle(y, { isAdmin, userEmail })
        .then((bundle) => {
          setBundlesByYear((prev) => ({ ...prev, [y]: bundle }));
          setErrorYears((prev) => {
            if (!prev[y]) return prev;
            const next = { ...prev };
            delete next[y];
            return next;
          });
        })
        .catch((err) => {
          setErrorYears((prev) => ({
            ...prev,
            [y]:
              err instanceof Error
                ? err.message
                : `Unable to load ${formatSchoolYearLabel(y)} pacing data.`,
          }));
        })
        .finally(() => {
          setLoadingYears((prev) => ({ ...prev, [y]: false }));
        });
    });
  }, [
    yearA,
    yearB,
    availableSchoolYears,
    bundlesByYear,
    loadingYears,
    errorYears,
    isAdmin,
    userEmail,
  ]);

  const handleRefreshBundles = () => {
    setBundlesByYear({});
    setErrorYears({});
  };

  const bundleA = bundlesByYear[yearA];
  const bundleB = bundlesByYear[yearB];

  // Auto-pick valid calendars when bundles load
  useEffect(() => {
    if (!bundleA || bundleA.calendars.length === 0) return;
    if (!bundleA.calendars.some((c) => c.id === calIdA)) {
      setCalIdA(bundleA.calendars[0].id);
    }
  }, [bundleA, calIdA]);

  useEffect(() => {
    if (!bundleB || bundleB.calendars.length === 0) return;
    if (bundleB.calendars.some((c) => c.id === calIdB)) return;
    const selectedCalA = bundleA?.calendars.find((c) => c.id === calIdA);
    if (selectedCalA) {
      const key = getCourseKey(selectedCalA);
      const matching = bundleB.calendars.find((c) => getCourseKey(c) === key);
      if (matching) {
        setCalIdB(matching.id);
        return;
      }
    }
    setCalIdB(bundleB.calendars[0].id);
  }, [bundleB, bundleA, calIdA, calIdB]);

  const calendarA = bundleA?.calendars.find((c) => c.id === calIdA);
  const calendarB = bundleB?.calendars.find((c) => c.id === calIdB);

  const calTeachersA = useMemo(
    () =>
      calendarA && bundleA
        ? (bundleA.courseTeachers || [])
            .filter((t) => t.calendarId === calendarA.id)
            .sort((a, b) => a.order - b.order || a.displayName.localeCompare(b.displayName))
        : [],
    [calendarA, bundleA]
  );
  const usesSubA = Boolean(
    calendarA && isCourseUsingTeacherSubCalendars(calendarA, calTeachersA) && calTeachersA.length > 0
  );
  const effectiveTeacherScopeA =
    !usesSubA
      ? ''
      : teacherScopeA === '__shared__' || calTeachersA.some((t) => t.id === teacherScopeA)
      ? teacherScopeA
      : '';

  const calTeachersB = useMemo(
    () =>
      calendarB && bundleB
        ? (bundleB.courseTeachers || [])
            .filter((t) => t.calendarId === calendarB.id)
            .sort((a, b) => a.order - b.order || a.displayName.localeCompare(b.displayName))
        : [],
    [calendarB, bundleB]
  );
  const usesSubB = Boolean(
    calendarB && isCourseUsingTeacherSubCalendars(calendarB, calTeachersB) && calTeachersB.length > 0
  );
  const effectiveTeacherScopeB =
    !usesSubB
      ? ''
      : teacherScopeB === '__shared__' || calTeachersB.some((t) => t.id === teacherScopeB)
      ? teacherScopeB
      : '';

  const metricsA = useMemo(
    () => computeCalendarMetrics(calendarA, bundleA, scopeWindow, effectiveTeacherScopeA),
    [calendarA, bundleA, scopeWindow, effectiveTeacherScopeA]
  );
  const metricsB = useMemo(
    () => computeCalendarMetrics(calendarB, bundleB, scopeWindow, effectiveTeacherScopeB),
    [calendarB, bundleB, scopeWindow, effectiveTeacherScopeB]
  );

  const combinedStandardRows = useMemo(() => {
    if (!metricsA && !metricsB) return [];
    const allCodes = new Set<string>([
      ...(metricsA ? Array.from(metricsA.stdStatsByCode.keys()) : []),
      ...(metricsB ? Array.from(metricsB.stdStatsByCode.keys()) : []),
    ]);
    return Array.from(allCodes)
      .sort()
      .map((codeKey) => {
        const a = metricsA?.stdStatsByCode.get(codeKey);
        const b = metricsB?.stdStatsByCode.get(codeKey);
        return {
          codeKey,
          code: a?.code || b?.code || codeKey,
          type: a?.type || b?.type || 'unassigned',
          domain: a?.domain || b?.domain || '',
          a,
          b,
        };
      });
  }, [metricsA, metricsB]);

  const domainGroups = useMemo(() => {
    const map = new Map<
      string,
      {
        domainKey: string;
        domainLabel: string;
        rows: typeof combinedStandardRows;
      }
    >();

    for (const row of combinedStandardRows) {
      const label = row.domain.trim() || 'General';
      const domainKey = label.toLowerCase();
      let grp = map.get(domainKey);
      if (!grp) {
        grp = { domainKey, domainLabel: label, rows: [] };
        map.set(domainKey, grp);
      }
      grp.rows.push(row);
    }

    return Array.from(map.values()).sort((a, b) => {
      if (a.domainKey === 'general') return 1;
      if (b.domainKey === 'general') return -1;
      return a.domainLabel.localeCompare(b.domainLabel);
    });
  }, [combinedStandardRows]);

  const allDomainsExpanded =
    domainGroups.length > 0 && domainGroups.every((g) => expandedDomains.has(g.domainKey));

  const toggleDomainExpanded = (domainKey: string) => {
    setExpandedDomains((prev) => {
      const next = new Set(prev);
      if (next.has(domainKey)) {
        next.delete(domainKey);
      } else {
        next.add(domainKey);
      }
      return next;
    });
  };

  const toggleAllDomains = () => {
    if (allDomainsExpanded) {
      setExpandedDomains(new Set());
    } else {
      setExpandedDomains(new Set(domainGroups.map((g) => g.domainKey)));
    }
  };

  const isLoading = Boolean(loadingYears[yearA] || loadingYears[yearB]);

  return (
    <div className="space-y-5">
      {/* Mode Switcher */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="inline-flex items-center p-1 bg-slate-100 border border-slate-200 rounded-lg self-start">
          <button
            type="button"
            onClick={() => setMode('compare')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
              mode === 'compare'
                ? 'bg-white text-indigo-700 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ArrowLeftRight className="w-3.5 h-3.5" />
            Compare Years
          </button>
          <button
            type="button"
            onClick={() => setMode('heatmap')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
              mode === 'heatmap'
                ? 'bg-white text-amber-700 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Flame className="w-3.5 h-3.5" />
            Assessment Heat Map
          </button>
        </div>

        <span className="text-xs text-slate-500">
          {mode === 'heatmap'
            ? `Showing ${yearConfig.label} grade-level weekly assessment & lab density`
            : 'Compare standards coverage, instructional days, and assessments side-by-side'}
        </span>
      </div>

      {mode === 'heatmap' ? (
        <AssessmentHeatMap
          yearConfig={yearConfig}
          calendars={calendars}
          entries={entries}
          courseTeachers={courseTeachers}
          teacherEntries={teacherEntries}
          onJumpToCalendarDate={onJumpToCalendarDate}
        />
      ) : (
        <>
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-slate-900 flex items-center gap-2">
              <ArrowLeftRight className="w-5 h-5 text-indigo-600" />
              Compare School Year Calendars
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Compare standards covered by Quarter & Semester, instructional pacing days, and
              assessments (`CFA`, `CA`, `PM`, `BM`, etc.) across two school years or courses.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleRefreshBundles}
              disabled={isLoading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            {availableSchoolYears.length < 2 && (
              <button
                type="button"
                onClick={onOpenNewYearSettings}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Create Another School Year
              </button>
            )}
          </div>
        </div>

        {/* Selectors */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-3 border-t border-slate-100">
          {/* Calendar A */}
          <div className="p-4 rounded-xl border border-indigo-200 bg-indigo-50/35 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-indigo-950 uppercase tracking-wide">
                Calendar A (Baseline)
              </span>
              <CourseComboBadge calendar={calendarA} compact />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <select
                aria-label="Calendar A School Year"
                value={yearA}
                onChange={(e) => setYearA(e.target.value)}
                className="px-3 py-2 text-xs font-semibold bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
              >
                {availableSchoolYears.map((y) => (
                  <option key={y} value={y}>
                    {formatSchoolYearLabel(y)}
                  </option>
                ))}
              </select>
              <select
                aria-label="Calendar A Course"
                value={calIdA}
                onChange={(e) => {
                  setCalIdA(e.target.value);
                  setTeacherScopeA('');
                }}
                className="px-3 py-2 text-xs font-semibold bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
              >
                {(bundleA?.calendars || []).map((c) => {
                  const comboLabel = formatComboLabel(c);
                  return (
                    <option key={c.id} value={c.id}>
                      {comboLabel ? `${c.name} (${comboLabel})` : c.name}
                    </option>
                  );
                })}
              </select>
            </div>
            {usesSubA && (
              <select
                aria-label="Calendar A Teacher Scope"
                value={effectiveTeacherScopeA}
                onChange={(e) => setTeacherScopeA(e.target.value)}
                className="w-full px-3 py-1.5 text-xs font-medium bg-white border border-indigo-200 rounded-lg focus:outline-none focus:border-indigo-600"
              >
                <option value="">{isAdmin ? 'All Teachers (Combined Roll-Up)' : 'Combined (Shared + Mine)'}</option>
                {calTeachersA.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.displayName} ({t.shortLabel})
                  </option>
                ))}
                <option value="__shared__">Shared Events Only</option>
              </select>
            )}
          </div>

          {/* Calendar B */}
          <div className="p-4 rounded-xl border border-emerald-200 bg-emerald-50/35 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-emerald-950 uppercase tracking-wide">
                Calendar B (Comparison)
              </span>
              <CourseComboBadge calendar={calendarB} compact />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <select
                aria-label="Calendar B School Year"
                value={yearB}
                onChange={(e) => setYearB(e.target.value)}
                className="px-3 py-2 text-xs font-semibold bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-600"
              >
                {availableSchoolYears.map((y) => (
                  <option key={y} value={y}>
                    {formatSchoolYearLabel(y)}
                  </option>
                ))}
              </select>
              <select
                aria-label="Calendar B Course"
                value={calIdB}
                onChange={(e) => {
                  setCalIdB(e.target.value);
                  setTeacherScopeB('');
                }}
                className="px-3 py-2 text-xs font-semibold bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-600"
              >
                {(bundleB?.calendars || []).map((c) => {
                  const comboLabel = formatComboLabel(c);
                  return (
                    <option key={c.id} value={c.id}>
                      {comboLabel ? `${c.name} (${comboLabel})` : c.name}
                    </option>
                  );
                })}
              </select>
            </div>
            {usesSubB && (
              <select
                aria-label="Calendar B Teacher Scope"
                value={effectiveTeacherScopeB}
                onChange={(e) => setTeacherScopeB(e.target.value)}
                className="w-full px-3 py-1.5 text-xs font-medium bg-white border border-emerald-200 rounded-lg focus:outline-none focus:border-emerald-600"
              >
                <option value="">{isAdmin ? 'All Teachers (Combined Roll-Up)' : 'Combined (Shared + Mine)'}</option>
                {calTeachersB.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.displayName} ({t.shortLabel})
                  </option>
                ))}
                <option value="__shared__">Shared Events Only</option>
              </select>
            )}
          </div>
        </div>

        {(errorYears[yearA] || errorYears[yearB]) && (
          <div className="p-3 rounded-lg bg-red-50 border border-red-200 flex flex-wrap items-center justify-between gap-2 text-xs text-red-800">
            <span className="font-medium">
              {errorYears[yearA] || errorYears[yearB]}
            </span>
            <button
              type="button"
              onClick={handleRefreshBundles}
              className="px-2.5 py-1 font-semibold bg-white border border-red-300 text-red-700 rounded-md hover:bg-red-100 cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}
      </div>

      {isLoading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 flex items-center justify-center gap-2 text-sm text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin" />
          Loading school year data...
        </div>
      ) : !calendarA || !calendarB ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-xs text-slate-500">
          Select two school years with at least one course calendar each to view the side-by-side comparison.
        </div>
      ) : (
        metricsA &&
        metricsB && (
          <>
            {/* Quarter & Semester Standards Covered Comparison */}
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70">
                <h2 className="text-sm font-bold text-slate-900">
                  Standards Covered by Quarter & Semester
                </h2>
                <p className="text-xs text-slate-500">
                  Number of unique active standards taught in each grading period (Essential counts
                  shown in parentheses).
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs min-w-[780px]">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold text-slate-600">
                      <th className="px-4 py-2.5">Calendar</th>
                      <th className="px-3 py-2.5 text-center">Q1</th>
                      <th className="px-3 py-2.5 text-center">Q2</th>
                      <th className="px-3 py-2.5 text-center bg-indigo-50/50">Semester 1</th>
                      <th className="px-3 py-2.5 text-center">Q3</th>
                      <th className="px-3 py-2.5 text-center">Q4</th>
                      <th className="px-3 py-2.5 text-center bg-emerald-50/50">Semester 2</th>
                      <th className="px-3 py-2.5 text-center">Full Year</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {[
                      {
                        id: 'A',
                        label: `${calendarA.name} (${formatSchoolYearLabel(yearA)})`,
                        m: metricsA,
                        badgeClass: 'text-indigo-700',
                      },
                      {
                        id: 'B',
                        label: `${calendarB.name} (${formatSchoolYearLabel(yearB)})`,
                        m: metricsB,
                        badgeClass: 'text-emerald-700',
                      },
                    ].map((row) => (
                      <tr key={row.id}>
                        <td className={`px-4 py-3 font-semibold ${row.badgeClass}`}>
                          {row.label}
                        </td>
                        {(['Q1', 'Q2', 'S1', 'Q3', 'Q4', 'S2', 'YEAR'] as const).map((period) => (
                          <td
                            key={period}
                            className={`px-3 py-3 text-center ${
                              period === 'S1'
                                ? 'bg-indigo-50/30 font-semibold'
                                : period === 'S2'
                                ? 'bg-emerald-50/30 font-semibold'
                                : ''
                            }`}
                          >
                            <span className="font-bold text-slate-900">
                              {row.m.qCovered[period].size}
                            </span>{' '}
                            <span className="text-[11px] text-slate-500">
                              ({row.m.qEssentialCovered[period].size} ess.)
                            </span>
                          </td>
                        ))}
                      </tr>
                    ))}
                    <tr className="bg-slate-50/70 font-semibold">
                      <td className="px-4 py-2.5 text-slate-600">Difference (B − A)</td>
                      {(['Q1', 'Q2', 'S1', 'Q3', 'Q4', 'S2', 'YEAR'] as const).map((period) => {
                        const diff =
                          metricsB.qCovered[period].size - metricsA.qCovered[period].size;
                        return (
                          <td
                            key={period}
                            className={`px-3 py-2.5 text-center ${
                              diff > 0
                                ? 'text-emerald-700'
                                : diff < 0
                                ? 'text-amber-700'
                                : 'text-slate-500'
                            }`}
                          >
                            {diff > 0 ? `+${diff}` : diff}
                          </td>
                        );
                      })}
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            {/* Assessment & Day Type Comparison */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    Assessments & Day Types Comparison
                  </h2>
                  <p className="text-xs text-slate-500">
                    Compare CFA, CA, PM, BM, Lab, Flex Days, Activity, Reteach, and Review totals.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  {(['YEAR', 'S1', 'S2', 'Q1', 'Q2', 'Q3', 'Q4'] as const).map((w) => (
                    <button
                      key={w}
                      type="button"
                      onClick={() => setScopeWindow(w)}
                      className={`px-2.5 py-1 text-xs font-semibold rounded-md border cursor-pointer ${
                        scopeWindow === w
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {w === 'YEAR' ? 'Full Year' : w}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-3">
                {DAY_TAG_GROUPS.map((g) => {
                  const aVal = metricsA.tagCounts[g.key] || 0;
                  const bVal = metricsB.tagCounts[g.key] || 0;
                  const diff = bVal - aVal;
                  return (
                    <div
                      key={g.key}
                      className="border border-slate-200 rounded-lg p-3 space-y-1.5 bg-slate-50/40"
                    >
                      <div className="text-xs font-bold text-slate-800">{g.label}</div>
                      <div className="flex items-baseline justify-between text-xs tabular-nums">
                        <span className="text-indigo-700 font-semibold">A: {aVal}</span>
                        <span className="text-emerald-700 font-semibold">B: {bVal}</span>
                      </div>
                      <div
                        className={`text-[11px] font-medium tabular-nums ${
                          diff > 0
                            ? 'text-emerald-700'
                            : diff < 0
                            ? 'text-amber-700'
                            : 'text-slate-400'
                        }`}
                      >
                        {diff === 0 ? 'No change' : diff > 0 ? `+${diff} in B` : `${diff} in B`}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Domain & Standard-by-Standard Diff Table */}
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    Domain &amp; Standard-by-Standard Pacing Comparison
                  </h2>
                  <p className="text-xs text-slate-500">
                    Grouped by domain overall — click any domain or expand all to compare individual substandards.
                  </p>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span className="text-xs font-semibold text-slate-600 tabular-nums">
                    {domainGroups.length} {domainGroups.length === 1 ? 'domain' : 'domains'} ·{' '}
                    {combinedStandardRows.length}{' '}
                    {combinedStandardRows.length === 1 ? 'standard' : 'standards'}
                  </span>
                  {domainGroups.length > 0 && (
                    <button
                      type="button"
                      onClick={toggleAllDomains}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 transition-colors cursor-pointer"
                    >
                      {allDomainsExpanded ? (
                        <>
                          <ChevronsDownUp className="w-3.5 h-3.5" />
                          Collapse to Domains
                        </>
                      ) : (
                        <>
                          <ChevronsUpDown className="w-3.5 h-3.5" />
                          Expand All Substandards
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs min-w-[760px]">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold text-slate-600">
                      <th className="px-4 py-2.5">Domain / Standard</th>
                      <th className="px-3 py-2.5 text-indigo-900">
                        Calendar A ({formatSchoolYearLabel(yearA)})
                      </th>
                      <th className="px-3 py-2.5 text-emerald-900">
                        Calendar B ({formatSchoolYearLabel(yearB)})
                      </th>
                      <th className="px-3 py-2.5 text-center">Day Delta</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {domainGroups.map((group) => {
                      const isExpanded = expandedDomains.has(group.domainKey);
                      const domA = metricsA.domainStatsByKey.get(group.domainKey);
                      const domB = metricsB.domainStatsByKey.get(group.domainKey);
                      const domDaysA = domA?.uniqueDates.size || 0;
                      const domDaysB = domB?.uniqueDates.size || 0;
                      const domDelta = domDaysB - domDaysA;

                      const fmtDomainQuarters = (qDates: Record<QuarterId, Set<string>> | undefined) => {
                        if (!qDates) return '—';
                        const parts = (['Q1', 'Q2', 'Q3', 'Q4'] as QuarterId[])
                          .filter((q) => qDates[q].size > 0)
                          .map((q) => `${q}:${qDates[q].size}d`);
                        return parts.length > 0 ? parts.join(' · ') : '0d scheduled';
                      };

                      const fmtQuarters = (qDays: Record<QuarterId, number> | undefined) => {
                        if (!qDays) return '—';
                        const parts = (['Q1', 'Q2', 'Q3', 'Q4'] as QuarterId[])
                          .filter((q) => qDays[q] > 0)
                          .map((q) => `${q}:${qDays[q]}d`);
                        return parts.length > 0 ? parts.join(' · ') : '0d scheduled';
                      };

                      return (
                        <Fragment key={group.domainKey}>
                          <tr className="bg-slate-50/80 hover:bg-slate-100/80 transition-colors">
                            <td className="px-4 py-3">
                              <button
                                type="button"
                                onClick={() => toggleDomainExpanded(group.domainKey)}
                                aria-expanded={isExpanded}
                                className="flex items-center gap-2 text-left group cursor-pointer"
                              >
                                <span className="w-5 h-5 rounded border border-slate-300 bg-white flex items-center justify-center text-slate-600 group-hover:border-indigo-400 group-hover:text-indigo-700 shrink-0">
                                  {isExpanded ? (
                                    <ChevronDown className="w-3.5 h-3.5" />
                                  ) : (
                                    <ChevronRight className="w-3.5 h-3.5" />
                                  )}
                                </span>
                                <div>
                                  <div className="font-bold text-slate-900 group-hover:text-indigo-700">
                                    {group.domainLabel}
                                  </div>
                                  <div className="text-[11px] text-slate-500">
                                    {group.rows.length}{' '}
                                    {group.rows.length === 1 ? 'substandard' : 'substandards'} ·{' '}
                                    {isExpanded ? 'Click to collapse' : 'Click to view substandards'}
                                  </div>
                                </div>
                              </button>
                            </td>

                            <td className="px-3 py-3 tabular-nums">
                              {domA ? (
                                <div className="space-y-1">
                                  <div className="font-bold text-slate-900">
                                    {domDaysA}d{' '}
                                    <span className="font-medium text-indigo-700">
                                      ({domA.coveredStandards}/{domA.totalStandards} stds)
                                    </span>{' '}
                                    <span className="font-normal text-slate-500">
                                      ({fmtDomainQuarters(domA.qDates)})
                                    </span>
                                  </div>
                                  {domA.tags.length > 0 && (
                                    <div className="flex flex-wrap gap-1">
                                      {domA.tags.slice(0, 4).map((t) => (
                                        <DayTagBadge key={t} tag={t} />
                                      ))}
                                    </div>
                                  )}
                                </div>
                              ) : (
                                <span className="text-slate-400">Not in A</span>
                              )}
                            </td>

                            <td className="px-3 py-3 tabular-nums">
                              {domB ? (
                                <div className="space-y-1">
                                  <div className="font-bold text-slate-900">
                                    {domDaysB}d{' '}
                                    <span className="font-medium text-emerald-700">
                                      ({domB.coveredStandards}/{domB.totalStandards} stds)
                                    </span>{' '}
                                    <span className="font-normal text-slate-500">
                                      ({fmtDomainQuarters(domB.qDates)})
                                    </span>
                                  </div>
                                  {domB.tags.length > 0 && (
                                    <div className="flex flex-wrap gap-1">
                                      {domB.tags.slice(0, 4).map((t) => (
                                        <DayTagBadge key={t} tag={t} />
                                      ))}
                                    </div>
                                  )}
                                </div>
                              ) : (
                                <span className="text-slate-400">Not in B</span>
                              )}
                            </td>

                            <td className="px-3 py-3 text-center font-bold tabular-nums">
                              <span
                                className={
                                  domDelta > 0
                                    ? 'text-emerald-700'
                                    : domDelta < 0
                                    ? 'text-amber-700'
                                    : 'text-slate-500'
                                }
                              >
                                {domDelta > 0 ? `+${domDelta}d` : domDelta < 0 ? `${domDelta}d` : '0'}
                              </span>
                            </td>
                          </tr>

                          {isExpanded &&
                            group.rows.map((row) => {
                              const aDays = row.a?.totalDays || 0;
                              const bDays = row.b?.totalDays || 0;
                              const delta = bDays - aDays;

                              return (
                                <tr
                                  key={`${group.domainKey}__${row.codeKey}`}
                                  className="bg-white hover:bg-slate-50/70"
                                >
                                  <td className="pl-11 pr-4 py-2.5">
                                    <div className="flex items-center gap-2">
                                      <StandardCodePill code={row.code} type={row.type} />
                                      <span className="text-[11px] text-slate-500 capitalize">
                                        {row.type}
                                      </span>
                                    </div>
                                  </td>
                                  <td className="px-3 py-2.5 tabular-nums">
                                    {row.a ? (
                                      <div className="space-y-1">
                                        <div className="font-semibold text-slate-900">
                                          {aDays}d{' '}
                                          {row.a.plannedDays !== null && (
                                            <span className="text-[11px] font-medium text-indigo-700 mr-1">
                                              (Plan: {row.a.plannedDays}d)
                                            </span>
                                          )}
                                          <span className="font-normal text-slate-500">
                                            ({fmtQuarters(row.a.qDays)})
                                          </span>
                                        </div>
                                        {row.a.tags.length > 0 && (
                                          <div className="flex flex-wrap gap-1">
                                            {row.a.tags.slice(0, 3).map((t) => (
                                              <DayTagBadge key={t} tag={t} />
                                            ))}
                                          </div>
                                        )}
                                      </div>
                                    ) : (
                                      <span className="text-slate-400">Not in A</span>
                                    )}
                                  </td>
                                  <td className="px-3 py-2.5 tabular-nums">
                                    {row.b ? (
                                      <div className="space-y-1">
                                        <div className="font-semibold text-slate-900">
                                          {bDays}d{' '}
                                          {row.b.plannedDays !== null && (
                                            <span className="text-[11px] font-medium text-emerald-700 mr-1">
                                              (Plan: {row.b.plannedDays}d)
                                            </span>
                                          )}
                                          <span className="font-normal text-slate-500">
                                            ({fmtQuarters(row.b.qDays)})
                                          </span>
                                        </div>
                                        {row.b.tags.length > 0 && (
                                          <div className="flex flex-wrap gap-1">
                                            {row.b.tags.slice(0, 3).map((t) => (
                                              <DayTagBadge key={t} tag={t} />
                                            ))}
                                          </div>
                                        )}
                                      </div>
                                    ) : (
                                      <span className="text-slate-400">Not in B</span>
                                    )}
                                  </td>
                                  <td className="px-3 py-2.5 text-center font-semibold tabular-nums">
                                    <span
                                      className={
                                        delta > 0
                                          ? 'text-emerald-700'
                                          : delta < 0
                                          ? 'text-amber-700'
                                          : 'text-slate-400'
                                      }
                                    >
                                      {delta > 0 ? `+${delta}d` : delta < 0 ? `${delta}d` : '0'}
                                    </span>
                                  </td>
                                </tr>
                              );
                            })}
                        </Fragment>
                      );
                    })}

                    {domainGroups.length === 0 && (
                      <tr>
                        <td colSpan={4} className="px-6 py-8 text-center text-xs text-slate-500">
                          No active standards found on either selected calendar yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )
      )}
        </>
      )}
    </div>
  );
}

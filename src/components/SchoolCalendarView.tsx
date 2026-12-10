import type { User } from 'firebase/auth';
import {
  CalendarDays,
  CalendarRange,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Link2,
  Loader2,
  MapPin,
  Plus,
  Printer,
  Table2,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  fetchSchoolCalendarYearData,
  type SchoolEventInput,
} from '../services/pacingService';
import type {
  NonStudentDay,
  SchoolEventDoc,
  SchoolYearConfigDoc,
  SyncState,
} from '../types/pacing';
import {
  buildDefaultSchoolYearConfig,
  buildMonthGrid,
  buildSchoolEventsByDateMap,
  buildSchoolYearMonths,
  buildWeekCells,
  formatSchoolYearLabel,
  formatShortDate,
  getDefaultWeekStartForMonth,
  getMatchingPriorYearMonthKey,
  getMondayOfWeek,
  getNonStudentCellStyle,
  getPreviousSchoolYear,
  getPrimarySchoolEventTheme,
  getQuarterForDate,
  getSchoolEventTagTheme,
  getTodayIso,
  resolveSchoolCalendarTags,
  shiftWeekDate,
} from '../utils/calendarUtils';
import {
  exportSchoolCalendarToGoogleSheets,
  exportSchoolCalendarToXlsx,
} from '../utils/exportUtils';
import {
  DayHoverPopover,
  useDayHoverPreview,
  type DayHoverItem,
} from './DayHoverPopover';
import { SchoolEventDrawer } from './SchoolEventDrawer';

interface SchoolCalendarViewProps {
  user: User;
  canEdit: boolean;
  yearConfig: SchoolYearConfigDoc;
  availableSchoolYears: string[];
  schoolEvents: SchoolEventDoc[];
  monthKey: string;
  onChangeMonth: (monthKey: string) => void;
  showWeekends: boolean;
  onToggleWeekends: () => void;
  syncState: SyncState;
  requestedJumpTarget?: { dateStr: string; eventId?: string } | null;
  onConsumeJumpTarget?: () => void;
  onCreateEvent: (input: Omit<SchoolEventInput, 'schoolYear'>) => Promise<string>;
  onUpdateEvent: (
    eventId: string,
    input: Omit<SchoolEventInput, 'schoolYear'>
  ) => Promise<void>;
  onDeleteEvent: (eventId: string) => Promise<void>;
  onUpdateTags: (nextTags: string[]) => Promise<void>;
}

interface CachedPriorYearData {
  loading: boolean;
  error: string | null;
  existsInDb: boolean;
  yearConfig: SchoolYearConfigDoc;
  schoolEvents: SchoolEventDoc[];
}

export function SchoolCalendarView({
  user,
  canEdit,
  yearConfig,
  availableSchoolYears,
  schoolEvents,
  monthKey,
  onChangeMonth,
  showWeekends,
  onToggleWeekends,
  syncState,
  requestedJumpTarget = null,
  onConsumeJumpTarget,
  onCreateEvent,
  onUpdateEvent,
  onDeleteEvent,
  onUpdateTags,
}: SchoolCalendarViewProps) {
  const todayIso = getTodayIso();
  const [viewMode, setViewMode] = useState<'month' | 'week'>('month');
  const [weekAnchorDate, setWeekAnchorDate] = useState<string>(() =>
    getDefaultWeekStartForMonth(monthKey, todayIso)
  );
  const [tagFilter, setTagFilter] = useState<string>('all');

  // Compare Prior Year split view state
  const [comparePriorOpen, setComparePriorOpen] = useState(false);
  const priorYearOptions = useMemo(() => {
    const earlier = availableSchoolYears
      .filter((y) => y < yearConfig.schoolYear)
      .sort()
      .reverse();
    const immediatePrev = getPreviousSchoolYear(yearConfig.schoolYear);
    if (immediatePrev && !earlier.includes(immediatePrev)) {
      return [immediatePrev, ...earlier];
    }
    return earlier;
  }, [availableSchoolYears, yearConfig.schoolYear]);

  const [selectedPriorYear, setSelectedPriorYear] = useState<string>(
    () => priorYearOptions[0] || getPreviousSchoolYear(yearConfig.schoolYear) || ''
  );
  const [priorYearCache, setPriorYearCache] = useState<Record<string, CachedPriorYearData>>({});

  // Drawer state
  const [drawerState, setDrawerState] = useState<{
    open: boolean;
    dateStr: string | null;
    eventId?: string | null;
    createNew?: boolean;
    copySourceEvent?: SchoolEventDoc | null;
  }>({ open: false, dateStr: null });

  // Export state
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportResult, setExportResult] = useState<{
    message: string;
    sheetUrl?: string;
  } | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const exportMenuRef = useRef<HTMLDivElement>(null);

  const {
    preview: hoverPreview,
    schedulePreview,
    clearPreview,
  } = useDayHoverPreview(drawerState.open);

  const availableTags = useMemo(
    () => resolveSchoolCalendarTags(yearConfig),
    [yearConfig]
  );

  // Sync week anchor when month changes
  useEffect(() => {
    const defaultWeek = getDefaultWeekStartForMonth(monthKey, todayIso);
    setWeekAnchorDate((prev) =>
      prev.slice(0, 7) === monthKey ? prev : defaultWeek
    );
  }, [monthKey, todayIso]);

  // Reset selectedPriorYear when active school year changes
  useEffect(() => {
    const defaultPrior =
      priorYearOptions[0] || getPreviousSchoolYear(yearConfig.schoolYear) || '';
    setSelectedPriorYear(defaultPrior);
    setComparePriorOpen(false);
  }, [yearConfig.schoolYear, priorYearOptions]);

  // Open requested jump target (e.g. from Global Search)
  useEffect(() => {
    if (!requestedJumpTarget) return;
    const { dateStr, eventId } = requestedJumpTarget;
    if (dateStr) {
      onChangeMonth(dateStr.slice(0, 7));
      setWeekAnchorDate(getMondayOfWeek(dateStr));
      setDrawerState({
        open: true,
        dateStr,
        eventId: eventId || null,
      });
    }
    onConsumeJumpTarget?.();
  }, [requestedJumpTarget, onChangeMonth, onConsumeJumpTarget]);

  // Outside click / Escape for export menu
  useEffect(() => {
    if (!exportMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExportMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [exportMenuOpen]);

  // Load prior year school events on demand when Compare Prior Year is enabled
  useEffect(() => {
    if (!comparePriorOpen || !selectedPriorYear) return;
    if (priorYearCache[selectedPriorYear] && !priorYearCache[selectedPriorYear].error) {
      return;
    }

    let cancelled = false;
    const fallbackConfig: SchoolYearConfigDoc = {
      ...buildDefaultSchoolYearConfig(selectedPriorYear),
      updatedBy: 'System',
      updatedByUid: 'system',
    };

    setPriorYearCache((prev) => ({
      ...prev,
      [selectedPriorYear]: {
        loading: true,
        error: null,
        existsInDb: false,
        yearConfig: fallbackConfig,
        schoolEvents: [],
      },
    }));

    void fetchSchoolCalendarYearData(selectedPriorYear)
      .then(({ yearConfig: loadedConfig, schoolEvents: loadedEvents }) => {
        if (cancelled) return;
        setPriorYearCache((prev) => ({
          ...prev,
          [selectedPriorYear]: {
            loading: false,
            error: null,
            existsInDb: Boolean(loadedConfig),
            yearConfig: loadedConfig || fallbackConfig,
            schoolEvents: loadedEvents,
          },
        }));
      })
      .catch((err) => {
        if (cancelled) return;
        setPriorYearCache((prev) => ({
          ...prev,
          [selectedPriorYear]: {
            loading: false,
            error: err instanceof Error ? err.message : 'Unable to load prior year calendar.',
            existsInDb: false,
            yearConfig: fallbackConfig,
            schoolEvents: [],
          },
        }));
      });

    return () => {
      cancelled = true;
    };
  }, [comparePriorOpen, selectedPriorYear, priorYearCache]);

  const months = useMemo(
    () => buildSchoolYearMonths(yearConfig.startMonth, yearConfig.endMonth),
    [yearConfig.startMonth, yearConfig.endMonth]
  );

  const currentMonth = useMemo(() => {
    return months.find((m) => m.key === monthKey) || months[0];
  }, [months, monthKey]);

  const monthIdx = months.findIndex((m) => m.key === currentMonth.key);
  const canPrev = monthIdx > 0;
  const canNext = monthIdx >= 0 && monthIdx < months.length - 1;

  const nonStudentMap = useMemo(() => {
    const map = new Map<string, NonStudentDay>();
    for (const ns of yearConfig.nonStudentDays) map.set(ns.date, ns);
    return map;
  }, [yearConfig.nonStudentDays]);

  const tagFilterOptions = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const t of availableTags) {
      const lower = t.toLowerCase();
      if (!seen.has(lower)) {
        seen.add(lower);
        list.push(t);
      }
    }
    for (const ev of schoolEvents) {
      for (const t of ev.tags || []) {
        const lower = t.toLowerCase();
        if (!seen.has(lower)) {
          seen.add(lower);
          list.push(t);
        }
      }
    }
    return list;
  }, [availableTags, schoolEvents]);

  const filteredEvents = useMemo(() => {
    if (tagFilter === 'all') return schoolEvents;
    const targetLower = tagFilter.toLowerCase();
    return schoolEvents.filter((ev) =>
      (ev.tags || []).some((t) => t.toLowerCase() === targetLower)
    );
  }, [schoolEvents, tagFilter]);

  const eventsByDate = useMemo(
    () => buildSchoolEventsByDateMap(filteredEvents),
    [filteredEvents]
  );

  const dayHeaders = showWeekends
    ? ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
    : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];

  const weeks = useMemo(
    () => buildMonthGrid(currentMonth.year, currentMonth.monthIndex, showWeekends),
    [currentMonth.year, currentMonth.monthIndex, showWeekends]
  );

  const weekCells = useMemo(
    () => buildWeekCells(weekAnchorDate, showWeekends),
    [weekAnchorDate, showWeekends]
  );

  const monthQuarters = useMemo(() => {
    const set = new Set<string>();
    for (const week of weeks) {
      for (const cell of week) {
        if (!cell.isCurrentMonth) continue;
        const q = getQuarterForDate(cell.dateStr, yearConfig.quarters);
        if (q) set.add(q);
      }
    }
    return Array.from(set).sort();
  }, [weeks, yearConfig.quarters]);

  const monthEventCount = useMemo(() => {
    return filteredEvents.filter((ev) =>
      (ev.dates || []).some((d) => d.startsWith(currentMonth.key))
    ).length;
  }, [filteredEvents, currentMonth.key]);

  // Prior year derived data
  const activePriorCache = selectedPriorYear ? priorYearCache[selectedPriorYear] : undefined;
  const priorMonthKey = useMemo(() => {
    if (!activePriorCache) return '';
    return getMatchingPriorYearMonthKey(
      currentMonth.key,
      yearConfig.schoolYear,
      activePriorCache.yearConfig
    );
  }, [activePriorCache, currentMonth.key, yearConfig.schoolYear]);

  const priorMonths = useMemo(() => {
    if (!activePriorCache) return [];
    return buildSchoolYearMonths(
      activePriorCache.yearConfig.startMonth,
      activePriorCache.yearConfig.endMonth
    );
  }, [activePriorCache]);

  const priorCurrentMonth = useMemo(() => {
    return priorMonths.find((m) => m.key === priorMonthKey) || priorMonths[0] || null;
  }, [priorMonths, priorMonthKey]);

  const priorWeeks = useMemo(() => {
    if (!priorCurrentMonth) return [];
    return buildMonthGrid(priorCurrentMonth.year, priorCurrentMonth.monthIndex, showWeekends);
  }, [priorCurrentMonth, showWeekends]);

  const priorNonStudentMap = useMemo(() => {
    const map = new Map<string, NonStudentDay>();
    for (const ns of activePriorCache?.yearConfig.nonStudentDays || []) {
      map.set(ns.date, ns);
    }
    return map;
  }, [activePriorCache]);

  const priorEventsFiltered = useMemo(() => {
    const list = activePriorCache?.schoolEvents || [];
    if (tagFilter === 'all') return list;
    const targetLower = tagFilter.toLowerCase();
    return list.filter((ev) =>
      (ev.tags || []).some((t) => t.toLowerCase() === targetLower)
    );
  }, [activePriorCache, tagFilter]);

  const priorEventsByDate = useMemo(
    () => buildSchoolEventsByDateMap(priorEventsFiltered),
    [priorEventsFiltered]
  );

  const buildDayHoverPayload = (
    dateStr: string,
    nonStudent: NonStudentDay | undefined,
    dayEvents: SchoolEventDoc[]
  ) => {
    const items: DayHoverItem[] = dayEvents.map((ev) => {
      const theme = getPrimarySchoolEventTheme(ev.tags);
      const locationPrefix = ev.location?.trim() ? `@ ${ev.location.trim()}` : '';
      const spanSuffix =
        ev.dates.length > 1
          ? `${formatShortDate(ev.startDate)}–${formatShortDate(ev.endDate)}`
          : '';
      const combinedNotes = [locationPrefix, spanSuffix, ev.notes?.trim()]
        .filter(Boolean)
        .join(' · ');

      return {
        key: ev.id,
        sourceLabel: ev.tags.length > 0 ? ev.tags.join(' · ') : 'School Event',
        dotClassName: theme.dotClass,
        topic: ev.title,
        notes: combinedNotes,
        linkCount: ev.links?.length ?? 0,
      };
    });

    return {
      dateStr,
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

  const handleExportXlsx = async (scope: 'month' | 'year') => {
    setExportMenuOpen(false);
    setExportBusy(true);
    setExportError(null);
    setExportResult(null);
    try {
      await exportSchoolCalendarToXlsx({
        yearConfig,
        schoolEvents: filteredEvents,
        showWeekends,
        scope,
        activeMonthKey: currentMonth.key,
      });
      setExportResult({
        message:
          scope === 'month'
            ? `Downloaded Excel file for ${currentMonth.label}.`
            : `Downloaded full ${yearConfig.label} School Calendar Excel workbook.`,
      });
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Unable to export Excel file.');
    } finally {
      setExportBusy(false);
    }
  };

  const handleExportSheets = async (scope: 'month' | 'year') => {
    setExportMenuOpen(false);
    setExportBusy(true);
    setExportError(null);
    setExportResult(null);
    try {
      const res = await exportSchoolCalendarToGoogleSheets(user, {
        yearConfig,
        schoolEvents: filteredEvents,
        showWeekends,
        scope,
        activeMonthKey: currentMonth.key,
      });
      setExportResult({
        message: `Created Google Sheet "${res.title}".`,
        sheetUrl: res.spreadsheetUrl,
      });
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : 'Unable to create Google Sheet.'
      );
    } finally {
      setExportBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Control Toolbar */}
      <div className="no-print bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <CalendarDays className="w-5 h-5 text-indigo-600 shrink-0" />
              <h1 className="text-lg font-bold text-slate-900">School Calendar</h1>
              <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 text-xs font-bold">
                {yearConfig.label}
              </span>
              <span className="text-xs text-slate-500 tabular-nums">
                {monthEventCount} {monthEventCount === 1 ? 'event' : 'events'} in{' '}
                {currentMonth.shortLabel}
              </span>
            </div>
            <p className="text-xs text-slate-500">
              Campus-wide assemblies, PBIS rallies, spirit days, testing windows, conferences, and district non-student days.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canEdit && (
              <button
                type="button"
                onClick={() => {
                  const defaultDate = todayIso.startsWith(currentMonth.key)
                    ? todayIso
                    : `${currentMonth.key}-01`;
                  setDrawerState({
                    open: true,
                    dateStr: defaultDate,
                    createNew: true,
                  });
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg shadow-2xs cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Event
              </button>
            )}

            {priorYearOptions.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setViewMode('month');
                  setComparePriorOpen((prev) => !prev);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                  comparePriorOpen
                    ? 'bg-indigo-600 text-white border-indigo-600 hover:bg-indigo-700'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-indigo-50 hover:text-indigo-800 hover:border-indigo-300'
                }`}
              >
                <Columns2 className="w-3.5 h-3.5" />
                {comparePriorOpen ? 'Exit Prior Year Compare' : 'Compare Prior Year'}
              </button>
            )}

            {/* Print */}
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Print
            </button>

            {/* Export Menu */}
            <div className="relative" ref={exportMenuRef}>
              <button
                type="button"
                disabled={exportBusy}
                onClick={() => setExportMenuOpen((prev) => !prev)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer disabled:opacity-50"
              >
                {exportBusy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>Export</span>
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
              </button>

              {exportMenuOpen && (
                <div className="absolute right-0 mt-1.5 w-60 bg-white border border-slate-200 rounded-xl shadow-lg z-40 p-1.5 space-y-1">
                  <button
                    type="button"
                    onClick={() => void handleExportXlsx('month')}
                    className="w-full text-left px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 rounded-lg flex items-center gap-2 cursor-pointer"
                  >
                    <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
                    Excel (.xlsx) — {currentMonth.shortLabel}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportXlsx('year')}
                    className="w-full text-left px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 rounded-lg flex items-center gap-2 cursor-pointer"
                  >
                    <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
                    Excel (.xlsx) — Full Year + Event List
                  </button>
                  <div className="border-t border-slate-100 my-1" />
                  <button
                    type="button"
                    onClick={() => void handleExportSheets('month')}
                    className="w-full text-left px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 rounded-lg flex items-center gap-2 cursor-pointer"
                  >
                    <Table2 className="w-4 h-4 text-indigo-700" />
                    Google Sheets — {currentMonth.shortLabel}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportSheets('year')}
                    className="w-full text-left px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 rounded-lg flex items-center gap-2 cursor-pointer"
                  >
                    <Table2 className="w-4 h-4 text-indigo-700" />
                    Google Sheets — Full Year
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Second Row: Month Switcher + Tag Filter + Weekends + Month/Week Toggle + Sync */}
        <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            {viewMode === 'month' ? (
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
            ) : (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    const nextWeek = shiftWeekDate(weekAnchorDate, -1);
                    setWeekAnchorDate(nextWeek);
                    const nextMonth = nextWeek.slice(0, 7);
                    if (months.some((m) => m.key === nextMonth) && nextMonth !== monthKey) {
                      onChangeMonth(nextMonth);
                    }
                  }}
                  aria-label="Previous week"
                  className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="px-2.5 py-1.5 text-xs font-semibold text-slate-900 bg-slate-50 border border-slate-200 rounded-lg tabular-nums">
                  Week of {formatShortDate(weekCells[0]?.dateStr || weekAnchorDate)}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const nextWeek = shiftWeekDate(weekAnchorDate, 1);
                    setWeekAnchorDate(nextWeek);
                    const nextMonth = nextWeek.slice(0, 7);
                    if (months.some((m) => m.key === nextMonth) && nextMonth !== monthKey) {
                      onChangeMonth(nextMonth);
                    }
                  }}
                  aria-label="Next week"
                  className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}

            {monthQuarters.length > 0 && viewMode === 'month' && (
              <span className="px-2 py-1 text-[11px] font-bold text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-md">
                {monthQuarters.join(' / ')}
              </span>
            )}

            <div className="flex items-center gap-1.5">
              <label
                htmlFor="school-tag-filter"
                className="text-xs font-semibold text-slate-600"
              >
                Filter Tag:
              </label>
              <select
                id="school-tag-filter"
                value={tagFilter}
                onChange={(e) => setTagFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-600 cursor-pointer"
              >
                <option value="all">All Event Tags</option>
                {tagFilterOptions.map((tag) => (
                  <option key={tag} value={tag}>
                    {tag}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {comparePriorOpen && priorYearOptions.length > 0 && (
              <div className="flex items-center gap-1.5">
                <label
                  htmlFor="school-prior-year-select"
                  className="text-xs font-semibold text-indigo-800"
                >
                  Compare To:
                </label>
                <select
                  id="school-prior-year-select"
                  value={selectedPriorYear}
                  onChange={(e) => setSelectedPriorYear(e.target.value)}
                  className="px-2.5 py-1 text-xs font-bold text-indigo-900 bg-indigo-50 border border-indigo-200 rounded-lg cursor-pointer"
                >
                  {priorYearOptions.map((yr) => (
                    <option key={yr} value={yr}>
                      {formatSchoolYearLabel(yr)}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer select-none whitespace-nowrap">
              <input
                type="checkbox"
                checked={showWeekends}
                onChange={onToggleWeekends}
                className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              Weekends
            </label>

            <div
              role="group"
              aria-label="School calendar view mode"
              className="inline-flex rounded-lg border border-slate-300 bg-slate-100 p-0.5 shrink-0"
            >
              <button
                type="button"
                onClick={() => setViewMode('month')}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  viewMode === 'month'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Month
              </button>
              <button
                type="button"
                onClick={() => {
                  setComparePriorOpen(false);
                  setViewMode('week');
                }}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  viewMode === 'week'
                    ? 'bg-white text-indigo-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Week
              </button>
            </div>

            <div className="w-16 flex justify-end">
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
          </div>
        </div>

        {(exportResult || exportError) && (
          <div
            className={`rounded-lg px-3 py-2 text-xs flex items-center justify-between gap-2 border ${
              exportError
                ? 'bg-red-50 border-red-200 text-red-700'
                : 'bg-emerald-50 border-emerald-200 text-emerald-800'
            }`}
          >
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-semibold">
                {exportError ? exportError : exportResult?.message}
              </span>
              {exportResult?.sheetUrl && (
                <a
                  href={exportResult.sheetUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-bold underline"
                >
                  Open Google Sheet
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setExportError(null);
                setExportResult(null);
              }}
              className="text-current opacity-70 hover:opacity-100 cursor-pointer font-semibold"
            >
              Dismiss
            </button>
          </div>
        )}
      </div>

      {/* Print Header */}
      <div className="hidden print:block mb-3">
        <h1 className="text-xl font-bold text-slate-900">
          School Calendar — {currentMonth.label} ({yearConfig.label})
        </h1>
      </div>

      {/* Main Content: Month Grid (with optional Prior Year split) OR Week Agenda View */}
      {viewMode === 'week' ? (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-200">
          {weekCells.map((cell) => {
            const nonStudent = nonStudentMap.get(cell.dateStr);
            const nsStyle = nonStudent ? getNonStudentCellStyle(nonStudent) : null;
            const dayEvents = eventsByDate.get(cell.dateStr) || [];
            const isToday = cell.dateStr === todayIso;
            const [y, m, d] = cell.dateStr.split('-').map(Number);
            const weekdayName =
              y && m && d
                ? new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'long' })
                : '';

            return (
              <div key={cell.dateStr} className="p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <span
                      className={`text-sm font-bold ${
                        isToday ? 'text-indigo-700' : 'text-slate-900'
                      }`}
                    >
                      {weekdayName} · {formatShortDate(cell.dateStr)}
                    </span>
                    {isToday && (
                      <span className="px-2 py-0.5 rounded bg-indigo-600 text-white text-[10px] font-bold">
                        Today
                      </span>
                    )}
                    {nsStyle && (
                      <span
                        className={`px-2 py-0.5 rounded text-xs font-semibold ${nsStyle.badge}`}
                      >
                        {nsStyle.short}: {nonStudent?.label}
                      </span>
                    )}
                  </div>

                  {canEdit && (
                    <button
                      type="button"
                      onClick={() =>
                        setDrawerState({
                          open: true,
                          dateStr: cell.dateStr,
                          createNew: true,
                        })
                      }
                      className="no-print inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Event
                    </button>
                  )}
                </div>

                {dayEvents.length === 0 ? (
                  <p className="text-xs text-slate-400 italic">No school events scheduled</p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {dayEvents.map((ev) => {
                      const theme = getPrimarySchoolEventTheme(ev.tags);
                      return (
                        <div
                          key={ev.id}
                          onClick={() =>
                            setDrawerState({
                              open: true,
                              dateStr: cell.dateStr,
                              eventId: ev.id,
                            })
                          }
                          className={`rounded-xl border p-3.5 space-y-2 cursor-pointer transition-colors ${theme.cardClasses}`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="space-y-1.5 min-w-0">
                              {ev.tags.length > 0 && (
                                <div className="flex flex-wrap gap-1">
                                  {ev.tags.map((tag) => {
                                    const tTheme = getSchoolEventTagTheme(tag);
                                    return (
                                      <span
                                        key={tag}
                                        className={`px-2 py-0.5 rounded text-[10px] font-bold leading-none ${tTheme.badgeClasses}`}
                                      >
                                        {tag}
                                      </span>
                                    );
                                  })}
                                </div>
                              )}
                              <h3 className="text-sm font-bold text-slate-900">{ev.title}</h3>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                            {ev.dates.length > 1 && (
                              <span className="inline-flex items-center gap-1 tabular-nums font-medium">
                                <CalendarRange className="w-3.5 h-3.5" />
                                {formatShortDate(ev.startDate)} –{' '}
                                {formatShortDate(ev.endDate)} ({ev.dates.length}d)
                              </span>
                            )}
                            {ev.location && (
                              <span className="inline-flex items-center gap-1 font-medium">
                                <MapPin className="w-3.5 h-3.5" />
                                {ev.location}
                              </span>
                            )}
                          </div>

                          {ev.notes && (
                            <p className="text-xs text-slate-700 whitespace-pre-wrap leading-relaxed">
                              {ev.notes}
                            </p>
                          )}

                          {ev.links && ev.links.length > 0 && (
                            <div
                              className="flex flex-wrap gap-1.5 pt-0.5"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {ev.links.map((lk, idx) => (
                                <a
                                  key={`${lk.url}-${idx}`}
                                  href={lk.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-slate-200 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-50"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                  {lk.label}
                                </a>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div
          className={
            comparePriorOpen
              ? 'grid grid-cols-1 xl:grid-cols-2 gap-4 items-start'
              : ''
          }
        >
          {/* Current Year Month Grid */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden print-calendar-grid">
            {comparePriorOpen && (
              <div className="px-4 py-2.5 border-b border-slate-200 bg-indigo-50/70 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CalendarDays className="w-4 h-4 text-indigo-700" />
                  <span className="text-xs font-bold text-slate-900">
                    {yearConfig.label} · {currentMonth.label} (Current)
                  </span>
                </div>
                <span className="text-[11px] font-semibold text-indigo-800 tabular-nums">
                  {monthEventCount} {monthEventCount === 1 ? 'event' : 'events'}
                </span>
              </div>
            )}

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

            <div className="divide-y divide-slate-200">
              {weeks.map((week, wIdx) => (
                <div
                  key={wIdx}
                  className={`grid ${
                    showWeekends ? 'grid-cols-7' : 'grid-cols-5'
                  } divide-x divide-slate-200`}
                >
                  {week.map((cell) => {
                    const nonStudent = nonStudentMap.get(cell.dateStr);
                    const nsStyle = nonStudent ? getNonStudentCellStyle(nonStudent) : null;
                    const dayEvents = eventsByDate.get(cell.dateStr) || [];
                    const isToday = cell.dateStr === todayIso;

                    const cellSurface = nsStyle
                      ? nsStyle.cell
                      : cell.isCurrentMonth
                      ? cell.isWeekend
                        ? 'bg-slate-50/60 hover:bg-slate-100/70'
                        : 'bg-white hover:bg-slate-50/80'
                      : 'bg-slate-50/90 text-slate-400 hover:bg-slate-100/70';

                    return (
                      <div
                        key={cell.dateStr}
                        onClick={() => {
                          clearPreview();
                          if (dayEvents.length === 0 && !canEdit) return;
                          setDrawerState({
                            open: true,
                            dateStr: cell.dateStr,
                            createNew: dayEvents.length === 0 && canEdit,
                          });
                        }}
                        onMouseEnter={(e) =>
                          schedulePreview(e.currentTarget, () =>
                            buildDayHoverPayload(cell.dateStr, nonStudent, dayEvents)
                          )
                        }
                        onMouseLeave={clearPreview}
                        className={`group relative min-h-[144px] p-2 flex flex-col gap-1.5 transition-colors ${
                          dayEvents.length > 0 || canEdit ? 'cursor-pointer' : ''
                        } ${cellSurface} ${!cell.isCurrentMonth ? 'opacity-80' : ''}`}
                      >
                        {nsStyle && (
                          <span
                            aria-hidden="true"
                            className={`absolute top-0 left-0 right-0 h-1 ${nsStyle.stripe}`}
                          />
                        )}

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
                                className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold leading-none whitespace-nowrap ${nsStyle.badge}`}
                              >
                                {nsStyle.short}
                              </span>
                            )}
                            {canEdit && (
                              <button
                                type="button"
                                title={`Add event on ${formatShortDate(cell.dateStr)}`}
                                aria-label={`Add event on ${formatShortDate(cell.dateStr)}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  clearPreview();
                                  setDrawerState({
                                    open: true,
                                    dateStr: cell.dateStr,
                                    createNew: true,
                                  });
                                }}
                                className="no-print opacity-0 group-hover:opacity-100 focus:opacity-100 inline-flex items-center justify-center w-5 h-5 rounded bg-white/90 border border-slate-200 text-slate-600 hover:text-indigo-700 hover:border-indigo-300 transition-opacity cursor-pointer"
                              >
                                <Plus className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </div>

                        {nonStudent && (
                          <p
                            data-hover-truncate="true"
                            className="text-[11px] font-semibold text-slate-700 leading-snug line-clamp-2"
                          >
                            {nonStudent.label}
                          </p>
                        )}

                        <div className="space-y-1">
                          {dayEvents.map((ev) => {
                            const theme = getPrimarySchoolEventTheme(ev.tags);
                            const isMulti = ev.dates.length > 1;
                            const dayIdx = isMulti ? ev.dates.indexOf(cell.dateStr) + 1 : 0;
                            return (
                              <button
                                key={ev.id}
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  clearPreview();
                                  setDrawerState({
                                    open: true,
                                    dateStr: cell.dateStr,
                                    eventId: ev.id,
                                  });
                                }}
                                className={`w-full text-left rounded-md border px-2 py-1 space-y-0.5 transition-colors cursor-pointer ${theme.cardClasses}`}
                              >
                                {ev.tags.length > 0 && (
                                  <div className="flex flex-wrap items-center gap-1">
                                    {ev.tags.slice(0, 2).map((tag) => {
                                      const tTheme = getSchoolEventTagTheme(tag);
                                      return (
                                        <span
                                          key={tag}
                                          className={`px-1.5 py-0.5 rounded text-[9px] font-bold leading-none ${tTheme.badgeClasses}`}
                                        >
                                          {tag}
                                        </span>
                                      );
                                    })}
                                    {ev.tags.length > 2 && (
                                      <span className="text-[9px] font-semibold text-slate-500">
                                        +{ev.tags.length - 2}
                                      </span>
                                    )}
                                  </div>
                                )}

                                <p
                                  data-hover-truncate="true"
                                  className="text-xs font-semibold text-slate-900 leading-snug line-clamp-2"
                                >
                                  {ev.title}
                                </p>

                                {(ev.location || isMulti || (ev.links?.length || 0) > 0) && (
                                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-slate-600">
                                    {ev.location && (
                                      <span className="inline-flex items-center gap-0.5 truncate max-w-full">
                                        <MapPin className="w-2.5 h-2.5 shrink-0" />
                                        <span className="truncate">{ev.location}</span>
                                      </span>
                                    )}
                                    {isMulti && (
                                      <span className="font-medium text-slate-500 tabular-nums">
                                        Day {dayIdx}/{ev.dates.length}
                                      </span>
                                    )}
                                    {ev.links && ev.links.length > 0 && (
                                      <span className="inline-flex items-center gap-0.5 text-indigo-700 font-medium">
                                        <Link2 className="w-2.5 h-2.5" />
                                        {ev.links.length}
                                      </span>
                                    )}
                                  </div>
                                )}
                              </button>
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

          {/* Synchronized Prior Year Comparison Grid */}
          {comparePriorOpen && selectedPriorYear && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden print-calendar-grid">
              <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-100/90 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <CalendarDays className="w-4 h-4 text-slate-700 shrink-0" />
                  <span className="text-xs font-bold text-slate-900 truncate">
                    {formatSchoolYearLabel(selectedPriorYear)} ·{' '}
                    {priorCurrentMonth?.label || currentMonth.label} (Prior Year)
                  </span>
                </div>
                {canEdit && (
                  <span className="text-[11px] font-medium text-slate-600 hidden sm:inline">
                    Click any event to copy to {yearConfig.label}
                  </span>
                )}
              </div>

              {activePriorCache?.loading ? (
                <div className="py-16 flex items-center justify-center gap-2 text-xs text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
                  Loading {formatSchoolYearLabel(selectedPriorYear)} School Calendar...
                </div>
              ) : activePriorCache?.error ? (
                <div className="p-6 text-xs text-red-700 font-medium">
                  {activePriorCache.error}
                </div>
              ) : activePriorCache && !activePriorCache.existsInDb ? (
                <div className="p-8 text-center space-y-1.5">
                  <p className="text-sm font-semibold text-slate-800">
                    No saved calendar found for {formatSchoolYearLabel(selectedPriorYear)}
                  </p>
                  <p className="text-xs text-slate-500 max-w-md mx-auto">
                    Each school year’s School Calendar events are preserved automatically once created in Settings, so future school years can compare side-by-side against this year’s history.
                  </p>
                </div>
              ) : (
                <>
                  <div
                    className={`grid border-b border-slate-200 bg-slate-50 ${
                      showWeekends ? 'grid-cols-7' : 'grid-cols-5'
                    }`}
                  >
                    {dayHeaders.map((day) => (
                      <div
                        key={`prior-${day}`}
                        className="px-3 py-2 text-xs font-semibold text-slate-600 border-r last:border-r-0 border-slate-200"
                      >
                        {day}
                      </div>
                    ))}
                  </div>

                  <div className="divide-y divide-slate-200">
                    {priorWeeks.map((week, wIdx) => (
                      <div
                        key={`prior-w-${wIdx}`}
                        className={`grid ${
                          showWeekends ? 'grid-cols-7' : 'grid-cols-5'
                        } divide-x divide-slate-200`}
                      >
                        {week.map((cell) => {
                          const nonStudent = priorNonStudentMap.get(cell.dateStr);
                          const nsStyle = nonStudent
                            ? getNonStudentCellStyle(nonStudent)
                            : null;
                          const dayEvents = priorEventsByDate.get(cell.dateStr) || [];

                          const cellSurface = nsStyle
                            ? nsStyle.cell
                            : cell.isCurrentMonth
                            ? cell.isWeekend
                              ? 'bg-slate-50/60'
                              : 'bg-white'
                            : 'bg-slate-50/90 text-slate-400';

                          return (
                            <div
                              key={`prior-${cell.dateStr}`}
                              onMouseEnter={(e) =>
                                schedulePreview(e.currentTarget, () =>
                                  buildDayHoverPayload(cell.dateStr, nonStudent, dayEvents)
                                )
                              }
                              onMouseLeave={clearPreview}
                              className={`relative min-h-[144px] p-2 flex flex-col gap-1.5 ${cellSurface} ${
                                !cell.isCurrentMonth ? 'opacity-80' : ''
                              }`}
                            >
                              {nsStyle && (
                                <span
                                  aria-hidden="true"
                                  className={`absolute top-0 left-0 right-0 h-1 ${nsStyle.stripe}`}
                                />
                              )}

                              <div className="flex items-center justify-between gap-1">
                                <span
                                  className={`text-xs font-semibold tabular-nums ${
                                    cell.isCurrentMonth ? 'text-slate-900' : 'text-slate-500'
                                  }`}
                                >
                                  {cell.dayNumber}
                                </span>
                                {nsStyle && (
                                  <span
                                    className={`px-1.5 py-0.5 rounded text-[10px] font-semibold leading-none whitespace-nowrap ${nsStyle.badge}`}
                                  >
                                    {nsStyle.short}
                                  </span>
                                )}
                              </div>

                              {nonStudent && (
                                <p
                                  data-hover-truncate="true"
                                  className="text-[11px] font-semibold text-slate-700 leading-snug line-clamp-2"
                                >
                                  {nonStudent.label}
                                </p>
                              )}

                              <div className="space-y-1">
                                {dayEvents.map((ev) => {
                                  const theme = getPrimarySchoolEventTheme(ev.tags);
                                  return (
                                    <div
                                      key={ev.id}
                                      className={`rounded-md border px-2 py-1 space-y-0.5 ${theme.cardClasses}`}
                                    >
                                      {ev.tags.length > 0 && (
                                        <div className="flex flex-wrap gap-1">
                                          {ev.tags.slice(0, 2).map((tag) => {
                                            const tTheme = getSchoolEventTagTheme(tag);
                                            return (
                                              <span
                                                key={tag}
                                                className={`px-1.5 py-0.5 rounded text-[9px] font-bold leading-none ${tTheme.badgeClasses}`}
                                              >
                                                {tag}
                                              </span>
                                            );
                                          })}
                                        </div>
                                      )}
                                      <p
                                        data-hover-truncate="true"
                                        className="text-xs font-semibold text-slate-900 leading-snug line-clamp-2"
                                      >
                                        {ev.title}
                                      </p>
                                      {ev.location && (
                                        <p className="text-[10px] text-slate-600 truncate flex items-center gap-0.5">
                                          <MapPin className="w-2.5 h-2.5 shrink-0" />
                                          <span className="truncate">{ev.location}</span>
                                        </p>
                                      )}
                                      {canEdit && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            clearPreview();
                                            const [, mPart, dPart] = ev.startDate.split('-');
                                            const activeStartYr = Number(
                                              yearConfig.schoolYear.split('-')[0]
                                            );
                                            const priorStartYr = Number(
                                              selectedPriorYear.split('-')[0]
                                            );
                                            const evYr = Number(ev.startDate.slice(0, 4));
                                            const shiftedYr =
                                              Number.isFinite(activeStartYr) &&
                                              Number.isFinite(priorStartYr) &&
                                              Number.isFinite(evYr)
                                                ? evYr + (activeStartYr - priorStartYr)
                                                : activeStartYr;
                                            const isLeapShifted =
                                              (shiftedYr % 4 === 0 && shiftedYr % 100 !== 0) ||
                                              shiftedYr % 400 === 0;
                                            const safeDay =
                                              mPart === '02' && dPart === '29' && !isLeapShifted
                                                ? '28'
                                                : dPart;
                                            const suggestedDate = `${shiftedYr}-${mPart}-${safeDay}`;
                                            setDrawerState({
                                              open: true,
                                              dateStr: suggestedDate,
                                              copySourceEvent: ev,
                                            });
                                          }}
                                          className="mt-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white border border-indigo-200 text-[10px] font-semibold text-indigo-700 hover:bg-indigo-50 cursor-pointer"
                                        >
                                          <Copy className="w-2.5 h-2.5" />
                                          Copy to {yearConfig.label}
                                        </button>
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
                </>
              )}
            </div>
          )}
        </div>
      )}

      <DayHoverPopover preview={hoverPreview} />

      <SchoolEventDrawer
        open={drawerState.open}
        dateStr={drawerState.dateStr}
        initialEventId={drawerState.eventId}
        initialCreateNew={drawerState.createNew}
        initialCopySourceEvent={drawerState.copySourceEvent}
        yearConfig={yearConfig}
        schoolEvents={schoolEvents}
        availableTags={availableTags}
        canEdit={canEdit}
        onClose={() => setDrawerState({ open: false, dateStr: null })}
        onCreateEvent={onCreateEvent}
        onUpdateEvent={onUpdateEvent}
        onDeleteEvent={onDeleteEvent}
        onUpdateTags={onUpdateTags}
        onJumpToDate={(dStr) => {
          onChangeMonth(dStr.slice(0, 7));
          setWeekAnchorDate(getMondayOfWeek(dStr));
        }}
      />
    </div>
  );
}

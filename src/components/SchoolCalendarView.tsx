import type { User } from 'firebase/auth';
import {
  ArrowLeftRight,
  CalendarDays,
  CalendarRange,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Layers,
  Loader2,
  MapPin,
  Plus,
  Printer,
  Repeat,
  RotateCcw,
  Table2,
  X,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
} from 'react';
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
  analyzeSchoolEventSchedule,
  buildDefaultSchoolYearConfig,
  buildMonthGrid,
  buildSchoolEventsByDateMap,
  buildSchoolYearMonths,
  buildSuggestedCopyDateForActiveYear,
  buildWeekCells,
  formatLongDate,
  formatSchoolYearLabel,
  formatShortDate,
  getDefaultWeekStartForMonth,
  getMatchingPriorYearMonthKey,
  getMondayOfWeek,
  getNonStudentCellStyle,
  getPreviousSchoolYear,
  getQuarterForDate,
  getSchoolEventTagTheme,
  getSchoolEventVisuals,
  getTodayIso,
  resolveSchoolCalendarTags,
  shiftWeekDate,
} from '../utils/calendarUtils';
import {
  exportSchoolCalendarToGoogleSheets,
  exportSchoolCalendarToXlsx,
} from '../utils/exportUtils';
import {
  computeSchoolEventArrangePlan,
  type SchoolArrangeDropMode,
  type SchoolArrangeUndoSnapshot,
  type SchoolArrangeUnitMode,
  type SchoolArrangeUnitPreference,
  type SchoolEventDateUpdate,
} from '../utils/schoolArrangeUtils';
import {
  DayHoverPopover,
  useDayHoverPreview,
  type DayHoverItem,
} from './DayHoverPopover';
import { SchoolEventDrawer } from './SchoolEventDrawer';
import { SchoolEventWeekGrid } from './SchoolEventWeekGrid';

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
  onBulkUpdateEventColor: (eventIds: string[], color?: string) => Promise<number>;
  onFetchPreviousYearMatchingEvents: (title: string) => Promise<SchoolEventDoc[]>;
  onBatchUpdateEventDates?: (updates: SchoolEventDateUpdate[]) => Promise<void>;
}

interface CachedPriorYearData {
  loading: boolean;
  error: string | null;
  existsInDb: boolean;
  yearConfig: SchoolYearConfigDoc;
  schoolEvents: SchoolEventDoc[];
}

function formatArrangeErrorMessage(err: unknown, fallback: string): string {
  if (!(err instanceof Error)) return fallback;
  const msg = err.message.trim();
  if (msg.startsWith('{') && msg.endsWith('}')) {
    try {
      const parsed = JSON.parse(msg) as { error?: unknown };
      if (typeof parsed.error === 'string' && parsed.error.trim()) {
        return parsed.error;
      }
    } catch {
      // Fall back to raw message
    }
  }
  return msg || fallback;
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
  onBulkUpdateEventColor,
  onFetchPreviousYearMatchingEvents,
  onBatchUpdateEventDates,
}: SchoolCalendarViewProps) {
  const todayIso = getTodayIso();
  const [viewMode, setViewMode] = useState<'month' | 'week'>('month');
  const [weekAnchorDate, setWeekAnchorDate] = useState<string>(() =>
    getDefaultWeekStartForMonth(monthKey, todayIso)
  );
  const [tagFilter, setTagFilter] = useState<string>('all');

  // Compare Prior Year split view state
  const [comparePriorOpen, setComparePriorOpen] = useState(false);
  const hasPreviousSchoolYears = useMemo(
    () => availableSchoolYears.some((y) => y < yearConfig.schoolYear),
    [availableSchoolYears, yearConfig.schoolYear]
  );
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

  // Arrange Dates state
  const [arrangeMode, setArrangeMode] = useState(false);
  const [unitPreference, setUnitPreference] =
    useState<SchoolArrangeUnitPreference>('ask');
  const [dropMode, setDropMode] = useState<SchoolArrangeDropMode>('swap');
  const [arrangeBusy, setArrangeBusy] = useState(false);
  const [arrangeError, setArrangeError] = useState<string | null>(null);
  const [arrangeNotice, setArrangeNotice] = useState<string | null>(null);
  const [undoStack, setUndoStack] = useState<SchoolArrangeUndoSnapshot[]>([]);
  const [dragSource, setDragSource] = useState<{
    eventId: string;
    anchorDate: string;
  } | null>(null);
  const [pickedSource, setPickedSource] = useState<{
    eventId: string;
    anchorDate: string;
  } | null>(null);
  const [dragOverTarget, setDragOverTarget] = useState<{
    dateStr: string;
    eventId?: string;
  } | null>(null);
  const [pendingMultiDayChoice, setPendingMultiDayChoice] = useState<{
    sourceEventId: string;
    sourceAnchorDate: string;
    eventTitle: string;
    eventDates: string[];
    targetDate: string;
    targetEventId?: string;
  } | null>(null);
  const [rememberMultiDayChoice, setRememberMultiDayChoice] = useState(false);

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
  } = useDayHoverPreview(drawerState.open || arrangeMode);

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

  // Close prior-year split comparison & arrange state when active school year changes
  useEffect(() => {
    setComparePriorOpen(false);
    setArrangeMode(false);
    setDragSource(null);
    setPickedSource(null);
    setDragOverTarget(null);
    setPendingMultiDayChoice(null);
    setArrangeError(null);
    setArrangeNotice(null);
    const defaultPrior =
      priorYearOptions[0] || getPreviousSchoolYear(yearConfig.schoolYear) || '';
    setSelectedPriorYear(defaultPrior);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [yearConfig.schoolYear]);

  // Exit arrange mode if user loses edit permission or switches to week view
  useEffect(() => {
    if (!canEdit || viewMode !== 'month') {
      setArrangeMode(false);
      setDragSource(null);
      setPickedSource(null);
      setDragOverTarget(null);
      setPendingMultiDayChoice(null);
    }
  }, [canEdit, viewMode]);

  // Keep selectedPriorYear valid if availableSchoolYears updates
  useEffect(() => {
    if (priorYearOptions.length === 0) return;
    setSelectedPriorYear((prev) =>
      prev && priorYearOptions.includes(prev) ? prev : priorYearOptions[0]
    );
  }, [priorYearOptions]);

  // Clear pickedSource if the picked event was deleted externally
  useEffect(() => {
    if (!pickedSource) return;
    if (!schoolEvents.some((ev) => ev.id === pickedSource.eventId)) {
      setPickedSource(null);
    }
  }, [pickedSource, schoolEvents]);

  // Open requested jump target (e.g. from Global Search)
  useEffect(() => {
    if (!requestedJumpTarget) return;
    const { dateStr, eventId } = requestedJumpTarget;
    if (dateStr) {
      setArrangeMode(false);
      setPickedSource(null);
      setDragSource(null);
      setDragOverTarget(null);
      setPendingMultiDayChoice(null);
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

  const nonStudentDateSet = useMemo(
    () => new Set(nonStudentMap.keys()),
    [nonStudentMap]
  );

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

  const priorNonStudentDateSet = useMemo(
    () => new Set(priorNonStudentMap.keys()),
    [priorNonStudentMap]
  );

  const buildHoverPayloadWithSet = (
    dateStr: string,
    nonStudent: NonStudentDay | undefined,
    dayEvents: SchoolEventDoc[],
    nsSet: Set<string>
  ) => {
    const items: DayHoverItem[] = dayEvents.map((ev) => {
      const visuals = getSchoolEventVisuals(ev);
      const locationPrefix = ev.location?.trim() ? `@ ${ev.location.trim()}` : '';
      const spanSuffix =
        ev.dates.length > 1
          ? analyzeSchoolEventSchedule(ev.dates, nsSet).summaryLabel
          : '';
      const combinedNotes = [locationPrefix, spanSuffix, ev.notes?.trim()]
        .filter(Boolean)
        .join(' · ');

      return {
        key: ev.id,
        sourceLabel: ev.tags.length > 0 ? ev.tags.join(' · ') : 'School Event',
        dotClassName: visuals.dotClass,
        dotStyle: visuals.dotStyle,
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

  const buildDayHoverPayload = (
    dateStr: string,
    nonStudent: NonStudentDay | undefined,
    dayEvents: SchoolEventDoc[]
  ) => buildHoverPayloadWithSet(dateStr, nonStudent, dayEvents, nonStudentDateSet);

  const buildPriorDayHoverPayload = (
    dateStr: string,
    nonStudent: NonStudentDay | undefined,
    dayEvents: SchoolEventDoc[]
  ) => buildHoverPayloadWithSet(dateStr, nonStudent, dayEvents, priorNonStudentDateSet);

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

  // Arrange Dates logic & handlers
  const yearUndoStack = useMemo(
    () => undoStack.filter((u) => u.schoolYear === yearConfig.schoolYear),
    [undoStack, yearConfig.schoolYear]
  );

  const activeArrangeSource = dragSource || pickedSource;
  const activeArrangeEvent = useMemo(
    () =>
      activeArrangeSource
        ? schoolEvents.find((ev) => ev.id === activeArrangeSource.eventId)
        : undefined,
    [activeArrangeSource, schoolEvents]
  );

  const highlightedEventId = useMemo(() => {
    if (
      !arrangeMode ||
      !activeArrangeSource ||
      !activeArrangeEvent ||
      (activeArrangeEvent.dates?.length || 0) <= 1 ||
      unitPreference !== 'block'
    ) {
      return null;
    }
    return activeArrangeSource.eventId;
  }, [arrangeMode, activeArrangeSource, activeArrangeEvent, unitPreference]);

  const executeArrangeMove = useCallback(
    async (params: {
      sourceEventId: string;
      sourceAnchorDate: string;
      targetDate: string;
      targetEventId?: string;
      unitMode: SchoolArrangeUnitMode;
    }) => {
      if (!onBatchUpdateEventDates || arrangeBusy) return;
      const plan = computeSchoolEventArrangePlan({
        yearConfig,
        schoolEvents,
        sourceEventId: params.sourceEventId,
        sourceAnchorDate: params.sourceAnchorDate,
        targetDate: params.targetDate,
        targetEventId: params.targetEventId,
        unitMode: params.unitMode,
        targetUnitMode:
          unitPreference === 'block'
            ? 'block'
            : unitPreference === 'single'
            ? 'single'
            : undefined,
        dropMode,
      });

      if (plan.blockedReason) {
        setArrangeError(plan.blockedReason);
        return;
      }
      if (plan.updates.length === 0) return;

      setArrangeBusy(true);
      setArrangeError(null);
      try {
        await onBatchUpdateEventDates(plan.updates);
        setUndoStack((prev) => [plan.undoSnapshot, ...prev].slice(0, 25));
        setArrangeNotice(plan.summary);
      } catch (err) {
        setArrangeError(
          formatArrangeErrorMessage(err, 'Unable to save arranged event dates.')
        );
      } finally {
        setArrangeBusy(false);
      }
    },
    [
      onBatchUpdateEventDates,
      arrangeBusy,
      yearConfig,
      schoolEvents,
      unitPreference,
      dropMode,
    ]
  );

  const handleArrangeMoveRequest = useCallback(
    (
      sourceEventId: string,
      sourceAnchorDate: string,
      targetDate: string,
      targetEventId?: string
    ) => {
      if (arrangeBusy) return;
      const sourceEvent = schoolEvents.find((ev) => ev.id === sourceEventId);
      if (!sourceEvent) return;
      if (
        targetDate === sourceAnchorDate &&
        (!targetEventId || targetEventId === sourceEventId)
      ) {
        return;
      }

      const sortedDates = Array.from(new Set(sourceEvent.dates || [])).sort();
      if (sortedDates.length > 1 && unitPreference === 'ask') {
        setPendingMultiDayChoice({
          sourceEventId,
          sourceAnchorDate,
          eventTitle: sourceEvent.title,
          eventDates: sortedDates,
          targetDate,
          targetEventId,
        });
        setRememberMultiDayChoice(false);
        return;
      }

      const unitMode: SchoolArrangeUnitMode =
        sortedDates.length <= 1
          ? 'single'
          : unitPreference === 'block'
          ? 'block'
          : 'single';

      void executeArrangeMove({
        sourceEventId,
        sourceAnchorDate,
        targetDate,
        targetEventId,
        unitMode,
      });
    },
    [arrangeBusy, schoolEvents, unitPreference, executeArrangeMove]
  );

  const handleResolveMultiDayChoice = (chosenUnit: SchoolArrangeUnitMode) => {
    if (!pendingMultiDayChoice || arrangeBusy) return;
    const {
      sourceEventId,
      sourceAnchorDate,
      targetDate,
      targetEventId,
    } = pendingMultiDayChoice;
    if (rememberMultiDayChoice) {
      setUnitPreference(chosenUnit);
    }
    setPendingMultiDayChoice(null);
    setRememberMultiDayChoice(false);
    void executeArrangeMove({
      sourceEventId,
      sourceAnchorDate,
      targetDate,
      targetEventId,
      unitMode: chosenUnit,
    });
  };

  const handleUndoLastArrange = useCallback(async () => {
    const latest = yearUndoStack[0];
    if (!latest || !onBatchUpdateEventDates || arrangeBusy) return;
    const existingIds = new Set(schoolEvents.map((ev) => ev.id));
    const validUpdates = latest.previousEvents.filter((item) =>
      existingIds.has(item.eventId)
    );
    if (validUpdates.length === 0) {
      setUndoStack((prev) => prev.filter((u) => u.id !== latest.id));
      setArrangeNotice('Nothing to undo — the arranged event was deleted.');
      return;
    }
    setArrangeBusy(true);
    setArrangeError(null);
    setPickedSource(null);
    try {
      await onBatchUpdateEventDates(validUpdates);
      setUndoStack((prev) => prev.filter((u) => u.id !== latest.id));
      setArrangeNotice(`Undid: ${latest.label}`);
    } catch (err) {
      setArrangeError(
        formatArrangeErrorMessage(err, 'Unable to undo last arrangement.')
      );
    } finally {
      setArrangeBusy(false);
    }
  }, [yearUndoStack, schoolEvents, onBatchUpdateEventDates, arrangeBusy]);

  useEffect(() => {
    if (!arrangeMode) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (pendingMultiDayChoice && !arrangeBusy) {
          setPendingMultiDayChoice(null);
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
          !drawerState.open &&
          yearUndoStack.length > 0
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
    pickedSource,
    drawerState.open,
    yearUndoStack.length,
    handleUndoLastArrange,
  ]);

  const handleEventDragStart = (
    e: DragEvent<HTMLElement>,
    event: SchoolEventDoc,
    anchorDate: string
  ) => {
    if (!arrangeMode || arrangeBusy) {
      e.preventDefault();
      return;
    }
    const payload = { eventId: event.id, anchorDate };
    setDragSource(payload);
    setPickedSource(null);
    setArrangeError(null);
    setArrangeNotice(null);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', JSON.stringify(payload));
  };

  const handleEventDragEnd = () => {
    setDragSource(null);
    setDragOverTarget(null);
  };

  const resolveDraggedSource = (
    e: DragEvent<HTMLElement>
  ): { eventId: string; anchorDate: string } | null => {
    if (dragSource) return dragSource;
    const raw = e.dataTransfer.getData('text/plain');
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as {
        eventId?: string;
        anchorDate?: string;
      };
      if (parsed.eventId && parsed.anchorDate) {
        return { eventId: parsed.eventId, anchorDate: parsed.anchorDate };
      }
    } catch {
      // Ignore malformed external drop text
    }
    return null;
  };

  const handleDayDragOver = (e: DragEvent<HTMLElement>, dateStr: string) => {
    if (!arrangeMode || arrangeBusy) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setDragOverTarget((prev) =>
      prev && prev.dateStr === dateStr && !prev.eventId ? prev : { dateStr }
    );
  };

  const handleDayDragLeave = (e: DragEvent<HTMLElement>, dateStr: string) => {
    const nextTarget = e.relatedTarget as Node | null;
    if (nextTarget && e.currentTarget.contains(nextTarget)) return;
    setDragOverTarget((prev) =>
      prev && prev.dateStr === dateStr && !prev.eventId ? null : prev
    );
  };

  const handleDayDrop = (e: DragEvent<HTMLElement>, dateStr: string) => {
    if (!arrangeMode || arrangeBusy) return;
    e.preventDefault();
    const src = resolveDraggedSource(e);
    setDragSource(null);
    setDragOverTarget(null);
    if (!src) return;
    handleArrangeMoveRequest(src.eventId, src.anchorDate, dateStr, undefined);
  };

  const handleEventDragOver = (
    e: DragEvent<HTMLElement>,
    dateStr: string,
    eventId: string
  ) => {
    if (!arrangeMode || arrangeBusy) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (
      dragSource &&
      dragSource.eventId === eventId &&
      dragSource.anchorDate === dateStr
    ) {
      setDragOverTarget(null);
      return;
    }
    setDragOverTarget((prev) =>
      prev && prev.dateStr === dateStr && prev.eventId === eventId
        ? prev
        : { dateStr, eventId }
    );
  };

  const handleEventDrop = (
    e: DragEvent<HTMLElement>,
    dateStr: string,
    eventId: string
  ) => {
    if (!arrangeMode || arrangeBusy) return;
    e.preventDefault();
    const src = resolveDraggedSource(e);
    setDragSource(null);
    setDragOverTarget(null);
    if (!src) return;
    handleArrangeMoveRequest(src.eventId, src.anchorDate, dateStr, eventId);
  };

  const handleArrangeEventClick = (
    ev: SchoolEventDoc,
    anchorDate: string
  ) => {
    if (!arrangeMode || arrangeBusy) return;
    if (!pickedSource) {
      setPickedSource({ eventId: ev.id, anchorDate });
      setArrangeError(null);
      setArrangeNotice(null);
      return;
    }
    if (
      pickedSource.eventId === ev.id &&
      pickedSource.anchorDate === anchorDate
    ) {
      setPickedSource(null);
      return;
    }
    const src = pickedSource;
    setPickedSource(null);
    handleArrangeMoveRequest(src.eventId, src.anchorDate, anchorDate, ev.id);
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
                  if (arrangeMode) {
                    setArrangeMode(false);
                    setPickedSource(null);
                    setDragSource(null);
                    setDragOverTarget(null);
                    setPendingMultiDayChoice(null);
                  }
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

            {viewMode === 'month' && canEdit && onBatchUpdateEventDates && (
              <button
                type="button"
                onClick={() => {
                  setArrangeMode((prev) => {
                    const next = !prev;
                    if (next) {
                      setComparePriorOpen(false);
                    }
                    return next;
                  });
                  setDragSource(null);
                  setPickedSource(null);
                  setDragOverTarget(null);
                  setArrangeError(null);
                  setArrangeNotice(null);
                  setPendingMultiDayChoice(null);
                }}
                title="Rearrange event dates by dragging or clicking events"
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  arrangeMode
                    ? 'bg-indigo-600 text-white border-indigo-600 hover:bg-indigo-700'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-indigo-50 hover:text-indigo-800 hover:border-indigo-300'
                }`}
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                {arrangeMode ? 'Done Arranging' : 'Arrange Dates'}
              </button>
            )}

            {priorYearOptions.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setViewMode('month');
                  setArrangeMode(false);
                  setPickedSource(null);
                  setDragSource(null);
                  setDragOverTarget(null);
                  setPendingMultiDayChoice(null);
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
                  setArrangeMode(false);
                  setPickedSource(null);
                  setDragSource(null);
                  setDragOverTarget(null);
                  setPendingMultiDayChoice(null);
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

      {/* Arrange Dates Control Bar */}
      {arrangeMode && viewMode === 'month' && canEdit && (
        <div className="no-print bg-indigo-50/90 border border-indigo-200 rounded-xl p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              {/* Ask / Single Day / Whole Event */}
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
                    Whole Event
                  </button>
                </div>
              </div>

              {/* Swap / Keep Both / Bump Forward */}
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
                    onClick={() => setDropMode('stack')}
                    className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                      dropMode === 'stack'
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    Keep Both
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
                    Bump Forward
                  </button>
                </div>
              </div>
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
                disabled={yearUndoStack.length === 0 || arrangeBusy}
                onClick={() => void handleUndoLastArrange()}
                title={
                  yearUndoStack.length > 0
                    ? `Undo: ${yearUndoStack[0].label} (Ctrl+Z)`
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
                {(() => {
                  const ev = schoolEvents.find(
                    (item) => item.id === pickedSource.eventId
                  );
                  const label = ev ? `"${ev.title}"` : 'Selected event';
                  const spanInfo =
                    ev && ev.dates.length > 1
                      ? unitPreference === 'block'
                        ? ` (${ev.dates.length} days)`
                        : ` (${formatShortDate(pickedSource.anchorDate)} · ${ev.dates.length}-day event)`
                      : ` (${formatShortDate(pickedSource.anchorDate)})`;
                  return `Picked up ${label}${spanInfo} — click any date cell or event bar to place${
                    dropMode === 'swap' ? ' or swap' : ''
                  }.`;
                })()}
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
              Drag any event bar onto another date or event (or click to pick &amp; place).{' '}
              {dropMode === 'swap'
                ? 'Dropping onto another event bar swaps their dates.'
                : dropMode === 'stack'
                ? 'Moved events keep both on overlapping dates.'
                : 'Overlapping events bump forward to the next open school day.'}{' '}
              {tagFilter !== 'all'
                ? 'Note: Swap and Bump Forward still check all campus events, including hidden tags.'
                : ''}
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
        </div>
      )}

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
                      const visuals = getSchoolEventVisuals(ev);
                      return (
                        <div
                          key={ev.id}
                          style={visuals.cardStyle}
                          onClick={() =>
                            setDrawerState({
                              open: true,
                              dateStr: cell.dateStr,
                              eventId: ev.id,
                            })
                          }
                          className={`rounded-xl border p-3.5 space-y-2 cursor-pointer transition-colors ${visuals.cardClasses}`}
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
                              <h3 className={`text-sm font-bold ${visuals.titleClass}`}>
                                {ev.title}
                              </h3>
                            </div>
                          </div>

                          <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-xs ${visuals.metaClass}`}>
                            {ev.dates.length > 1 && (() => {
                              const schedule = analyzeSchoolEventSchedule(
                                ev.dates,
                                nonStudentDateSet
                              );
                              return (
                                <span className="inline-flex items-center gap-1 tabular-nums font-medium">
                                  {schedule.kind === 'repeat' ? (
                                    <Repeat className="w-3.5 h-3.5" />
                                  ) : (
                                    <CalendarRange className="w-3.5 h-3.5" />
                                  )}
                                  {schedule.summaryLabel}
                                </span>
                              );
                            })()}
                            {ev.location && (
                              <span className="inline-flex items-center gap-1 font-medium">
                                <MapPin className="w-3.5 h-3.5" />
                                {ev.location}
                              </span>
                            )}
                          </div>

                          {ev.notes && (
                            <p className={`text-xs ${visuals.notesClass} whitespace-pre-wrap leading-relaxed`}>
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

            <SchoolEventWeekGrid
              weeks={weeks}
              dayHeaders={dayHeaders}
              showWeekends={showWeekends}
              events={filteredEvents}
              eventsByDate={eventsByDate}
              nonStudentMap={nonStudentMap}
              todayIso={todayIso}
              canEdit={canEdit}
              keyPrefix="cur"
              arrangeMode={arrangeMode && viewMode === 'month' && canEdit}
              arrangeBusy={arrangeBusy}
              pickedSource={pickedSource}
              dragSource={dragSource}
              dragOverTarget={dragOverTarget}
              highlightedEventId={highlightedEventId}
              onEventDragStart={handleEventDragStart}
              onEventDragEnd={handleEventDragEnd}
              onEventDragOver={handleEventDragOver}
              onEventDrop={handleEventDrop}
              onDayDragOver={handleDayDragOver}
              onDayDragLeave={handleDayDragLeave}
              onDayDrop={handleDayDrop}
              onDayClick={(dateStr, dayEvents) => {
                if (arrangeMode) {
                  if (pickedSource && !arrangeBusy) {
                    const src = pickedSource;
                    setPickedSource(null);
                    handleArrangeMoveRequest(
                      src.eventId,
                      src.anchorDate,
                      dateStr,
                      undefined
                    );
                  }
                  return;
                }
                setDrawerState({
                  open: true,
                  dateStr,
                  createNew: dayEvents.length === 0 && canEdit,
                });
              }}
              onAddDayClick={(dateStr) => {
                setDrawerState({
                  open: true,
                  dateStr,
                  createNew: true,
                });
              }}
              onEventClick={(ev, dateStr) => {
                if (arrangeMode) {
                  handleArrangeEventClick(ev, dateStr);
                  return;
                }
                setDrawerState({
                  open: true,
                  dateStr,
                  eventId: ev.id,
                });
              }}
              onScheduleHover={schedulePreview}
              onClearHover={clearPreview}
              buildDayHoverPayload={buildDayHoverPayload}
            />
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
                <SchoolEventWeekGrid
                  weeks={priorWeeks}
                  dayHeaders={dayHeaders}
                  showWeekends={showWeekends}
                  events={priorEventsFiltered}
                  eventsByDate={priorEventsByDate}
                  nonStudentMap={priorNonStudentMap}
                  keyPrefix="prior"
                  copyActionLabel={canEdit ? `Copy to ${yearConfig.label}` : undefined}
                  onCopyEvent={
                    canEdit
                      ? (ev) => {
                          const suggestedDate = buildSuggestedCopyDateForActiveYear(
                            ev.startDate,
                            selectedPriorYear,
                            yearConfig.schoolYear
                          );
                          setDrawerState({
                            open: true,
                            dateStr: suggestedDate,
                            copySourceEvent: ev,
                          });
                        }
                      : undefined
                  }
                  onScheduleHover={schedulePreview}
                  onClearHover={clearPreview}
                  buildDayHoverPayload={buildPriorDayHoverPayload}
                />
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
        hasPreviousSchoolYears={hasPreviousSchoolYears}
        canEdit={canEdit}
        onClose={() => setDrawerState({ open: false, dateStr: null })}
        onCreateEvent={onCreateEvent}
        onUpdateEvent={onUpdateEvent}
        onDeleteEvent={onDeleteEvent}
        onUpdateTags={onUpdateTags}
        onBulkUpdateEventColor={async (eventIds, nextColor, touchedPreviousYears) => {
          const count = await onBulkUpdateEventColor(eventIds, nextColor);
          if (touchedPreviousYears) {
            setPriorYearCache({});
          }
          return count;
        }}
        onFetchPreviousYearMatchingEvents={onFetchPreviousYearMatchingEvents}
        onJumpToDate={(dStr) => {
          onChangeMonth(dStr.slice(0, 7));
          setWeekAnchorDate(getMondayOfWeek(dStr));
        }}
      />

      {/* Multi-Day / Repeating Event Arrange Choice Modal */}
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
            aria-label="Move Single Day or Entire Event"
            className="relative z-10 w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-2xl overflow-hidden flex flex-col"
          >
            <div className="px-5 py-4 border-b border-slate-200 bg-indigo-50/85 flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <div className="p-2 rounded-lg bg-indigo-600 text-white shrink-0">
                  <Layers className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-base font-bold text-slate-900">
                    Move 1 Day or All {pendingMultiDayChoice.eventDates.length} Days?
                  </h2>
                  <p className="text-xs text-slate-600 mt-0.5 truncate">
                    {pendingMultiDayChoice.eventTitle}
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
                    {formatShortDate(pendingMultiDayChoice.sourceAnchorDate)}
                  </span>{' '}
                  is part of a{' '}
                  <span className="font-semibold text-indigo-700">
                    {pendingMultiDayChoice.eventDates.length}-day
                  </span>{' '}
                  event spanning{' '}
                  <span className="font-semibold text-slate-900">
                    {formatShortDate(pendingMultiDayChoice.eventDates[0])} –{' '}
                    {formatShortDate(
                      pendingMultiDayChoice.eventDates[
                        pendingMultiDayChoice.eventDates.length - 1
                      ]
                    )}
                  </span>
                  .
                </p>
                <p className="text-[11px] text-slate-500">
                  Destination:{' '}
                  <span className="font-semibold text-slate-700">
                    {formatLongDate(pendingMultiDayChoice.targetDate)}
                  </span>
                  {pendingMultiDayChoice.targetEventId &&
                    (() => {
                      const targetEv = schoolEvents.find(
                        (e) => e.id === pendingMultiDayChoice.targetEventId
                      );
                      return targetEv ? ` · "${targetEv.title}"` : '';
                    })()}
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
                    Move All {pendingMultiDayChoice.eventDates.length} Days Together
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-white/20 text-[10px] font-bold">
                    Whole Event
                  </span>
                </button>

                <button
                  type="button"
                  disabled={arrangeBusy}
                  onClick={() => handleResolveMultiDayChoice('single')}
                  className="w-full px-4 py-2.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg flex items-center justify-between gap-2 cursor-pointer disabled:opacity-50"
                >
                  <span>
                    Move Only {formatShortDate(pendingMultiDayChoice.sourceAnchorDate)} (1 Day)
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
    </div>
  );
}

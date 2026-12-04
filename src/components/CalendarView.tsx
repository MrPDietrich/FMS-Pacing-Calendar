import type { User } from 'firebase/auth';
import {
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Edit3,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Loader2,
  Plus,
  Printer,
  Table2,
  Users,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  VALIDATION_LIMITS,
  type CalendarDoc,
  type EntryDoc,
  type NgssFilter,
  type NonStudentDay,
  type SchoolYearConfigDoc,
  type StandardDoc,
  type SyncState,
} from '../types/pacing';
import {
  buildMonthGrid,
  buildSchoolYearMonths,
  DEFAULT_PE_TEACHER_1,
  DEFAULT_PE_TEACHER_2,
  formatSchoolYearLabel,
  getQuarterForDate,
  getTodayIso,
  isPeSharedTeachersCourse,
  matchesNgssFilter,
  parsePeTeacherTopics,
  resolvePeSharedTeachers,
  resolvePeTeacherStandardIds,
} from '../utils/calendarUtils';
import {
  exportCalendarToGoogleSheets,
  exportCalendarToXlsx,
} from '../utils/exportUtils';
import { CourseComboBadge } from './CourseComboBadge';
import { DayTagBadge, getDayTagTheme } from './DayTagBadge';
import { NgssToggle } from './NgssToggle';
import { StandardCodePill } from './StandardBadge';

interface CalendarViewProps {
  user: User;
  calendar: CalendarDoc | undefined;
  yearConfig: SchoolYearConfigDoc;
  availableSchoolYears: string[];
  entries: EntryDoc[];
  standards: StandardDoc[];
  monthKey: string;
  onChangeMonth: (monthKey: string) => void;
  showWeekends: boolean;
  onToggleWeekends: () => void;
  ngssFilter: NgssFilter;
  onChangeNgssFilter: (next: NgssFilter) => void;
  syncState: SyncState;
  onSelectDate: (dateStr: string) => void;
  onCopyCoursePacing: (
    sourceSchoolYear: string,
    targetStartDate: string
  ) => Promise<number>;
  onUpdateCalendarTeachers: (data: {
    teacher1Name: string;
    teacher2Name: string;
  }) => Promise<void>;
}

function getNonStudentCellStyle(ns: NonStudentDay) {
  if (ns.type === 'pd') {
    return {
      cell: 'bg-blue-100/95 hover:bg-blue-200/80',
      stripe: 'bg-blue-900',
      badge: 'bg-blue-900 text-white',
      short: 'PD Day',
    };
  }
  return {
    cell: 'bg-yellow-200/90 hover:bg-yellow-300/80',
    stripe: 'bg-yellow-400',
    badge: 'bg-yellow-400 text-yellow-950 border border-yellow-500',
    short: ns.type === 'holiday' ? 'Holiday' : 'No School',
  };
}

export function CalendarView({
  user,
  calendar,
  yearConfig,
  availableSchoolYears,
  entries,
  standards,
  monthKey,
  onChangeMonth,
  showWeekends,
  onToggleWeekends,
  ngssFilter,
  onChangeNgssFilter,
  syncState,
  onSelectDate,
  onCopyCoursePacing,
  onUpdateCalendarTeachers,
}: CalendarViewProps) {
  const months = useMemo(
    () => buildSchoolYearMonths(yearConfig.startMonth, yearConfig.endMonth),
    [yearConfig.startMonth, yearConfig.endMonth]
  );

  const monthIdx = months.findIndex((m) => m.key === monthKey);
  const currentMonth = months[monthIdx >= 0 ? monthIdx : 0];
  const todayIso = getTodayIso();

  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [exporting, setExporting] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportedSheetResult, setExportedSheetResult] = useState<{
    title: string;
    url: string;
  } | null>(null);
  const exportRef = useRef<HTMLDivElement>(null);

  const [copyModalOpen, setCopyModalOpen] = useState(false);
  const otherYears = useMemo(
    () => availableSchoolYears.filter((y) => y !== yearConfig.schoolYear),
    [availableSchoolYears, yearConfig.schoolYear]
  );
  const [copySourceYear, setCopySourceYear] = useState(() => otherYears[0] || '');
  const [copyStartDate, setCopyStartDate] = useState(yearConfig.quarters.q1.start);
  const [copyingPacing, setCopyingPacing] = useState(false);
  const [copyNotice, setCopyNotice] = useState<string | null>(null);

  const isPeShared = Boolean(calendar && isPeSharedTeachersCourse(calendar));
  const peTeachers = useMemo(
    () => (isPeShared ? resolvePeSharedTeachers(calendar) : undefined),
    [isPeShared, calendar]
  );
  const [teachersModalOpen, setTeachersModalOpen] = useState(false);
  const [teacher1Input, setTeacher1Input] = useState('');
  const [teacher2Input, setTeacher2Input] = useState('');
  const [savingTeachers, setSavingTeachers] = useState(false);
  const [teachersError, setTeachersError] = useState<string | null>(null);

  useEffect(() => {
    setCopyStartDate(yearConfig.quarters.q1.start);
    if (!otherYears.includes(copySourceYear)) {
      setCopySourceYear(otherYears[0] || '');
    }
  }, [yearConfig.schoolYear, yearConfig.quarters.q1.start, otherYears, copySourceYear]);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (exportRef.current && !exportRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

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

  const courseHasZeroEntries = entryMap.size === 0;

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

  const canPrev = monthIdx > 0;
  const canNext = monthIdx < months.length - 1;

  const handleRunExport = async (
    kind: 'xlsx' | 'sheets',
    scope: 'month' | 'year'
  ) => {
    if (!calendar) return;
    setExportMenuOpen(false);
    setExportError(null);
    setExportedSheetResult(null);
    setExporting(`${kind}-${scope}`);
    try {
      const ctx = {
        calendar,
        yearConfig,
        entries,
        standards,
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
    try {
      const count = await onCopyCoursePacing(copySourceYear, copyStartDate);
      setCopyModalOpen(false);
      setCopyNotice(
        count > 0
          ? `Copied ${count} instructional ${count === 1 ? 'day' : 'days'} from ${formatSchoolYearLabel(copySourceYear)}, skipping weekends and district non-student days.`
          : `No paced entries were found for this course in ${formatSchoolYearLabel(copySourceYear)}.`
      );
    } finally {
      setCopyingPacing(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Print-Only PLC Header */}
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
            onClick={() => setCopyModalOpen(true)}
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
        {/* Left: Month Selector + Quarter indicator */}
        <div className="flex flex-wrap items-center gap-2">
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
            className="px-3 py-1.5 text-sm font-semibold text-slate-900 bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-600 cursor-pointer"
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

          {monthQuarters.length > 0 && (
            <span className="px-2 py-1 text-[11px] font-bold text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-md">
              {monthQuarters.join(' / ')}
            </span>
          )}

          <CourseComboBadge calendar={calendar} />

          {isPeShared && peTeachers && (
            <button
              type="button"
              onClick={() => {
                setTeacher1Input(peTeachers.teacher1Name);
                setTeacher2Input(peTeachers.teacher2Name);
                setTeachersError(null);
                setTeachersModalOpen(true);
              }}
              title="Edit the two teacher names shown on this PE combo calendar and event editor"
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold text-sky-900 bg-sky-50 border border-sky-200 rounded-lg hover:bg-sky-100 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Users className="w-3.5 h-3.5 text-sky-700 shrink-0" />
              <span>
                Teachers: {peTeachers.teacher1Short} &amp; {peTeachers.teacher2Short}
              </span>
              <Edit3 className="w-3 h-3 text-sky-600 shrink-0" />
            </button>
          )}

          {calendar?.isScience && (
            <div className="ml-1">
              <NgssToggle value={ngssFilter} onChange={onChangeNgssFilter} />
            </div>
          )}
        </div>

        {/* Right: Legend, Sync, Weekends, Export, Print */}
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Compact Standard Badge Key */}
          <div className="hidden 2xl:flex items-center gap-2 text-xs text-slate-600 pr-2 border-r border-slate-200">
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

          {/* Sync Status */}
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

          <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer select-none whitespace-nowrap">
            <input
              type="checkbox"
              checked={showWeekends}
              onChange={onToggleWeekends}
              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            Weekends
          </label>

          {/* Export Sheets / XLSX Menu */}
          <div className="relative" ref={exportRef}>
            <button
              type="button"
              disabled={Boolean(exporting)}
              onClick={() => setExportMenuOpen((p) => !p)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
            >
              {exporting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileSpreadsheet className="w-3.5 h-3.5" />
              )}
              {exporting ? 'Exporting...' : 'Export Sheets / Excel'}
              <ChevronDown className="w-3.5 h-3.5" />
            </button>

            {exportMenuOpen && (
              <div className="absolute right-0 mt-1.5 w-72 bg-white border border-slate-200 rounded-xl shadow-lg z-40 p-1.5 space-y-1">
                <div className="px-2.5 py-1 text-[11px] font-semibold text-slate-400 uppercase tracking-wide">
                  Google Sheets (in your Drive)
                </div>
                <button
                  type="button"
                  onClick={() => void handleRunExport('sheets', 'month')}
                  className="w-full text-left px-2.5 py-2 text-xs font-medium text-slate-800 hover:bg-indigo-50 hover:text-indigo-800 rounded-lg flex items-center gap-2 cursor-pointer"
                >
                  <Table2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  <span>Google Sheet — {currentMonth.shortLabel} only</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleRunExport('sheets', 'year')}
                  className="w-full text-left px-2.5 py-2 text-xs font-medium text-slate-800 hover:bg-indigo-50 hover:text-indigo-800 rounded-lg flex items-center gap-2 cursor-pointer"
                >
                  <Table2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  <span>Google Sheet — Full Year + Overview</span>
                </button>

                <div className="my-1 border-t border-slate-100" />
                <div className="px-2.5 py-1 text-[11px] font-semibold text-slate-400 uppercase tracking-wide">
                  Excel / Open in Google Sheets (.xlsx)
                </div>
                <button
                  type="button"
                  onClick={() => void handleRunExport('xlsx', 'month')}
                  className="w-full text-left px-2.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 rounded-lg flex items-center gap-2 cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-indigo-700 shrink-0" />
                  <span>Download .xlsx — {currentMonth.shortLabel} only</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleRunExport('xlsx', 'year')}
                  className="w-full text-left px-2.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 rounded-lg flex items-center gap-2 cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-indigo-700 shrink-0" />
                  <span>Download .xlsx — Full Year + Overview</span>
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            Print
          </button>
        </div>
      </div>

      {/* Calendar Grid */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden print-calendar-grid">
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
                const entry = entryMap.get(cell.dateStr);
                const nonStudent = nonStudentMap.get(cell.dateStr);
                const nsStyle = nonStudent ? getNonStudentCellStyle(nonStudent) : null;
                const isToday = cell.dateStr === todayIso;
                const dayTheme = getDayTagTheme(entry?.dayTag);
                const peParsed =
                  entry?.topic && isPeShared
                    ? parsePeTeacherTopics(entry.topic, peTeachers)
                    : null;
                const peStdSplit =
                  entry && isPeShared
                    ? resolvePeTeacherStandardIds(entry, peTeachers)
                    : null;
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
                const johnsonStandards = peStdSplit
                  ? resolveStdDocs(peStdSplit.johnsonIds)
                  : [];
                const sancenStandards = peStdSplit
                  ? resolveStdDocs(peStdSplit.sancenIds)
                  : [];
                const unassignedPeStandards = peStdSplit
                  ? resolveStdDocs(peStdSplit.unassignedSharedIds)
                  : [];
                const showPeTeacherCards =
                  isPeShared &&
                  Boolean(
                    peParsed?.hasTeacherEntries ||
                      johnsonStandards.length > 0 ||
                      sancenStandards.length > 0
                  );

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

                return (
                  <button
                    key={cell.dateStr}
                    type="button"
                    onClick={() => onSelectDate(cell.dateStr)}
                    className={`print-day-cell relative group text-left min-h-[132px] p-2.5 flex flex-col justify-between transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-indigo-600 ${cellSurfaceClasses} ${
                      !cell.isCurrentMonth ? 'opacity-80' : ''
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
                          {entry?.dayTag && <DayTagBadge tag={entry.dayTag} />}
                          {entry?.notes && (
                            <span title="Has lesson notes" className="text-slate-500">
                              <FileText className="w-3 h-3" />
                            </span>
                          )}
                          <span className="no-print opacity-0 group-hover:opacity-100 text-slate-500 transition-opacity">
                            <Plus className="w-3.5 h-3.5" />
                          </span>
                        </div>
                      </div>

                      {nonStudent && (
                        <p className="text-[11px] font-semibold text-slate-600 leading-snug">
                          {nonStudent.label}
                        </p>
                      )}

                      {/* Lesson Topic & Standards */}
                      {showPeTeacherCards ? (
                        <div className="space-y-1.5">
                          {peParsed?.other && (
                            <p className="text-xs font-medium text-slate-900 leading-snug line-clamp-2">
                              {peParsed.other}
                            </p>
                          )}
                          {(peParsed?.johnson || johnsonStandards.length > 0) && peTeachers && (
                            <div className="space-y-1">
                              <div className="flex items-start gap-1.5 text-xs leading-snug">
                                <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-sky-100 text-sky-900 border border-sky-200 text-[10px] font-bold leading-none shrink-0 mt-0.5">
                                  {peTeachers.teacher1Short}
                                </span>
                                {peParsed?.johnson && (
                                  <span className="font-medium text-slate-900 line-clamp-2 min-w-0">
                                    {peParsed.johnson}
                                  </span>
                                )}
                              </div>
                              {johnsonStandards.length > 0 && (
                                <div className="flex flex-wrap gap-1 pl-1">
                                  {johnsonStandards.map((std) => (
                                    <StandardCodePill
                                      key={`j-${std.id}`}
                                      code={std.code}
                                      type={std.type}
                                      title={`${peTeachers.teacher1Name} · ${std.code}: ${std.description}`}
                                    />
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                          {(peParsed?.sancen || sancenStandards.length > 0) && peTeachers && (
                            <div className="space-y-1">
                              <div className="flex items-start gap-1.5 text-xs leading-snug">
                                <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 border border-emerald-200 text-[10px] font-bold leading-none shrink-0 mt-0.5">
                                  {peTeachers.teacher2Short}
                                </span>
                                {peParsed?.sancen && (
                                  <span className="font-medium text-slate-900 line-clamp-2 min-w-0">
                                    {peParsed.sancen}
                                  </span>
                                )}
                              </div>
                              {sancenStandards.length > 0 && (
                                <div className="flex flex-wrap gap-1 pl-1">
                                  {sancenStandards.map((std) => (
                                    <StandardCodePill
                                      key={`s-${std.id}`}
                                      code={std.code}
                                      type={std.type}
                                      title={`${peTeachers.teacher2Name} · ${std.code}: ${std.description}`}
                                    />
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                          {unassignedPeStandards.length > 0 && (
                            <div className="flex flex-wrap gap-1 pt-0.5">
                              {unassignedPeStandards.map((std) => (
                                <StandardCodePill
                                  key={std.id}
                                  code={std.code}
                                  type={std.type}
                                  title={`${std.code}: ${std.description}`}
                                />
                              ))}
                            </div>
                          )}
                        </div>
                      ) : (
                        <>
                          {entry?.topic && (
                            <p className="text-xs font-medium text-slate-900 leading-snug line-clamp-2">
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
                        </>
                      )}
                    </div>

                    {/* Subtle Attribution Hint */}
                    {entry?.updatedBy && (
                      <div
                        className={`mt-2 pt-1 text-[10px] truncate w-full ${
                          dayTheme || nsStyle ? 'text-slate-600' : 'text-slate-400'
                        }`}
                      >
                        {entry.updatedBy.split('(')[0].trim()}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>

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
                onClick={() => setCopyModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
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
      {/* Configure PE Combo Teachers Modal */}
      {teachersModalOpen && isPeShared && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => !savingTeachers && setTeachersModalOpen(false)}
          />
          <form
            role="dialog"
            aria-modal="true"
            aria-label="Configure PE Combo Teachers"
            onSubmit={async (e) => {
              e.preventDefault();
              const clean1 = teacher1Input.replace(/:/g, '').trim().replace(/\s+/g, ' ');
              const clean2 = teacher2Input.replace(/:/g, '').trim().replace(/\s+/g, ' ');
              if (!clean1 || !clean2) {
                setTeachersError('Please enter a name for both teachers.');
                return;
              }
              if (clean1.toLowerCase() === clean2.toLowerCase()) {
                setTeachersError('Please enter two different teacher names.');
                return;
              }
              setSavingTeachers(true);
              setTeachersError(null);
              try {
                await onUpdateCalendarTeachers({
                  teacher1Name: clean1,
                  teacher2Name: clean2,
                });
                setTeachersModalOpen(false);
              } catch (err) {
                setTeachersError(
                  err instanceof Error ? err.message : 'Unable to save teacher names.'
                );
              } finally {
                setSavingTeachers(false);
              }
            }}
            className="relative z-10 w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-xl p-6 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  PE Combo Teacher Names ({yearConfig.label})
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Set the two teacher names shown on the event editor, calendar cells, search
                  results, and exports for this school year.
                </p>
              </div>
              <button
                type="button"
                disabled={savingTeachers}
                onClick={() => setTeachersModalOpen(false)}
                aria-label="Close"
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {(() => {
              const previewTeachers = resolvePeSharedTeachers({
                teacher1Name: teacher1Input,
                teacher2Name: teacher2Input,
              });
              return (
                <div className="space-y-3">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label
                        htmlFor="pe-cal-teacher-1"
                        className="text-xs font-semibold text-slate-700"
                      >
                        Teacher 1 Name
                      </label>
                      <span className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-900 border border-sky-200 text-[10px] font-bold">
                        {previewTeachers.teacher1Short}
                      </span>
                    </div>
                    <input
                      id="pe-cal-teacher-1"
                      type="text"
                      required
                      maxLength={VALIDATION_LIMITS.CALENDAR_TEACHER_NAME_MAX}
                      value={teacher1Input}
                      onChange={(e) => {
                        setTeacher1Input(e.target.value);
                        if (teachersError) setTeachersError(null);
                      }}
                      placeholder={`e.g., ${DEFAULT_PE_TEACHER_1}`}
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-sky-600"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label
                        htmlFor="pe-cal-teacher-2"
                        className="text-xs font-semibold text-slate-700"
                      >
                        Teacher 2 Name
                      </label>
                      <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 border border-emerald-200 text-[10px] font-bold">
                        {previewTeachers.teacher2Short}
                      </span>
                    </div>
                    <input
                      id="pe-cal-teacher-2"
                      type="text"
                      required
                      maxLength={VALIDATION_LIMITS.CALENDAR_TEACHER_NAME_MAX}
                      value={teacher2Input}
                      onChange={(e) => {
                        setTeacher2Input(e.target.value);
                        if (teachersError) setTeachersError(null);
                      }}
                      placeholder={`e.g., ${DEFAULT_PE_TEACHER_2}`}
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-600"
                    />
                  </div>

                  {teachersError && (
                    <p className="text-xs font-medium text-red-700">{teachersError}</p>
                  )}
                </div>
              );
            })()}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={savingTeachers}
                onClick={() => setTeachersModalOpen(false)}
                className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={
                  savingTeachers ||
                  !teacher1Input.replace(/:/g, '').trim() ||
                  !teacher2Input.replace(/:/g, '').trim()
                }
                className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 cursor-pointer disabled:opacity-50"
              >
                {savingTeachers ? 'Saving...' : 'Save Teacher Names'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

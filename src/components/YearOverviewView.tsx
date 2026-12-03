import {
  AlertTriangle,
  Calendar,
  CalendarCheck2,
  Info,
  MessageSquarePlus,
  RotateCcw,
  Search,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type {
  CalendarDoc,
  EntryDoc,
  NgssFilter,
  SchoolYearConfigDoc,
  StandardDoc,
  StandardType,
} from '../types/pacing';
import {
  computeStandardPacingVariance,
  formatShortDate,
  getInstructionalDaysInWindow,
  getQuarterForDate,
  matchesNgssFilter,
  type PacingVarianceStatus,
  type QuarterId,
} from '../utils/calendarUtils';
import { CourseComboBadge } from './CourseComboBadge';
import { DayTagBadge, parseDayTags } from './DayTagBadge';
import { EditPacingPlanModal } from './EditPacingPlanModal';
import { NgssToggle } from './NgssToggle';
import { StandardCodePill } from './StandardBadge';

interface YearOverviewViewProps {
  calendar: CalendarDoc | undefined;
  yearConfig: SchoolYearConfigDoc;
  standards: StandardDoc[];
  entries: EntryDoc[];
  ngssFilter: NgssFilter;
  onChangeNgssFilter: (next: NgssFilter) => void;
  onJumpToDate: (dateStr: string) => void;
  onOpenDistrictSettings: () => void;
  onUpdatePacingPlan: (
    standardId: string,
    plannedDays: number | null,
    pacingNote?: string
  ) => Promise<void>;
  onResetStandardRecord: (
    standardId: string,
    options: {
      removeCalendarEntries: boolean;
      deleteSoloDayEntries: boolean;
    }
  ) => Promise<void>;
}

interface QuarterCellStats {
  dates: string[];
  tags: string[];
}

export function YearOverviewView({
  calendar,
  yearConfig,
  standards,
  entries,
  ngssFilter,
  onChangeNgssFilter,
  onJumpToDate,
  onOpenDistrictSettings,
  onUpdatePacingPlan,
  onResetStandardRecord,
}: YearOverviewViewProps) {
  const [typeFilter, setTypeFilter] = useState<'all' | Exclude<StandardType, 'unassigned'>>('all');
  const [gradeFilter, setGradeFilter] = useState('all');
  const [varianceFilter, setVarianceFilter] = useState<'all' | PacingVarianceStatus>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [editingPlanStd, setEditingPlanStd] = useState<StandardDoc | null>(null);
  const [resettingStd, setResettingStd] = useState<StandardDoc | null>(null);
  const [resetMode, setResetMode] = useState<'clear_all' | 'keep_entries_reset_plan'>('clear_all');
  const [deleteSoloDayEntries, setDeleteSoloDayEntries] = useState(true);
  const [resettingBusy, setResettingBusy] = useState(false);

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

    const courseEntries = entries.filter((e) => e.calendarId === calendar.id);
    for (const entry of courseEntries) {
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
        rec.allDates.push(entry.date);
        if (q) {
          rec.quarters[q].dates.push(entry.date);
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
  }, [entries, calendar, yearConfig.quarters]);

  const actualDaysByStandard = useMemo(() => {
    const map = new Map<string, number>();
    for (const [stdId, rec] of statsByStandard.entries()) {
      map.set(stdId, rec.allDates.length);
    }
    return map;
  }, [statsByStandard]);

  const pacingSummary = useMemo(() => {
    let withTarget = 0;
    let increased = 0;
    let extraDays = 0;
    let decreased = 0;
    let savedDays = 0;
    let onPlan = 0;

    for (const std of baseActiveStandards) {
      const actual = actualDaysByStandard.get(std.id) || 0;
      const v = computeStandardPacingVariance(std.plannedDays, actual);
      if (v.status === 'unset') continue;
      withTarget++;
      if (v.status === 'increased' && v.diff !== null) {
        increased++;
        extraDays += v.diff;
      } else if (v.status === 'decreased' && v.diff !== null) {
        decreased++;
        savedDays += Math.abs(v.diff);
      } else if (v.status === 'on-plan') {
        onPlan++;
      }
    }

    return {
      total: baseActiveStandards.length,
      withTarget,
      increased,
      extraDays,
      decreased,
      savedDays,
      onPlan,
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
      if (varianceFilter !== 'all') {
        const actual = actualDaysByStandard.get(s.id) || 0;
        const v = computeStandardPacingVariance(s.plannedDays, actual);
        if (v.status !== varianceFilter) return false;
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
    varianceFilter,
    searchQuery,
    actualDaysByStandard,
  ]);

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

  const resettingStdEntries = useMemo(() => {
    if (!calendar || !resettingStd) return [];
    return entries
      .filter(
        (e) =>
          e.calendarId === calendar.id &&
          e.standardIds.includes(resettingStd.id)
      )
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [calendar, resettingStd, entries]);

  const resettingSoloCount = useMemo(() => {
    if (!resettingStd) return 0;
    return resettingStdEntries.filter(
      (e) => e.standardIds.filter((id) => id !== resettingStd.id).length === 0
    ).length;
  }, [resettingStd, resettingStdEntries]);

  if (!calendar) return null;

  const openResetModal = (std: StandardDoc) => {
    setResettingStd(std);
    setResetMode('clear_all');
    setDeleteSoloDayEntries(true);
  };

  const handleConfirmReset = async () => {
    if (!resettingStd) return;
    setResettingBusy(true);
    try {
      await onResetStandardRecord(resettingStd.id, {
        removeCalendarEntries:
          resettingStdEntries.length === 0 || resetMode === 'clear_all',
        deleteSoloDayEntries,
      });
      setResettingStd(null);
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

      {/* Automatic Pacing Variance Analysis Summary */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex items-start gap-2 text-xs text-slate-600">
          <Info className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
          <p className="leading-relaxed">
            <span className="font-semibold text-slate-800">Automatic Pacing Tracking:</span>{' '}
            When a standard is first scheduled on the pacing calendar, the system automatically saves
            its initial planned days. Whenever anyone later adds or removes days for that standard,
            Year Overview automatically flags whether it took{' '}
            <span className="font-semibold text-amber-800">more time (+Nd)</span> or{' '}
            <span className="font-semibold text-sky-800">less time (−Nd)</span>. Click any
            standard&apos;s <span className="font-semibold">Diff</span> pill or note icon to add a
            brief reflection note.
          </p>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <button
            type="button"
            onClick={() => setVarianceFilter('all')}
            className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
              varianceFilter === 'all'
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-slate-50 border-slate-200 hover:bg-slate-100 text-slate-900'
            }`}
          >
            <div
              className={`text-[11px] font-medium ${
                varianceFilter === 'all' ? 'text-slate-300' : 'text-slate-500'
              }`}
            >
              Scheduled on Calendar
            </div>
            <div className="text-base font-bold tabular-nums mt-0.5">
              {pacingSummary.withTarget} / {pacingSummary.total}
            </div>
          </button>

          <button
            type="button"
            onClick={() =>
              setVarianceFilter((prev) => (prev === 'increased' ? 'all' : 'increased'))
            }
            className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
              varianceFilter === 'increased'
                ? 'bg-amber-100 border-amber-500 text-amber-950'
                : 'bg-amber-50/60 border-amber-200 hover:bg-amber-100/70 text-amber-950'
            }`}
          >
            <div className="text-[11px] font-medium text-amber-800">
              Took More Time (+)
            </div>
            <div className="text-base font-bold tabular-nums mt-0.5">
              {pacingSummary.increased}{' '}
              <span className="text-xs font-semibold">
                ({pacingSummary.extraDays > 0 ? `+${pacingSummary.extraDays}d` : '0d'})
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() =>
              setVarianceFilter((prev) => (prev === 'decreased' ? 'all' : 'decreased'))
            }
            className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
              varianceFilter === 'decreased'
                ? 'bg-sky-100 border-sky-500 text-sky-950'
                : 'bg-sky-50/60 border-sky-200 hover:bg-sky-100/70 text-sky-950'
            }`}
          >
            <div className="text-[11px] font-medium text-sky-800">
              Took Less Time (−)
            </div>
            <div className="text-base font-bold tabular-nums mt-0.5">
              {pacingSummary.decreased}{' '}
              <span className="text-xs font-semibold">
                ({pacingSummary.savedDays > 0 ? `-${pacingSummary.savedDays}d` : '0d'})
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() =>
              setVarianceFilter((prev) => (prev === 'on-plan' ? 'all' : 'on-plan'))
            }
            className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
              varianceFilter === 'on-plan'
                ? 'bg-emerald-100 border-emerald-500 text-emerald-950'
                : 'bg-emerald-50/60 border-emerald-200 hover:bg-emerald-100/70 text-emerald-950'
            }`}
          >
            <div className="text-[11px] font-medium text-emerald-800">
              On Plan (Exact Match)
            </div>
            <div className="text-base font-bold tabular-nums mt-0.5">
              {pacingSummary.onPlan}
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
            <select
              aria-label="Filter by Time Variance"
              value={varianceFilter}
              onChange={(e) =>
                setVarianceFilter(e.target.value as 'all' | PacingVarianceStatus)
              }
              className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-600"
            >
              <option value="all">All Time Variance</option>
              <option value="increased">Increased Time (+)</option>
              <option value="decreased">Decreased Time (−)</option>
              <option value="on-plan">On Plan (0d)</option>
              <option value="unset">Not Scheduled Yet</option>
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
                  Year Pacing vs. Plan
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
                <th className="px-2.5 py-2 text-center border-r border-slate-200 w-20">
                  Actual
                </th>
                <th className="px-2.5 py-2 text-center border-r border-slate-200 w-24">
                  Diff (+/−)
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
                const variance = computeStandardPacingVariance(std.plannedDays, totalDays);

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
                        onClick={() => onJumpToDate(first)}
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
                      {variance.planned !== null ? (
                        <span>{variance.planned}d</span>
                      ) : (
                        <span className="text-slate-300">—</span>
                      )}
                    </td>

                    <td className="px-2.5 py-3 border-r border-slate-100 text-center align-top">
                      {isEssentialGap ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 text-amber-900 font-semibold text-[11px]">
                          <AlertTriangle className="w-3 h-3" />
                          0d
                        </span>
                      ) : totalDays > 0 ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 font-semibold tabular-nums">
                          <CalendarCheck2 className="w-3 h-3" />
                          {totalDays}d
                        </span>
                      ) : (
                        <span className="text-slate-400 tabular-nums">0d</span>
                      )}
                    </td>

                    <td className="px-2.5 py-3 border-r border-slate-100 text-center align-top">
                      {variance.status === 'unset' ? (
                        <span className="text-slate-300">—</span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setEditingPlanStd(std)}
                          title={`${variance.longLabel} — click to add or edit note`}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded font-semibold tabular-nums text-[11px] cursor-pointer ${
                            variance.status === 'increased'
                              ? 'bg-amber-100 text-amber-900 hover:bg-amber-200'
                              : variance.status === 'decreased'
                              ? 'bg-sky-100 text-sky-900 hover:bg-sky-200'
                              : 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                          }`}
                        >
                          {variance.shortLabel}
                          <MessageSquarePlus className="w-3 h-3 opacity-65" />
                        </button>
                      )}
                    </td>

                    <td className="px-2 py-3 text-center align-top">
                      {variance.status !== 'unset' ||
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

      {/* Optional Reflection Note Modal (Initial Plan & Actual remain read-only) */}
      <EditPacingPlanModal
        standard={editingPlanStd}
        actualDays={editingPlanStd ? actualDaysByStandard.get(editingPlanStd.id) || 0 : 0}
        onClose={() => setEditingPlanStd(null)}
        onSave={async (stdId, plannedDays, pacingNote) => {
          await onUpdatePacingPlan(stdId, plannedDays, pacingNote);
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
                        {resettingSoloCount} of {resettingStdEntries.length}{' '}
                        {resettingStdEntries.length === 1 ? 'day' : 'days'}). Shared days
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
                      sets the plan baseline to {resettingStdEntries.length}d with 0d variance.
                    </p>
                  </button>
                </div>
              ) : (
                <p className="text-xs text-slate-600 leading-relaxed">
                  This will clear the leftover plan record (and any reflection note) for{' '}
                  <span className="font-semibold text-slate-800">{resettingStd.code}</span> so
                  that adding it to the calendar later will treat it like the first time with no
                  variance prompt.
                </p>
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

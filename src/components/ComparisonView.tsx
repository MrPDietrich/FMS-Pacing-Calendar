import { ArrowLeftRight, Loader2, RefreshCw, Sparkles } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { fetchYearBundle, type YearBundle } from '../services/pacingService';
import type { CalendarDoc, StandardDoc } from '../types/pacing';
import {
  formatSchoolYearLabel,
  getCourseKey,
  getQuarterForDate,
  type QuarterId,
} from '../utils/calendarUtils';
import { DayTagBadge } from './DayTagBadge';
import { StandardCodePill } from './StandardBadge';

interface ComparisonViewProps {
  availableSchoolYears: string[];
  defaultYearA: string;
  defaultCalendarIdA: string | null;
  onOpenNewYearSettings: () => void;
}

const DAY_TAG_GROUPS: { key: string; label: string; matcher: (tag: string) => boolean }[] = [
  { key: 'CFA', label: 'CFA', matcher: (t) => t === 'CFA' },
  { key: 'CA', label: 'CA', matcher: (t) => t === 'CA' },
  { key: 'PM', label: 'PM (All)', matcher: (t) => t.startsWith('PM') },
  { key: 'BM', label: 'BM (All)', matcher: (t) => t.startsWith('BM') },
  { key: 'FLEX', label: 'Flex Day', matcher: (t) => t === 'FLEX DAY' },
  { key: 'ACTIVITY', label: 'Activity', matcher: (t) => t === 'ACTIVITY' },
  { key: 'RETEACH', label: 'Reteach', matcher: (t) => t === 'RETEACH' },
  { key: 'REVIEW', label: 'Review', matcher: (t) => t === 'REVIEW' },
];

interface CalendarMetrics {
  qCovered: Record<QuarterId | 'S1' | 'S2' | 'YEAR', Set<string>>;
  qEssentialCovered: Record<QuarterId | 'S1' | 'S2' | 'YEAR', Set<string>>;
  totalActiveStandards: number;
  totalPacedDays: number;
  tagCounts: Record<string, number>;
  stdStatsByCode: Map<
    string,
    {
      code: string;
      type: StandardDoc['type'];
      domain: string;
      qDays: Record<QuarterId, number>;
      totalDays: number;
      tags: string[];
    }
  >;
}

function computeCalendarMetrics(
  calendar: CalendarDoc | undefined,
  bundle: YearBundle | undefined,
  scopeWindow: 'YEAR' | 'S1' | 'S2' | QuarterId
): CalendarMetrics | null {
  if (!calendar || !bundle) return null;

  const calStandards = bundle.standards.filter(
    (s) => s.calendarId === calendar.id && s.type !== 'unassigned'
  );
  const stdById = new Map<string, StandardDoc>();
  const stdStatsByCode = new Map<
    string,
    {
      code: string;
      type: StandardDoc['type'];
      domain: string;
      qDays: Record<QuarterId, number>;
      totalDays: number;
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
        tags: [],
      });
    }
  }

  const calEntries = bundle.entries.filter((e) => e.calendarId === calendar.id);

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

    if (inScope && entry.dayTag) {
      const upper = entry.dayTag.trim().toUpperCase();
      for (const g of DAY_TAG_GROUPS) {
        if (g.matcher(upper)) {
          tagCounts[g.key]++;
        }
      }
    }

    for (const stdId of entry.standardIds) {
      const std = stdById.get(stdId);
      if (!std) continue;
      const codeKey = std.code.trim().toUpperCase();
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
        if (entry.dayTag && !stat.tags.includes(entry.dayTag)) {
          stat.tags.push(entry.dayTag);
        }
      }
    }
  }

  return {
    qCovered,
    qEssentialCovered,
    totalActiveStandards: stdStatsByCode.size,
    totalPacedDays,
    tagCounts,
    stdStatsByCode,
  };
}

export function ComparisonView({
  availableSchoolYears,
  defaultYearA,
  defaultCalendarIdA,
  onOpenNewYearSettings,
}: ComparisonViewProps) {
  const [yearA, setYearA] = useState(defaultYearA);
  const [yearB, setYearB] = useState(() => {
    const other = availableSchoolYears.find((y) => y !== defaultYearA);
    return other || defaultYearA;
  });

  const [calIdA, setCalIdA] = useState(defaultCalendarIdA || '');
  const [calIdB, setCalIdB] = useState('');
  const [scopeWindow, setScopeWindow] = useState<'YEAR' | 'S1' | 'S2' | QuarterId>('YEAR');

  const [bundlesByYear, setBundlesByYear] = useState<Record<string, YearBundle>>({});
  const [loadingYears, setLoadingYears] = useState<Record<string, boolean>>({});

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
    const needed = Array.from(new Set([yearA, yearB])).filter(
      (y) => y && availableSchoolYears.includes(y) && !bundlesByYear[y] && !loadingYears[y]
    );
    if (needed.length === 0) return;

    needed.forEach((y) => {
      setLoadingYears((prev) => ({ ...prev, [y]: true }));
      void fetchYearBundle(y)
        .then((bundle) => {
          setBundlesByYear((prev) => ({ ...prev, [y]: bundle }));
        })
        .finally(() => {
          setLoadingYears((prev) => ({ ...prev, [y]: false }));
        });
    });
  }, [yearA, yearB, availableSchoolYears, bundlesByYear, loadingYears]);

  const handleRefreshBundles = () => {
    setBundlesByYear({});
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

  const metricsA = useMemo(
    () => computeCalendarMetrics(calendarA, bundleA, scopeWindow),
    [calendarA, bundleA, scopeWindow]
  );
  const metricsB = useMemo(
    () => computeCalendarMetrics(calendarB, bundleB, scopeWindow),
    [calendarB, bundleB, scopeWindow]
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

  const isLoading = Boolean(loadingYears[yearA] || loadingYears[yearB]);

  return (
    <div className="space-y-5">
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
            <div className="text-xs font-bold text-indigo-950 uppercase tracking-wide">
              Calendar A (Baseline)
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
                onChange={(e) => setCalIdA(e.target.value)}
                className="px-3 py-2 text-xs font-semibold bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
              >
                {(bundleA?.calendars || []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Calendar B */}
          <div className="p-4 rounded-xl border border-emerald-200 bg-emerald-50/35 space-y-2.5">
            <div className="text-xs font-bold text-emerald-950 uppercase tracking-wide">
              Calendar B (Comparison)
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
                onChange={(e) => setCalIdB(e.target.value)}
                className="px-3 py-2 text-xs font-semibold bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-600"
              >
                {(bundleB?.calendars || []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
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
                    Compare CFA, CA, PM, BM, Flex Days, Activity, Reteach, and Review totals.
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

              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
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

            {/* Standard-by-Standard Diff Table */}
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    Standard-by-Standard Pacing Comparison
                  </h2>
                  <p className="text-xs text-slate-500">
                    Instructional days and quarter placement matched by standard code.
                  </p>
                </div>
                <span className="text-xs font-semibold text-slate-600 tabular-nums">
                  {combinedStandardRows.length} standards
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs min-w-[760px]">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold text-slate-600">
                      <th className="px-4 py-2.5">Standard</th>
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
                    {combinedStandardRows.map((row) => {
                      const aDays = row.a?.totalDays || 0;
                      const bDays = row.b?.totalDays || 0;
                      const delta = bDays - aDays;
                      const fmtQuarters = (qDays: Record<QuarterId, number> | undefined) => {
                        if (!qDays) return '—';
                        const parts = (['Q1', 'Q2', 'Q3', 'Q4'] as QuarterId[])
                          .filter((q) => qDays[q] > 0)
                          .map((q) => `${q}:${qDays[q]}d`);
                        return parts.length > 0 ? parts.join(' · ') : '0d scheduled';
                      };

                      return (
                        <tr key={row.codeKey} className="hover:bg-slate-50/60">
                          <td className="px-4 py-2.5">
                            <div className="flex items-center gap-2">
                              <StandardCodePill code={row.code} type={row.type} />
                              <span className="text-[11px] text-slate-500 truncate max-w-[200px]">
                                {row.domain}
                              </span>
                            </div>
                          </td>
                          <td className="px-3 py-2.5 tabular-nums">
                            {row.a ? (
                              <div className="space-y-1">
                                <div className="font-semibold text-slate-900">
                                  {aDays}d{' '}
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
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )
      )}
    </div>
  );
}

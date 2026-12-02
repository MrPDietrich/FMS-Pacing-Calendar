import { AlertTriangle, Calendar, CalendarCheck2, Search, Settings } from 'lucide-react';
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
  formatShortDate,
  getInstructionalDaysInWindow,
  getQuarterForDate,
  matchesNgssFilter,
  type QuarterId,
} from '../utils/calendarUtils';
import { DayTagBadge } from './DayTagBadge';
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
}: YearOverviewViewProps) {
  const [typeFilter, setTypeFilter] = useState<'all' | Exclude<StandardType, 'unassigned'>>('all');
  const [searchQuery, setSearchQuery] = useState('');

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

  const courseStandards = useMemo(() => {
    if (!calendar) return [];
    const q = searchQuery.trim().toLowerCase();
    return standards
      .filter((s) => {
        if (s.calendarId !== calendar.id || s.type === 'unassigned') return false;
        if (!matchesNgssFilter(s, calendar.isScience, ngssFilter)) return false;
        if (typeFilter !== 'all' && s.type !== typeFilter) return false;
        if (!q) return true;
        return (
          s.code.toLowerCase().includes(q) ||
          s.description.toLowerCase().includes(q) ||
          s.domain.toLowerCase().includes(q)
        );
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
  }, [standards, calendar, ngssFilter, typeFilter, searchQuery]);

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
          if (entry.dayTag && !rec.quarters[q].tags.includes(entry.dayTag)) {
            rec.quarters[q].tags.push(entry.dayTag);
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

    for (const std of courseStandards) {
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
  }, [courseStandards, statsByStandard]);

  if (!calendar) return null;

  return (
    <div className="space-y-5">
      {/* Header & Semester/Quarter Timeline Banner */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h1 className="text-lg font-bold text-slate-900">
              {calendar.name} — {yearConfig.label} Whole-Year Standards Overview
            </h1>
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
                {quarterCoverageTotals.S1} of {courseStandards.length} standards covered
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
                {quarterCoverageTotals.S2} of {courseStandards.length} standards covered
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

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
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

        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter code, domain, keyword..."
            className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-indigo-600"
          />
        </div>
      </div>

      {/* Whole-Year Scope & Sequence Matrix */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[960px]">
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
                <th rowSpan={2} className="px-3 py-2.5 text-center w-24">
                  Year Total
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

                    <td className="px-3 py-3 text-center align-top">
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
                  </tr>
                );
              })}

              {courseStandards.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-6 py-10 text-center text-xs text-slate-500">
                    No active standards match the current filter. Classify standards in the
                    Standards tab first.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

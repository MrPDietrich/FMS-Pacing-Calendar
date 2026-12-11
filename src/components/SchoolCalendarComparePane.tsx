import { CalendarDays, CalendarRange, Link2, MapPin, Repeat, X } from 'lucide-react';
import { useMemo } from 'react';
import type {
  NonStudentDay,
  SchoolEventDoc,
  SchoolYearConfigDoc,
} from '../types/pacing';
import {
  analyzeSchoolEventSchedule,
  buildMonthGrid,
  buildSchoolEventsByDateMap,
  buildWeekCells,
  formatShortDate,
  getNonStudentCellStyle,
  getSchoolEventTagTheme,
  getSchoolEventVisuals,
  getTodayIso,
  type SchoolMonth,
} from '../utils/calendarUtils';
import {
  DayHoverPopover,
  useDayHoverPreview,
  type DayHoverItem,
} from './DayHoverPopover';
import { SchoolEventWeekGrid } from './SchoolEventWeekGrid';

interface SchoolCalendarComparePaneProps {
  yearConfig: SchoolYearConfigDoc;
  schoolEvents: SchoolEventDoc[];
  viewMode: 'month' | 'week';
  currentMonth: SchoolMonth;
  weekAnchorDate: string;
  showWeekends: boolean;
  onClose: () => void;
  onOpenFullSchoolCalendar?: () => void;
}

export function SchoolCalendarComparePane({
  yearConfig,
  schoolEvents,
  viewMode,
  currentMonth,
  weekAnchorDate,
  showWeekends,
  onClose,
  onOpenFullSchoolCalendar,
}: SchoolCalendarComparePaneProps) {
  const todayIso = getTodayIso();
  const {
    preview: hoverPreview,
    schedulePreview,
    clearPreview,
  } = useDayHoverPreview(false);

  const nonStudentMap = useMemo(() => {
    const map = new Map<string, NonStudentDay>();
    for (const ns of yearConfig.nonStudentDays) map.set(ns.date, ns);
    return map;
  }, [yearConfig.nonStudentDays]);

  const nonStudentDateSet = useMemo(
    () => new Set(nonStudentMap.keys()),
    [nonStudentMap]
  );

  const eventsByDate = useMemo(
    () => buildSchoolEventsByDateMap(schoolEvents),
    [schoolEvents]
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

  const buildDayHoverPayload = (
    dateStr: string,
    nonStudent: NonStudentDay | undefined,
    dayEvents: SchoolEventDoc[]
  ) => {
    const items: DayHoverItem[] = dayEvents.map((ev) => {
      const visuals = getSchoolEventVisuals(ev);
      const locationPrefix = ev.location?.trim() ? `@ ${ev.location.trim()}` : '';
      const spanSuffix =
        ev.dates.length > 1
          ? analyzeSchoolEventSchedule(ev.dates, nonStudentDateSet).summaryLabel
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

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
      {/* Pane Header */}
      <div className="px-4 py-2.5 border-b border-slate-200 bg-indigo-50/70 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <CalendarDays className="w-4 h-4 text-indigo-700 shrink-0" />
          <span className="text-xs font-bold text-slate-900 truncate">
            School Calendar Reference ·{' '}
            {viewMode === 'month'
              ? currentMonth.label
              : `Week of ${formatShortDate(weekCells[0]?.dateStr || weekAnchorDate)}`}
          </span>
          <span className="px-1.5 py-0.5 rounded bg-white border border-indigo-200 text-[10px] font-semibold text-indigo-700">
            Read-Only
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {onOpenFullSchoolCalendar && (
            <button
              type="button"
              onClick={onOpenFullSchoolCalendar}
              className="text-[11px] font-semibold text-indigo-700 hover:text-indigo-900 cursor-pointer"
            >
              Open Full View
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close School Calendar comparison"
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
            Close
          </button>
        </div>
      </div>

      {viewMode === 'month' ? (
        <SchoolEventWeekGrid
          weeks={weeks}
          dayHeaders={dayHeaders}
          showWeekends={showWeekends}
          events={schoolEvents}
          eventsByDate={eventsByDate}
          nonStudentMap={nonStudentMap}
          todayIso={todayIso}
          compact
          keyPrefix="sc"
          onScheduleHover={schedulePreview}
          onClearHover={clearPreview}
          buildDayHoverPayload={buildDayHoverPayload}
        />
      ) : (
        <div className="divide-y divide-slate-200">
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
              <div key={`sc-wk-${cell.dateStr}`} className="p-3.5 space-y-2 bg-white">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`text-xs font-bold ${
                        isToday ? 'text-indigo-700' : 'text-slate-900'
                      }`}
                    >
                      {weekdayName} · {formatShortDate(cell.dateStr)}
                    </span>
                    {isToday && (
                      <span className="px-1.5 py-0.5 rounded bg-indigo-600 text-white text-[10px] font-bold">
                        Today
                      </span>
                    )}
                  </div>
                  {nsStyle && (
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${nsStyle.badge}`}
                    >
                      {nsStyle.short}: {nonStudent?.label}
                    </span>
                  )}
                </div>

                {dayEvents.length === 0 ? (
                  <p className="text-xs text-slate-400 italic">No school events scheduled</p>
                ) : (
                  <div className="space-y-1.5">
                    {dayEvents.map((ev) => {
                      const visuals = getSchoolEventVisuals(ev);
                      return (
                        <div
                          key={ev.id}
                          style={visuals.cardStyle}
                          className={`rounded-lg border px-3 py-2 space-y-1 ${visuals.cardClasses}`}
                        >
                          <div className="flex flex-wrap items-center gap-1.5">
                            {ev.tags.map((tag) => {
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
                          </div>
                          <div className={`text-xs font-bold ${visuals.titleClass}`}>
                            {ev.title}
                          </div>
                          <div className={`flex flex-wrap items-center gap-3 text-[11px] ${visuals.metaClass}`}>
                            {ev.dates.length > 1 && (() => {
                              const schedule = analyzeSchoolEventSchedule(
                                ev.dates,
                                nonStudentDateSet
                              );
                              return (
                                <span className="inline-flex items-center gap-1 font-medium tabular-nums">
                                  {schedule.kind === 'repeat' ? (
                                    <Repeat className="w-3 h-3" />
                                  ) : (
                                    <CalendarRange className="w-3 h-3" />
                                  )}
                                  {schedule.summaryLabel}
                                </span>
                              );
                            })()}
                            {ev.location && (
                              <span className="inline-flex items-center gap-1">
                                <MapPin className="w-3 h-3" />
                                {ev.location}
                              </span>
                            )}
                            {ev.links && ev.links.length > 0 && (
                              <span className={`inline-flex items-center gap-1 ${visuals.linkClass}`}>
                                <Link2 className="w-3 h-3" />
                                {ev.links.length} {ev.links.length === 1 ? 'link' : 'links'}
                              </span>
                            )}
                          </div>
                          {ev.notes && (
                            <p className={`text-[11px] ${visuals.notesClass} whitespace-pre-wrap`}>
                              {ev.notes}
                            </p>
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
      )}

      <DayHoverPopover preview={hoverPreview} />
    </div>
  );
}

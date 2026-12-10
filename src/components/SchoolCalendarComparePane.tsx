import { CalendarDays, Link2, MapPin, X } from 'lucide-react';
import { useMemo } from 'react';
import type {
  NonStudentDay,
  SchoolEventDoc,
  SchoolYearConfigDoc,
} from '../types/pacing';
import {
  buildMonthGrid,
  buildSchoolEventsByDateMap,
  buildWeekCells,
  formatShortDate,
  getNonStudentCellStyle,
  getPrimarySchoolEventTheme,
  getSchoolEventTagTheme,
  getTodayIso,
  type SchoolMonth,
} from '../utils/calendarUtils';
import {
  DayHoverPopover,
  useDayHoverPreview,
  type DayHoverItem,
} from './DayHoverPopover';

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
        <>
          <div
            className={`grid border-b border-slate-200 bg-slate-50 ${
              showWeekends ? 'grid-cols-7' : 'grid-cols-5'
            }`}
          >
            {dayHeaders.map((day) => (
              <div
                key={`sc-${day}`}
                className="px-2 py-1.5 text-[11px] font-semibold text-slate-600 border-r last:border-r-0 border-slate-200"
              >
                {day}
              </div>
            ))}
          </div>

          <div className="divide-y divide-slate-200">
            {weeks.map((week, wIdx) => (
              <div
                key={`sc-w-${wIdx}`}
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
                      ? 'bg-slate-50/60'
                      : 'bg-white'
                    : 'bg-slate-50/90 text-slate-400';

                  return (
                    <div
                      key={`sc-c-${cell.dateStr}`}
                      onMouseEnter={(e) =>
                        schedulePreview(e.currentTarget, () =>
                          buildDayHoverPayload(cell.dateStr, nonStudent, dayEvents)
                        )
                      }
                      onMouseLeave={clearPreview}
                      className={`relative min-h-[120px] p-2 flex flex-col gap-1.5 ${cellSurface} ${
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
                          className={`inline-flex items-center justify-center text-[11px] font-semibold tabular-nums ${
                            isToday
                              ? 'w-5 h-5 rounded-full bg-indigo-600 text-white'
                              : cell.isCurrentMonth
                              ? 'text-slate-900'
                              : 'text-slate-500'
                          }`}
                        >
                          {cell.dayNumber}
                        </span>
                        {nsStyle && (
                          <span
                            className={`px-1 py-0.5 rounded text-[9px] font-semibold leading-none ${nsStyle.badge}`}
                          >
                            {nsStyle.short}
                          </span>
                        )}
                      </div>

                      {nonStudent && (
                        <p
                          data-hover-truncate="true"
                          className="text-[10px] font-semibold text-slate-600 line-clamp-1"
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
                              className={`rounded-md border px-1.5 py-1 space-y-0.5 ${theme.cardClasses}`}
                            >
                              {ev.tags.length > 0 && (
                                <div className="flex flex-wrap gap-0.5">
                                  {ev.tags.slice(0, 2).map((tag) => {
                                    const tTheme = getSchoolEventTagTheme(tag);
                                    return (
                                      <span
                                        key={tag}
                                        className={`px-1 py-0.5 rounded text-[9px] font-bold leading-none ${tTheme.badgeClasses}`}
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
                                className="text-[11px] font-semibold text-slate-900 leading-snug line-clamp-2"
                              >
                                {ev.title}
                              </p>
                              {ev.location && (
                                <p className="text-[10px] text-slate-600 truncate flex items-center gap-0.5">
                                  <MapPin className="w-2.5 h-2.5 shrink-0" />
                                  <span className="truncate">{ev.location}</span>
                                </p>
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
                      const theme = getPrimarySchoolEventTheme(ev.tags);
                      return (
                        <div
                          key={ev.id}
                          className={`rounded-lg border px-3 py-2 space-y-1 ${theme.cardClasses}`}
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
                          <div className="text-xs font-bold text-slate-900">{ev.title}</div>
                          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600">
                            {ev.location && (
                              <span className="inline-flex items-center gap-1">
                                <MapPin className="w-3 h-3" />
                                {ev.location}
                              </span>
                            )}
                            {ev.links && ev.links.length > 0 && (
                              <span className="inline-flex items-center gap-1 text-indigo-700">
                                <Link2 className="w-3 h-3" />
                                {ev.links.length} {ev.links.length === 1 ? 'link' : 'links'}
                              </span>
                            )}
                          </div>
                          {ev.notes && (
                            <p className="text-[11px] text-slate-700 whitespace-pre-wrap">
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

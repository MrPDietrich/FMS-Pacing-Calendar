import { Copy, GripVertical, Link2, MapPin, Plus, Repeat } from 'lucide-react';
import { useMemo, useState, type DragEvent } from 'react';
import type { NonStudentDay, SchoolEventDoc } from '../types/pacing';
import {
  analyzeSchoolEventSchedule,
  buildSchoolWeekLanes,
  formatShortDate,
  getNonStudentCellStyle,
  getSchoolEventTagTheme,
  getSchoolEventVisuals,
  type CalendarCell,
  type SchoolEventScheduleInfo,
} from '../utils/calendarUtils';
import type { DayHoverPreviewData } from './DayHoverPopover';

const COL_START_CLASSES = [
  'col-start-1',
  'col-start-2',
  'col-start-3',
  'col-start-4',
  'col-start-5',
  'col-start-6',
  'col-start-7',
] as const;

const COL_SPAN_CLASSES = [
  '',
  'col-span-1',
  'col-span-2',
  'col-span-3',
  'col-span-4',
  'col-span-5',
  'col-span-6',
  'col-span-7',
] as const;

interface SchoolEventWeekGridProps {
  weeks: CalendarCell[][];
  dayHeaders: string[];
  showWeekends: boolean;
  events: SchoolEventDoc[];
  eventsByDate: Map<string, SchoolEventDoc[]>;
  nonStudentMap: Map<string, NonStudentDay>;
  todayIso?: string;
  compact?: boolean;
  canEdit?: boolean;
  keyPrefix?: string;
  onDayClick?: (dateStr: string, dayEvents: SchoolEventDoc[]) => void;
  onAddDayClick?: (dateStr: string) => void;
  onEventClick?: (event: SchoolEventDoc, dateStr: string) => void;
  copyActionLabel?: string;
  onCopyEvent?: (event: SchoolEventDoc) => void;
  onScheduleHover: (
    anchorEl: HTMLElement,
    build: () => Omit<DayHoverPreviewData, 'anchorRect'> | null
  ) => void;
  onClearHover: () => void;
  buildDayHoverPayload: (
    dateStr: string,
    nonStudent: NonStudentDay | undefined,
    dayEvents: SchoolEventDoc[]
  ) => Omit<DayHoverPreviewData, 'anchorRect'>;
  arrangeMode?: boolean;
  arrangeBusy?: boolean;
  pickedSource?: { eventId: string; anchorDate: string } | null;
  dragSource?: { eventId: string; anchorDate: string } | null;
  dragOverTarget?: { dateStr: string; eventId?: string } | null;
  highlightedEventId?: string | null;
  onEventDragStart?: (
    e: DragEvent<HTMLElement>,
    event: SchoolEventDoc,
    anchorDate: string
  ) => void;
  onEventDragEnd?: () => void;
  onEventDragOver?: (
    e: DragEvent<HTMLElement>,
    dateStr: string,
    eventId: string
  ) => void;
  onEventDrop?: (
    e: DragEvent<HTMLElement>,
    dateStr: string,
    eventId: string
  ) => void;
  onDayDragOver?: (e: DragEvent<HTMLElement>, dateStr: string) => void;
  onDayDragLeave?: (e: DragEvent<HTMLElement>, dateStr: string) => void;
  onDayDrop?: (e: DragEvent<HTMLElement>, dateStr: string) => void;
}

export function SchoolEventWeekGrid({
  weeks,
  dayHeaders,
  showWeekends,
  events,
  eventsByDate,
  nonStudentMap,
  todayIso,
  compact = false,
  canEdit = false,
  keyPrefix = 'sc',
  onDayClick,
  onAddDayClick,
  onEventClick,
  copyActionLabel,
  onCopyEvent,
  onScheduleHover,
  onClearHover,
  buildDayHoverPayload,
  arrangeMode = false,
  arrangeBusy = false,
  pickedSource = null,
  dragSource = null,
  dragOverTarget = null,
  highlightedEventId = null,
  onEventDragStart,
  onEventDragEnd,
  onEventDragOver,
  onEventDrop,
  onDayDragOver,
  onDayDragLeave,
  onDayDrop,
}: SchoolEventWeekGridProps) {
  const [hoveredDate, setHoveredDate] = useState<string | null>(null);

  const nonStudentDateSet = useMemo(
    () => new Set(nonStudentMap.keys()),
    [nonStudentMap]
  );

  const weekLanesList = useMemo(
    () =>
      weeks.map((week) =>
        buildSchoolWeekLanes(week, events, showWeekends, nonStudentDateSet)
      ),
    [weeks, events, showWeekends, nonStudentDateSet]
  );

  const scheduleInfoByEventId = useMemo(() => {
    const map = new Map<string, SchoolEventScheduleInfo>();
    for (const ev of events) {
      map.set(ev.id, analyzeSchoolEventSchedule(ev.dates, nonStudentDateSet));
    }
    return map;
  }, [events, nonStudentDateSet]);

  const gridColsClass = showWeekends ? 'grid-cols-7' : 'grid-cols-5';

  return (
    <>
      <div className={`grid border-b border-slate-200 bg-slate-50 ${gridColsClass}`}>
        {dayHeaders.map((day) => (
          <div
            key={`${keyPrefix}-hdr-${day}`}
            className={`${
              compact ? 'px-2 py-1.5 text-[11px]' : 'px-3 py-2 text-xs'
            } font-semibold text-slate-600 border-r last:border-r-0 border-slate-200`}
          >
            {day}
          </div>
        ))}
      </div>

      <div className="divide-y divide-slate-200">
        {weeks.map((week, wIdx) => {
          const lanes = weekLanesList[wIdx] || [];
          return (
            <div
              key={`${keyPrefix}-w-${wIdx}`}
              className={`relative ${
                compact ? 'min-h-[120px]' : 'min-h-[144px]'
              } flex flex-col break-inside-avoid`}
            >
              {/* Layer 1: Day column backgrounds, vertical dividers, stripes & day-level click/hover */}
              <div
                className={`absolute inset-0 grid ${gridColsClass} divide-x divide-slate-200`}
              >
                {week.map((cell) => {
                  const nonStudent = nonStudentMap.get(cell.dateStr);
                  const nsStyle = nonStudent ? getNonStudentCellStyle(nonStudent) : null;
                  const dayEvents = eventsByDate.get(cell.dateStr) || [];
                  const clickable = arrangeMode
                    ? Boolean(pickedSource && !arrangeBusy && onDayClick)
                    : Boolean(onDayClick && (dayEvents.length > 0 || canEdit));
                  const isDayDropTarget = Boolean(
                    arrangeMode &&
                      dragOverTarget &&
                      dragOverTarget.dateStr === cell.dateStr &&
                      !dragOverTarget.eventId
                  );

                  const cellSurface = nsStyle
                    ? nsStyle.cell
                    : cell.isCurrentMonth
                    ? cell.isWeekend
                      ? clickable
                        ? 'bg-slate-50/60 hover:bg-slate-100/70'
                        : 'bg-slate-50/60'
                      : clickable
                      ? 'bg-white hover:bg-slate-50/80'
                      : 'bg-white'
                    : clickable
                    ? 'bg-slate-50/90 text-slate-400 hover:bg-slate-100/70'
                    : 'bg-slate-50/90 text-slate-400';

                  return (
                    <div
                      key={`${keyPrefix}-bg-${cell.dateStr}`}
                      onClick={
                        clickable
                          ? () => {
                              setHoveredDate(null);
                              onClearHover();
                              onDayClick?.(cell.dateStr, dayEvents);
                            }
                          : undefined
                      }
                      onDragOver={
                        arrangeMode
                          ? (e) => {
                              onDayDragOver?.(e, cell.dateStr);
                            }
                          : undefined
                      }
                      onDragLeave={
                        arrangeMode
                          ? (e) => {
                              onDayDragLeave?.(e, cell.dateStr);
                            }
                          : undefined
                      }
                      onDrop={
                        arrangeMode
                          ? (e) => {
                              onDayDrop?.(e, cell.dateStr);
                            }
                          : undefined
                      }
                      onMouseEnter={(e) => {
                        if (canEdit && onAddDayClick && !arrangeMode) {
                          setHoveredDate(cell.dateStr);
                        }
                        onScheduleHover(e.currentTarget, () =>
                          buildDayHoverPayload(cell.dateStr, nonStudent, dayEvents)
                        );
                      }}
                      onMouseLeave={() => {
                        setHoveredDate((prev) =>
                          prev === cell.dateStr ? null : prev
                        );
                        onClearHover();
                      }}
                      className={`relative transition-colors ${
                        clickable ? 'cursor-pointer' : ''
                      } ${cellSurface} ${
                        isDayDropTarget
                          ? 'ring-2 ring-inset ring-indigo-500 bg-indigo-50/40'
                          : ''
                      } ${!cell.isCurrentMonth ? 'opacity-80' : ''}`}
                    >
                      {nsStyle && (
                        <span
                          aria-hidden="true"
                          className={`absolute top-0 left-0 right-0 h-1 ${nsStyle.stripe}`}
                        />
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Layer 2: Shared Day Header Row + Aligned Horizontal Event Lanes */}
              <div className="relative z-10 flex-1 flex flex-col pb-2 pointer-events-none">
                <div className={`grid ${gridColsClass}`}>
                  {week.map((cell) => {
                    const nonStudent = nonStudentMap.get(cell.dateStr);
                    const nsStyle = nonStudent ? getNonStudentCellStyle(nonStudent) : null;
                    const isToday = Boolean(todayIso && cell.dateStr === todayIso);
                    const showAddBtn = Boolean(
                      canEdit && onAddDayClick && !arrangeMode
                    );
                    const isHovered = hoveredDate === cell.dateStr;

                    return (
                      <div
                        key={`${keyPrefix}-c-${cell.dateStr}`}
                        className={`${
                          compact ? 'px-2 pt-2 pb-1' : 'px-2 pt-2 pb-1.5'
                        } space-y-1 min-w-0`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span
                            className={`inline-flex items-center justify-center font-semibold tabular-nums ${
                              compact ? 'text-[11px]' : 'text-xs'
                            } ${
                              isToday
                                ? compact
                                  ? 'w-5 h-5 rounded-full bg-indigo-600 text-white'
                                  : 'w-6 h-6 rounded-full bg-indigo-600 text-white'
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
                                className={`inline-flex items-center rounded font-semibold leading-none whitespace-nowrap ${
                                  compact
                                    ? 'px-1 py-0.5 text-[9px]'
                                    : 'px-1.5 py-0.5 text-[10px]'
                                } ${nsStyle.badge}`}
                              >
                                {nsStyle.short}
                              </span>
                            )}
                            {showAddBtn && (
                              <button
                                type="button"
                                title={`Add event on ${formatShortDate(cell.dateStr)}`}
                                aria-label={`Add event on ${formatShortDate(cell.dateStr)}`}
                                onMouseEnter={() => setHoveredDate(cell.dateStr)}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setHoveredDate(null);
                                  onClearHover();
                                  onAddDayClick?.(cell.dateStr);
                                }}
                                className={`no-print pointer-events-auto inline-flex items-center justify-center w-5 h-5 rounded bg-white/90 border border-slate-200 text-slate-600 hover:text-indigo-700 hover:border-indigo-300 transition-opacity cursor-pointer ${
                                  isHovered
                                    ? 'opacity-100'
                                    : 'opacity-0 focus:opacity-100'
                                }`}
                              >
                                <Plus className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </div>

                        {nonStudent && (
                          <p
                            data-hover-truncate="true"
                            className={`font-semibold leading-snug line-clamp-2 ${
                              compact
                                ? 'text-[10px] text-slate-600'
                                : 'text-[11px] text-slate-700'
                            }`}
                          >
                            {nonStudent.label}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>

                {lanes.length > 0 && (
                  <div className="space-y-1">
                    {lanes.map((laneSegments, laneIdx) => (
                      <div
                        key={`${keyPrefix}-l-${wIdx}-${laneIdx}`}
                        className={`grid ${gridColsClass} items-stretch`}
                      >
                        {laneSegments.map((seg) => {
                          const ev = seg.event;
                          const visuals = getSchoolEventVisuals(ev);
                          const scheduleInfo = scheduleInfoByEventId.get(ev.id);
                          const isRepeatingEvent = scheduleInfo?.kind === 'repeat';
                          const isMultiSpan = seg.span >= 2;
                          const isMultiDayEvent = (ev.dates?.length || 0) > 1;
                          const maxTagsToShow = compact && seg.span <= 2 ? 1 : 2;
                          const dayIdx =
                            isMultiDayEvent && !isRepeatingEvent && !isMultiSpan
                              ? ev.dates.indexOf(seg.startDateStr) + 1
                              : 0;

                          const barInner = isMultiSpan ? (
                            <div className="flex items-center justify-between gap-2 min-w-0 w-full">
                              {seg.continuesFromPrevWeek && (
                                <span
                                  className={`text-[10px] font-bold shrink-0 ${visuals.metaClass}`}
                                  aria-label="Continues from previous week"
                                >
                                  ←
                                </span>
                              )}
                              <div className="flex items-center justify-center gap-1.5 min-w-0 flex-1">
                                {ev.tags.slice(0, maxTagsToShow).map((tag) => {
                                  const tTheme = getSchoolEventTagTheme(tag);
                                  return (
                                    <span
                                      key={tag}
                                      className={`px-1.5 py-0.5 rounded text-[9px] font-bold leading-none whitespace-nowrap shrink-0 ${tTheme.badgeClasses}`}
                                    >
                                      {tag}
                                    </span>
                                  );
                                })}
                                {ev.tags.length > maxTagsToShow && (
                                  <span className={`text-[9px] font-semibold shrink-0 ${visuals.metaClass}`}>
                                    +{ev.tags.length - maxTagsToShow}
                                  </span>
                                )}
                                <span
                                  data-hover-truncate="true"
                                  className={`${
                                    compact ? 'text-[11px]' : 'text-xs'
                                  } font-semibold ${visuals.titleClass} truncate`}
                                >
                                  {ev.title}
                                </span>
                              </div>

                              <div className={`flex items-center gap-1.5 shrink-0 text-[10px] ${visuals.metaClass} tabular-nums`}>
                                {ev.location && (!compact || seg.span >= 3) && (
                                  <span className="hidden sm:inline-flex items-center gap-0.5 max-w-[110px] truncate">
                                    <MapPin className="w-2.5 h-2.5 shrink-0" />
                                    <span className="truncate">{ev.location}</span>
                                  </span>
                                )}
                                {isRepeatingEvent ? (
                                  <span
                                    title={scheduleInfo?.summaryLabel}
                                    className={`inline-flex items-center gap-0.5 font-medium ${visuals.metaClass} whitespace-nowrap`}
                                  >
                                    <Repeat className="w-2.5 h-2.5 shrink-0" />
                                    {!compact && scheduleInfo?.shortRepeatLabel ? (
                                      <span>{scheduleInfo.shortRepeatLabel}</span>
                                    ) : null}
                                  </span>
                                ) : isMultiDayEvent ? (
                                  <span className={`font-medium ${visuals.metaClass} whitespace-nowrap`}>
                                    {seg.continuesFromPrevWeek ||
                                    seg.continuesToNextWeek
                                      ? `${formatShortDate(ev.startDate)}–${formatShortDate(ev.endDate)}`
                                      : `${ev.dates.length}d`}
                                  </span>
                                ) : null}
                                {ev.links && ev.links.length > 0 && (
                                  <span className={`inline-flex items-center gap-0.5 ${visuals.linkClass} font-medium`}>
                                    <Link2 className="w-2.5 h-2.5" />
                                    {ev.links.length}
                                  </span>
                                )}
                                {seg.continuesToNextWeek && (
                                  <span
                                    className={`text-[10px] font-bold ${visuals.metaClass} shrink-0`}
                                    aria-label="Continues next week"
                                  >
                                    →
                                  </span>
                                )}
                                {!arrangeMode && onCopyEvent && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onClearHover();
                                      onCopyEvent(ev);
                                    }}
                                    title={copyActionLabel || 'Copy event'}
                                    className="no-print inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white border border-indigo-200 text-[10px] font-semibold text-indigo-700 hover:bg-indigo-50 cursor-pointer whitespace-nowrap"
                                  >
                                    <Copy className="w-2.5 h-2.5" />
                                    Copy
                                  </button>
                                )}
                              </div>
                            </div>
                          ) : (
                            <div className="space-y-0.5 w-full">
                              {ev.tags.length > 0 && (
                                <div className="flex flex-wrap items-center gap-1">
                                  {ev.tags.slice(0, maxTagsToShow).map((tag) => {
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
                                  {ev.tags.length > maxTagsToShow && (
                                    <span className={`text-[9px] font-semibold ${visuals.metaClass}`}>
                                      +{ev.tags.length - maxTagsToShow}
                                    </span>
                                  )}
                                </div>
                              )}

                              <div className="flex items-start justify-between gap-1">
                                <p
                                  data-hover-truncate="true"
                                  className={`${
                                    compact ? 'text-[11px]' : 'text-xs'
                                  } font-semibold ${visuals.titleClass} leading-snug line-clamp-2 min-w-0`}
                                >
                                  {ev.title}
                                </p>
                                {isRepeatingEvent && (
                                  <span
                                    title={scheduleInfo?.summaryLabel}
                                    aria-label={
                                      scheduleInfo?.shortRepeatLabel || 'Repeating event'
                                    }
                                    className={`shrink-0 mt-0.5 ${visuals.iconClass}`}
                                  >
                                    <Repeat className="w-2.5 h-2.5" />
                                  </span>
                                )}
                              </div>

                              {(ev.location ||
                                (!isRepeatingEvent && isMultiDayEvent) ||
                                (ev.links?.length || 0) > 0) && (
                                <div className={`flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] ${visuals.metaClass} tabular-nums`}>
                                  {ev.location && (
                                    <span className="inline-flex items-center gap-0.5 truncate max-w-full">
                                      <MapPin className="w-2.5 h-2.5 shrink-0" />
                                      <span className="truncate">{ev.location}</span>
                                    </span>
                                  )}
                                  {!isRepeatingEvent && isMultiDayEvent && dayIdx > 0 && (
                                    <span className={`font-medium ${visuals.metaClass}`}>
                                      Day {dayIdx}/{ev.dates.length}
                                    </span>
                                  )}
                                  {ev.links && ev.links.length > 0 && (
                                    <span className={`inline-flex items-center gap-0.5 ${visuals.linkClass} font-medium`}>
                                      <Link2 className="w-2.5 h-2.5" />
                                      {ev.links.length}
                                    </span>
                                  )}
                                </div>
                              )}

                              {!arrangeMode && onCopyEvent && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onClearHover();
                                    onCopyEvent(ev);
                                  }}
                                  className="no-print mt-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white border border-indigo-200 text-[10px] font-semibold text-indigo-700 hover:bg-indigo-50 cursor-pointer"
                                >
                                  <Copy className="w-2.5 h-2.5" />
                                  {copyActionLabel || 'Copy'}
                                </button>
                              )}
                            </div>
                          );

                          const isPicked = Boolean(
                            arrangeMode &&
                              pickedSource &&
                              pickedSource.eventId === ev.id &&
                              pickedSource.anchorDate === seg.startDateStr
                          );
                          const isDragged = Boolean(
                            arrangeMode &&
                              dragSource &&
                              dragSource.eventId === ev.id &&
                              dragSource.anchorDate === seg.startDateStr
                          );
                          const isHighlightedEvent = Boolean(
                            arrangeMode &&
                              highlightedEventId === ev.id &&
                              !isPicked &&
                              !isDragged
                          );
                          const isDragOverEvent = Boolean(
                            arrangeMode &&
                              dragOverTarget?.eventId === ev.id &&
                              dragOverTarget.dateStr === seg.startDateStr
                          );
                          const arrangeRingClass =
                            isPicked || isDragged
                              ? 'ring-2 ring-offset-1 ring-indigo-600 shadow-sm'
                              : isDragOverEvent
                              ? 'outline-2 outline-dashed outline-indigo-600 outline-offset-1'
                              : isHighlightedEvent
                              ? 'ring-2 ring-offset-1 ring-indigo-400'
                              : '';

                          const barSurfaceClass = `w-full min-w-0 overflow-hidden ${
                            isMultiSpan ? 'text-center' : 'text-left'
                          } rounded-md border ${
                            compact ? 'px-1.5 py-1' : 'px-2 py-1'
                          } transition-colors flex items-center ${visuals.cardClasses} ${arrangeRingClass}`;

                          const barCursorClass = arrangeMode
                            ? arrangeBusy
                              ? 'cursor-wait opacity-75'
                              : pickedSource
                              ? 'cursor-pointer'
                              : 'cursor-grab active:cursor-grabbing'
                            : 'cursor-pointer';

                          return (
                            <div
                              key={`${ev.id}-${seg.startCol}`}
                              className={`${COL_START_CLASSES[seg.startCol]} ${
                                COL_SPAN_CLASSES[seg.span]
                              } row-start-1 px-1 min-w-0 flex pointer-events-auto`}
                            >
                              {onEventClick ? (
                                <button
                                  type="button"
                                  style={visuals.cardStyle}
                                  draggable={Boolean(arrangeMode && !arrangeBusy)}
                                  onDragStart={
                                    arrangeMode
                                      ? (e) => {
                                          onClearHover();
                                          onEventDragStart?.(
                                            e,
                                            ev,
                                            seg.startDateStr
                                          );
                                        }
                                      : undefined
                                  }
                                  onDragEnd={
                                    arrangeMode
                                      ? () => onEventDragEnd?.()
                                      : undefined
                                  }
                                  onDragOver={
                                    arrangeMode
                                      ? (e) => {
                                          e.stopPropagation();
                                          onEventDragOver?.(
                                            e,
                                            seg.startDateStr,
                                            ev.id
                                          );
                                        }
                                      : undefined
                                  }
                                  onDrop={
                                    arrangeMode
                                      ? (e) => {
                                          e.stopPropagation();
                                          onEventDrop?.(
                                            e,
                                            seg.startDateStr,
                                            ev.id
                                          );
                                        }
                                      : undefined
                                  }
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onClearHover();
                                    onEventClick(ev, seg.startDateStr);
                                  }}
                                  onMouseEnter={(e) => {
                                    setHoveredDate(null);
                                    onScheduleHover(e.currentTarget, () =>
                                      buildDayHoverPayload(
                                        seg.startDateStr,
                                        nonStudentMap.get(seg.startDateStr),
                                        [ev]
                                      )
                                    );
                                  }}
                                  onMouseLeave={onClearHover}
                                  className={`${barSurfaceClass} ${barCursorClass} focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500`}
                                >
                                  {arrangeMode && (
                                    <GripVertical
                                      className={`w-3 h-3 shrink-0 mr-1 ${visuals.iconClass}`}
                                    />
                                  )}
                                  {barInner}
                                </button>
                              ) : (
                                <div
                                  style={visuals.cardStyle}
                                  onMouseEnter={(e) => {
                                    setHoveredDate(null);
                                    onScheduleHover(e.currentTarget, () =>
                                      buildDayHoverPayload(
                                        seg.startDateStr,
                                        nonStudentMap.get(seg.startDateStr),
                                        [ev]
                                      )
                                    );
                                  }}
                                  onMouseLeave={onClearHover}
                                  className={barSurfaceClass}
                                >
                                  {barInner}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}

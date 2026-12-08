import {
  AlertTriangle,
  BookOpen,
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  FlaskConical,
  Link2,
  Lock,
  Plus,
  Printer,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type {
  CalendarDoc,
  CourseTeacherDoc,
  CourseUnitDoc,
  EntryDoc,
  LabEquipmentDoc,
  NgssFilter,
  NonStudentDay,
  SchoolYearConfigDoc,
  StandardDoc,
  TeacherEntryDoc,
} from '../types/pacing';
import {
  buildWeekCells,
  entryHasAnyContent,
  findLabBookingConflicts,
  formatShortDate,
  getQuarterForDate,
  getTodayIso,
  getUnitsForDate,
  hasLabDayTag,
  isEntryDateLocked,
  LAB_ROOM_LABELS,
  matchesNgssFilter,
  resolveEntryLabRoom,
  shiftWeekDate,
  TEACHER_COLOR_THEMES,
  teacherEntryToEntryDoc,
} from '../utils/calendarUtils';
import { CourseComboBadge } from './CourseComboBadge';
import { DayTagBadge } from './DayTagBadge';
import { StandardCodePill } from './StandardBadge';

interface TeacherCourseAssignment {
  teacherDoc: CourseTeacherDoc;
  calendar: CalendarDoc;
}

interface WeekAgendaViewProps {
  mode: 'course' | 'teacher';
  yearConfig: SchoolYearConfigDoc;
  weekAnchorDate: string;
  onChangeWeekAnchorDate: (nextMondayStr: string) => void;
  showWeekends: boolean;
  ngssFilter: NgssFilter;
  calendars: CalendarDoc[];
  entries: EntryDoc[];
  courseTeachers: CourseTeacherDoc[];
  teacherEntries: TeacherEntryDoc[];
  standards: StandardDoc[];
  labEquipment?: LabEquipmentDoc[];
  courseUnits?: CourseUnitDoc[];
  // Course mode props
  calendar?: CalendarDoc;
  resolvedViewTeacherId?: string | null;
  activeTeacher?: CourseTeacherDoc | null;
  isRollUpMode?: boolean;
  overlayShowShared?: boolean;
  overlayColleagueIds?: string[];
  onSelectDate?: (dateStr: string, targetTeacherId?: string | 'shared') => void;
  // Teacher mode props
  teacherDisplayName?: string;
  teacherAssignments?: TeacherCourseAssignment[];
  showSharedOverlay?: boolean;
  teacherColleagueOverlays?: Array<{
    calendar: CalendarDoc;
    colleague: CourseTeacherDoc;
  }>;
  onOpenTeacherDay?: (
    calendarId: string,
    dateStr: string,
    targetTeacherId: string | 'shared'
  ) => void;
  onOpenEmptyTeacherDay?: (dateStr: string) => void;
}

interface AgendaEntryBlock {
  key: string;
  calendar: CalendarDoc;
  entry: EntryDoc;
  badgeLabel?: string;
  badgeClasses?: string;
  isSharedMilestone?: boolean;
  teacherId?: string;
  onEdit: () => void;
}

function getWeekdayName(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return '';
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'long' });
}

export function WeekAgendaView({
  mode,
  yearConfig,
  weekAnchorDate,
  onChangeWeekAnchorDate,
  showWeekends,
  ngssFilter,
  calendars,
  entries,
  courseTeachers,
  teacherEntries,
  standards,
  labEquipment = [],
  courseUnits = [],
  calendar,
  resolvedViewTeacherId = null,
  activeTeacher = null,
  isRollUpMode = false,
  overlayShowShared = true,
  overlayColleagueIds = [],
  onSelectDate,
  teacherDisplayName,
  teacherAssignments = [],
  showSharedOverlay = true,
  teacherColleagueOverlays = [],
  onOpenTeacherDay,
  onOpenEmptyTeacherDay,
}: WeekAgendaViewProps) {
  const [showStdDescriptions, setShowStdDescriptions] = useState(true);
  const todayIso = getTodayIso();

  const weekCells = useMemo(
    () => buildWeekCells(weekAnchorDate, showWeekends),
    [weekAnchorDate, showWeekends]
  );

  const nonStudentMap = useMemo(() => {
    const map = new Map<string, NonStudentDay>();
    for (const ns of yearConfig.nonStudentDays) map.set(ns.date, ns);
    return map;
  }, [yearConfig.nonStudentDays]);

  const standardById = useMemo(() => {
    const map = new Map<string, StandardDoc>();
    for (const s of standards) map.set(s.id, s);
    return map;
  }, [standards]);

  const labEquipmentById = useMemo(() => {
    const map = new Map<string, LabEquipmentDoc>();
    for (const item of labEquipment) map.set(item.id, item);
    return map;
  }, [labEquipment]);

  const calendarById = useMemo(() => {
    const map = new Map<string, CalendarDoc>();
    for (const c of calendars) map.set(c.id, c);
    return map;
  }, [calendars]);

  const courseTeachersForCal = useMemo(() => {
    if (!calendar) return [];
    return courseTeachers
      .filter((t) => t.calendarId === calendar.id)
      .sort((a, b) => a.order - b.order || a.displayName.localeCompare(b.displayName));
  }, [courseTeachers, calendar]);

  const entriesByCalAndDate = useMemo(() => {
    const map = new Map<string, EntryDoc>();
    for (const e of entries) {
      map.set(`${e.calendarId}::${e.date}`, e);
    }
    return map;
  }, [entries]);

  const teacherEntriesByCalTeacherDate = useMemo(() => {
    const map = new Map<string, TeacherEntryDoc>();
    for (const te of teacherEntries) {
      map.set(`${te.calendarId}::${te.teacherId}::${te.date}`, te);
    }
    return map;
  }, [teacherEntries]);

  const weekStartStr = weekCells[0]?.dateStr || weekAnchorDate;
  const weekEndStr = weekCells[weekCells.length - 1]?.dateStr || weekAnchorDate;
  const weekYear = weekEndStr.slice(0, 4);

  const weekQuarters = useMemo(() => {
    const qs = new Set<string>();
    for (const c of weekCells) {
      const q = getQuarterForDate(c.dateStr, yearConfig.quarters);
      if (q) qs.add(q);
    }
    return Array.from(qs);
  }, [weekCells, yearConfig.quarters]);

  const canGoToToday = useMemo(() => {
    const startBound = `${yearConfig.startMonth}-01`;
    const [ey, em] = yearConfig.endMonth.split('-').map(Number);
    const lastDay = ey && em ? new Date(ey, em, 0).getDate() : 30;
    const endBound = `${yearConfig.endMonth}-${String(lastDay).padStart(2, '0')}`;
    return todayIso >= startBound && todayIso <= endBound;
  }, [yearConfig.startMonth, yearConfig.endMonth, todayIso]);

  const headerTitle =
    mode === 'teacher'
      ? `${teacherDisplayName || 'Teacher'} — Weekly Sub Plan`
      : `${calendar?.name || 'Course'}${
          activeTeacher
            ? ` (${activeTeacher.displayName})`
            : resolvedViewTeacherId === '__shared__'
            ? ' (Shared Milestones)'
            : ''
        }`;

  const getBlocksForDate = (dateStr: string): AgendaEntryBlock[] => {
    const blocks: AgendaEntryBlock[] = [];

    if (mode === 'course' && calendar) {
      const sharedEntry = entriesByCalAndDate.get(`${calendar.id}::${dateStr}`);
      const sharedHasContent = Boolean(sharedEntry && entryHasAnyContent(sharedEntry));

      if (isRollUpMode) {
        if (sharedHasContent && sharedEntry) {
          blocks.push({
            key: `shared-${sharedEntry.id}`,
            calendar,
            entry: sharedEntry,
            badgeLabel: 'Shared Milestone',
            badgeClasses: 'bg-slate-800 text-white border-slate-800',
            isSharedMilestone: true,
            onEdit: () => onSelectDate?.(dateStr, 'shared'),
          });
        }
        for (const ct of courseTeachersForCal) {
          const te = teacherEntriesByCalTeacherDate.get(
            `${calendar.id}::${ct.id}::${dateStr}`
          );
          if (!te || !entryHasAnyContent(te)) continue;
          const theme = TEACHER_COLOR_THEMES[ct.colorKey] || TEACHER_COLOR_THEMES.sky;
          blocks.push({
            key: `teacher-${te.id}`,
            calendar,
            entry: teacherEntryToEntryDoc(te),
            badgeLabel: ct.displayName,
            badgeClasses: `${theme.badgeBg} ${theme.badgeText} ${theme.badgeBorder}`,
            teacherId: ct.id,
            onEdit: () => onSelectDate?.(dateStr, ct.id),
          });
        }
      } else if (activeTeacher) {
        if (overlayShowShared && sharedHasContent && sharedEntry) {
          blocks.push({
            key: `shared-${sharedEntry.id}`,
            calendar,
            entry: sharedEntry,
            badgeLabel: 'Shared Milestone',
            badgeClasses: 'bg-slate-800 text-white border-slate-800',
            isSharedMilestone: true,
            onEdit: () => onSelectDate?.(dateStr, 'shared'),
          });
        }
        const te = teacherEntriesByCalTeacherDate.get(
          `${calendar.id}::${activeTeacher.id}::${dateStr}`
        );
        if (te && entryHasAnyContent(te)) {
          const theme =
            TEACHER_COLOR_THEMES[activeTeacher.colorKey] || TEACHER_COLOR_THEMES.sky;
          blocks.push({
            key: `teacher-${te.id}`,
            calendar,
            entry: teacherEntryToEntryDoc(te),
            badgeLabel: activeTeacher.displayName,
            badgeClasses: `${theme.badgeBg} ${theme.badgeText} ${theme.badgeBorder}`,
            teacherId: activeTeacher.id,
            onEdit: () => onSelectDate?.(dateStr, activeTeacher.id),
          });
        }
        if (overlayColleagueIds.length > 0) {
          for (const col of courseTeachersForCal) {
            if (col.id === activeTeacher.id || !overlayColleagueIds.includes(col.id)) {
              continue;
            }
            const cte = teacherEntriesByCalTeacherDate.get(
              `${calendar.id}::${col.id}::${dateStr}`
            );
            if (!cte || !entryHasAnyContent(cte)) continue;
            const cTheme =
              TEACHER_COLOR_THEMES[col.colorKey] || TEACHER_COLOR_THEMES.emerald;
            blocks.push({
              key: `col-${cte.id}`,
              calendar,
              entry: teacherEntryToEntryDoc(cte),
              badgeLabel: `${col.displayName} (Overlay)`,
              badgeClasses: `${cTheme.badgeBg} ${cTheme.badgeText} ${cTheme.badgeBorder}`,
              teacherId: col.id,
              onEdit: () => onSelectDate?.(dateStr, col.id),
            });
          }
        }
      } else if (sharedHasContent && sharedEntry) {
        blocks.push({
          key: `course-${sharedEntry.id}`,
          calendar,
          entry: sharedEntry,
          onEdit: () =>
            onSelectDate?.(
              dateStr,
              resolvedViewTeacherId === '__shared__' ? 'shared' : undefined
            ),
        });
      }
    } else if (mode === 'teacher') {
      for (const assignment of teacherAssignments) {
        if (showSharedOverlay) {
          const sharedEntry = entriesByCalAndDate.get(
            `${assignment.calendar.id}::${dateStr}`
          );
          if (sharedEntry && entryHasAnyContent(sharedEntry)) {
            blocks.push({
              key: `tshared-${sharedEntry.id}`,
              calendar: assignment.calendar,
              entry: sharedEntry,
              badgeLabel: `Shared · ${assignment.calendar.name}`,
              badgeClasses: 'bg-slate-800 text-white border-slate-800',
              isSharedMilestone: true,
              onEdit: () =>
                onOpenTeacherDay?.(assignment.calendar.id, dateStr, 'shared'),
            });
          }
        }

        const te = teacherEntriesByCalTeacherDate.get(
          `${assignment.calendar.id}::${assignment.teacherDoc.id}::${dateStr}`
        );
        if (te && entryHasAnyContent(te)) {
          const theme =
            TEACHER_COLOR_THEMES[assignment.teacherDoc.colorKey] ||
            TEACHER_COLOR_THEMES.sky;
          blocks.push({
            key: `tmine-${te.id}`,
            calendar: assignment.calendar,
            entry: teacherEntryToEntryDoc(te),
            badgeLabel: assignment.calendar.name,
            badgeClasses: `${theme.badgeBg} ${theme.badgeText} ${theme.badgeBorder}`,
            teacherId: assignment.teacherDoc.id,
            onEdit: () =>
              onOpenTeacherDay?.(
                assignment.calendar.id,
                dateStr,
                assignment.teacherDoc.id
              ),
          });
        }
      }
      if (teacherColleagueOverlays.length > 0) {
        for (const ov of teacherColleagueOverlays) {
          const cte = teacherEntriesByCalTeacherDate.get(
            `${ov.calendar.id}::${ov.colleague.id}::${dateStr}`
          );
          if (!cte || !entryHasAnyContent(cte)) continue;
          const oTheme =
            TEACHER_COLOR_THEMES[ov.colleague.colorKey] ||
            TEACHER_COLOR_THEMES.emerald;
          blocks.push({
            key: `tcol-${ov.calendar.id}-${ov.colleague.id}-${cte.id}`,
            calendar: ov.calendar,
            entry: teacherEntryToEntryDoc(cte),
            badgeLabel:
              teacherAssignments.length > 1
                ? `${ov.colleague.displayName} · ${ov.calendar.name}`
                : `${ov.colleague.displayName} (Overlay)`,
            badgeClasses: `${oTheme.badgeBg} ${oTheme.badgeText} ${oTheme.badgeBorder}`,
            teacherId: ov.colleague.id,
            onEdit: () =>
              onOpenTeacherDay?.(ov.calendar.id, dateStr, ov.colleague.id),
          });
        }
      }
    }

    return blocks;
  };

  const getUnitsForWeekDate = (dateStr: string): CourseUnitDoc[] => {
    if (mode === 'course' && calendar) {
      return getUnitsForDate(
        dateStr,
        courseUnits.filter(
          (u) =>
            u.calendarId === calendar.id &&
            (!activeTeacher || !u.teacherId || u.teacherId === activeTeacher.id)
        )
      );
    }
    if (mode === 'teacher') {
      const assignmentMap = new Map(
        teacherAssignments.map((a) => [a.calendar.id, a.teacherDoc.id])
      );
      return getUnitsForDate(
        dateStr,
        courseUnits.filter((u) => {
          const tId = assignmentMap.get(u.calendarId);
          if (!tId) return false;
          return !u.teacherId || u.teacherId === tId;
        })
      );
    }
    return [];
  };

  const handleEmptyDayClick = (dateStr: string) => {
    if (mode === 'course') {
      const targetTeacher =
        resolvedViewTeacherId === '__shared__'
          ? 'shared'
          : activeTeacher?.id;
      onSelectDate?.(dateStr, targetTeacher);
    } else {
      onOpenEmptyTeacherDay?.(dateStr);
    }
  };

  return (
    <div className="space-y-4">
      {/* Print-Only Week / Sub Plan Header */}
      <div className="hidden print-only border-b border-slate-300 pb-2.5 mb-3">
        <div className="flex items-baseline justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-xl font-bold text-slate-900">{headerTitle}</h1>
              {mode === 'course' && calendar && (
                <CourseComboBadge calendar={calendar} compact />
              )}
            </div>
            <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
              Week of {formatShortDate(weekStartStr)} – {formatShortDate(weekEndStr)},{' '}
              {weekYear} · {yearConfig.label}
              {weekQuarters.length > 0 ? ` · ${weekQuarters.join(' / ')}` : ''}
            </p>
          </div>
          <div className="text-[11px] text-slate-500">
            Weekly Agenda &amp; Substitute Plan
          </div>
        </div>
      </div>

      {/* Week Navigation & Print Controls */}
      <div className="no-print bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onChangeWeekAnchorDate(shiftWeekDate(weekAnchorDate, -1))}
            aria-label="Previous week"
            className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <div className="inline-flex items-center gap-2 px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold text-slate-900 tabular-nums">
            <CalendarIcon className="w-3.5 h-3.5 text-indigo-600" />
            <span>
              {formatShortDate(weekStartStr)} – {formatShortDate(weekEndStr)}, {weekYear}
            </span>
          </div>

          <button
            type="button"
            onClick={() => onChangeWeekAnchorDate(shiftWeekDate(weekAnchorDate, 1))}
            aria-label="Next week"
            className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>

          {canGoToToday && (
            <button
              type="button"
              onClick={() => onChangeWeekAnchorDate(todayIso)}
              className="px-2.5 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg cursor-pointer"
            >
              This Week
            </button>
          )}

          {weekQuarters.length > 0 && (
            <span className="text-xs font-semibold text-slate-500 ml-1 tabular-nums">
              {weekQuarters.join(' / ')}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowStdDescriptions((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
              showStdDescriptions
                ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            {showStdDescriptions ? 'Standard Text Shown' : 'Compact Standards'}
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            Print Week / Sub Plan
          </button>
        </div>
      </div>

      {/* Structured 5-Day (or 7-Day) Agenda Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-200 print-calendar-grid">
        {weekCells.map((cell) => {
          const nonStudent = nonStudentMap.get(cell.dateStr);
          const isToday = cell.dateStr === todayIso;
          const blocks = getBlocksForDate(cell.dateStr);
          const dayUnits = getUnitsForWeekDate(cell.dateStr);

          return (
            <div
              key={cell.dateStr}
              className={`grid grid-cols-1 md:grid-cols-[190px_1fr] divide-y md:divide-y-0 md:divide-x divide-slate-200 break-inside-avoid ${
                nonStudent
                  ? nonStudent.type === 'pd'
                    ? 'bg-blue-50/45'
                    : 'bg-amber-50/45'
                  : cell.isWeekend
                  ? 'bg-slate-50/60'
                  : 'bg-white'
              }`}
            >
              {/* Left Column: Day & Date */}
              <div className="p-4 flex flex-col justify-between gap-2 bg-slate-50/50">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900">
                      {getWeekdayName(cell.dateStr)}
                    </span>
                    {isToday && (
                      <span className="px-1.5 py-0.5 text-[10px] font-bold rounded bg-indigo-600 text-white">
                        Today
                      </span>
                    )}
                  </div>
                  <div className="text-base font-bold text-slate-800 tabular-nums">
                    {formatShortDate(cell.dateStr)}
                  </div>

                  {nonStudent && (
                    <div
                      className={`text-xs font-semibold leading-snug pt-0.5 ${
                        nonStudent.type === 'pd' ? 'text-blue-900' : 'text-amber-900'
                      }`}
                    >
                      {nonStudent.type === 'pd'
                        ? 'PD Day'
                        : nonStudent.type === 'holiday'
                        ? 'Holiday'
                        : 'No School'}
                      {' · '}
                      {nonStudent.label}
                    </div>
                  )}

                  {dayUnits.length > 0 && (
                    <div className="pt-1 space-y-1">
                      {dayUnits.map((u) => {
                        const calName =
                          mode === 'teacher'
                            ? calendarById.get(u.calendarId)?.name
                            : undefined;
                        const uTheme =
                          TEACHER_COLOR_THEMES[u.colorKey] ||
                          TEACHER_COLOR_THEMES.indigo;
                        return (
                          <div
                            key={u.id}
                            className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700"
                          >
                            <span
                              className={`w-2 h-2 rounded-full shrink-0 ${uTheme.dotBg}`}
                            />
                            <span className="truncate">
                              {calName ? `${calName}: ${u.title}` : u.title}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => handleEmptyDayClick(cell.dateStr)}
                  className="no-print self-start inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-700 hover:text-indigo-900 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {blocks.length > 0 ? 'Add / Edit' : 'Plan Day'}
                </button>
              </div>

              {/* Right Column: Full Lesson & Sub-Plan Details */}
              <div className="p-4 space-y-3">
                {blocks.length === 0 ? (
                  <>
                    <button
                      type="button"
                      onClick={() => handleEmptyDayClick(cell.dateStr)}
                      className="no-print w-full text-left py-3 px-3 rounded-lg border border-dashed border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/40 text-xs text-slate-500 hover:text-indigo-700 transition-colors cursor-pointer"
                    >
                      {nonStudent
                        ? `No instructional lesson scheduled (${nonStudent.label}). Click to add a note.`
                        : 'No lesson planned for this day — click to add topic, notes, standards, or resource links.'}
                    </button>
                    <div className="hidden print-only text-xs text-slate-400 italic py-2">
                      {nonStudent ? nonStudent.label : 'No lesson scheduled'}
                    </div>
                  </>
                ) : (
                  <div className="divide-y divide-slate-100 space-y-3">
                    {blocks.map((block, bIdx) => {
                      const resolvedStandards = (block.entry.standardIds || [])
                        .map((id) => standardById.get(id))
                        .filter((s): s is StandardDoc =>
                          Boolean(
                            s &&
                              matchesNgssFilter(
                                s,
                                block.calendar.isScience,
                                ngssFilter
                              )
                          )
                        );
                      const isLab =
                        block.calendar.isScience && hasLabDayTag(block.entry.dayTag);
                      const labRoom = isLab
                        ? resolveEntryLabRoom(block.entry, block.calendar)
                        : null;
                      const labItems = isLab
                        ? (block.entry.labEquipmentIds || [])
                            .map((id) => labEquipmentById.get(id))
                            .filter((item): item is LabEquipmentDoc => Boolean(item))
                        : [];
                      const labConflicts =
                        isLab && labRoom
                          ? findLabBookingConflicts({
                              dateStr: cell.dateStr,
                              labRoom,
                              labEquipmentIds: block.entry.labEquipmentIds || [],
                              currentCalendarId: block.calendar.id,
                              currentTeacherId: block.teacherId,
                              calendars,
                              entries,
                              courseTeachers,
                              teacherEntries,
                              labEquipment,
                            })
                          : [];

                      return (
                        <div
                          key={block.key}
                          className={bIdx > 0 ? 'pt-3 space-y-2' : 'space-y-2'}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              {block.badgeLabel && (
                                <span
                                  className={`px-2 py-0.5 rounded border text-[11px] font-bold ${block.badgeClasses}`}
                                >
                                  {block.badgeLabel}
                                </span>
                              )}
                              {block.entry.dayTag && (
                                <DayTagBadge
                                  tag={block.entry.dayTag}
                                  labEquipmentCount={labItems.length}
                                />
                              )}
                              {isEntryDateLocked(block.entry) && (
                                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-800">
                                  <Lock className="w-3 h-3" />
                                  Date Locked
                                </span>
                              )}
                              {labConflicts.length > 0 && (
                                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800">
                                  <AlertTriangle className="w-3.5 h-3.5" />
                                  Lab overlap with{' '}
                                  {labConflicts.map((c) => c.sourceLabel).join(', ')}
                                </span>
                              )}
                            </div>

                            <button
                              type="button"
                              onClick={block.onEdit}
                              className="no-print text-xs font-semibold text-indigo-700 hover:text-indigo-900 cursor-pointer"
                            >
                              Edit
                            </button>
                          </div>

                          <div
                            onClick={block.onEdit}
                            className="cursor-pointer space-y-1.5"
                          >
                            {block.entry.topic ? (
                              <h3 className="text-sm font-bold text-slate-900 leading-snug">
                                {block.entry.topic}
                              </h3>
                            ) : (
                              <p className="text-xs italic text-slate-400">
                                No lesson topic title entered
                              </p>
                            )}

                            {block.entry.notes && (
                              <p className="text-xs text-slate-700 whitespace-pre-line leading-relaxed">
                                {block.entry.notes}
                              </p>
                            )}
                          </div>

                          {/* Lab Room & Equipment Summary */}
                          {isLab && labRoom && (
                            <div className="flex flex-wrap items-center gap-1.5 text-xs text-orange-900 bg-orange-50/70 border border-orange-200 rounded-lg px-2.5 py-1.5">
                              <FlaskConical className="w-3.5 h-3.5 text-orange-600 shrink-0" />
                              <span className="font-semibold">
                                {LAB_ROOM_LABELS[labRoom]}
                              </span>
                              {labItems.length > 0 && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>
                                    {labItems.map((item) => item.name).join(', ')}
                                  </span>
                                </>
                              )}
                            </div>
                          )}

                          {/* Resource Links */}
                          {block.entry.links && block.entry.links.length > 0 && (
                            <div className="flex flex-wrap items-center gap-2 pt-0.5">
                              {block.entry.links.map((lnk, lIdx) => (
                                <a
                                  key={`${lnk.url}-${lIdx}`}
                                  href={lnk.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={(e) => e.stopPropagation()}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200 text-xs font-semibold hover:bg-indigo-100"
                                >
                                  <Link2 className="w-3 h-3 shrink-0" />
                                  <span>{lnk.label}</span>
                                </a>
                              ))}
                            </div>
                          )}

                          {/* Standards */}
                          {resolvedStandards.length > 0 && (
                            <div className="pt-1 space-y-1">
                              {showStdDescriptions ? (
                                <div className="space-y-1">
                                  {resolvedStandards.map((std) => (
                                    <div
                                      key={std.id}
                                      className="flex items-start gap-2 text-xs text-slate-700"
                                    >
                                      <StandardCodePill
                                        code={std.code}
                                        type={std.type}
                                        title={std.description}
                                      />
                                      <span className="leading-snug">
                                        {std.description}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                <div className="flex flex-wrap gap-1">
                                  {resolvedStandards.map((std) => (
                                    <StandardCodePill
                                      key={std.id}
                                      code={std.code}
                                      type={std.type}
                                      title={std.description}
                                    />
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

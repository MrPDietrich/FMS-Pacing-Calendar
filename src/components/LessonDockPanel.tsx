import {
  GripVertical,
  Inbox,
  Layers,
  Lock,
  MousePointerClick,
  Trash2,
} from 'lucide-react';
import { useState, type DragEvent } from 'react';
import type {
  CalendarDoc,
  CourseTeacherDoc,
  LessonDockItemDoc,
  StandardDoc,
} from '../types/pacing';
import {
  formatShortDate,
  hasLockableAssessmentTag,
  TEACHER_COLOR_THEMES,
  type ResolvedPeTeachers,
} from '../utils/calendarUtils';
import { DayTagBadge } from './DayTagBadge';
import { StandardCodePill } from './StandardBadge';

interface LessonDockPanelProps {
  calendar: CalendarDoc;
  items: LessonDockItemDoc[];
  peTeachers?: ResolvedPeTeachers;
  courseTeachers?: CourseTeacherDoc[];
  activeTeacherId?: string | null;
  standardMap: Map<string, StandardDoc>;
  pickedDockId: string | null;
  hasPickedCalendarSource: boolean;
  isDraggingFromCalendar: boolean;
  dockDropOver: boolean;
  busy: boolean;
  onDockDragOver: (e: DragEvent<HTMLDivElement>) => void;
  onDockDragLeave: () => void;
  onDockDrop: (e: DragEvent<HTMLDivElement>) => void;
  onCardDragStart: (e: DragEvent<HTMLDivElement>, item: LessonDockItemDoc) => void;
  onCardDragEnd: () => void;
  onPickDockItem: (item: LessonDockItemDoc) => void;
  onParkPickedCalendarLesson: () => void;
  onDeleteDockItem: (itemId: string) => Promise<void>;
}

export function LessonDockPanel({
  calendar,
  items,
  peTeachers,
  courseTeachers = [],
  activeTeacherId = null,
  standardMap,
  pickedDockId,
  hasPickedCalendarSource,
  isDraggingFromCalendar,
  dockDropOver,
  busy,
  onDockDragOver,
  onDockDragLeave,
  onDockDrop,
  onCardDragStart,
  onCardDragEnd,
  onPickDockItem,
  onParkPickedCalendarLesson,
  onDeleteDockItem,
}: LessonDockPanelProps) {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const courseTeacherMap = new Map<string, CourseTeacherDoc>();
  for (const ct of courseTeachers) {
    if (ct.calendarId === calendar.id) {
      courseTeacherMap.set(ct.id, ct);
    }
  }

  const calendarItems = items
    .filter((item) => {
      if (item.calendarId !== calendar.id) return false;
      if (activeTeacherId === '__shared__') {
        return !item.teacherId;
      }
      if (activeTeacherId) {
        return !item.teacherId || item.teacherId === activeTeacherId;
      }
      return true;
    })
    .sort((a, b) => {
      const aTime = a.updatedAt?.toMillis ? a.updatedAt.toMillis() : 0;
      const bTime = b.updatedAt?.toMillis ? b.updatedAt.toMillis() : 0;
      return bTime - aTime;
    });

  return (
    <aside
      aria-label="Lesson Dock"
      onDragOver={onDockDragOver}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          onDockDragLeave();
        }
      }}
      onDrop={onDockDrop}
      className={`w-full lg:w-80 xl:w-96 shrink-0 bg-white border rounded-xl flex flex-col overflow-hidden lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] transition-colors ${
        dockDropOver
          ? 'border-indigo-600 ring-2 ring-indigo-500/30 bg-indigo-50/20'
          : 'border-slate-200'
      }`}
    >
      {/* Dock Header */}
      <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/90 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="p-1.5 rounded-lg bg-indigo-600 text-white shrink-0">
            <Inbox className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h2 className="text-sm font-bold text-slate-900">Lesson Dock</h2>
              <span className="px-1.5 py-0.5 rounded bg-slate-200/80 text-slate-700 text-[10px] font-bold tabular-nums">
                {calendarItems.length}
              </span>
            </div>
            <p className="text-[11px] text-slate-500 truncate">
              Hold lessons here while rearranging months
            </p>
          </div>
        </div>
      </div>

      {/* Explicit Drop Zone */}
      <div className="p-3 border-b border-slate-100">
        <div
          className={`rounded-lg border-2 border-dashed px-3 py-3 text-center transition-colors ${
            dockDropOver
              ? 'border-indigo-600 bg-indigo-50 text-indigo-900'
              : isDraggingFromCalendar
              ? 'border-indigo-400 bg-indigo-50/50 text-indigo-800'
              : 'border-slate-300 bg-slate-50/70 text-slate-600'
          }`}
        >
          <p className="text-xs font-semibold">
            {dockDropOver
              ? 'Release to park in Lesson Dock'
              : 'Drop any lesson or block here'}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Stays saved across months until you drag or place it back.
          </p>
          {hasPickedCalendarSource && (
            <button
              type="button"
              disabled={busy}
              onClick={onParkPickedCalendarLesson}
              className="mt-2.5 w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer disabled:opacity-50"
            >
              <Inbox className="w-3.5 h-3.5" />
              Park Selected Lesson Here
            </button>
          )}
        </div>
      </div>

      {/* Docked Items List */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
        {calendarItems.length === 0 ? (
          <div className="py-8 px-4 text-center space-y-1.5">
            <Layers className="w-6 h-6 text-slate-300 mx-auto" />
            <p className="text-xs font-semibold text-slate-600">
              Lesson Dock is empty
            </p>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              Drag a day or multi-day block onto the drop zone above, or switch to{' '}
              <span className="font-semibold text-slate-600">
                Replace → Lesson Dock
              </span>{' '}
              to automatically hold displaced events.
            </p>
          </div>
        ) : (
          calendarItems.map((item) => {
            const isPicked = pickedDockId === item.id;
            const uniqueTags = Array.from(
              new Set(item.days.map((d) => d.dayTag).filter(Boolean))
            );
            const combinedTagStr = uniqueTags.join(' + ');
            const uniqueStdIds = Array.from(
              new Set(item.days.flatMap((d) => d.standardIds || []))
            );
            const resolvedStds = uniqueStdIds
              .map((id) => standardMap.get(id))
              .filter((s): s is StandardDoc => Boolean(s));
            const hasLockedDay = item.days.some(
              (d) => d.dateLocked && hasLockableAssessmentTag(d.dayTag)
            );
            const courseTeacher = item.teacherId
              ? courseTeacherMap.get(item.teacherId)
              : undefined;
            const courseTeacherTheme = courseTeacher
              ? TEACHER_COLOR_THEMES[courseTeacher.colorKey] || TEACHER_COLOR_THEMES.sky
              : null;
            const peTeacherLabel =
              !courseTeacher && item.teacherScope === 'johnson'
                ? peTeachers?.teacher1Short || 'Teacher 1'
                : !courseTeacher && item.teacherScope === 'sancen'
                ? peTeachers?.teacher2Short || 'Teacher 2'
                : null;

            return (
              <div
                key={item.id}
                draggable={!busy}
                onDragStart={(e) => onCardDragStart(e, item)}
                onDragEnd={onCardDragEnd}
                className={`group rounded-xl border p-3 bg-white transition-all space-y-2 ${
                  busy
                    ? 'opacity-60 cursor-wait'
                    : isPicked
                    ? 'border-indigo-600 ring-2 ring-indigo-500/30 bg-indigo-50/40 cursor-grab active:cursor-grabbing'
                    : 'border-slate-200 hover:border-slate-300 shadow-2xs cursor-grab active:cursor-grabbing'
                }`}
              >
                <div className="flex items-start gap-2">
                  <GripVertical className="w-4 h-4 text-slate-400 group-hover:text-slate-600 shrink-0 mt-0.5" />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-start justify-between gap-1.5">
                      <p className="text-xs font-bold text-slate-900 leading-snug line-clamp-2">
                        {item.title}
                      </p>
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 text-[10px] font-bold tabular-nums shrink-0">
                        {item.days.length}d
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1">
                      {courseTeacher && courseTeacherTheme && (
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${courseTeacherTheme.badgeBg} ${courseTeacherTheme.badgeText} ${courseTeacherTheme.badgeBorder}`}
                        >
                          {courseTeacher.shortLabel}
                        </span>
                      )}
                      {peTeacherLabel && (
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                            item.teacherScope === 'johnson'
                              ? 'bg-sky-100 text-sky-900 border-sky-200'
                              : 'bg-emerald-100 text-emerald-900 border-emerald-200'
                          }`}
                        >
                          {peTeacherLabel}
                        </span>
                      )}
                      {item.sourceStartDate && (
                        <span className="text-[10px] font-medium text-slate-500">
                          Was {formatShortDate(item.sourceStartDate)}
                        </span>
                      )}
                      {hasLockedDay && (
                        <span
                          title="Contains locked assessment flag"
                          className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-blue-700"
                        >
                          <Lock className="w-2.5 h-2.5" />
                        </span>
                      )}
                    </div>

                    {combinedTagStr && (
                      <div className="pt-0.5">
                        <DayTagBadge tag={combinedTagStr} />
                      </div>
                    )}

                    {resolvedStds.length > 0 && (
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {resolvedStds.slice(0, 4).map((std) => (
                          <StandardCodePill
                            key={std.id}
                            code={std.code}
                            type={std.type}
                            title={`${std.code}: ${std.description}`}
                          />
                        ))}
                        {resolvedStds.length > 4 && (
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-semibold tabular-nums">
                            +{resolvedStds.length - 4}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Card Action Row */}
                <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onPickDockItem(item)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md border transition-colors cursor-pointer ${
                      isPicked
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-indigo-50 hover:text-indigo-800 hover:border-indigo-200'
                    }`}
                  >
                    <MousePointerClick className="w-3 h-3" />
                    {isPicked ? 'Click a Date...' : 'Place on Date'}
                  </button>

                  {confirmDeleteId === item.id ? (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={deletingId === item.id}
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-2 py-1 text-[11px] font-semibold text-slate-600 bg-white border border-slate-200 rounded hover:bg-slate-50 cursor-pointer"
                      >
                        Keep
                      </button>
                      <button
                        type="button"
                        disabled={deletingId === item.id}
                        onClick={async () => {
                          setDeletingId(item.id);
                          try {
                            await onDeleteDockItem(item.id);
                            setConfirmDeleteId(null);
                          } finally {
                            setDeletingId(null);
                          }
                        }}
                        className="px-2 py-1 text-[11px] font-semibold text-white bg-red-600 hover:bg-red-700 rounded cursor-pointer disabled:opacity-50"
                      >
                        {deletingId === item.id ? '...' : 'Discard'}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirmDeleteId(item.id)}
                      title="Remove from Lesson Dock"
                      className="p-1 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}

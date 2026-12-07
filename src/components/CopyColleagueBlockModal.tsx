import { Calendar, CheckCircle2, Copy, Layers, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type {
  CalendarDoc,
  CourseTeacherDoc,
  LabRoomId,
  LessonLink,
  SchoolYearConfigDoc,
  StandardDoc,
  TeacherEntryDoc,
} from '../types/pacing';
import {
  findContiguousTeacherEntrySeries,
  formatLongDate,
  formatShortDate,
  getSchoolYearDateBounds,
  TEACHER_COLOR_THEMES,
} from '../utils/calendarUtils';
import { DayTagBadge } from './DayTagBadge';

export interface CopyColleagueSourceDay {
  date: string;
  topic: string;
  notes: string;
  dayTag?: string;
  links?: LessonLink[];
  standardIds: string[];
  labRoom?: LabRoomId;
  labEquipmentIds?: string[];
  dateLocked?: boolean;
}

interface CopyColleagueBlockModalProps {
  open: boolean;
  calendar: CalendarDoc | undefined;
  yearConfig: SchoolYearConfigDoc;
  sourceTeacher: CourseTeacherDoc | undefined;
  sourceDate: string;
  allTeacherEntries: TeacherEntryDoc[];
  standards?: StandardDoc[];
  targetTeachers: CourseTeacherDoc[];
  defaultTargetTeacherId?: string;
  onClose: () => void;
  onCopy: (params: {
    calendarId: string;
    sourceDays: CopyColleagueSourceDay[];
    targetTeacherId: string;
    targetStartDate: string;
    overwriteExisting: boolean;
  }) => Promise<{ copiedCount: number; startDate: string; endDate: string }>;
}

export function CopyColleagueBlockModal({
  open,
  calendar,
  yearConfig,
  sourceTeacher,
  sourceDate,
  allTeacherEntries,
  standards = [],
  targetTeachers,
  defaultTargetTeacherId,
  onClose,
  onCopy,
}: CopyColleagueBlockModalProps) {
  const bounds = useMemo(() => getSchoolYearDateBounds(yearConfig), [yearConfig]);

  const seriesInfo = useMemo(() => {
    if (!calendar || !sourceTeacher || !sourceDate) return null;
    return findContiguousTeacherEntrySeries(
      calendar.id,
      sourceTeacher.id,
      sourceDate,
      allTeacherEntries,
      yearConfig.nonStudentDays
    );
  }, [calendar, sourceTeacher, sourceDate, allTeacherEntries, yearConfig.nonStudentDays]);

  const sourceSeriesDays = useMemo<CopyColleagueSourceDay[]>(() => {
    if (!calendar || !sourceTeacher || !seriesInfo) return [];
    const byDate = new Map<string, TeacherEntryDoc>();
    for (const te of allTeacherEntries) {
      if (te.calendarId === calendar.id && te.teacherId === sourceTeacher.id) {
        byDate.set(te.date, te);
      }
    }
    return seriesInfo.dates
      .map((d) => byDate.get(d))
      .filter((te): te is TeacherEntryDoc => Boolean(te))
      .map((te) => ({
        date: te.date,
        topic: te.topic || '',
        notes: te.notes || '',
        dayTag: te.dayTag,
        links: te.links,
        standardIds: [...(te.standardIds || [])],
        labRoom: te.labRoom,
        labEquipmentIds: te.labEquipmentIds ? [...te.labEquipmentIds] : undefined,
        dateLocked: te.dateLocked,
      }));
  }, [calendar, sourceTeacher, seriesInfo, allTeacherEntries]);

  const singleSourceDay = useMemo(
    () => sourceSeriesDays.find((d) => d.date === sourceDate) || sourceSeriesDays[0],
    [sourceSeriesDays, sourceDate]
  );

  const [copyScope, setCopyScope] = useState<'single' | 'block'>('block');
  const [targetTeacherId, setTargetTeacherId] = useState('');
  const [targetStartDate, setTargetStartDate] = useState(sourceDate);
  const [overwriteExisting, setOverwriteExisting] = useState(false);
  const [copying, setCopying] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [resultSummary, setResultSummary] = useState<{
    copiedCount: number;
    startDate: string;
    endDate: string;
  } | null>(null);

  useEffect(() => {
    if (!open) return;
    setCopyScope(sourceSeriesDays.length > 1 ? 'block' : 'single');
    setTargetTeacherId(
      defaultTargetTeacherId &&
        targetTeachers.some((t) => t.id === defaultTargetTeacherId)
        ? defaultTargetTeacherId
        : targetTeachers[0]?.id || ''
    );
    setTargetStartDate(sourceDate);
    setOverwriteExisting(false);
    setErrorMsg(null);
    setResultSummary(null);
  }, [open, sourceDate, defaultTargetTeacherId, targetTeachers, sourceSeriesDays.length]);

  useEffect(() => {
    if (!open) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !copying) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleEsc, true);
    return () => window.removeEventListener('keydown', handleEsc, true);
  }, [open, copying, onClose]);

  const standardById = useMemo(
    () => new Map(standards.map((s) => [s.id, s])),
    [standards]
  );

  if (!open || !calendar || !sourceTeacher || !singleSourceDay) return null;

  const isMultiDay = sourceSeriesDays.length > 1;
  const daysToCopy =
    copyScope === 'block' && isMultiDay ? sourceSeriesDays : [singleSourceDay];
  const srcTheme =
    TEACHER_COLOR_THEMES[sourceTeacher.colorKey] || TEACHER_COLOR_THEMES.emerald;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetTeacherId || !targetStartDate) return;
    setCopying(true);
    setErrorMsg(null);
    try {
      const res = await onCopy({
        calendarId: calendar.id,
        sourceDays: daysToCopy,
        targetTeacherId,
        targetStartDate,
        overwriteExisting,
      });
      setResultSummary(res);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to copy colleague lesson block.'
      );
    } finally {
      setCopying(false);
    }
  };

  const targetTeacher = targetTeachers.find((t) => t.id === targetTeacherId);

  return (
    <div className="no-print fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-slate-900/45"
        onClick={() => !copying && onClose()}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Copy Colleague Lesson Block"
        className="relative z-10 w-full max-w-lg bg-white border border-slate-200 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        <div className="px-5 py-4 border-b border-slate-200 bg-indigo-50/75 flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="p-2 rounded-lg bg-indigo-600 text-white shrink-0">
              <Copy className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900">
                Copy Colleague Lesson Block
              </h2>
              <p className="text-xs text-slate-600 mt-0.5 truncate">
                {calendar.name} · From {sourceTeacher.displayName} ({formatShortDate(sourceDate)})
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={copying}
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-white rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {resultSummary ? (
          <div className="p-6 space-y-4">
            <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
              <div className="space-y-1 text-xs text-emerald-950">
                <div className="font-bold text-sm">
                  Copied {resultSummary.copiedCount}{' '}
                  {resultSummary.copiedCount === 1 ? 'instructional day' : 'instructional days'}
                </div>
                {resultSummary.copiedCount > 0 ? (
                  <p>
                    Placed onto{' '}
                    <span className="font-semibold">
                      {targetTeacher?.displayName || 'your'}
                    </span>
                    &apos;s calendar from{' '}
                    <span className="font-semibold">
                      {formatShortDate(resultSummary.startDate)}
                    </span>
                    {resultSummary.endDate !== resultSummary.startDate
                      ? ` – ${formatShortDate(resultSummary.endDate)}`
                      : ''}
                    .
                  </p>
                ) : (
                  <p>
                    No days were copied because target instructional dates already had locked or
                    existing lessons (enable &ldquo;Overwrite existing unlocked days&rdquo; to
                    replace them).
                  </p>
                )}
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto">
            <div className="px-5 py-4 space-y-4">
              {/* Source Preview Card */}
              <div className={`p-3.5 rounded-xl border ${srcTheme.cardBg} ${srcTheme.cardBorder} space-y-1.5`}>
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span
                    className={`px-2 py-0.5 rounded border text-[11px] font-bold ${srcTheme.badgeBg} ${srcTheme.badgeText} ${srcTheme.badgeBorder}`}
                  >
                    {sourceTeacher.displayName}
                  </span>
                  {singleSourceDay.dayTag && <DayTagBadge tag={singleSourceDay.dayTag} />}
                </div>
                <div className="text-xs font-semibold text-slate-900">
                  {singleSourceDay.topic || 'Untitled Lesson'}
                </div>
                {singleSourceDay.standardIds.length > 0 && (
                  <div className="text-[11px] text-slate-600">
                    Standards:{' '}
                    {singleSourceDay.standardIds
                      .map((id) => standardById.get(id)?.code)
                      .filter(Boolean)
                      .join(', ') || `${singleSourceDay.standardIds.length} tagged`}
                  </div>
                )}
                {(singleSourceDay.links?.length || 0) > 0 && (
                  <div className="text-[11px] text-indigo-700 font-medium">
                    Includes {singleSourceDay.links!.length}{' '}
                    {singleSourceDay.links!.length === 1 ? 'resource link' : 'resource links'}
                  </div>
                )}
              </div>

              {/* Single Day vs Multi-Day Series Scope */}
              {isMultiDay && seriesInfo && (
                <div className="space-y-2">
                  <div className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-indigo-600" />
                    <span>Lesson Block Selection</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setCopyScope('block')}
                      className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                        copyScope === 'block'
                          ? 'border-indigo-600 bg-indigo-50/70 ring-1 ring-indigo-600'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      <div className="text-xs font-bold text-slate-900">
                        Entire {sourceSeriesDays.length}-Day Block
                      </div>
                      <div className="text-[11px] text-slate-600 mt-0.5">
                        {formatShortDate(seriesInfo.startDate)} –{' '}
                        {formatShortDate(seriesInfo.endDate)}
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setCopyScope('single')}
                      className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                        copyScope === 'single'
                          ? 'border-indigo-600 bg-indigo-50/70 ring-1 ring-indigo-600'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      <div className="text-xs font-bold text-slate-900">
                        Just This 1 Day
                      </div>
                      <div className="text-[11px] text-slate-600 mt-0.5">
                        {formatLongDate(sourceDate)}
                      </div>
                    </button>
                  </div>
                </div>
              )}

              {/* Destination Teacher & Target Start Date */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="copy-target-teacher"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Copy Into Teacher Calendar
                  </label>
                  <select
                    id="copy-target-teacher"
                    value={targetTeacherId}
                    onChange={(e) => setTargetTeacherId(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-semibold bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                  >
                    {targetTeachers.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.displayName} ({t.shortLabel})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="copy-target-date"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Starting Instructional Date
                  </label>
                  <div className="relative">
                    <input
                      id="copy-target-date"
                      type="date"
                      required
                      min={bounds.minDate}
                      max={bounds.maxDate}
                      value={targetStartDate}
                      onChange={(e) => setTargetStartDate(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                    />
                  </div>
                </div>
              </div>

              <label className="flex items-start gap-2.5 p-3 rounded-lg bg-slate-50 border border-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={overwriteExisting}
                  onChange={(e) => setOverwriteExisting(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <div className="text-xs">
                  <span className="font-semibold text-slate-900">
                    Overwrite unlocked days that already have entries
                  </span>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    When unchecked, any days you already planned are skipped and the block flows
                    into your next open student days. Locked assessments are always skipped.
                  </p>
                </div>
              </label>

              {errorMsg && (
                <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700">
                  {errorMsg}
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-500">
                <Calendar className="w-3.5 h-3.5" />
                Skips weekends &amp; district breaks automatically
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={copying}
                  onClick={onClose}
                  className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={copying || !targetTeacherId || !targetStartDate}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer disabled:opacity-50"
                >
                  <Copy className="w-3.5 h-3.5" />
                  {copying
                    ? 'Copying...'
                    : `Copy ${daysToCopy.length} ${daysToCopy.length === 1 ? 'Day' : 'Days'}`}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

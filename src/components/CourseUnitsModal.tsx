import { Edit3, Layers, Plus, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  TEACHER_COLOR_KEYS,
  VALIDATION_LIMITS,
  type CalendarDoc,
  type CourseTeacherDoc,
  type CourseUnitDoc,
  type SchoolYearConfigDoc,
  type TeacherColorKey,
} from '../types/pacing';
import {
  formatShortDate,
  getSchoolYearDateBounds,
  TEACHER_COLOR_THEMES,
} from '../utils/calendarUtils';

interface CourseUnitsModalProps {
  open: boolean;
  calendar: CalendarDoc | undefined;
  yearConfig: SchoolYearConfigDoc;
  courseTeachers: CourseTeacherDoc[];
  courseUnits: CourseUnitDoc[];
  initialTeacherId?: string;
  onClose: () => void;
  onCreateUnit: (data: {
    calendarId: string;
    teacherId?: string;
    title: string;
    colorKey: TeacherColorKey;
    startDate: string;
    endDate: string;
    notes?: string;
  }) => Promise<string>;
  onUpdateUnit: (
    unitId: string,
    data: {
      teacherId?: string;
      title: string;
      colorKey: TeacherColorKey;
      startDate: string;
      endDate: string;
      notes?: string;
    }
  ) => Promise<void>;
  onDeleteUnit: (unitId: string) => Promise<void>;
}

export function CourseUnitsModal({
  open,
  calendar,
  yearConfig,
  courseTeachers,
  courseUnits,
  initialTeacherId,
  onClose,
  onCreateUnit,
  onUpdateUnit,
  onDeleteUnit,
}: CourseUnitsModalProps) {
  const bounds = useMemo(() => getSchoolYearDateBounds(yearConfig), [yearConfig]);
  const defaultDate = useMemo(() => {
    const q1Start = yearConfig.quarters?.q1?.start;
    if (q1Start && q1Start >= bounds.minDate && q1Start <= bounds.maxDate) {
      return q1Start;
    }
    return bounds.minDate;
  }, [yearConfig, bounds]);

  const [editingUnitId, setEditingUnitId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [colorKey, setColorKey] = useState<TeacherColorKey>('indigo');
  const [startDate, setStartDate] = useState(defaultDate);
  const [endDate, setEndDate] = useState(defaultDate);
  const [teacherId, setTeacherId] = useState<string>(initialTeacherId || '');
  const [notes, setNotes] = useState('');

  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const resetForm = () => {
    setEditingUnitId(null);
    setTitle('');
    setColorKey(
      TEACHER_COLOR_KEYS[courseUnits.length % TEACHER_COLOR_KEYS.length] || 'indigo'
    );
    setStartDate(defaultDate);
    setEndDate(defaultDate);
    setTeacherId(initialTeacherId || '');
    setNotes('');
    setErrorMsg(null);
    setConfirmDeleteId(null);
  };

  useEffect(() => {
    if (!open) return;
    resetForm();
  }, [open, calendar?.id, initialTeacherId]);

  useEffect(() => {
    if (!open) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (!saving && !deletingId) {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleEsc, true);
    return () => window.removeEventListener('keydown', handleEsc, true);
  }, [open, saving, deletingId, onClose]);

  const sortedUnits = useMemo(
    () =>
      courseUnits
        .filter((u) => !calendar || u.calendarId === calendar.id)
        .slice()
        .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.title.localeCompare(b.title)),
    [courseUnits, calendar]
  );

  const sortedTeachers = useMemo(
    () => courseTeachers.slice().sort((a, b) => a.order - b.order),
    [courseTeachers]
  );

  if (!open || !calendar) return null;

  const startEdit = (unit: CourseUnitDoc) => {
    setEditingUnitId(unit.id);
    setTitle(unit.title);
    setColorKey(unit.colorKey);
    setStartDate(unit.startDate);
    setEndDate(unit.endDate);
    setTeacherId(unit.teacherId || '');
    setNotes(unit.notes || '');
    setErrorMsg(null);
    setConfirmDeleteId(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setErrorMsg('Please enter a unit title.');
      return;
    }
    if (!startDate || !endDate || endDate < startDate) {
      setErrorMsg('End date must be on or after the start date.');
      return;
    }
    if (startDate < bounds.minDate || endDate > bounds.maxDate) {
      setErrorMsg(`Unit dates must fall within ${bounds.minDate} to ${bounds.maxDate}.`);
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    try {
      const cleanTeacherId = teacherId.trim() || undefined;
      if (editingUnitId) {
        await onUpdateUnit(editingUnitId, {
          teacherId: cleanTeacherId,
          title: cleanTitle,
          colorKey,
          startDate,
          endDate,
          notes: notes.trim(),
        });
      } else {
        await onCreateUnit({
          calendarId: calendar.id,
          teacherId: cleanTeacherId,
          title: cleanTitle,
          colorKey,
          startDate,
          endDate,
          notes: notes.trim(),
        });
      }
      resetForm();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save unit.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (unitId: string) => {
    setDeletingId(unitId);
    setErrorMsg(null);
    try {
      await onDeleteUnit(unitId);
      setConfirmDeleteId(null);
      if (editingUnitId === unitId) {
        resetForm();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to delete unit.');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="no-print fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-slate-900/45"
        onClick={() => !saving && !deletingId && onClose()}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Manage Units for ${calendar.name}`}
        className="relative z-10 w-full max-w-2xl bg-white border border-slate-200 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-3 bg-indigo-50/60">
          <div className="flex items-start gap-2.5">
            <div className="p-2 rounded-lg bg-indigo-600 text-white shrink-0">
              <Layers className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Unit Containers — {calendar.name}
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Group multi-week lessons into color-coded bands that span across calendar days.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={saving || Boolean(deletingId)}
            onClick={onClose}
            aria-label="Close unit manager"
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-white rounded-lg cursor-pointer disabled:opacity-45"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-5">
          {/* Create / Edit Form */}
          <form
            onSubmit={handleSubmit}
            className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-bold text-slate-900">
                {editingUnitId ? 'Edit Unit Container' : '+ Add New Unit Container'}
              </div>
              {editingUnitId && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="text-xs font-semibold text-indigo-700 hover:underline cursor-pointer"
                >
                  Cancel edit
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <div className="sm:col-span-7">
                <label
                  htmlFor="unit-title-input"
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  Unit Name *
                </label>
                <input
                  id="unit-title-input"
                  type="text"
                  required
                  maxLength={VALIDATION_LIMITS.UNIT_TITLE_MAX}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g., Unit 2: Ratios & Proportional Relationships"
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                />
              </div>

              {sortedTeachers.length > 0 && (
                <div className="sm:col-span-5">
                  <label
                    htmlFor="unit-teacher-select"
                    className="block text-[11px] font-semibold text-slate-600 mb-1"
                  >
                    Applies To
                  </label>
                  <select
                    id="unit-teacher-select"
                    value={teacherId}
                    onChange={(e) => setTeacherId(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                  >
                    <option value="">Course-Wide (All Teachers)</option>
                    {sortedTeachers.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.displayName} ({t.shortLabel})
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <div className="sm:col-span-4">
                <label
                  htmlFor="unit-start-date"
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  Start Date *
                </label>
                <input
                  id="unit-start-date"
                  type="date"
                  required
                  min={bounds.minDate}
                  max={bounds.maxDate}
                  value={startDate}
                  onChange={(e) => {
                    const nextStart = e.target.value;
                    setStartDate(nextStart);
                    if (!endDate || endDate < nextStart) {
                      setEndDate(nextStart);
                    }
                  }}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                />
              </div>

              <div className="sm:col-span-4">
                <label
                  htmlFor="unit-end-date"
                  className="block text-[11px] font-semibold text-slate-600 mb-1"
                >
                  End Date *
                </label>
                <input
                  id="unit-end-date"
                  type="date"
                  required
                  min={startDate || bounds.minDate}
                  max={bounds.maxDate}
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                />
              </div>

              <div className="sm:col-span-4">
                <div className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Color Band
                </div>
                <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                  {TEACHER_COLOR_KEYS.map((key) => {
                    const theme = TEACHER_COLOR_THEMES[key];
                    const selected = colorKey === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setColorKey(key)}
                        title={theme.label}
                        aria-label={`Select ${theme.label} color`}
                        className={`w-6 h-6 rounded-md flex items-center justify-center border cursor-pointer transition-transform ${
                          theme.badgeBg
                        } ${theme.badgeBorder} ${
                          selected ? 'ring-2 ring-slate-900 scale-110' : 'hover:scale-105'
                        }`}
                      >
                        <span className={`w-2.5 h-2.5 rounded-full ${theme.dotBg}`} />
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div>
              <label
                htmlFor="unit-notes-input"
                className="block text-[11px] font-semibold text-slate-600 mb-1"
              >
                Unit Overview Notes (Optional)
              </label>
              <input
                id="unit-notes-input"
                type="text"
                maxLength={VALIDATION_LIMITS.UNIT_NOTES_MAX}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Essential questions, key texts, or benchmark focus"
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
              />
            </div>

            {errorMsg && (
              <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700">
                {errorMsg}
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={saving || !title.trim()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                {saving
                  ? 'Saving...'
                  : editingUnitId
                  ? 'Save Unit Changes'
                  : 'Create Unit Container'}
              </button>
            </div>
          </form>

          {/* Existing Units List */}
          <div className="space-y-2">
            <div className="text-xs font-bold text-slate-700">
              Existing Units ({sortedUnits.length})
            </div>
            {sortedUnits.length === 0 ? (
              <div className="p-6 text-center rounded-xl border border-dashed border-slate-300 bg-slate-50/60 text-xs text-slate-500">
                No unit containers defined yet for {calendar.name}. Add one above to display a
                color-coded band across covered dates.
              </div>
            ) : (
              <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden">
                {sortedUnits.map((unit) => {
                  const theme =
                    TEACHER_COLOR_THEMES[unit.colorKey] || TEACHER_COLOR_THEMES.indigo;
                  const teacher = unit.teacherId
                    ? sortedTeachers.find((t) => t.id === unit.teacherId)
                    : undefined;
                  const isConfirmDelete = confirmDeleteId === unit.id;

                  return (
                    <div
                      key={unit.id}
                      className="px-3.5 py-2.5 bg-white flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded border text-xs font-bold ${theme.badgeBg} ${theme.badgeText} ${theme.badgeBorder}`}
                          >
                            <span className={`w-2 h-2 rounded-full ${theme.dotBg}`} />
                            {unit.title}
                          </span>
                          <span className="text-[11px] font-mono font-semibold text-slate-600">
                            {formatShortDate(unit.startDate)} – {formatShortDate(unit.endDate)}
                          </span>
                          {teacher && (
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-semibold">
                              {teacher.shortLabel}
                            </span>
                          )}
                        </div>
                        {unit.notes && (
                          <p className="text-[11px] text-slate-500 truncate">{unit.notes}</p>
                        )}
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {isConfirmDelete ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={deletingId === unit.id}
                              onClick={() => void handleDelete(unit.id)}
                              className="px-2 py-1 text-[11px] font-semibold text-white bg-red-600 hover:bg-red-700 rounded cursor-pointer disabled:opacity-50"
                            >
                              {deletingId === unit.id ? 'Removing...' : 'Remove'}
                            </button>
                            <button
                              type="button"
                              disabled={deletingId === unit.id}
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-1.5 py-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => startEdit(unit)}
                              aria-label={`Edit ${unit.title}`}
                              className="p-1.5 text-slate-500 hover:text-indigo-700 hover:bg-slate-100 rounded-md cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(unit.id)}
                              aria-label={`Remove ${unit.title}`}
                              className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-md cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end">
          <button
            type="button"
            disabled={saving || Boolean(deletingId)}
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer disabled:opacity-45"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

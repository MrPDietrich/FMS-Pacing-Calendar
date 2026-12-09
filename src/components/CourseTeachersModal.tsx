import { Check, Edit3, Mail, Plus, Trash2, Users, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { ALLOWED_DOMAIN, isEmailAllowedForDomain } from '../config/authConfig';
import { OWNER_UNASSIGNED_SENTINEL } from '../services/pacingService';
import {
  TEACHER_COLOR_KEYS,
  VALIDATION_LIMITS,
  type CalendarDoc,
  type CourseTeacherDoc,
  type LessonDockItemDoc,
  type SchoolYearConfigDoc,
  type StaffProfileDoc,
  type TeacherColorKey,
  type TeacherEntryDoc,
} from '../types/pacing';
import {
  isCourseUsingTeacherSubCalendars,
  normalizeTeacherKey,
  resolveTeacherShortLabel,
  TEACHER_COLOR_THEMES,
} from '../utils/calendarUtils';

interface CourseTeachersModalProps {
  open: boolean;
  isAdmin?: boolean;
  calendar: CalendarDoc | undefined;
  yearConfig: SchoolYearConfigDoc;
  courseTeachers: CourseTeacherDoc[];
  teacherEntries: TeacherEntryDoc[];
  lessonDockItems?: LessonDockItemDoc[];
  staffProfiles?: StaffProfileDoc[];
  onClose: () => void;
  onToggleSubCalendars: (enabled: boolean) => Promise<void>;
  onCreateCourseTeacher: (data: {
    calendarId: string;
    schoolYear: string;
    displayName: string;
    shortLabel?: string;
    teacherKey?: string;
    colorKey: TeacherColorKey;
    order: number;
    ownerEmail?: string;
  }) => Promise<string>;
  onUpdateCourseTeacher: (
    teacherDocId: string,
    data: {
      displayName: string;
      shortLabel?: string;
      teacherKey?: string;
      colorKey: TeacherColorKey;
      order: number;
      ownerEmail?: string;
    }
  ) => Promise<void>;
  onDeleteCourseTeacher: (teacherDocId: string) => Promise<void>;
}

function getAssignedOwnerDisplay(ownerEmail?: string): string {
  if (!ownerEmail || ownerEmail === OWNER_UNASSIGNED_SENTINEL || ownerEmail === '__shared__') {
    return '';
  }
  return ownerEmail;
}

export function CourseTeachersModal({
  open,
  isAdmin = true,
  calendar,
  yearConfig,
  courseTeachers,
  teacherEntries,
  lessonDockItems = [],
  staffProfiles = [],
  onClose,
  onToggleSubCalendars,
  onCreateCourseTeacher,
  onUpdateCourseTeacher,
  onDeleteCourseTeacher,
}: CourseTeachersModalProps) {
  const [newName, setNewName] = useState('');
  const [newShortLabel, setNewShortLabel] = useState('');
  const [newOwnerEmail, setNewOwnerEmail] = useState('');
  const [newColorKey, setNewColorKey] = useState<TeacherColorKey>('sky');
  const [linkedTeacherKey, setLinkedTeacherKey] = useState<string>('');
  const [savingNew, setSavingNew] = useState(false);
  const [togglingMode, setTogglingMode] = useState(false);

  const [editingTeacherId, setEditingTeacherId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editShortLabel, setEditShortLabel] = useState('');
  const [editTeacherKey, setEditTeacherKey] = useState('');
  const [editOwnerEmail, setEditOwnerEmail] = useState('');
  const [editColorKey, setEditColorKey] = useState<TeacherColorKey>('sky');
  const [savingEdit, setSavingEdit] = useState(false);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const calTeachers = useMemo(() => {
    if (!calendar) return [];
    return courseTeachers
      .filter((t) => t.calendarId === calendar.id)
      .sort((a, b) => a.order - b.order || a.displayName.localeCompare(b.displayName));
  }, [courseTeachers, calendar]);

  const existingKeysInCourse = useMemo(
    () => new Set(calTeachers.map((t) => t.teacherKey)),
    [calTeachers]
  );

  // Unique teachers from other courses in the same school year to allow easy 1-click linking
  const linkableTeachersInYear = useMemo(() => {
    const byKey = new Map<string, CourseTeacherDoc>();
    for (const ct of courseTeachers) {
      if (ct.schoolYear !== yearConfig.schoolYear) continue;
      if (existingKeysInCourse.has(ct.teacherKey)) continue;
      if (!byKey.has(ct.teacherKey)) {
        byKey.set(ct.teacherKey, ct);
      }
    }
    return Array.from(byKey.values()).sort((a, b) =>
      a.displayName.localeCompare(b.displayName)
    );
  }, [courseTeachers, yearConfig.schoolYear, existingKeysInCourse]);

  const sortedStaffProfiles = useMemo(
    () =>
      staffProfiles
        .slice()
        .sort((a, b) => a.displayName.localeCompare(b.displayName)),
    [staffProfiles]
  );

  useEffect(() => {
    if (!open || !calendar) return;
    setNewName('');
    setNewShortLabel('');
    setNewOwnerEmail('');
    setLinkedTeacherKey('');
    const usedColors = new Set(calTeachers.map((t) => t.colorKey));
    const nextColor =
      TEACHER_COLOR_KEYS.find((c) => !usedColors.has(c)) ||
      TEACHER_COLOR_KEYS[calTeachers.length % TEACHER_COLOR_KEYS.length];
    setNewColorKey(nextColor);
    setEditingTeacherId(null);
    setConfirmDeleteId(null);
    setErrorMsg(null);
  }, [open, calendar?.id]);

  useEffect(() => {
    if (!open) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !savingNew && !savingEdit && !deletingId && !togglingMode) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [open, savingNew, savingEdit, deletingId, togglingMode, onClose]);

  if (!open || !calendar || !isAdmin) return null;

  const subCalendarsEnabled = isCourseUsingTeacherSubCalendars(calendar, calTeachers);

  const handleToggleEnabled = async () => {
    if (togglingMode) return;
    setErrorMsg(null);
    setTogglingMode(true);
    try {
      await onToggleSubCalendars(!subCalendarsEnabled);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to update teacher sub-calendar mode.'
      );
    } finally {
      setTogglingMode(false);
    }
  };

  const handleSelectLinkable = (key: string) => {
    setLinkedTeacherKey(key);
    setErrorMsg(null);
    if (!key) return;
    const found = linkableTeachersInYear.find((t) => t.teacherKey === key);
    if (found) {
      setNewName(found.displayName);
      setNewShortLabel(found.shortLabel);
      setNewColorKey(found.colorKey);
      setNewOwnerEmail(getAssignedOwnerDisplay(found.ownerEmail));
    }
  };

  const handleAddTeacher = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = newName.replace(/:/g, '').trim().replace(/\s+/g, ' ');
    if (!cleanName) {
      setErrorMsg('Please enter a teacher name.');
      return;
    }
    const cleanOwner = newOwnerEmail.trim().toLowerCase();
    if (cleanOwner && !isEmailAllowedForDomain(cleanOwner)) {
      setErrorMsg(`Owner Email must be a valid @${ALLOWED_DOMAIN} address.`);
      return;
    }
    const targetKey = linkedTeacherKey || normalizeTeacherKey(cleanName);
    if (existingKeysInCourse.has(targetKey)) {
      setErrorMsg(
        `A teacher matching "${cleanName}" is already listed on this course.`
      );
      return;
    }
    if (calTeachers.length >= 100) {
      setErrorMsg('Maximum of 100 teachers per course reached.');
      return;
    }

    setSavingNew(true);
    setErrorMsg(null);
    try {
      const nextOrder = Math.min(
        100,
        calTeachers.reduce((max, t) => Math.max(max, t.order), -1) + 1
      );
      if (calendar.useTeacherSubCalendars !== true) {
        await onToggleSubCalendars(true);
      }
      await onCreateCourseTeacher({
        calendarId: calendar.id,
        schoolYear: calendar.schoolYear,
        displayName: cleanName,
        shortLabel: newShortLabel.trim() || undefined,
        teacherKey: targetKey,
        colorKey: newColorKey,
        order: nextOrder,
        ownerEmail: cleanOwner || OWNER_UNASSIGNED_SENTINEL,
      });
      setNewName('');
      setNewShortLabel('');
      setNewOwnerEmail('');
      setLinkedTeacherKey('');
      const usedAfter = new Set([...calTeachers.map((t) => t.colorKey), newColorKey]);
      const nextAvail =
        TEACHER_COLOR_KEYS.find((c) => !usedAfter.has(c)) ||
        TEACHER_COLOR_KEYS[(calTeachers.length + 1) % TEACHER_COLOR_KEYS.length];
      setNewColorKey(nextAvail);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to add teacher.');
    } finally {
      setSavingNew(false);
    }
  };

  const startEdit = (teacher: CourseTeacherDoc) => {
    setConfirmDeleteId(null);
    setErrorMsg(null);
    setEditingTeacherId(teacher.id);
    setEditName(teacher.displayName);
    setEditShortLabel(teacher.shortLabel);
    setEditTeacherKey(teacher.teacherKey);
    setEditOwnerEmail(getAssignedOwnerDisplay(teacher.ownerEmail));
    setEditColorKey(teacher.colorKey);
  };

  const handleSaveEdit = async (teacher: CourseTeacherDoc) => {
    const cleanName = editName.replace(/:/g, '').trim().replace(/\s+/g, ' ');
    if (!cleanName) {
      setErrorMsg('Teacher name cannot be empty.');
      return;
    }
    const cleanOwner = editOwnerEmail.trim().toLowerCase();
    if (cleanOwner && !isEmailAllowedForDomain(cleanOwner)) {
      setErrorMsg(`Owner Email must be a valid @${ALLOWED_DOMAIN} address.`);
      return;
    }
    const nextKey =
      cleanName === teacher.displayName
        ? editTeacherKey || teacher.teacherKey
        : normalizeTeacherKey(cleanName);
    const duplicateOther = calTeachers.some(
      (t) => t.id !== teacher.id && t.teacherKey === nextKey
    );
    if (duplicateOther) {
      setErrorMsg('Another teacher in this course already uses that name.');
      return;
    }

    setSavingEdit(true);
    setErrorMsg(null);
    try {
      await onUpdateCourseTeacher(teacher.id, {
        displayName: cleanName,
        shortLabel: editShortLabel.trim() || undefined,
        teacherKey: nextKey,
        colorKey: editColorKey,
        order: teacher.order,
        ownerEmail: cleanOwner || OWNER_UNASSIGNED_SENTINEL,
      });
      setEditingTeacherId(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update teacher.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleConfirmDelete = async (teacher: CourseTeacherDoc) => {
    setDeletingId(teacher.id);
    setErrorMsg(null);
    try {
      await onDeleteCourseTeacher(teacher.id);
      setConfirmDeleteId(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to remove teacher.');
    } finally {
      setDeletingId(null);
    }
  };

  const previewNewShort = resolveTeacherShortLabel(
    newName || 'Teacher',
    newShortLabel
  );

  return (
    <div className="no-print fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-slate-900/45"
        onClick={() =>
          !savingNew && !savingEdit && !deletingId && !togglingMode && onClose()
        }
        aria-hidden="true"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Manage Teacher Sub-Calendars for ${calendar.name}`}
        className="relative z-10 w-full max-w-2xl bg-white border border-slate-200 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
      >
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-slate-200 bg-slate-50 flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="p-2 rounded-lg bg-indigo-600 text-white shrink-0">
              <Users className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 truncate">
                Teacher Sub-Calendars — {calendar.name}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {yearConfig.label} · Give each teacher an independent calendar while rolling up into the shared course calendar.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-white rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {/* Master Toggle Card */}
          <div
                className={`p-4 rounded-xl border transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  subCalendarsEnabled
                    ? 'bg-indigo-50/75 border-indigo-200'
                    : 'bg-slate-50 border-slate-200'
                }`}
              >
                <div className="space-y-1 min-w-0">
                  <div className="text-sm font-bold text-slate-900">
                    {subCalendarsEnabled
                      ? 'Individual Teacher Sub-Calendars Enabled'
                      : 'Single Shared Course Calendar (Default)'}
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    {subCalendarsEnabled
                      ? 'Teachers can edit their own calendar, view colleagues side-by-side, and use Teacher View across all their courses. Subject-Wide Shared Events (like BM/PM dates) still appear for everyone.'
                      : 'Turn on to add individual teachers (e.g., Mr. Smith, Ms. Jones). Existing shared course events stay preserved as Subject-Wide Shared Events.'}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={togglingMode}
                  onClick={() => void handleToggleEnabled()}
                  className={`px-3.5 py-2 text-xs font-semibold rounded-lg border shrink-0 transition-colors cursor-pointer disabled:opacity-50 ${
                    subCalendarsEnabled
                      ? 'bg-indigo-600 text-white border-indigo-600 hover:bg-indigo-700'
                      : 'bg-white text-slate-800 border-slate-300 hover:bg-indigo-50 hover:text-indigo-800 hover:border-indigo-300'
                  }`}
                >
                  {togglingMode
                    ? 'Updating...'
                    : subCalendarsEnabled
                    ? 'Enabled (Turn Off)'
                    : 'Enable Sub-Calendars'}
                </button>
              </div>

              {errorMsg && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-800">
                  {errorMsg}
                </div>
              )}

              {/* Assigned Teachers List */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wide">
                    Teachers in This Course ({calTeachers.length})
                  </h3>
                </div>

                {calTeachers.length === 0 ? (
                  <div className="p-4 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 text-center text-xs text-slate-500">
                    No individual teachers added yet. Add a teacher below to give them a dedicated sub-calendar and Teacher View workspace.
                  </div>
                ) : (
                  <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden">
                    {calTeachers.map((teacher) => {
                      const theme = TEACHER_COLOR_THEMES[teacher.colorKey] || TEACHER_COLOR_THEMES.sky;
                      const entryCount = teacherEntries.filter(
                        (e) => e.calendarId === calendar.id && e.teacherId === teacher.id
                      ).length;
                      const dockCount = lessonDockItems.filter(
                        (d) => d.calendarId === calendar.id && d.teacherId === teacher.id
                      ).length;
                      const isEditing = editingTeacherId === teacher.id;
                      const isConfirmDelete = confirmDeleteId === teacher.id;

                      if (isEditing) {
                        return (
                          <div key={teacher.id} className="p-3.5 bg-slate-50 space-y-3">
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                              <div>
                                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                                  Teacher Display Name
                                </label>
                                <input
                                  type="text"
                                  maxLength={VALIDATION_LIMITS.TEACHER_DISPLAY_NAME_MAX}
                                  value={editName}
                                  onChange={(e) => setEditName(e.target.value)}
                                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                                  Short Badge Label
                                </label>
                                <input
                                  type="text"
                                  maxLength={VALIDATION_LIMITS.TEACHER_SHORT_LABEL_MAX}
                                  value={editShortLabel}
                                  onChange={(e) => setEditShortLabel(e.target.value)}
                                  placeholder={resolveTeacherShortLabel(editName || 'Teacher')}
                                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                                />
                              </div>
                            </div>

                            <div className="space-y-1.5">
                              <label className="block text-[11px] font-semibold text-slate-700">
                                Teacher District Email (Grants Personal Sub-Calendar Access)
                              </label>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                {sortedStaffProfiles.length > 0 && (
                                  <select
                                    value={
                                      sortedStaffProfiles.some(
                                        (s) => s.email.toLowerCase() === editOwnerEmail.trim().toLowerCase()
                                      )
                                        ? editOwnerEmail.trim().toLowerCase()
                                        : ''
                                    }
                                    onChange={(e) => {
                                      if (e.target.value) setEditOwnerEmail(e.target.value);
                                    }}
                                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                                  >
                                    <option value="">Choose signed-in staff...</option>
                                    {sortedStaffProfiles.map((s) => (
                                      <option key={s.uid} value={s.email.toLowerCase()}>
                                        {s.displayName} ({s.email})
                                      </option>
                                    ))}
                                  </select>
                                )}
                                <input
                                  type="email"
                                  maxLength={120}
                                  value={editOwnerEmail}
                                  onChange={(e) => setEditOwnerEmail(e.target.value)}
                                  placeholder={`teacher@${ALLOWED_DOMAIN}`}
                                  className={`w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600 ${
                                    sortedStaffProfiles.length === 0 ? 'sm:col-span-2' : ''
                                  }`}
                                />
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-[11px] font-semibold text-slate-600 mr-1">
                                  Color:
                                </span>
                                {TEACHER_COLOR_KEYS.map((ck) => {
                                  const ct = TEACHER_COLOR_THEMES[ck];
                                  return (
                                    <button
                                      key={ck}
                                      type="button"
                                      onClick={() => setEditColorKey(ck)}
                                      title={ct.label}
                                      className={`w-6 h-6 rounded-full flex items-center justify-center border cursor-pointer transition-transform ${
                                        ct.dotBg
                                      } ${
                                        editColorKey === ck
                                          ? 'ring-2 ring-offset-1 ring-slate-900 scale-110 border-white'
                                          : 'border-white/70 opacity-80 hover:opacity-100'
                                      }`}
                                    >
                                      {editColorKey === ck && (
                                        <Check className="w-3 h-3 text-white" />
                                      )}
                                    </button>
                                  );
                                })}
                              </div>

                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  disabled={savingEdit}
                                  onClick={() => setEditingTeacherId(null)}
                                  className="px-2.5 py-1 text-xs font-semibold text-slate-600 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  disabled={savingEdit || !editName.trim()}
                                  onClick={() => void handleSaveEdit(teacher)}
                                  className="px-3 py-1 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer disabled:opacity-50"
                                >
                                  {savingEdit ? 'Saving...' : 'Save'}
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      }

                      return (
                        <div key={teacher.id} className="px-4 py-3 bg-white space-y-2">
                          <div className="flex items-center justify-between gap-3">
                            <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
                              <span
                                className={`w-3 h-3 rounded-full shrink-0 ${theme.dotBg}`}
                              />
                              <span className="text-sm font-semibold text-slate-900 truncate">
                                {teacher.displayName}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${theme.badgeBg} ${theme.badgeText} ${theme.badgeBorder}`}
                              >
                                {teacher.shortLabel}
                              </span>
                              <span className="text-[11px] text-slate-400 tabular-nums">
                                {entryCount} {entryCount === 1 ? 'day' : 'days'} paced
                                {dockCount > 0 ? ` · ${dockCount} docked` : ''}
                              </span>
                              {getAssignedOwnerDisplay(teacher.ownerEmail) ? (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 text-[10px] font-medium font-mono">
                                  <Mail className="w-2.5 h-2.5 shrink-0" />
                                  {getAssignedOwnerDisplay(teacher.ownerEmail)}
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-semibold">
                                  Unassigned email (click Edit to link)
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => startEdit(teacher)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-md cursor-pointer"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingTeacherId(null);
                                  setConfirmDeleteId(
                                    isConfirmDelete ? null : teacher.id
                                  );
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50 rounded-md cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                Remove
                              </button>
                            </div>
                          </div>

                          {isConfirmDelete && (
                            <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                              <span className="text-red-900">
                                Remove <strong>{teacher.displayName}</strong> from {calendar.name}?
                                {(entryCount > 0 || dockCount > 0) &&
                                  ` Permanently deletes ${entryCount} personal entry(s)${
                                    dockCount > 0 ? ` and ${dockCount} docked lesson(s)` : ''
                                  } in this course.`}
                              </span>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  disabled={deletingId === teacher.id}
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="px-2.5 py-1 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  disabled={deletingId === teacher.id}
                                  onClick={() => void handleConfirmDelete(teacher)}
                                  className="px-2.5 py-1 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-md cursor-pointer disabled:opacity-50"
                                >
                                  {deletingId === teacher.id
                                    ? 'Removing...'
                                    : 'Confirm Remove'}
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Add Teacher Form */}
              <form
                onSubmit={handleAddTeacher}
                className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3.5"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                    + Add Teacher to {calendar.name}
                  </h3>
                  {newName.trim() && (
                    <span
                      className={`px-2 py-0.5 rounded text-[11px] font-bold border ${TEACHER_COLOR_THEMES[newColorKey].badgeBg} ${TEACHER_COLOR_THEMES[newColorKey].badgeText} ${TEACHER_COLOR_THEMES[newColorKey].badgeBorder}`}
                    >
                      Badge Preview: {previewNewShort}
                    </span>
                  )}
                </div>

                {linkableTeachersInYear.length > 0 && (
                  <div>
                    <label
                      htmlFor="link-existing-teacher"
                      className="block text-[11px] font-semibold text-slate-600 mb-1"
                    >
                      Quick-Link Existing Teacher from Another Course (Syncs to Teacher View)
                    </label>
                    <select
                      id="link-existing-teacher"
                      value={linkedTeacherKey}
                      onChange={(e) => handleSelectLinkable(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                    >
                      <option value="">Create / enter a new teacher name below...</option>
                      {linkableTeachersInYear.map((t) => (
                        <option key={t.teacherKey} value={t.teacherKey}>
                          {t.displayName} ({t.shortLabel})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                  <div className="sm:col-span-7">
                    <label
                      htmlFor="new-course-teacher-name"
                      className="block text-[11px] font-semibold text-slate-700 mb-1"
                    >
                      Teacher Name
                    </label>
                    <input
                      id="new-course-teacher-name"
                      type="text"
                      maxLength={VALIDATION_LIMITS.TEACHER_DISPLAY_NAME_MAX}
                      value={newName}
                      onChange={(e) => {
                        setNewName(e.target.value);
                        if (linkedTeacherKey) setLinkedTeacherKey('');
                        if (errorMsg) setErrorMsg(null);
                      }}
                      placeholder="e.g., Mr. Smith or Ms. Jones"
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                    />
                  </div>

                  <div className="sm:col-span-5">
                    <label
                      htmlFor="new-course-teacher-short"
                      className="block text-[11px] font-semibold text-slate-700 mb-1"
                    >
                      Short Label (Optional)
                    </label>
                    <input
                      id="new-course-teacher-short"
                      type="text"
                      maxLength={VALIDATION_LIMITS.TEACHER_SHORT_LABEL_MAX}
                      value={newShortLabel}
                      onChange={(e) => setNewShortLabel(e.target.value)}
                      placeholder={
                        newName.trim()
                          ? resolveTeacherShortLabel(newName)
                          : 'Auto (e.g., Smith)'
                      }
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="new-course-teacher-owner"
                    className="block text-[11px] font-semibold text-slate-700"
                  >
                    Teacher District Email (Only this teacher &amp; admins can see/edit this personal calendar)
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {sortedStaffProfiles.length > 0 && (
                      <select
                        aria-label="Choose signed-in staff email"
                        value={
                          sortedStaffProfiles.some(
                            (s) => s.email.toLowerCase() === newOwnerEmail.trim().toLowerCase()
                          )
                            ? newOwnerEmail.trim().toLowerCase()
                            : ''
                        }
                        onChange={(e) => {
                          if (e.target.value) setNewOwnerEmail(e.target.value);
                        }}
                        className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                      >
                        <option value="">Choose signed-in staff member...</option>
                        {sortedStaffProfiles.map((s) => (
                          <option key={s.uid} value={s.email.toLowerCase()}>
                            {s.displayName} ({s.email})
                          </option>
                        ))}
                      </select>
                    )}
                    <input
                      id="new-course-teacher-owner"
                      type="email"
                      maxLength={120}
                      value={newOwnerEmail}
                      onChange={(e) => {
                        setNewOwnerEmail(e.target.value);
                        if (errorMsg) setErrorMsg(null);
                      }}
                      placeholder={`teacher@${ALLOWED_DOMAIN}`}
                      className={`w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600 ${
                        sortedStaffProfiles.length === 0 ? 'sm:col-span-2' : ''
                      }`}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[11px] font-semibold text-slate-600 mr-1">
                      Color Tag:
                    </span>
                    {TEACHER_COLOR_KEYS.map((ck) => {
                      const ct = TEACHER_COLOR_THEMES[ck];
                      return (
                        <button
                          key={ck}
                          type="button"
                          onClick={() => setNewColorKey(ck)}
                          title={ct.label}
                          className={`w-6 h-6 rounded-full flex items-center justify-center border cursor-pointer transition-transform ${
                            ct.dotBg
                          } ${
                            newColorKey === ck
                              ? 'ring-2 ring-offset-1 ring-slate-900 scale-110 border-white'
                              : 'border-white/70 opacity-80 hover:opacity-100'
                          }`}
                        >
                          {newColorKey === ck && <Check className="w-3 h-3 text-white" />}
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="submit"
                    disabled={savingNew || !newName.trim()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {savingNew ? 'Adding...' : 'Add Teacher'}
                  </button>
                </div>
              </form>
        </div>

        <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  CalendarCog,
  CalendarDays,
  CalendarPlus,
  Download,
  Edit3,
  FileText,
  FlaskConical,
  Lock,
  Plus,
  Shield,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ALLOWED_DOMAIN, BOOTSTRAP_ADMIN_EMAIL, SCHOOL_YEAR } from '../config/authConfig';
import { parseFullBackupJson, type FullBackupPayload } from '../services/pacingService';
import {
  CALENDAR_CATEGORIES,
  VALIDATION_LIMITS,
  type AdminDoc,
  type AdminEmailDoc,
  type CalendarCategory,
  type CalendarDoc,
  type CourseTeacherDoc,
  type EntryDoc,
  type LabEquipmentDoc,
  type LabRoomId,
  type NonStudentDay,
  type NonStudentDayType,
  type SchoolCalendarEditorEmailDoc,
  type SchoolYearConfigDoc,
  type SchoolYearQuarters,
  type ScienceTeacherEmailDoc,
  type StaffProfileDoc,
  type StandardDoc,
  type TeacherEntryDoc,
} from '../types/pacing';
import {
  buildDefaultSchoolYearConfig,
  formatSchoolYearLabel,
  formatShortDate,
  getDatesInRange,
  getEffectiveComboInfo,
  getNextSchoolYear,
  isCourseUsingTeacherSubCalendars,
} from '../utils/calendarUtils';
import { CourseComboBadge } from './CourseComboBadge';
import { LabEquipmentManagerModal } from './LabEquipmentManagerModal';

interface SettingsViewProps {
  user: User;
  isAdmin: boolean;
  canEditLabEquipment: boolean;
  activeSchoolYear: string;
  availableSchoolYears: string[];
  yearConfig: SchoolYearConfigDoc;
  calendars: CalendarDoc[];
  standards: StandardDoc[];
  entries: EntryDoc[];
  courseTeachers?: CourseTeacherDoc[];
  teacherEntries?: TeacherEntryDoc[];
  labEquipment: LabEquipmentDoc[];
  admins: AdminDoc[];
  adminEmails: AdminEmailDoc[];
  scienceTeacherEmails: ScienceTeacherEmailDoc[];
  schoolCalendarEditorEmails: SchoolCalendarEditorEmailDoc[];
  staffProfiles: StaffProfileDoc[];
  onChangeSchoolYear: (year: string) => void;
  onSaveYearConfig: (
    config: Omit<SchoolYearConfigDoc, 'updatedBy' | 'updatedByUid' | 'updatedAt'>
  ) => Promise<void>;
  onCreateNewSchoolYear: (params: {
    targetConfig: Omit<SchoolYearConfigDoc, 'updatedBy' | 'updatedByUid' | 'updatedAt'>;
    sourceSchoolYear: string;
    copyMode: 'clean-slate' | 'copy-pacing';
  }) => Promise<{ calendarsCreated: number; standardsCreated: number; entriesCreated: number }>;
  onDeleteSchoolYear: (schoolYear: string) => Promise<void>;
  onCreateCalendar: (
    name: string,
    category: CalendarCategory,
    isScience: boolean,
    isCombo?: boolean,
    comboGrades?: string
  ) => Promise<void>;
  onUpdateCalendar: (
    calendarId: string,
    data: {
      name: string;
      category: CalendarCategory;
      isScience: boolean;
      isCombo: boolean;
      comboGrades: string;
    }
  ) => Promise<void>;
  onDeleteCalendar: (calendarId: string) => Promise<void>;
  onOpenCourseTeachersModal?: (calendarId: string) => void;
  onGrantAdmin: (email: string, matchedUid?: string) => Promise<void>;
  onRevokeAdminUid: (uid: string) => Promise<void>;
  onRevokeAdminEmail: (email: string) => Promise<void>;
  onGrantScienceTeacher: (email: string) => Promise<void>;
  onRevokeScienceTeacher: (email: string) => Promise<void>;
  onGrantSchoolCalendarEditor: (email: string) => Promise<void>;
  onRevokeSchoolCalendarEditor: (email: string) => Promise<void>;
  onDownloadBackup: () => Promise<void>;
  onImportBackup: (
    payload: FullBackupPayload,
    mode: 'missing-only' | 'merge-overwrite'
  ) => Promise<{
    schoolYearsRestored: number;
    calendarsRestored: number;
    standardsRestored: number;
    entriesRestored: number;
    labEquipmentRestored: number;
    lessonDockItemsRestored: number;
    courseTeachersRestored: number;
    teacherEntriesRestored: number;
    courseUnitsRestored: number;
    schoolEventsRestored: number;
  }>;
  onCreateLabEquipment: (data: {
    labRoom: LabRoomId;
    name: string;
    quantity?: number | null;
    notes?: string;
  }) => Promise<string>;
  onUpdateLabEquipment: (
    itemId: string,
    data: {
      labRoom: LabRoomId;
      name: string;
      quantity?: number | null;
      notes?: string;
    }
  ) => Promise<void>;
  onDeleteLabEquipment: (itemId: string) => Promise<void>;
  onSeedStarterLabEquipment: (labRoom: LabRoomId) => Promise<number>;
}

type DeleteTarget =
  | {
      kind: 'course';
      calendar: CalendarDoc;
      standardCount: number;
      entryCount: number;
      teacherCount: number;
      teacherEntryCount: number;
    }
  | { kind: 'year'; schoolYear: string };

export function SettingsView({
  user,
  isAdmin,
  canEditLabEquipment,
  activeSchoolYear,
  availableSchoolYears,
  yearConfig,
  calendars,
  standards,
  entries,
  courseTeachers = [],
  teacherEntries = [],
  labEquipment,
  admins,
  adminEmails,
  scienceTeacherEmails,
  schoolCalendarEditorEmails,
  staffProfiles,
  onChangeSchoolYear,
  onSaveYearConfig,
  onCreateNewSchoolYear,
  onDeleteSchoolYear,
  onCreateCalendar,
  onUpdateCalendar,
  onDeleteCalendar,
  onOpenCourseTeachersModal,
  onGrantAdmin,
  onRevokeAdminUid,
  onRevokeAdminEmail,
  onGrantScienceTeacher,
  onRevokeScienceTeacher,
  onGrantSchoolCalendarEditor,
  onRevokeSchoolCalendarEditor,
  onDownloadBackup,
  onImportBackup,
  onCreateLabEquipment,
  onUpdateLabEquipment,
  onDeleteLabEquipment,
  onSeedStarterLabEquipment,
}: SettingsViewProps) {
  // Add calendar state
  const [courseName, setCourseName] = useState('');
  const [category, setCategory] = useState<CalendarCategory>('VAPA');
  const [isScience, setIsScience] = useState(false);
  const [isCombo, setIsCombo] = useState(false);
  const [comboGrades, setComboGrades] = useState('');
  const [creatingCal, setCreatingCal] = useState(false);
  const [calStatusMsg, setCalStatusMsg] = useState<string | null>(null);
  const [calErrorMsg, setCalErrorMsg] = useState<string | null>(null);

  // Edit calendar modal state
  const [editingCalendar, setEditingCalendar] = useState<CalendarDoc | null>(null);
  const [editCalName, setEditCalName] = useState('');
  const [editCalCategory, setEditCalCategory] = useState<CalendarCategory>('VAPA');
  const [editCalIsScience, setEditCalIsScience] = useState(false);
  const [editCalIsCombo, setEditCalIsCombo] = useState(false);
  const [editCalComboGrades, setEditCalComboGrades] = useState('');
  const [savingCalEdit, setSavingCalEdit] = useState(false);
  const [calEditError, setCalEditError] = useState<string | null>(null);

  // Safeguarded typed-"Yes" delete modal state (course calendars & school years)
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [deleteConfirmInput, setDeleteConfirmInput] = useState('');
  const [deletingTarget, setDeletingTarget] = useState(false);
  const [deleteErrorMsg, setDeleteErrorMsg] = useState<string | null>(null);

  // Admin management state (no UID required!)
  const [selectedStaffUid, setSelectedStaffUid] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [grantingAdmin, setGrantingAdmin] = useState(false);
  const [adminStatusMsg, setAdminStatusMsg] = useState<string | null>(null);
  const [adminErrorMsg, setAdminErrorMsg] = useState<string | null>(null);

  // Science teacher management state (Lab Equipment Editors)
  const [selectedScienceUid, setSelectedScienceUid] = useState('');
  const [newScienceEmail, setNewScienceEmail] = useState('');
  const [grantingScience, setGrantingScience] = useState(false);
  const [scienceStatusMsg, setScienceStatusMsg] = useState<string | null>(null);
  const [scienceErrorMsg, setScienceErrorMsg] = useState<string | null>(null);

  // School Calendar Editor management state
  const [selectedSchoolEditorUid, setSelectedSchoolEditorUid] = useState('');
  const [newSchoolEditorEmail, setNewSchoolEditorEmail] = useState('');
  const [grantingSchoolEditor, setGrantingSchoolEditor] = useState(false);
  const [schoolEditorStatusMsg, setSchoolEditorStatusMsg] = useState<string | null>(null);
  const [schoolEditorErrorMsg, setSchoolEditorErrorMsg] = useState<string | null>(null);

  // District calendar (quarters + non-student days) state
  const [startMonth, setStartMonth] = useState(yearConfig.startMonth);
  const [endMonth, setEndMonth] = useState(yearConfig.endMonth);
  const [quarters, setQuarters] = useState<SchoolYearQuarters>(yearConfig.quarters);
  const [savingDates, setSavingDates] = useState(false);
  const [datesSavedMsg, setDatesSavedMsg] = useState<string | null>(null);
  const [datesErrorMsg, setDatesErrorMsg] = useState<string | null>(null);

  const [nsStartDate, setNsStartDate] = useState('');
  const [nsEndDate, setNsEndDate] = useState('');
  const [nsType, setNsType] = useState<NonStudentDayType>('holiday');
  const [nsLabel, setNsLabel] = useState('');
  const [savingNs, setSavingNs] = useState(false);
  const [nsErrorMsg, setNsErrorMsg] = useState<string | null>(null);

  // New school year creation state
  const [newYearOpen, setNewYearOpen] = useState(false);
  const [newYearStr, setNewYearStr] = useState(() => getNextSchoolYear(activeSchoolYear));
  const [sourceYearForNew, setSourceYearForNew] = useState(activeSchoolYear);
  const [newYearCopyMode, setNewYearCopyMode] = useState<'clean-slate' | 'copy-pacing'>(
    'clean-slate'
  );
  const [creatingYear, setCreatingYear] = useState(false);
  const [newYearResultMsg, setNewYearResultMsg] = useState<string | null>(null);
  const [newYearError, setNewYearError] = useState<string | null>(null);

  const [downloadingBackup, setDownloadingBackup] = useState(false);
  const [backupErrorMsg, setBackupErrorMsg] = useState<string | null>(null);
  const backupFileRef = useRef<HTMLInputElement>(null);
  const [restoreCandidate, setRestoreCandidate] = useState<{
    filename: string;
    payload: FullBackupPayload;
  } | null>(null);
  const [restoreMode, setRestoreMode] = useState<'missing-only' | 'merge-overwrite'>(
    'missing-only'
  );
  const [restoringBackup, setRestoringBackup] = useState(false);
  const [restoreErrorMsg, setRestoreErrorMsg] = useState<string | null>(null);
  const [restoreSuccessMsg, setRestoreSuccessMsg] = useState<string | null>(null);
  const [labManagerOpen, setLabManagerOpen] = useState(false);
  const [labManagerRoom, setLabManagerRoom] = useState<LabRoomId>('7-8-lab');

  useEffect(() => {
    setStartMonth(yearConfig.startMonth);
    setEndMonth(yearConfig.endMonth);
    setQuarters(yearConfig.quarters);
    setDatesSavedMsg(null);
    setDatesErrorMsg(null);
    setNsErrorMsg(null);
  }, [yearConfig]);

  useEffect(() => {
    setNewYearStr(getNextSchoolYear(activeSchoolYear));
    setSourceYearForNew(activeSchoolYear);
  }, [activeSchoolYear]);

  useEffect(() => {
    if (labManagerOpen) return;
    if (!deleteTarget && !restoreCandidate && !editingCalendar && !newYearOpen) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (deleteTarget) {
        if (!deletingTarget) setDeleteTarget(null);
      } else if (restoreCandidate) {
        if (!restoringBackup) setRestoreCandidate(null);
      } else if (editingCalendar) {
        if (!savingCalEdit) setEditingCalendar(null);
      } else if (newYearOpen) {
        if (!creatingYear) setNewYearOpen(false);
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [
    labManagerOpen,
    deleteTarget,
    deletingTarget,
    restoreCandidate,
    restoringBackup,
    editingCalendar,
    savingCalEdit,
    newYearOpen,
    creatingYear,
  ]);

  const handleSaveQuartersAndMonths = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    setDatesSavedMsg(null);
    setDatesErrorMsg(null);

    if (endMonth < startMonth) {
      setDatesErrorMsg('Last Calendar Month must be the same as or after First Calendar Month.');
      return;
    }

    const qList: Array<{ label: string; start: string; end: string }> = [
      { label: 'Q1', ...quarters.q1 },
      { label: 'Q2', ...quarters.q2 },
      { label: 'Q3', ...quarters.q3 },
      { label: 'Q4', ...quarters.q4 },
    ];
    for (const q of qList) {
      if (!q.start || !q.end || q.end < q.start) {
        setDatesErrorMsg(`${q.label} end date must be on or after its start date.`);
        return;
      }
    }

    setSavingDates(true);
    try {
      await onSaveYearConfig({
        schoolYear: yearConfig.schoolYear,
        label: yearConfig.label,
        startMonth,
        endMonth,
        quarters,
        nonStudentDays: yearConfig.nonStudentDays,
      });
      setDatesSavedMsg('Saved grading periods and calendar months.');
    } catch (err) {
      setDatesErrorMsg(
        err instanceof Error ? err.message : 'Unable to save grading periods and calendar months.'
      );
    } finally {
      setSavingDates(false);
    }
  };

  const handleAddNonStudentDays = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !nsStartDate || !nsLabel.trim()) return;
    setNsErrorMsg(null);

    const effectiveEnd = nsEndDate && nsEndDate >= nsStartDate ? nsEndDate : nsStartDate;
    const datesToAdd = getDatesInRange(
      nsStartDate,
      effectiveEnd,
      false,
      `${yearConfig.startMonth}-01`,
      `${yearConfig.endMonth}-31`
    );

    if (datesToAdd.length === 0) {
      setNsErrorMsg(
        `No weekday school dates found in that range within ${yearConfig.startMonth} to ${yearConfig.endMonth}.`
      );
      return;
    }

    const map = new Map<string, NonStudentDay>();
    for (const existing of yearConfig.nonStudentDays) {
      map.set(existing.date, existing);
    }
    for (const d of datesToAdd) {
      map.set(d, {
        date: d,
        type: nsType,
        label: nsLabel.trim().slice(0, VALIDATION_LIMITS.NON_STUDENT_LABEL_MAX),
      });
    }

    if (map.size > VALIDATION_LIMITS.NON_STUDENT_DAYS_MAX) {
      setNsErrorMsg(
        `Maximum of ${VALIDATION_LIMITS.NON_STUDENT_DAYS_MAX} non-student days per school year exceeded.`
      );
      return;
    }

    setSavingNs(true);
    try {
      await onSaveYearConfig({
        schoolYear: yearConfig.schoolYear,
        label: yearConfig.label,
        startMonth: yearConfig.startMonth,
        endMonth: yearConfig.endMonth,
        quarters: yearConfig.quarters,
        nonStudentDays: Array.from(map.values()).sort((a, b) => a.date.localeCompare(b.date)),
      });
      setNsStartDate('');
      setNsEndDate('');
      setNsLabel('');
    } catch (err) {
      setNsErrorMsg(err instanceof Error ? err.message : 'Unable to save non-student days.');
    } finally {
      setSavingNs(false);
    }
  };

  const handleRemoveNonStudentDay = async (dateToRemove: string) => {
    if (!isAdmin) return;
    setNsErrorMsg(null);
    setSavingNs(true);
    try {
      await onSaveYearConfig({
        schoolYear: yearConfig.schoolYear,
        label: yearConfig.label,
        startMonth: yearConfig.startMonth,
        endMonth: yearConfig.endMonth,
        quarters: yearConfig.quarters,
        nonStudentDays: yearConfig.nonStudentDays.filter((d) => d.date !== dateToRemove),
      });
    } catch (err) {
      setNsErrorMsg(err instanceof Error ? err.message : 'Unable to remove non-student day.');
    } finally {
      setSavingNs(false);
    }
  };

  const handleCreateYearSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    setNewYearError(null);
    setNewYearResultMsg(null);
    const trimmed = newYearStr.trim();
    if (!VALIDATION_LIMITS.SCHOOL_YEAR_PATTERN.test(trimmed)) {
      setNewYearError('Enter a valid school year format like 2027-2028.');
      return;
    }
    if (availableSchoolYears.includes(trimmed)) {
      setNewYearError(`${formatSchoolYearLabel(trimmed)} already exists.`);
      return;
    }

    setCreatingYear(true);
    try {
      const targetConfig = buildDefaultSchoolYearConfig(trimmed);
      const result = await onCreateNewSchoolYear({
        targetConfig,
        sourceSchoolYear: sourceYearForNew,
        copyMode: newYearCopyMode,
      });
      setNewYearOpen(false);
      setNewYearResultMsg(
        `Created ${formatSchoolYearLabel(trimmed)}: ${result.calendarsCreated} courses, ${result.standardsCreated} standards preserved` +
          (result.entriesCreated > 0
            ? `, and ${result.entriesCreated} pacing days copied.`
            : ' (clean slate).')
      );
    } catch (err) {
      setNewYearError(err instanceof Error ? err.message : 'Unable to create school year.');
    } finally {
      setCreatingYear(false);
    }
  };

  const handleAddCalendar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!courseName.trim() || !isAdmin) return;
    setCreatingCal(true);
    setCalStatusMsg(null);
    setCalErrorMsg(null);
    try {
      await onCreateCalendar(
        courseName,
        category,
        isScience,
        isCombo,
        isCombo ? comboGrades : ''
      );
      setCalStatusMsg(`Added "${courseName.trim()}" and switched to it.`);
      setCourseName('');
      setIsScience(false);
      setIsCombo(false);
      setComboGrades('');
    } catch (err) {
      setCalErrorMsg(err instanceof Error ? err.message : 'Unable to create course calendar.');
    } finally {
      setCreatingCal(false);
    }
  };

  const openEditCalendarModal = (cal: CalendarDoc) => {
    const comboInfo = getEffectiveComboInfo(cal);
    setEditingCalendar(cal);
    setEditCalName(cal.name);
    setEditCalCategory(cal.category);
    setEditCalIsScience(cal.isScience);
    setEditCalIsCombo(comboInfo.isCombo);
    setEditCalComboGrades(comboInfo.comboGrades);
    setCalEditError(null);
  };

  const handleSaveCalendarEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCalendar || !editCalName.trim() || !isAdmin) return;

    setSavingCalEdit(true);
    setCalStatusMsg(null);
    setCalErrorMsg(null);
    setCalEditError(null);
    try {
      await onUpdateCalendar(editingCalendar.id, {
        name: editCalName,
        category: editCalCategory,
        isScience: editCalIsScience,
        isCombo: editCalIsCombo,
        comboGrades: editCalIsCombo ? editCalComboGrades : '',
      });
      setCalStatusMsg(`Updated "${editCalName.trim()}".`);
      setEditingCalendar(null);
    } catch (err) {
      setCalEditError(err instanceof Error ? err.message : 'Unable to update course calendar.');
    } finally {
      setSavingCalEdit(false);
    }
  };

  const handleGrantAdminSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    const pickedStaff = staffProfiles.find((s) => s.uid === selectedStaffUid);
    const emailToGrant = (newAdminEmail.trim() || pickedStaff?.email || '').toLowerCase();
    if (!emailToGrant) return;

    const matchedProfile =
      pickedStaff ||
      staffProfiles.find((s) => s.email.toLowerCase() === emailToGrant);

    setGrantingAdmin(true);
    setAdminStatusMsg(null);
    setAdminErrorMsg(null);
    try {
      await onGrantAdmin(emailToGrant, matchedProfile?.uid);
      setSelectedStaffUid('');
      setNewAdminEmail('');
      setAdminStatusMsg(`Granted administrator access to ${emailToGrant}.`);
    } catch (err) {
      setAdminErrorMsg(
        err instanceof Error ? err.message : 'Unable to grant administrator access.'
      );
    } finally {
      setGrantingAdmin(false);
    }
  };

  const handleGrantScienceSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    const pickedStaff = staffProfiles.find((s) => s.uid === selectedScienceUid);
    const emailToGrant = (newScienceEmail.trim() || pickedStaff?.email || '').toLowerCase();
    if (!emailToGrant) return;

    setGrantingScience(true);
    setScienceStatusMsg(null);
    setScienceErrorMsg(null);
    try {
      await onGrantScienceTeacher(emailToGrant);
      setSelectedScienceUid('');
      setNewScienceEmail('');
      setScienceStatusMsg(`Granted Science Lab Equipment editor access to ${emailToGrant}.`);
    } catch (err) {
      setScienceErrorMsg(
        err instanceof Error ? err.message : 'Unable to grant Science Teacher access.'
      );
    } finally {
      setGrantingScience(false);
    }
  };

  const handleGrantSchoolEditorSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    const pickedStaff = staffProfiles.find((s) => s.uid === selectedSchoolEditorUid);
    const emailToGrant = (newSchoolEditorEmail.trim() || pickedStaff?.email || '').toLowerCase();
    if (!emailToGrant) return;

    setGrantingSchoolEditor(true);
    setSchoolEditorStatusMsg(null);
    setSchoolEditorErrorMsg(null);
    try {
      await onGrantSchoolCalendarEditor(emailToGrant);
      setSelectedSchoolEditorUid('');
      setNewSchoolEditorEmail('');
      setSchoolEditorStatusMsg(`Granted School Calendar edit access to ${emailToGrant}.`);
    } catch (err) {
      setSchoolEditorErrorMsg(
        err instanceof Error ? err.message : 'Unable to grant School Calendar access.'
      );
    } finally {
      setGrantingSchoolEditor(false);
    }
  };

  const handleDownloadBackup = async () => {
    setBackupErrorMsg(null);
    setDownloadingBackup(true);
    try {
      await onDownloadBackup();
    } catch (err) {
      setBackupErrorMsg(
        err instanceof Error ? err.message : 'Unable to download JSON backup.'
      );
    } finally {
      setDownloadingBackup(false);
    }
  };

  const mergedAdminEmails = Array.from(
    new Set([
      BOOTSTRAP_ADMIN_EMAIL.toLowerCase(),
      ...adminEmails.map((a) => a.email.toLowerCase()),
      ...admins.map((a) => a.email.toLowerCase()),
    ])
  );

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      {/* 1. School Years & New Year Wizard */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-slate-900">
              School Years & Pacing Rollover
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Switch between school years or roll over courses and standard classifications into a
              new school year.
            </p>
          </div>
          <span className="text-xs font-semibold px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700">
            Role: {isAdmin ? 'Administrator' : 'Staff Editor'}
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-slate-700 mr-1">Available Years:</span>
            {availableSchoolYears.map((y) => {
              const canDeleteYear = isAdmin && y !== SCHOOL_YEAR;
              return (
                <div key={y} className="inline-flex items-center">
                  <button
                    type="button"
                    onClick={() => onChangeSchoolYear(y)}
                    className={`px-3 py-1.5 text-xs font-bold border cursor-pointer transition-colors ${
                      canDeleteYear ? 'rounded-l-lg' : 'rounded-lg'
                    } ${
                      y === activeSchoolYear
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {formatSchoolYearLabel(y)}
                  </button>
                  {canDeleteYear && (
                    <button
                      type="button"
                      title={`Delete ${formatSchoolYearLabel(y)} school year`}
                      aria-label={`Delete ${formatSchoolYearLabel(y)} school year`}
                      onClick={() => {
                        setDeleteTarget({ kind: 'year', schoolYear: y });
                        setDeleteConfirmInput('');
                        setDeleteErrorMsg(null);
                      }}
                      className={`px-2 py-1.5 text-xs border border-l-0 rounded-r-lg cursor-pointer transition-colors ${
                        y === activeSchoolYear
                          ? 'bg-indigo-700 text-indigo-100 border-indigo-600 hover:bg-red-600 hover:text-white'
                          : 'bg-slate-50 text-slate-400 border-slate-300 hover:bg-red-50 hover:text-red-600'
                      }`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {isAdmin && (
            <button
              type="button"
              onClick={() => setNewYearOpen((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 cursor-pointer"
            >
              <CalendarPlus className="w-3.5 h-3.5" />
              {newYearOpen ? 'Close New Year Setup' : '+ Create New School Year'}
            </button>
          )}
        </div>

        {newYearResultMsg && (
          <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-900">
            {newYearResultMsg}
          </div>
        )}

        {isAdmin && newYearOpen && (
          <form
            onSubmit={handleCreateYearSubmit}
            className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  New School Year (YYYY-YYYY)
                </label>
                <input
                  type="text"
                  required
                  value={newYearStr}
                  onChange={(e) => setNewYearStr(e.target.value)}
                  placeholder="2027-2028"
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Copy Courses & Standards Settings From
                </label>
                <select
                  value={sourceYearForNew}
                  onChange={(e) => setSourceYearForNew(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-semibold bg-white border border-slate-300 rounded-lg"
                >
                  {availableSchoolYears.map((y) => (
                    <option key={y} value={y}>
                      {formatSchoolYearLabel(y)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-700">
                Pacing Entries Option
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label
                  className={`p-3 rounded-lg border cursor-pointer flex items-start gap-2.5 ${
                    newYearCopyMode === 'clean-slate'
                      ? 'bg-white border-indigo-600 ring-1 ring-indigo-600'
                      : 'bg-white border-slate-200'
                  }`}
                >
                  <input
                    type="radio"
                    name="newYearCopyMode"
                    checked={newYearCopyMode === 'clean-slate'}
                    onChange={() => setNewYearCopyMode('clean-slate')}
                    className="mt-0.5 text-indigo-600"
                  />
                  <div className="text-xs">
                    <div className="font-bold text-slate-900">Clean Slate (Recommended)</div>
                    <div className="text-slate-500 mt-0.5">
                      Preserves all courses and Essential/Supporting/Prerequisite/NGSS settings.
                      Teachers can also copy pacing per-course after breaks are set.
                    </div>
                  </div>
                </label>

                <label
                  className={`p-3 rounded-lg border cursor-pointer flex items-start gap-2.5 ${
                    newYearCopyMode === 'copy-pacing'
                      ? 'bg-white border-indigo-600 ring-1 ring-indigo-600'
                      : 'bg-white border-slate-200'
                  }`}
                >
                  <input
                    type="radio"
                    name="newYearCopyMode"
                    checked={newYearCopyMode === 'copy-pacing'}
                    onChange={() => setNewYearCopyMode('copy-pacing')}
                    className="mt-0.5 text-indigo-600"
                  />
                  <div className="text-xs">
                    <div className="font-bold text-slate-900">Copy Previous Year&apos;s Pacing</div>
                    <div className="text-slate-500 mt-0.5">
                      Copies all lesson blocks and tagged standards across all courses, aligned
                      sequentially onto the new year&apos;s student days.
                    </div>
                  </div>
                </label>
              </div>
            </div>

            {newYearError && (
              <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5">
                {newYearError}
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={creatingYear}
                onClick={() => setNewYearOpen(false)}
                className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creatingYear}
                className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 cursor-pointer disabled:opacity-50"
              >
                {creatingYear ? 'Creating Year...' : 'Create School Year'}
              </button>
            </div>
          </form>
        )}
      </div>

      {/* 2. District Calendar: Quarters, Semesters & Non-Student Days (Admin Only) */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <CalendarCog className="w-4 h-4 text-indigo-600" />
              {yearConfig.label} District Grading Periods & Non-Student Days
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Applies school-wide across all calendars. Semester 1 = Q1 + Q2 · Semester 2 = Q3 + Q4.
            </p>
          </div>
          {!isAdmin && (
            <span className="text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-lg">
              Admin-only editing
            </span>
          )}
        </div>

        {/* Quarters Form */}
        <form onSubmit={handleSaveQuartersAndMonths} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                First Calendar Month
              </label>
              <input
                type="month"
                disabled={!isAdmin}
                value={startMonth}
                onChange={(e) => setStartMonth(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg disabled:bg-slate-100"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Last Calendar Month
              </label>
              <input
                type="month"
                disabled={!isAdmin}
                value={endMonth}
                onChange={(e) => setEndMonth(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg disabled:bg-slate-100"
              />
            </div>

            {(
              [
                { key: 'q1', title: 'Q1 (Sem 1)' },
                { key: 'q2', title: 'Q2 (Sem 1)' },
                { key: 'q3', title: 'Q3 (Sem 2)' },
                { key: 'q4', title: 'Q4 (Sem 2)' },
              ] as const
            ).map((q) => (
              <div key={q.key} className="space-y-1">
                <span className="block text-[11px] font-bold text-slate-700">{q.title}</span>
                <div className="space-y-1">
                  <input
                    type="date"
                    aria-label={`${q.title} start`}
                    disabled={!isAdmin}
                    value={quarters[q.key].start}
                    onChange={(e) =>
                      setQuarters((prev) => ({
                        ...prev,
                        [q.key]: { ...prev[q.key], start: e.target.value },
                      }))
                    }
                    className="w-full px-2 py-1 text-[11px] font-mono border border-slate-300 rounded disabled:bg-slate-100"
                  />
                  <input
                    type="date"
                    aria-label={`${q.title} end`}
                    disabled={!isAdmin}
                    value={quarters[q.key].end}
                    onChange={(e) =>
                      setQuarters((prev) => ({
                        ...prev,
                        [q.key]: { ...prev[q.key], end: e.target.value },
                      }))
                    }
                    className="w-full px-2 py-1 text-[11px] font-mono border border-slate-300 rounded disabled:bg-slate-100"
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between gap-3">
            {datesErrorMsg ? (
              <span className="text-xs font-medium text-red-700">{datesErrorMsg}</span>
            ) : datesSavedMsg ? (
              <span className="text-xs font-medium text-emerald-700">{datesSavedMsg}</span>
            ) : (
              <span />
            )}
            {isAdmin && (
              <button
                type="submit"
                disabled={savingDates}
                className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer disabled:opacity-50"
              >
                {savingDates ? 'Saving...' : 'Save Quarter & Month Dates'}
              </button>
            )}
          </div>
        </form>

        {/* PD Days, Holidays & No-School Breaks */}
        <div className="pt-4 border-t border-slate-100 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
              PD Days, Holidays & No-School Breaks ({yearConfig.nonStudentDays.length})
            </h3>
          </div>

          {isAdmin && (
            <form
              onSubmit={handleAddNonStudentDays}
              className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end p-3.5 bg-slate-50 border border-slate-200 rounded-xl"
            >
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Start Date
                </label>
                <input
                  type="date"
                  required
                  value={nsStartDate}
                  onChange={(e) => {
                    setNsStartDate(e.target.value);
                    if (!nsEndDate || nsEndDate < e.target.value) {
                      setNsEndDate(e.target.value);
                    }
                  }}
                  className="w-full px-2 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  End Date (Range)
                </label>
                <input
                  type="date"
                  min={nsStartDate || undefined}
                  value={nsEndDate}
                  onChange={(e) => setNsEndDate(e.target.value)}
                  className="w-full px-2 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                />
              </div>

              <div className="sm:col-span-3">
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Day Category
                </label>
                <select
                  value={nsType}
                  onChange={(e) => setNsType(e.target.value as NonStudentDayType)}
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  <option value="holiday">Holiday</option>
                  <option value="break">No School / Break</option>
                  <option value="pd">PD Day (Non-Student)</option>
                </select>
              </div>

              <div className="sm:col-span-3">
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Label
                </label>
                <input
                  type="text"
                  required
                  maxLength={VALIDATION_LIMITS.NON_STUDENT_LABEL_MAX}
                  value={nsLabel}
                  onChange={(e) => setNsLabel(e.target.value)}
                  placeholder="e.g., Spring Break or PD Day"
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                />
              </div>

              <div className="sm:col-span-2">
                <button
                  type="submit"
                  disabled={savingNs || !nsStartDate || !nsLabel.trim()}
                  className="w-full px-3 py-1.5 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 cursor-pointer disabled:opacity-50"
                >
                  {savingNs ? 'Adding...' : '+ Add Dates'}
                </button>
              </div>
            </form>
          )}

          {nsErrorMsg && (
            <p className="text-xs font-medium text-red-700">{nsErrorMsg}</p>
          )}

          {yearConfig.nonStudentDays.length === 0 ? (
            <p className="text-xs text-slate-500">
              No PD days, holidays, or breaks marked yet for {yearConfig.label}.
            </p>
          ) : (
            <div className="max-h-56 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
              {yearConfig.nonStudentDays.map((ns) => (
                <div
                  key={ns.date}
                  className="px-3.5 py-2 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="font-mono font-semibold text-slate-800 shrink-0">
                      {ns.date} ({formatShortDate(ns.date)})
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0 ${
                        ns.type === 'pd'
                          ? 'bg-blue-900 text-white'
                          : 'bg-yellow-400 text-yellow-950 border border-yellow-500'
                      }`}
                    >
                      {ns.type === 'pd' ? 'PD Day' : ns.type === 'holiday' ? 'Holiday' : 'Break'}
                    </span>
                    <span className="text-slate-700 truncate">{ns.label}</span>
                  </div>
                  {isAdmin && (
                    <button
                      type="button"
                      disabled={savingNs}
                      onClick={() => void handleRemoveNonStudentDay(ns.date)}
                      aria-label={`Remove ${ns.date}`}
                      className="text-slate-400 hover:text-red-600 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* 3. Course Calendars */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              + Add Course Calendar ({yearConfig.label})
            </h2>
            <p className="text-xs text-slate-500">
              Active courses in {yearConfig.label}: {calendars.length}
            </p>
          </div>
        </div>

        <form onSubmit={handleAddCalendar} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
            <div className="sm:col-span-5">
              <label
                htmlFor="new-cal-name"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                Course / Calendar Name
              </label>
              <input
                id="new-cal-name"
                type="text"
                required
                disabled={!isAdmin}
                maxLength={VALIDATION_LIMITS.CALENDAR_NAME_MAX}
                value={courseName}
                onChange={(e) => setCourseName(e.target.value)}
                placeholder="e.g., 6-8th SDC ELA or 7-8th Combo PE"
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600 disabled:bg-slate-100"
              />
            </div>

            <div className="sm:col-span-3">
              <label
                htmlFor="new-cal-cat"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                Department Category
              </label>
              <select
                id="new-cal-cat"
                disabled={!isAdmin}
                value={category}
                onChange={(e) => {
                  const nextCat = e.target.value as CalendarCategory;
                  setCategory(nextCat);
                  if (nextCat === 'SDC' && !isCombo) {
                    setIsCombo(true);
                    setComboGrades('6-8');
                  }
                }}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600 disabled:bg-slate-100"
              >
                {CALENDAR_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2 pb-2">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!isAdmin}
                  checked={isScience}
                  onChange={(e) => setIsScience(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                CA NGSS Science
              </label>
            </div>

            <div className="sm:col-span-2">
              <button
                type="submit"
                disabled={!isAdmin || creatingCal || !courseName.trim()}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                {creatingCal ? 'Adding...' : 'Add Calendar'}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                disabled={!isAdmin}
                checked={isCombo}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setIsCombo(checked);
                  if (checked && !comboGrades.trim()) {
                    setComboGrades(
                      category === 'PE' ? '7-8' : category === 'SDC' ? '6-8' : '6-8'
                    );
                  }
                }}
                className="rounded border-slate-300 text-purple-600 focus:ring-purple-500"
              />
              Combo Grade Class (e.g., 7–8 PE or 6–8 SDC)
            </label>

            {isCombo && (
              <div className="flex items-center gap-2">
                <label
                  htmlFor="new-cal-combo-grades"
                  className="text-xs font-medium text-slate-600"
                >
                  Grades:
                </label>
                <input
                  id="new-cal-combo-grades"
                  type="text"
                  disabled={!isAdmin}
                  maxLength={VALIDATION_LIMITS.CALENDAR_COMBO_GRADES_MAX}
                  value={comboGrades}
                  onChange={(e) => setComboGrades(e.target.value)}
                  placeholder="6-8 or 7-8"
                  className="w-28 px-2.5 py-1 text-xs font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600 disabled:bg-slate-100"
                />
              </div>
            )}
          </div>
        </form>

        {calStatusMsg && (
          <p className="text-xs font-medium text-emerald-700">{calStatusMsg}</p>
        )}
        {calErrorMsg && (
          <p className="text-xs font-medium text-red-700">{calErrorMsg}</p>
        )}

        <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-80 overflow-y-auto">
          {calendars.map((cal) => {
            const stdCount = standards.filter((s) => s.calendarId === cal.id).length;
            const entryCount = entries.filter((e) => e.calendarId === cal.id).length;
            const calTeachers = courseTeachers.filter((t) => t.calendarId === cal.id);
            const tEntryCount = teacherEntries.filter((e) => e.calendarId === cal.id).length;
            const usesSubCals = isCourseUsingTeacherSubCalendars(cal, calTeachers);
            return (
              <div
                key={cal.id}
                className="px-4 py-2.5 flex items-center justify-between gap-4 text-xs"
              >
                <div className="min-w-0 flex items-center gap-2 flex-wrap">
                  <span className="font-semibold text-slate-900 truncate">{cal.name}</span>
                  <CourseComboBadge calendar={cal} compact />
                  {usesSubCals && (isAdmin || calTeachers.length > 0) && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 text-[10px] font-semibold">
                      <Users className="w-2.5 h-2.5" />
                      {isAdmin
                        ? `${calTeachers.length} ${calTeachers.length === 1 ? 'teacher' : 'teachers'}`
                        : 'My Sub-Calendar'}
                    </span>
                  )}
                  <span className="text-slate-500">
                    {cal.category}
                    {cal.isScience ? ' · CA NGSS' : ''}
                  </span>
                  <span className="text-[11px] text-slate-400 tabular-nums">
                    ({stdCount} stds · {entryCount + tEntryCount} paced days)
                  </span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {isAdmin && onOpenCourseTeachersModal && (
                    <button
                      type="button"
                      onClick={() => onOpenCourseTeachersModal(cal.id)}
                      aria-label={`Manage teachers for ${cal.name}`}
                      className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md cursor-pointer ${
                        usesSubCals
                          ? 'text-indigo-700 bg-indigo-50 hover:bg-indigo-100'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      <Users className="w-3.5 h-3.5" />
                      Teachers ({calTeachers.length})
                    </button>
                  )}
                  {isAdmin && (
                    <>
                      <button
                        type="button"
                        onClick={() => openEditCalendarModal(cal)}
                        aria-label={`Edit ${cal.name}`}
                        className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-md cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteTarget({
                            kind: 'course',
                            calendar: cal,
                            standardCount: stdCount,
                            entryCount,
                            teacherCount: calTeachers.length,
                            teacherEntryCount: tEntryCount,
                          });
                          setDeleteConfirmInput('');
                          setDeleteErrorMsg(null);
                        }}
                        aria-label={`Delete ${cal.name}`}
                        className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50 rounded-md cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
          {calendars.length === 0 && (
            <div className="px-4 py-6 text-center text-xs text-slate-500">
              No course calendars in {yearConfig.label} yet. Use the form above to add one.
            </div>
          )}
        </div>
      </div>

      {/* 3b. Shared Science Lab Equipment */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <FlaskConical className="w-4 h-4 text-orange-600" />
            Shared Science Lab Equipment
          </h2>
          <p className="text-xs text-slate-500">
            Shared inventory for the 6th Grade Lab ({labEquipment.filter((i) => i.labRoom === '6th-lab').length}{' '}
            items) and 7th/8th Grade Lab ({labEquipment.filter((i) => i.labRoom === '7-8-lab').length} items).{' '}
            {canEditLabEquipment
              ? 'You have edit access as a Science Teacher or Administrator.'
              : 'View-only for general staff; Science Teachers (including SDC Science) and Administrators can edit.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setLabManagerRoom('6th-lab');
              setLabManagerOpen(true);
            }}
            className="px-3 py-2 text-xs font-semibold text-orange-800 bg-orange-50 hover:bg-orange-100 border border-orange-200 rounded-lg cursor-pointer"
          >
            6th Grade Lab
          </button>
          <button
            type="button"
            onClick={() => {
              setLabManagerRoom('7-8-lab');
              setLabManagerOpen(true);
            }}
            className="px-3 py-2 text-xs font-semibold text-white bg-orange-600 hover:bg-orange-700 rounded-lg cursor-pointer"
          >
            {canEditLabEquipment ? 'Manage 7th/8th & 6th Labs' : 'View 7th/8th & 6th Labs'}
          </button>
        </div>
      </div>

      {/* 4. Administrators, Science Teachers & Safety Backup */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        <div className="space-y-6">
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <Shield className="w-4 h-4 text-slate-500" />
            <h2>Administrators</h2>
          </div>

          <p className="text-xs text-slate-500 leading-relaxed">
            Administrators can edit district Q1–Q4 dates, PD/holiday dates, create new school years,
            and manage calendars. Select any signed-in staff member or enter their{' '}
            <span className="font-mono">@{ALLOWED_DOMAIN}</span> email—no Firebase UID needed.
          </p>

          <div className="text-xs text-slate-700 space-y-1.5 border border-slate-200 rounded-lg p-3 bg-slate-50/50">
            {mergedAdminEmails.map((email) => {
              const isPrimary = email === BOOTSTRAP_ADMIN_EMAIL.toLowerCase();
              const isSelf = email === user.email?.toLowerCase();
              const uidRecord = admins.find((a) => a.email.toLowerCase() === email);
              const emailRecord = adminEmails.find((a) => a.email.toLowerCase() === email);

              return (
                <div key={email} className="flex items-center justify-between gap-2 py-0.5">
                  <div className="font-mono text-slate-800 truncate">
                    {email}
                    {isPrimary && (
                      <span className="ml-2 font-sans text-[10px] font-semibold text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded">
                        Primary Admin
                      </span>
                    )}
                  </div>
                  {isAdmin && !isPrimary && !isSelf && (
                    <button
                      type="button"
                      onClick={async () => {
                        setAdminErrorMsg(null);
                        setAdminStatusMsg(null);
                        try {
                          if (emailRecord) await onRevokeAdminEmail(emailRecord.email);
                          if (uidRecord) await onRevokeAdminUid(uidRecord.uid);
                          setAdminStatusMsg(`Revoked administrator access for ${email}.`);
                        } catch (err) {
                          setAdminErrorMsg(
                            err instanceof Error
                              ? err.message
                              : 'Unable to revoke administrator access.'
                          );
                        }
                      }}
                      className="text-xs text-red-600 hover:underline cursor-pointer shrink-0"
                    >
                      Revoke
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {isAdmin && (
            <form onSubmit={handleGrantAdminSubmit} className="pt-2 space-y-2.5">
              <div className="text-xs font-semibold text-slate-700">Add Administrator</div>

              {staffProfiles.length > 0 && (
                <select
                  value={selectedStaffUid}
                  onChange={(e) => {
                    const uid = e.target.value;
                    setSelectedStaffUid(uid);
                    const profile = staffProfiles.find((s) => s.uid === uid);
                    if (profile) {
                      setNewAdminEmail(profile.email);
                    }
                  }}
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                >
                  <option value="">Choose a signed-in staff member...</option>
                  {staffProfiles
                    .slice()
                    .sort((a, b) => a.displayName.localeCompare(b.displayName))
                    .map((s) => (
                      <option key={s.uid} value={s.uid}>
                        {s.displayName} ({s.email})
                      </option>
                    ))}
                </select>
              )}

              <input
                type="email"
                required
                value={newAdminEmail}
                onChange={(e) => {
                  setNewAdminEmail(e.target.value);
                  setSelectedStaffUid('');
                }}
                placeholder={`colleague@${ALLOWED_DOMAIN || 'gonzales.k12.ca.us'}`}
                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
              />

              {adminErrorMsg && (
                <p className="text-xs text-red-700 font-medium">{adminErrorMsg}</p>
              )}
              {adminStatusMsg && (
                <p className="text-xs text-emerald-700 font-medium">{adminStatusMsg}</p>
              )}

              <button
                type="submit"
                disabled={grantingAdmin || !newAdminEmail.trim()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer disabled:opacity-50"
              >
                <UserPlus className="w-3.5 h-3.5" />
                {grantingAdmin ? 'Granting...' : 'Grant Admin Access'}
              </button>
            </form>
          )}
        </div>

        {/* Science Teachers (Lab Equipment Editors) */}
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <FlaskConical className="w-4 h-4 text-orange-600" />
            <h2>Science Teachers (Lab Equipment Editors)</h2>
          </div>

          <p className="text-xs text-slate-500 leading-relaxed">
            Science teachers (including SDC Science teachers) and administrators can add, edit, or
            remove items from the Shared Lab Equipment inventory. All other staff can view the
            equipment list read-only.
          </p>

          <div className="text-xs text-slate-700 space-y-1.5 border border-slate-200 rounded-lg p-3 bg-slate-50/50">
            {scienceTeacherEmails.length === 0 ? (
              <p className="text-xs text-slate-500">
                No science teachers added yet (Administrators always have lab edit access).
              </p>
            ) : (
              scienceTeacherEmails
                .slice()
                .sort((a, b) => a.email.localeCompare(b.email))
                .map((rec) => (
                  <div key={rec.email} className="flex items-center justify-between gap-2 py-0.5">
                    <div className="font-mono text-slate-800 truncate">{rec.email}</div>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={async () => {
                          setScienceErrorMsg(null);
                          setScienceStatusMsg(null);
                          try {
                            await onRevokeScienceTeacher(rec.email);
                            setScienceStatusMsg(
                              `Removed Science Teacher lab edit access for ${rec.email}.`
                            );
                          } catch (err) {
                            setScienceErrorMsg(
                              err instanceof Error
                                ? err.message
                                : 'Unable to revoke Science Teacher access.'
                            );
                          }
                        }}
                        className="text-xs text-red-600 hover:underline cursor-pointer shrink-0"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                ))
            )}
          </div>

          {isAdmin && (
            <form onSubmit={handleGrantScienceSubmit} className="pt-1 space-y-2.5">
              <div className="text-xs font-semibold text-slate-700">Add Science Teacher</div>

              {staffProfiles.length > 0 && (
                <select
                  value={selectedScienceUid}
                  onChange={(e) => {
                    const uid = e.target.value;
                    setSelectedScienceUid(uid);
                    const profile = staffProfiles.find((s) => s.uid === uid);
                    if (profile) {
                      setNewScienceEmail(profile.email);
                    }
                  }}
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-orange-600"
                >
                  <option value="">Choose a signed-in staff member...</option>
                  {staffProfiles
                    .slice()
                    .sort((a, b) => a.displayName.localeCompare(b.displayName))
                    .map((s) => (
                      <option key={s.uid} value={s.uid}>
                        {s.displayName} ({s.email})
                      </option>
                    ))}
                </select>
              )}

              <input
                type="email"
                required
                value={newScienceEmail}
                onChange={(e) => {
                  setNewScienceEmail(e.target.value);
                  setSelectedScienceUid('');
                }}
                placeholder={`science-teacher@${ALLOWED_DOMAIN || 'gonzales.k12.ca.us'}`}
                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:border-orange-600"
              />

              {scienceErrorMsg && (
                <p className="text-xs text-red-700 font-medium">{scienceErrorMsg}</p>
              )}
              {scienceStatusMsg && (
                <p className="text-xs text-emerald-700 font-medium">{scienceStatusMsg}</p>
              )}

              <button
                type="submit"
                disabled={grantingScience || !newScienceEmail.trim()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-orange-600 rounded-lg hover:bg-orange-700 cursor-pointer disabled:opacity-50"
              >
                <UserPlus className="w-3.5 h-3.5" />
                {grantingScience ? 'Granting...' : 'Grant Science Lab Access'}
              </button>
            </form>
          )}
        </div>

        {/* School Calendar Editors */}
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <CalendarDays className="w-4 h-4 text-indigo-600" />
            <h2>School Calendar Editors</h2>
          </div>

          <p className="text-xs text-slate-500 leading-relaxed">
            Administrators and designated School Calendar editors can add, edit, or delete
            school-wide events and customize School Calendar event tags. All other staff have
            read-only access to view and compare the School Calendar.
          </p>

          <div className="text-xs text-slate-700 space-y-1.5 border border-slate-200 rounded-lg p-3 bg-slate-50/50">
            {schoolCalendarEditorEmails.length === 0 ? (
              <p className="text-xs text-slate-500">
                No additional School Calendar editors added yet (Administrators always have edit access).
              </p>
            ) : (
              schoolCalendarEditorEmails
                .slice()
                .sort((a, b) => a.email.localeCompare(b.email))
                .map((rec) => (
                  <div key={rec.email} className="flex items-center justify-between gap-2 py-0.5">
                    <div className="font-mono text-slate-800 truncate">{rec.email}</div>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={async () => {
                          setSchoolEditorErrorMsg(null);
                          setSchoolEditorStatusMsg(null);
                          try {
                            await onRevokeSchoolCalendarEditor(rec.email);
                            setSchoolEditorStatusMsg(
                              `Removed School Calendar edit access for ${rec.email}.`
                            );
                          } catch (err) {
                            setSchoolEditorErrorMsg(
                              err instanceof Error
                                ? err.message
                                : 'Unable to revoke School Calendar access.'
                            );
                          }
                        }}
                        className="text-xs text-red-600 hover:underline cursor-pointer shrink-0"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                ))
            )}
          </div>

          {isAdmin && (
            <form onSubmit={handleGrantSchoolEditorSubmit} className="pt-1 space-y-2.5">
              <div className="text-xs font-semibold text-slate-700">
                Add School Calendar Editor
              </div>

              {staffProfiles.length > 0 && (
                <select
                  value={selectedSchoolEditorUid}
                  onChange={(e) => {
                    const uid = e.target.value;
                    setSelectedSchoolEditorUid(uid);
                    const profile = staffProfiles.find((s) => s.uid === uid);
                    if (profile) {
                      setNewSchoolEditorEmail(profile.email);
                    }
                  }}
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                >
                  <option value="">Choose a signed-in staff member...</option>
                  {staffProfiles
                    .slice()
                    .sort((a, b) => a.displayName.localeCompare(b.displayName))
                    .map((s) => (
                      <option key={s.uid} value={s.uid}>
                        {s.displayName} ({s.email})
                      </option>
                    ))}
                </select>
              )}

              <input
                type="email"
                required
                value={newSchoolEditorEmail}
                onChange={(e) => {
                  setNewSchoolEditorEmail(e.target.value);
                  setSelectedSchoolEditorUid('');
                }}
                placeholder={`staff-member@${ALLOWED_DOMAIN || 'gonzales.k12.ca.us'}`}
                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
              />

              {schoolEditorErrorMsg && (
                <p className="text-xs text-red-700 font-medium">{schoolEditorErrorMsg}</p>
              )}
              {schoolEditorStatusMsg && (
                <p className="text-xs text-emerald-700 font-medium">{schoolEditorStatusMsg}</p>
              )}

              <button
                type="submit"
                disabled={grantingSchoolEditor || !newSchoolEditorEmail.trim()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 cursor-pointer disabled:opacity-50"
              >
                <UserPlus className="w-3.5 h-3.5" />
                {grantingSchoolEditor ? 'Granting...' : 'Grant School Calendar Access'}
              </button>
            </form>
          )}
        </div>
        </div>

        {/* Access Lock & Backup */}
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="space-y-2.5">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <Lock className="w-4 h-4 text-slate-500" />
              <h2>District Domain Lock</h2>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Active domain restriction:{' '}
              <span className="font-mono font-semibold text-slate-900">
                @{ALLOWED_DOMAIN}
              </span>
            </p>
            <p className="text-xs text-slate-500 leading-relaxed">
              Only verified <span className="font-mono">@{ALLOWED_DOMAIN}</span> Google accounts
              can sign in or read/write database records.
            </p>
          </div>

          <div className="pt-4 border-t border-slate-100 space-y-3">
            <div className="text-sm font-bold text-slate-900">Full Data Backup &amp; Restore</div>
            <p className="text-xs text-slate-500 leading-relaxed">
              Your live calendar entries and standards live in Cloud Firestore—future UI updates or
              GitHub pushes never erase existing data. Download a full JSON snapshot anytime, or
              restore from a saved backup file.
            </p>
            {isAdmin ? (
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={downloadingBackup}
                  onClick={() => void handleDownloadBackup()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg cursor-pointer disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  {downloadingBackup ? 'Preparing Backup...' : 'Download Full JSON Backup'}
                </button>

                <input
                  ref={backupFileRef}
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (!file) return;
                    setRestoreErrorMsg(null);
                    setRestoreSuccessMsg(null);
                    try {
                      const text = await file.text();
                      const payload = parseFullBackupJson(text);
                      setRestoreMode('missing-only');
                      setRestoreCandidate({ filename: file.name, payload });
                    } catch (err) {
                      setRestoreErrorMsg(
                        err instanceof Error ? err.message : 'Unable to read backup file.'
                      );
                    }
                  }}
                />
                <button
                  type="button"
                  onClick={() => backupFileRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Import / Restore JSON Backup
                </button>
              </div>
            ) : (
              <p className="text-xs text-slate-500 italic">
                Full JSON backup &amp; restore is restricted to administrators.
              </p>
            )}

            {backupErrorMsg && (
              <p className="text-xs font-medium text-red-700">{backupErrorMsg}</p>
            )}
            {restoreErrorMsg && (
              <p className="text-xs font-medium text-red-700">{restoreErrorMsg}</p>
            )}
            {restoreSuccessMsg && (
              <p className="text-xs font-medium text-emerald-700">{restoreSuccessMsg}</p>
            )}
          </div>

          <div className="pt-4 border-t border-slate-100 space-y-3">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <FileText className="w-4 h-4 text-slate-500" />
              <span>User Guides (PDF)</span>
            </div>
            <p className="text-xs text-slate-500 leading-relaxed">
              Download quick-start PDF handbooks to share with teachers and administrators.
            </p>
            <div className="flex flex-wrap items-center gap-2.5">
              <a
                href="./TEACHER_GUIDE.pdf"
                download="TEACHER_GUIDE.pdf"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                Teacher Guide (PDF)
              </a>
              <a
                href="./ADMIN_GUIDE.pdf"
                download="ADMIN_GUIDE.pdf"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                Admin Guide (PDF)
              </a>
            </div>
          </div>
        </div>
      </div>

      {/* Safeguarded Delete Course / School Year Modal (requires typing "Yes") */}
      {deleteTarget && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-slate-900/50"
            onClick={() => !deletingTarget && setDeleteTarget(null)}
            aria-hidden="true"
          />
          <form
            role="dialog"
            aria-modal="true"
            aria-label="Confirm Permanent Deletion"
            onSubmit={async (e) => {
              e.preventDefault();
              if (deleteConfirmInput.trim().toLowerCase() !== 'yes') return;
              setDeletingTarget(true);
              setDeleteErrorMsg(null);
              try {
                if (deleteTarget.kind === 'course') {
                  await onDeleteCalendar(deleteTarget.calendar.id);
                  setCalStatusMsg(`Deleted "${deleteTarget.calendar.name}".`);
                } else {
                  await onDeleteSchoolYear(deleteTarget.schoolYear);
                  setNewYearResultMsg(
                    `Deleted ${formatSchoolYearLabel(deleteTarget.schoolYear)} school year.`
                  );
                }
                setDeleteTarget(null);
              } catch (err) {
                setDeleteErrorMsg(
                  err instanceof Error ? err.message : 'Unable to complete deletion.'
                );
              } finally {
                setDeletingTarget(false);
              }
            }}
            className="relative z-10 w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-2xl overflow-hidden"
          >
            <div className="p-6 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="p-2 rounded-lg bg-red-100 text-red-700 shrink-0">
                    <AlertTriangle className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-base font-bold text-slate-900">
                      {deleteTarget.kind === 'course'
                        ? `Delete "${deleteTarget.calendar.name}"?`
                        : `Delete ${formatSchoolYearLabel(deleteTarget.schoolYear)} School Year?`}
                    </h2>
                    <p className="text-xs font-semibold text-red-700 mt-0.5">
                      Are you sure? This action cannot be undone.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={deletingTarget}
                  onClick={() => setDeleteTarget(null)}
                  className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {deleteTarget.kind === 'course' ? (
                <div className="p-3 rounded-lg bg-red-50/70 border border-red-200 text-xs text-slate-700 space-y-1">
                  <p>
                    Deleting <strong className="text-slate-900">{deleteTarget.calendar.name}</strong>{' '}
                    ({deleteTarget.calendar.category} · {yearConfig.label}) will permanently erase:
                  </p>
                  <ul className="list-disc list-inside font-medium text-slate-800 tabular-nums">
                    <li>{deleteTarget.standardCount} standards in this course</li>
                    <li>{deleteTarget.entryCount} shared/course paced calendar days</li>
                    {(deleteTarget.teacherCount > 0 || deleteTarget.teacherEntryCount > 0) && (
                      <li>
                        {deleteTarget.teacherCount} teacher sub-calendars and{' '}
                        {deleteTarget.teacherEntryCount} teacher entries
                      </li>
                    )}
                  </ul>
                </div>
              ) : (
                <div className="p-3 rounded-lg bg-red-50/70 border border-red-200 text-xs text-slate-700">
                  Deleting <strong className="text-slate-900">{formatSchoolYearLabel(deleteTarget.schoolYear)}</strong>{' '}
                  will permanently erase its grading schedule, non-student dates, all course
                  calendars, all standards, and all teacher pacing entries for that school year.
                </div>
              )}

              <div>
                <label
                  htmlFor="confirm-delete-yes"
                  className="block text-xs font-semibold text-slate-800 mb-1.5"
                >
                  To confirm permanent deletion, physically type{' '}
                  <span className="font-mono bg-slate-100 px-1.5 py-0.5 rounded border border-slate-300">
                    Yes
                  </span>{' '}
                  below:
                </label>
                <input
                  id="confirm-delete-yes"
                  type="text"
                  autoFocus
                  autoComplete="off"
                  value={deleteConfirmInput}
                  onChange={(e) => setDeleteConfirmInput(e.target.value)}
                  placeholder="Type Yes"
                  className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-red-600"
                />
              </div>

              {deleteErrorMsg && (
                <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                  {deleteErrorMsg}
                </div>
              )}
            </div>

            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={deletingTarget}
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={
                  deletingTarget || deleteConfirmInput.trim().toLowerCase() !== 'yes'
                }
                className="px-4 py-2 text-xs font-semibold text-white bg-red-600 rounded-lg hover:bg-red-700 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {deletingTarget
                  ? 'Deleting...'
                  : deleteTarget.kind === 'course'
                  ? 'Permanently Delete Course'
                  : 'Permanently Delete School Year'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Restore Full JSON Backup Modal */}
      {restoreCandidate && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-slate-900/50"
            onClick={() => !restoringBackup && setRestoreCandidate(null)}
            aria-hidden="true"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Restore Full JSON Backup"
            className="relative z-10 w-full max-w-lg bg-white border border-slate-200 rounded-xl shadow-2xl overflow-hidden"
          >
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2">
                <Upload className="w-4 h-4 text-indigo-600" />
                <h2 className="text-base font-bold text-slate-900">
                  Import / Restore JSON Backup
                </h2>
              </div>
              <button
                type="button"
                disabled={restoringBackup}
                onClick={() => setRestoreCandidate(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-1 text-xs">
                <div className="font-semibold text-slate-900 truncate">
                  File: {restoreCandidate.filename}
                </div>
                {restoreCandidate.payload.exportedAt && (
                  <div className="text-slate-500">
                    Exported: {new Date(restoreCandidate.payload.exportedAt).toLocaleString()}
                  </div>
                )}
                <div className="pt-1 font-medium text-slate-700 tabular-nums">
                  {restoreCandidate.payload.schoolYears.length} school years ·{' '}
                  {restoreCandidate.payload.calendars.length} courses ·{' '}
                  {restoreCandidate.payload.standards.length} standards ·{' '}
                  {restoreCandidate.payload.entries.length} paced calendar days
                  {(restoreCandidate.payload.courseTeachers?.length || 0) > 0
                    ? ` · ${restoreCandidate.payload.courseTeachers!.length} teacher sub-calendars`
                    : ''}
                  {(restoreCandidate.payload.teacherEntries?.length || 0) > 0
                    ? ` · ${restoreCandidate.payload.teacherEntries!.length} teacher entries`
                    : ''}
                  {(restoreCandidate.payload.labEquipment?.length || 0) > 0
                    ? ` · ${restoreCandidate.payload.labEquipment!.length} lab equipment items`
                    : ''}
                  {(restoreCandidate.payload.lessonDockItems?.length || 0) > 0
                    ? ` · ${restoreCandidate.payload.lessonDockItems!.length} docked lessons`
                    : ''}
                  {(restoreCandidate.payload.courseUnits?.length || 0) > 0
                    ? ` · ${restoreCandidate.payload.courseUnits!.length} unit containers`
                    : ''}
                  {(restoreCandidate.payload.schoolEvents?.length || 0) > 0
                    ? ` · ${restoreCandidate.payload.schoolEvents!.length} school events`
                    : ''}
                </div>
              </div>

              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={() => setRestoreMode('missing-only')}
                  className={`w-full text-left p-3.5 rounded-xl border-2 transition-colors cursor-pointer ${
                    restoreMode === 'missing-only'
                      ? 'border-indigo-600 bg-indigo-50/60'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <div className="text-xs font-bold text-slate-900">
                    Restore missing items only (Recommended — keeps current live edits)
                  </div>
                  <p className="mt-1 text-[11px] text-slate-600 leading-relaxed">
                    Adds any school years, courses, standards, or pacing days from the backup that
                    are not currently in Firestore without overwriting newer work.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setRestoreMode('merge-overwrite')}
                  className={`w-full text-left p-3.5 rounded-xl border-2 transition-colors cursor-pointer ${
                    restoreMode === 'merge-overwrite'
                      ? 'border-amber-600 bg-amber-50/60'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <div className="text-xs font-bold text-slate-900">
                    Restore &amp; overwrite matching records from backup
                  </div>
                  <p className="mt-1 text-[11px] text-slate-600 leading-relaxed">
                    Adds missing records and reverts matching existing courses, standards, and
                    calendar entries back to the values stored in this backup file.
                  </p>
                </button>
              </div>
            </div>

            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={restoringBackup}
                onClick={() => setRestoreCandidate(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={restoringBackup}
                onClick={async () => {
                  setRestoringBackup(true);
                  setRestoreErrorMsg(null);
                  try {
                    const res = await onImportBackup(restoreCandidate.payload, restoreMode);
                    setRestoreCandidate(null);
                    setRestoreSuccessMsg(
                      `Restored ${res.schoolYearsRestored} school year(s), ${res.calendarsRestored} course(s), ${res.standardsRestored} standard(s), ${res.entriesRestored} calendar entry(s), ${res.courseTeachersRestored} teacher sub-calendar(s), ${res.teacherEntriesRestored} teacher entry(s), ${res.labEquipmentRestored} lab equipment item(s), ${res.lessonDockItemsRestored} docked lesson(s), ${res.courseUnitsRestored} unit container(s), and ${res.schoolEventsRestored} school event(s).`
                    );
                  } catch (err) {
                    setRestoreCandidate(null);
                    setRestoreErrorMsg(
                      err instanceof Error ? err.message : 'Backup restore failed.'
                    );
                  } finally {
                    setRestoringBackup(false);
                  }
                }}
                className={`px-4 py-2 text-xs font-semibold text-white rounded-lg cursor-pointer disabled:opacity-50 ${
                  restoreMode === 'merge-overwrite'
                    ? 'bg-amber-600 hover:bg-amber-700'
                    : 'bg-indigo-600 hover:bg-indigo-700'
                }`}
              >
                {restoringBackup ? 'Restoring Backup...' : 'Restore Backup'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Course Calendar Modal */}
      {editingCalendar && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-slate-900/50"
            onClick={() => !savingCalEdit && setEditingCalendar(null)}
            aria-hidden="true"
          />
          <form
            role="dialog"
            aria-modal="true"
            aria-label={`Edit ${editingCalendar.name}`}
            onSubmit={handleSaveCalendarEdit}
            className="relative z-10 w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-2xl overflow-hidden"
          >
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2">
                <Edit3 className="w-4 h-4 text-indigo-600" />
                <h2 className="text-base font-bold text-slate-900">
                  Edit Course Calendar
                </h2>
              </div>
              <button
                type="button"
                disabled={savingCalEdit}
                onClick={() => setEditingCalendar(null)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div>
                <label
                  htmlFor="edit-cal-name"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Course / Calendar Name
                </label>
                <input
                  id="edit-cal-name"
                  type="text"
                  required
                  maxLength={VALIDATION_LIMITS.CALENDAR_NAME_MAX}
                  value={editCalName}
                  onChange={(e) => setEditCalName(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                />
              </div>

              <div>
                <label
                  htmlFor="edit-cal-cat"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Department Category
                </label>
                <select
                  id="edit-cal-cat"
                  value={editCalCategory}
                  onChange={(e) => setEditCalCategory(e.target.value as CalendarCategory)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                >
                  {CALENDAR_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-2.5 pt-1">
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editCalIsScience}
                    onChange={(e) => setEditCalIsScience(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  CA NGSS Science course
                </label>

                <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editCalIsCombo}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setEditCalIsCombo(checked);
                      if (checked && !editCalComboGrades.trim()) {
                        setEditCalComboGrades(editCalCategory === 'PE' ? '7-8' : '6-8');
                      }
                    }}
                    className="rounded border-slate-300 text-purple-600 focus:ring-purple-500"
                  />
                  Combo Grade Class
                </label>

                {editCalIsCombo && (
                  <div className="pl-6">
                    <label
                      htmlFor="edit-cal-combo-grades"
                      className="block text-[11px] font-semibold text-slate-600 mb-1"
                    >
                      Grade Span (e.g., 7-8, 6-8)
                    </label>
                    <input
                      id="edit-cal-combo-grades"
                      type="text"
                      maxLength={VALIDATION_LIMITS.CALENDAR_COMBO_GRADES_MAX}
                      value={editCalComboGrades}
                      onChange={(e) => setEditCalComboGrades(e.target.value)}
                      placeholder="6-8 or 7-8"
                      className="w-36 px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                    />
                  </div>
                )}

                {calEditError && (
                  <p className="text-xs font-medium text-red-700">{calEditError}</p>
                )}
              </div>
            </div>

            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={savingCalEdit}
                onClick={() => setEditingCalendar(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingCalEdit || !editCalName.trim()}
                className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 cursor-pointer disabled:opacity-45"
              >
                {savingCalEdit ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}

      <LabEquipmentManagerModal
        open={labManagerOpen}
        canEdit={canEditLabEquipment}
        initialLabRoom={labManagerRoom}
        labEquipment={labEquipment}
        onClose={() => setLabManagerOpen(false)}
        onCreateItem={onCreateLabEquipment}
        onUpdateItem={onUpdateLabEquipment}
        onDeleteItem={onDeleteLabEquipment}
        onSeedStarterItems={onSeedStarterLabEquipment}
      />
    </div>
  );
}

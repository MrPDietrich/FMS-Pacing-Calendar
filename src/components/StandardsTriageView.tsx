import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Edit3,
  Info,
  Layers,
  Loader2,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  VALIDATION_LIMITS,
  type CalendarDoc,
  type CourseTeacherDoc,
  type EntryDoc,
  type NgssFilter,
  type NgssModel,
  type StandardDoc,
  type StandardType,
  type SyncState,
  type TeacherEntryDoc,
} from '../types/pacing';
import {
  getEffectiveComboInfo,
  getStandardDomainOptions,
  getStandardGradeOptions,
  getStandardVerificationInfo,
  isCourseUsingTeacherSubCalendars,
  matchesNgssFilter,
  normalizeStandardCode,
  type ParsedStandardImportRow,
} from '../utils/calendarUtils';
import { BulkImportModal, type BulkImportMode } from './BulkImportModal';
import { CourseComboBadge } from './CourseComboBadge';
import { EditPacingPlanModal } from './EditPacingPlanModal';
import { NgssToggle } from './NgssToggle';
import { PullCourseStandardsModal } from './PullCourseStandardsModal';
import { StandardCodePill } from './StandardBadge';

interface StandardsTriageViewProps {
  calendar: CalendarDoc | undefined;
  calendars: CalendarDoc[];
  standards: StandardDoc[];
  entries: EntryDoc[];
  courseTeachers?: CourseTeacherDoc[];
  teacherEntries?: TeacherEntryDoc[];
  ngssFilter: NgssFilter;
  onChangeNgssFilter: (next: NgssFilter) => void;
  syncState: SyncState;
  onQuickClassify: (standardId: string, nextType: StandardType) => Promise<void>;
  onCreateStandard: (
    calendarId: string,
    data: {
      code: string;
      description: string;
      gradeLevel: string;
      domain: string;
      type: StandardType;
      ngssModel: NgssModel;
    }
  ) => Promise<void>;
  onUpdateStandard: (
    standardId: string,
    data: {
      code: string;
      description: string;
      gradeLevel: string;
      domain: string;
      type: StandardType;
      ngssModel: NgssModel;
    }
  ) => Promise<void>;
  onUpdatePacingPlan: (
    standardId: string,
    plannedDays: number | null,
    pacingNote?: string
  ) => Promise<void>;
  onDeleteStandard: (standardId: string) => Promise<void>;
  onClearAllStandards: (standardIds: string[]) => Promise<void>;
  onBulkImport: (
    calendarId: string,
    rows: ParsedStandardImportRow[],
    mode: BulkImportMode
  ) => Promise<void>;
}

const TRIAGE_OPTIONS: {
  type: StandardType;
  label: string;
  shortDesc: string;
  activeClass: string;
}[] = [
  {
    type: 'essential',
    label: 'Essential',
    shortDesc: 'Core guaranteed standard',
    activeClass: 'bg-indigo-600 text-white border-indigo-600',
  },
  {
    type: 'supporting',
    label: 'Supporting',
    shortDesc: 'Reinforces essential learning',
    activeClass: 'bg-slate-700 text-white border-slate-700',
  },
  {
    type: 'prerequisite',
    label: 'Prerequisite',
    shortDesc: 'Prerequisite from previous grade',
    activeClass: 'bg-amber-600 text-white border-amber-600',
  },
  {
    type: 'unassigned',
    label: 'Unassigned',
    shortDesc: 'Hidden from default calendar picker',
    activeClass: 'bg-slate-200 text-slate-800 border-slate-300',
  },
];

export function StandardsTriageView({
  calendar,
  calendars,
  standards,
  entries,
  courseTeachers = [],
  teacherEntries = [],
  ngssFilter,
  onChangeNgssFilter,
  syncState,
  onQuickClassify,
  onCreateStandard,
  onUpdateStandard,
  onUpdatePacingPlan,
  onDeleteStandard,
  onClearAllStandards,
  onBulkImport,
}: StandardsTriageViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [domainFilter, setDomainFilter] = useState('all');
  const [gradeFilter, setGradeFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState<'all' | StandardType>('all');

  const [bulkOpen, setBulkOpen] = useState(false);
  const [pullOpen, setPullOpen] = useState(false);
  const [pacingPlanStd, setPacingPlanStd] = useState<StandardDoc | null>(null);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [clearingAll, setClearingAll] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingStd, setEditingStd] = useState<StandardDoc | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Add/Edit form state
  const [formCode, setFormCode] = useState('');
  const [formDesc, setFormDesc] = useState('');
  const [formGrade, setFormGrade] = useState('6');
  const [formDomain, setFormDomain] = useState('');
  const [formType, setFormType] = useState<StandardType>('essential');
  const [formNgss, setFormNgss] = useState<NgssModel>('none');
  const [formSaving, setFormSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [clearError, setClearError] = useState<string | null>(null);

  useEffect(() => {
    setSearchQuery('');
    setDomainFilter('all');
    setGradeFilter('all');
    setTypeFilter('all');
    setBulkOpen(false);
    setPullOpen(false);
    setPacingPlanStd(null);
    setClearConfirmOpen(false);
    setEditorOpen(false);
    setConfirmDeleteId(null);
    setFormError(null);
    setActionError(null);
    setClearError(null);
  }, [calendar?.id]);

  useEffect(() => {
    if (!editorOpen && !clearConfirmOpen) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (editorOpen && !formSaving) setEditorOpen(false);
      if (clearConfirmOpen && !clearingAll) setClearConfirmOpen(false);
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [editorOpen, formSaving, clearConfirmOpen, clearingAll]);

  const actualDaysByStandard = useMemo(() => {
    const countsMap = new Map<string, number>();
    if (!calendar) return countsMap;
    const datesByStd = new Map<string, Set<string>>();
    const addDate = (stdId: string, date: string) => {
      let set = datesByStd.get(stdId);
      if (!set) {
        set = new Set<string>();
        datesByStd.set(stdId, set);
      }
      set.add(date);
    };

    for (const entry of entries) {
      if (entry.calendarId !== calendar.id) continue;
      for (const stdId of entry.standardIds) {
        addDate(stdId, entry.date);
      }
    }

    const calTeachers = courseTeachers.filter((t) => t.calendarId === calendar.id);
    if (isCourseUsingTeacherSubCalendars(calendar, calTeachers)) {
      const activeTeacherIds = new Set(calTeachers.map((t) => t.id));
      for (const te of teacherEntries) {
        if (te.calendarId !== calendar.id || !activeTeacherIds.has(te.teacherId)) continue;
        for (const stdId of te.standardIds) {
          addDate(stdId, te.date);
        }
      }
    }

    for (const [stdId, dates] of datesByStd.entries()) {
      countsMap.set(stdId, dates.size);
    }
    return countsMap;
  }, [entries, calendar, courseTeachers, teacherEntries]);

  const allCalendarStandards = useMemo(() => {
    if (!calendar) return [];
    return standards.filter((s) => s.calendarId === calendar.id);
  }, [standards, calendar]);

  const courseStandards = useMemo(() => {
    if (!calendar) return [];
    return allCalendarStandards.filter((s) =>
      matchesNgssFilter(s, calendar.isScience, ngssFilter)
    );
  }, [allCalendarStandards, calendar, ngssFilter]);

  const domains = useMemo(
    () => Array.from(new Set(courseStandards.map((s) => s.domain))).sort(),
    [courseStandards]
  );

  const grades = useMemo(
    () => Array.from(new Set(courseStandards.map((s) => s.gradeLevel))).sort(),
    [courseStandards]
  );

  const gradeOptions = useMemo(() => {
    const allGrades = Array.from(
      new Set(allCalendarStandards.map((s) => s.gradeLevel).filter(Boolean))
    );
    return getStandardGradeOptions(allGrades, editingStd?.gradeLevel || formGrade);
  }, [allCalendarStandards, editingStd, formGrade]);

  const domainOptions = useMemo(() => {
    const allDomains = Array.from(
      new Set(allCalendarStandards.map((s) => s.domain).filter(Boolean))
    );
    return getStandardDomainOptions(
      calendar,
      allDomains,
      editingStd?.domain || formDomain
    );
  }, [calendar, allCalendarStandards, editingStd, formDomain]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return courseStandards.filter((s) => {
      if (domainFilter !== 'all' && s.domain !== domainFilter) return false;
      if (gradeFilter !== 'all' && s.gradeLevel !== gradeFilter) return false;
      if (typeFilter !== 'all' && s.type !== typeFilter) return false;
      if (!q) return true;
      return (
        s.code.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.domain.toLowerCase().includes(q)
      );
    });
  }, [courseStandards, domainFilter, gradeFilter, typeFilter, searchQuery]);

  const counts = useMemo(() => {
    return {
      essential: courseStandards.filter((s) => s.type === 'essential').length,
      supporting: courseStandards.filter((s) => s.type === 'supporting').length,
      prerequisite: courseStandards.filter((s) => s.type === 'prerequisite').length,
      unassigned: courseStandards.filter((s) => s.type === 'unassigned').length,
    };
  }, [courseStandards]);

  const openAddModal = () => {
    const inferredGrade =
      calendar?.comboGrades?.trim() ||
      calendar?.name.match(/\b(6|7|8)\b/)?.[1] ||
      '6-8';
    const defaultDomain =
      domainFilter !== 'all'
        ? domainFilter
        : domainOptions[0] || 'General';
    setEditingStd(null);
    setFormCode('');
    setFormDesc('');
    setFormGrade(inferredGrade);
    setFormDomain(defaultDomain);
    setFormType('essential');
    setFormNgss(calendar?.isScience ? 'integrated' : 'none');
    setFormError(null);
    setEditorOpen(true);
  };

  const openEditModal = (std: StandardDoc) => {
    setEditingStd(std);
    setFormCode(normalizeStandardCode(std.code));
    setFormDesc(std.description);
    setFormGrade(std.gradeLevel || '6-8');
    setFormDomain(std.domain || 'General');
    setFormType(std.type);
    setFormNgss(std.ngssModel);
    setFormError(null);
    setEditorOpen(true);
  };

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const normalizedCode = normalizeStandardCode(formCode);
    if (!calendar || !normalizedCode || !formDesc.trim()) return;
    setFormError(null);
    setFormSaving(true);
    try {
      const payload = {
        code: normalizedCode,
        description: formDesc,
        gradeLevel: formGrade || '6-8',
        domain: formDomain || 'General',
        type: formType,
        ngssModel: formNgss,
      };
      if (editingStd) {
        await onUpdateStandard(editingStd.id, payload);
      } else {
        await onCreateStandard(calendar.id, payload);
      }
      setEditorOpen(false);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Unable to save standard.'
      );
    } finally {
      setFormSaving(false);
    }
  };

  if (!calendar) return null;

  const comboInfo = getEffectiveComboInfo(calendar);

  return (
    <div className="space-y-5">
      {/* Header & Summary */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="text-lg font-bold text-slate-900">
              {calendar.name} — Standards
            </h1>
            <CourseComboBadge calendar={calendar} />
            {syncState === 'saving' && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-500">
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> Saving
              </span>
            )}
            {syncState === 'saved' && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                <CheckCircle2 className="w-3.5 h-3.5" /> Saved
              </span>
            )}
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums">
            <span>{counts.essential} Essential</span>
            <span aria-hidden="true">·</span>
            <span>{counts.supporting} Supporting</span>
            <span aria-hidden="true">·</span>
            <span>{counts.prerequisite} Prerequisite</span>
            <span aria-hidden="true">·</span>
            <span>{counts.unassigned} Unassigned</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {calendar.isScience && (
            <NgssToggle value={ngssFilter} onChange={onChangeNgssFilter} />
          )}

          <button
            type="button"
            disabled={allCalendarStandards.length === 0}
            onClick={() => {
              setClearError(null);
              setClearConfirmOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-red-700 bg-white border border-red-200 rounded-lg hover:bg-red-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Clear All Standards for This Calendar
          </button>

          <button
            type="button"
            onClick={() => setPullOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-purple-800 bg-purple-50 border border-purple-200 rounded-lg hover:bg-purple-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Layers className="w-3.5 h-3.5" />
            Pull from Courses
          </button>

          <button
            type="button"
            onClick={() => setBulkOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            Bulk Import (JSON/CSV)
          </button>

          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Standard
          </button>
        </div>
      </div>

      {actionError && (
        <div className="p-3 rounded-xl bg-red-50 border border-red-200 flex items-center justify-between gap-2 text-xs font-medium text-red-700">
          <span>{actionError}</span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="text-red-500 hover:text-red-800 cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Combination Grade Info Banner */}
      {(comboInfo.isCombo || calendar.category === 'SDC') && (
        <div className="bg-purple-50/70 border border-purple-200 rounded-xl px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-purple-950">
          <div className="flex items-start gap-2.5">
            <Layers className="w-4 h-4 text-purple-700 shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              <span className="font-semibold">
                Combination-Grade Course ({comboInfo.comboGrades ? `Grades ${comboInfo.comboGrades.replace(/-/g, '–')}` : 'Multi-Grade'}):
              </span>{' '}
              Use <span className="font-semibold">Pull from Courses</span> to bring in full
              grade-level standards from 6th–8th core or PE courses without losing existing items.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setPullOpen(true)}
            className="px-2.5 py-1 text-xs font-semibold text-purple-800 bg-white border border-purple-300 rounded-lg hover:bg-purple-100 shrink-0 self-start sm:self-auto cursor-pointer"
          >
            {comboInfo.comboGrades
              ? `Pull ${comboInfo.comboGrades.replace(/-/g, '–')} Standards`
              : 'Pull Source Standards'}
          </button>
        </div>
      )}

      {/* Automatic Pacing Note */}
      <div className="bg-indigo-50/60 border border-indigo-200 rounded-xl px-4 py-2.5 flex items-start gap-2.5 text-xs text-indigo-950">
        <Info className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
        <p className="leading-relaxed">
          <span className="font-semibold">Automatic Schedule Tracking:</span> Scheduled days
          update automatically in the background as teachers tag standards on the calendar. When
          ready, teams can edit initial plans and verify/finalize actual instructional days in{' '}
          <span className="font-semibold">Year Overview</span>.
        </p>
      </div>

      {/* Filters Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search code or text..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-indigo-600"
            />
          </div>

          <select
            aria-label="Filter by Domain"
            value={domainFilter}
            onChange={(e) => setDomainFilter(e.target.value)}
            className="px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-600"
          >
            <option value="all">All Domains ({domains.length})</option>
            {domains.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by Grade Level"
            value={gradeFilter}
            onChange={(e) => setGradeFilter(e.target.value)}
            className="px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-600"
          >
            <option value="all">All Grade Levels</option>
            {grades.map((g) => (
              <option key={g} value={g}>
                Grade {g}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by Classification"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as 'all' | StandardType)}
            className="px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-600"
          >
            <option value="all">All Classifications</option>
            <option value="essential">Essential</option>
            <option value="supporting">Supporting</option>
            <option value="prerequisite">Prerequisite (Previous Grade)</option>
            <option value="unassigned">Unassigned</option>
          </select>
        </div>

        {grades.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
            <span className="text-[11px] font-semibold text-slate-500 mr-1">
              Quick Grade Filter:
            </span>
            <button
              type="button"
              onClick={() => setGradeFilter('all')}
              className={`px-2.5 py-1 text-xs font-semibold rounded-md border transition-colors cursor-pointer ${
                gradeFilter === 'all'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              All Grades ({courseStandards.length})
            </button>
            {grades.map((g) => {
              const gCount = courseStandards.filter((s) => s.gradeLevel === g).length;
              return (
                <button
                  key={g}
                  type="button"
                  onClick={() => setGradeFilter(g)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md border transition-colors cursor-pointer tabular-nums ${
                    gradeFilter === g
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  Grade {g} ({gCount})
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Standards Catalog List */}
      <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200 overflow-hidden">
        {filtered.map((std) => {
          const actualDays = actualDaysByStandard.get(std.id) || 0;
          const verification = getStandardVerificationInfo(std, actualDays);
          const hasScheduleOrPlan =
            actualDays > 0 ||
            (typeof std.plannedDays === 'number' && Number.isFinite(std.plannedDays)) ||
            verification.verifiedDays !== null;
          return (
            <div
              key={std.id}
              className="p-4 sm:px-5 flex flex-col xl:flex-row xl:items-center justify-between gap-4 hover:bg-slate-50/60 transition-colors"
            >
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex items-center flex-wrap gap-2">
                  <StandardCodePill code={std.code} type={std.type} />
                  <span className="text-xs text-slate-500">
                    Grade {std.gradeLevel}
                    <span aria-hidden="true" className="mx-1.5">·</span>
                    {std.domain}
                    {calendar.isScience && std.ngssModel !== 'none' && (
                      <>
                        <span aria-hidden="true" className="mx-1.5">·</span>
                        <span className="capitalize">
                          {std.ngssModel === 'both'
                            ? 'Integrated & Discipline-Specific'
                            : std.ngssModel}
                        </span>
                      </>
                    )}
                  </span>

                  {hasScheduleOrPlan && (
                    <button
                      type="button"
                      onClick={() => setPacingPlanStd(std)}
                      title="Edit initial plan or add a reflection note"
                      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border border-slate-200 bg-slate-50 hover:bg-indigo-50 hover:border-indigo-300 text-[11px] font-medium text-slate-700 transition-colors tabular-nums cursor-pointer"
                    >
                      <Clock className="w-3 h-3 text-slate-500" />
                      {typeof std.plannedDays === 'number' && (
                        <>
                          <span>
                            Plan: <strong className="text-slate-900">{std.plannedDays}d</strong>
                          </span>
                          <span aria-hidden="true" className="text-slate-300">·</span>
                        </>
                      )}
                      <span>
                        Scheduled: <strong className="text-slate-900">{actualDays}d</strong>
                      </span>
                      {verification.state !== 'unscheduled' && (
                        <span
                          className={`ml-0.5 px-1.5 py-0.5 rounded font-semibold ${
                            verification.state === 'verified'
                              ? 'bg-emerald-100 text-emerald-800'
                              : verification.state === 'changed'
                              ? 'bg-amber-100 text-amber-900'
                              : 'bg-indigo-100 text-indigo-800'
                          }`}
                        >
                          {verification.label}
                        </span>
                      )}
                    </button>
                  )}
                </div>
                <p className="text-sm text-slate-800 leading-relaxed">
                  {std.description}
                </p>
                {std.pacingNote && (
                  <p className="text-xs text-indigo-900 bg-indigo-50/70 border border-indigo-100 rounded px-2.5 py-1 inline-block">
                    <span className="font-semibold">Time Note:</span> {std.pacingNote}
                  </p>
                )}
                <div className="text-[11px] text-slate-400">
                  Updated by {std.updatedBy}
                </div>
              </div>

            {/* 4-Way Classification Selector + Edit/Delete */}
            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <div
                role="group"
                aria-label={`Classify ${std.code}`}
                className="inline-flex items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg"
              >
                {TRIAGE_OPTIONS.map((opt) => {
                  const active = std.type === opt.type;
                  return (
                    <button
                      key={opt.type}
                      type="button"
                      title={opt.shortDesc}
                      onClick={async () => {
                        if (active) return;
                        setActionError(null);
                        try {
                          await onQuickClassify(std.id, opt.type);
                        } catch (err) {
                          setActionError(
                            err instanceof Error
                              ? err.message
                              : `Unable to update classification for ${std.code}.`
                          );
                        }
                      }}
                      className={`px-2.5 py-1.5 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                        active
                          ? opt.activeClass
                          : 'bg-transparent border-transparent text-slate-600 hover:text-slate-900 hover:bg-white/70'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => openEditModal(std)}
                  aria-label={`Edit ${std.code}`}
                  className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
                >
                  <Edit3 className="w-4 h-4" />
                </button>

                {confirmDeleteId === std.id ? (
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      onClick={async () => {
                        setActionError(null);
                        try {
                          await onDeleteStandard(std.id);
                          setConfirmDeleteId(null);
                        } catch (err) {
                          setActionError(
                            err instanceof Error
                              ? err.message
                              : `Unable to delete ${std.code}.`
                          );
                        }
                      }}
                      className="px-2 py-1 text-xs font-semibold text-white bg-red-600 rounded hover:bg-red-700 cursor-pointer"
                    >
                      Delete
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="px-2 py-1 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(std.id)}
                    aria-label={`Delete ${std.code}`}
                    className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
            </div>
          );
        })}

        {filtered.length === 0 && (
          <div className="p-10 text-center space-y-3">
            <p className="text-sm text-slate-600">
              No standards match your current filters for {calendar.name}.
            </p>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setDomainFilter('all');
                setGradeFilter('all');
                setTypeFilter('all');
              }}
              className="px-3 py-1.5 text-xs font-semibold text-indigo-600 hover:text-indigo-700 cursor-pointer"
            >
              Reset filters
            </button>
          </div>
        )}
      </div>

      {/* Add / Edit Single Standard Modal */}
      {editorOpen && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => !formSaving && setEditorOpen(false)}
            aria-hidden="true"
          />
          <form
            onSubmit={handleSubmitForm}
            className="relative z-10 w-full max-w-lg bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden"
          >
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">
                {editingStd ? `Edit ${editingStd.code}` : `Add Standard to ${calendar.name}`}
              </h2>
              <button
                type="button"
                disabled={formSaving}
                onClick={() => setEditorOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Standard Code
                  </label>
                  <input
                    required
                    maxLength={VALIDATION_LIMITS.STANDARD_CODE_MAX}
                    value={formCode}
                    onChange={(e) => setFormCode(e.target.value)}
                    onBlur={() => setFormCode((prev) => normalizeStandardCode(prev))}
                    placeholder="e.g., 7.NS.A.1 or L.7.4.a"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Grade Level
                  </label>
                  <select
                    required
                    value={formGrade}
                    onChange={(e) => setFormGrade(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                  >
                    {gradeOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Domain / Strand
                  </label>
                  <select
                    required
                    value={formDomain}
                    onChange={(e) => setFormDomain(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                  >
                    {domainOptions.map((dom) => (
                      <option key={dom} value={dom}>
                        {dom}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Classification
                  </label>
                  <select
                    value={formType}
                    onChange={(e) => setFormType(e.target.value as StandardType)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                  >
                    <option value="essential">Essential</option>
                    <option value="supporting">Supporting</option>
                    <option value="prerequisite">Prerequisite (Previous Grade)</option>
                    <option value="unassigned">Unassigned</option>
                  </select>
                </div>
              </div>

              {calendar.isScience && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    CA NGSS Course Model
                  </label>
                  <select
                    value={formNgss}
                    onChange={(e) => setFormNgss(e.target.value as NgssModel)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                  >
                    <option value="integrated">Preferred Integrated</option>
                    <option value="discipline-specific">Discipline-Specific</option>
                    <option value="both">Both Models</option>
                    <option value="none">General / Non-NGSS</option>
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Standard Description
                </label>
                <textarea
                  required
                  rows={4}
                  maxLength={VALIDATION_LIMITS.STANDARD_DESC_MAX}
                  value={formDesc}
                  onChange={(e) => setFormDesc(e.target.value)}
                  placeholder="Full standard text..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                />
              </div>
              {formError && (
                <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700">
                  {formError}
                </div>
              )}
            </div>

            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex justify-end gap-2.5">
              <button
                type="button"
                disabled={formSaving}
                onClick={() => setEditorOpen(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={formSaving}
                className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
              >
                {formSaving ? 'Saving...' : editingStd ? 'Save changes' : 'Add standard'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Clear All Standards Confirmation Dialog */}
      {clearConfirmOpen && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => !clearingAll && setClearConfirmOpen(false)}
            aria-hidden="true"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Clear All Standards Confirmation"
            className="relative z-10 w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden"
          >
            <div className="p-6 space-y-3">
              <div className="flex items-start gap-3">
                <div className="p-2 rounded-lg bg-red-50 text-red-700 shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Clear all standards for {calendar.name}?
                  </h2>
                  <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
                    This will permanently delete all{' '}
                    <span className="font-semibold tabular-nums">
                      {allCalendarStandards.length}
                    </span>{' '}
                    standards currently loaded in{' '}
                    <span className="font-semibold">{calendar.name}</span>. Existing
                    lesson topics and notes on the calendar will remain intact.
                  </p>
                </div>
              </div>
              {clearError && (
                <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700">
                  {clearError}
                </div>
              )}
            </div>

            <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={clearingAll}
                onClick={() => setClearConfirmOpen(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={clearingAll}
                onClick={async () => {
                  setClearError(null);
                  setClearingAll(true);
                  try {
                    await onClearAllStandards(allCalendarStandards.map((s) => s.id));
                    setClearConfirmOpen(false);
                  } catch (err) {
                    setClearError(
                      err instanceof Error
                        ? err.message
                        : 'Unable to clear calendar standards.'
                    );
                  } finally {
                    setClearingAll(false);
                  }
                }}
                className="px-4 py-2 text-xs font-semibold text-white bg-red-600 rounded-lg hover:bg-red-700 cursor-pointer disabled:opacity-50"
              >
                {clearingAll ? 'Clearing...' : 'Yes, Clear All Standards'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Pull Standards from Existing Courses Modal */}
      <PullCourseStandardsModal
        open={pullOpen}
        targetCalendar={calendar}
        calendars={calendars}
        standards={standards}
        onClose={() => setPullOpen(false)}
        onImport={(targetId, rows, mode) => onBulkImport(targetId, rows, mode)}
      />

      {/* Bulk Import Modal */}
      <BulkImportModal
        open={bulkOpen}
        calendars={calendars}
        standards={standards}
        defaultCalendarId={calendar.id}
        onClose={() => setBulkOpen(false)}
        onImport={onBulkImport}
      />

      {/* Read-Only Plan Summary & Optional Reflection Note Modal */}
      <EditPacingPlanModal
        standard={pacingPlanStd}
        actualDays={pacingPlanStd ? actualDaysByStandard.get(pacingPlanStd.id) || 0 : 0}
        onClose={() => setPacingPlanStd(null)}
        onSave={async (stdId, plannedDays, pacingNote) => {
          await onUpdatePacingPlan(stdId, plannedDays, pacingNote);
        }}
      />
    </div>
  );
}

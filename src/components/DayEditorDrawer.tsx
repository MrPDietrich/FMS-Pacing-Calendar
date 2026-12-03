import {
  AlertCircle,
  CalendarRange,
  Check,
  Clock,
  Edit3,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { PacingAdjustmentDecision } from '../services/pacingService';
import {
  VALIDATION_LIMITS,
  type CalendarDoc,
  type EntryDoc,
  type NgssFilter,
  type SchoolYearConfigDoc,
  type StandardDoc,
  type StandardType,
} from '../types/pacing';
import {
  detectScheduledStandardDayChanges,
  formatLongDate,
  formatShortDate,
  getDatesInRange,
  getSchoolYearDateBounds,
  matchesNgssFilter,
  type ScheduledStandardDayChange,
} from '../utils/calendarUtils';
import { DayTagBadge, formatDayTags, parseDayTags } from './DayTagBadge';
import { StandardCodePill } from './StandardBadge';

interface DayEditorDrawerProps {
  dateStr: string | null;
  calendar: CalendarDoc | undefined;
  yearConfig: SchoolYearConfigDoc;
  entry: EntryDoc | undefined;
  entries: EntryDoc[];
  standards: StandardDoc[];
  ngssFilter: NgssFilter;
  onClose: () => void;
  onSaveSingleDay: (
    date: string,
    topic: string,
    notes: string,
    dayTag: string,
    standardIds: string[],
    pacingDecisions?: Record<string, PacingAdjustmentDecision>
  ) => Promise<void>;
  onApplyRange: (
    dates: string[],
    topic: string,
    notes: string,
    dayTag: string,
    standardIds: string[],
    pacingDecisions?: Record<string, PacingAdjustmentDecision>
  ) => Promise<void>;
  onDeleteDay: (
    date: string,
    pacingDecisions?: Record<string, PacingAdjustmentDecision>
  ) => Promise<void>;
}

type PendingAction =
  | {
      kind: 'single';
      date: string;
      topic: string;
      notes: string;
      dayTag: string;
      standardIds: string[];
    }
  | {
      kind: 'range';
      dates: string[];
      topic: string;
      notes: string;
      dayTag: string;
      standardIds: string[];
    }
  | {
      kind: 'delete';
      date: string;
    };

const GROUP_META: { type: StandardType; heading: string }[] = [
  { type: 'essential', heading: 'Essential Standards' },
  { type: 'supporting', heading: 'Supporting Standards' },
  { type: 'prerequisite', heading: 'Prerequisite (Previous Grade)' },
  { type: 'unassigned', heading: 'Unassigned Standards' },
];

type DayTagMode =
  | 'regular'
  | 'flex'
  | 'activity'
  | 'reteach'
  | 'review'
  | 'cfa'
  | 'pm'
  | 'bm'
  | 'ca';

function detectInitialTagPanel(tag: string): 'pm' | 'bm' | null {
  const tags = parseDayTags(tag);
  if (tags.some((t) => t.toUpperCase().startsWith('BM'))) return 'bm';
  if (tags.some((t) => t.toUpperCase().startsWith('PM'))) return 'pm';
  return null;
}

const FIXED_DAY_TYPE_LABELS: Partial<Record<DayTagMode, string>> = {
  regular: 'Regular Day',
  flex: 'Flex Day',
  activity: 'Activity',
  reteach: 'Reteach',
  review: 'Review',
  cfa: 'CFA',
  ca: 'CA',
};

export function DayEditorDrawer({
  dateStr,
  calendar,
  yearConfig,
  entry,
  entries,
  standards,
  ngssFilter,
  onClose,
  onSaveSingleDay,
  onApplyRange,
  onDeleteDay,
}: DayEditorDrawerProps) {
  const [topic, setTopic] = useState('');
  const [notes, setNotes] = useState('');
  const [dayTag, setDayTag] = useState('');
  const [activeTagPanel, setActiveTagPanel] = useState<'pm' | 'bm' | null>(null);
  const [customSubTagInput, setCustomSubTagInput] = useState('');
  const [tagLimitWarning, setTagLimitWarning] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [showUnassigned, setShowUnassigned] = useState(false);

  const [applyRangeOpen, setApplyRangeOpen] = useState(false);
  const [rangeEndDate, setRangeEndDate] = useState('');
  const [includeWeekendsInRange, setIncludeWeekendsInRange] = useState(false);
  const [skipNonStudentDays, setSkipNonStudentDays] = useState(true);

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pendingConfirmation, setPendingConfirmation] = useState<{
    action: PendingAction;
    changes: ScheduledStandardDayChange[];
  } | null>(null);
  const [decisions, setDecisions] = useState<
    Record<string, 'keep_plan' | 'adjust_plan'>
  >({});
  const [decisionNotes, setDecisionNotes] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!dateStr) return;
    const initialTag = entry?.dayTag ?? '';
    setTopic(entry?.topic ?? '');
    setNotes(entry?.notes ?? '');
    setDayTag(initialTag);
    setActiveTagPanel(detectInitialTagPanel(initialTag));
    setCustomSubTagInput('');
    setTagLimitWarning(null);
    setSelectedIds(entry?.standardIds ?? []);
    setSearchQuery('');
    setApplyRangeOpen(false);
    setRangeEndDate(dateStr);
    setConfirmDelete(false);
    setPendingConfirmation(null);
    setDecisions({});
    setDecisionNotes({});
  }, [dateStr, entry]);

  useEffect(() => {
    function handleEsc(e: KeyboardEvent) {
      if (e.key === 'Escape' && dateStr) {
        if (pendingConfirmation) {
          setPendingConfirmation(null);
        } else {
          onClose();
        }
      }
    }
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [dateStr, onClose, pendingConfirmation]);

  const calendarStandards = useMemo(() => {
    if (!calendar) return [];
    return standards.filter(
      (s) =>
        s.calendarId === calendar.id &&
        matchesNgssFilter(s, calendar.isScience, ngssFilter)
    );
  }, [standards, calendar, ngssFilter]);

  const filteredStandards = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return calendarStandards.filter((s) => {
      if (!showUnassigned && s.type === 'unassigned' && !selectedIds.includes(s.id)) {
        return false;
      }
      if (!q) return true;
      return (
        s.code.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.domain.toLowerCase().includes(q)
      );
    });
  }, [calendarStandards, showUnassigned, selectedIds, searchQuery]);

  const nonStudentDateSet = useMemo(
    () => new Set(yearConfig.nonStudentDays.map((d) => d.date)),
    [yearConfig.nonStudentDays]
  );

  const bounds = useMemo(() => getSchoolYearDateBounds(yearConfig), [yearConfig]);

  const rangeDates = useMemo(() => {
    if (!dateStr || !rangeEndDate) return [];
    return getDatesInRange(
      dateStr,
      rangeEndDate,
      includeWeekendsInRange,
      bounds.minDate,
      bounds.maxDate,
      skipNonStudentDays ? nonStudentDateSet : undefined
    );
  }, [
    dateStr,
    rangeEndDate,
    includeWeekendsInRange,
    bounds.minDate,
    bounds.maxDate,
    skipNonStudentDays,
    nonStudentDateSet,
  ]);

  const existingStandardIdSet = useMemo(
    () => new Set(standards.map((s) => s.id)),
    [standards]
  );

  const activeSelectedIds = useMemo(
    () => selectedIds.filter((id) => existingStandardIdSet.has(id)),
    [selectedIds, existingStandardIdSet]
  );

  const selectedDayTags = useMemo(() => parseDayTags(dayTag), [dayTag]);

  if (!dateStr || !calendar) return null;

  const nonStudentInfo = yearConfig.nonStudentDays.find((d) => d.date === dateStr);

  const toggleDayTagValue = (tagLabel: string) => {
    const clean = tagLabel.trim();
    if (!clean) return;
    setTagLimitWarning(null);
    const upper = clean.toUpperCase();
    const exists = selectedDayTags.some((t) => t.toUpperCase() === upper);
    if (exists) {
      setDayTag(formatDayTags(selectedDayTags.filter((t) => t.toUpperCase() !== upper)));
      return;
    }
    const nextStr = formatDayTags([...selectedDayTags, clean]);
    if (nextStr.length > VALIDATION_LIMITS.ENTRY_DAY_TAG_MAX) {
      setTagLimitWarning(
        `Max ${VALIDATION_LIMITS.ENTRY_DAY_TAG_MAX} characters reached (${nextStr.length}/${VALIDATION_LIMITS.ENTRY_DAY_TAG_MAX}). Remove a type first to add "${clean}".`
      );
      return;
    }
    setDayTag(nextStr);
  };

  const handleSelectTagMode = (mode: DayTagMode) => {
    setTagLimitWarning(null);
    if (mode === 'pm' || mode === 'bm') {
      setActiveTagPanel((prev) => (prev === mode ? null : mode));
      setCustomSubTagInput('');
      return;
    }
    const fixedLabel = FIXED_DAY_TYPE_LABELS[mode];
    if (fixedLabel) {
      toggleDayTagValue(fixedLabel);
    }
  };

  const toggleStandard = (id: string) => {
    setSelectedIds((prev) => {
      const cleaned = prev.filter((item) => existingStandardIdSet.has(item));
      if (cleaned.includes(id)) {
        return cleaned.filter((item) => item !== id);
      }
      if (cleaned.length >= VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX) {
        return cleaned;
      }
      return [...cleaned, id];
    });
  };

  const executePendingAction = async (
    action: PendingAction,
    pacingDecisions?: Record<string, PacingAdjustmentDecision>
  ) => {
    setSaving(true);
    try {
      if (action.kind === 'single') {
        await onSaveSingleDay(
          action.date,
          action.topic,
          action.notes,
          action.dayTag,
          action.standardIds,
          pacingDecisions
        );
      } else if (action.kind === 'range') {
        await onApplyRange(
          action.dates,
          action.topic,
          action.notes,
          action.dayTag,
          action.standardIds,
          pacingDecisions
        );
      } else {
        await onDeleteDay(action.date, pacingDecisions);
      }
      setPendingConfirmation(null);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const triggerWithDayCheck = async (action: PendingAction) => {
    const calendarAllStandards = standards.filter(
      (s) => s.calendarId === calendar.id
    );
    const changes = detectScheduledStandardDayChanges(
      calendar.id,
      entries,
      calendarAllStandards,
      action.kind === 'single'
        ? { type: 'single', date: action.date, standardIds: action.standardIds }
        : action.kind === 'range'
        ? { type: 'range', dates: action.dates, standardIds: action.standardIds }
        : { type: 'delete', date: action.date }
    );

    if (changes.length === 0) {
      await executePendingAction(action);
      return;
    }

    setDecisions({});
    setDecisionNotes({});
    setPendingConfirmation({ action, changes });
  };

  const handleSave = async () => {
    const finalTag = dayTag.trim().slice(0, VALIDATION_LIMITS.ENTRY_DAY_TAG_MAX);
    if (applyRangeOpen && rangeDates.length > 0) {
      if (rangeDates.length === 1) {
        await triggerWithDayCheck({
          kind: 'single',
          date: rangeDates[0],
          topic,
          notes,
          dayTag: finalTag,
          standardIds: activeSelectedIds,
        });
      } else {
        await triggerWithDayCheck({
          kind: 'range',
          dates: rangeDates,
          topic,
          notes,
          dayTag: finalTag,
          standardIds: activeSelectedIds,
        });
      }
    } else {
      await triggerWithDayCheck({
        kind: 'single',
        date: dateStr,
        topic,
        notes,
        dayTag: finalTag,
        standardIds: activeSelectedIds,
      });
    }
  };

  const handleDelete = async () => {
    await triggerWithDayCheck({
      kind: 'delete',
      date: dateStr,
    });
  };

  const allChangesAnswered =
    pendingConfirmation !== null &&
    pendingConfirmation.changes.every(
      (c) => decisions[c.standard.id] === 'keep_plan' || decisions[c.standard.id] === 'adjust_plan'
    );

  const handleConfirmPacingDecisions = async () => {
    if (!pendingConfirmation || !allChangesAnswered) return;
    const pacingDecisions: Record<string, PacingAdjustmentDecision> = {};
    for (const c of pendingConfirmation.changes) {
      const mode = decisions[c.standard.id]!;
      const note = decisionNotes[c.standard.id];
      pacingDecisions[c.standard.id] = {
        mode,
        ...(note && note.trim() ? { note: note.trim() } : {}),
      };
    }
    await executePendingAction(pendingConfirmation.action, pacingDecisions);
  };

  const formattedUpdatedAt = entry?.updatedAt?.toDate
    ? entry.updatedAt.toDate().toLocaleString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    : null;

  const dayTypeButtons: { mode: DayTagMode; label: string; title: string }[] = [
    { mode: 'regular', label: 'Regular Day', title: 'Toggle Regular Day instruction' },
    { mode: 'flex', label: 'Flex Day', title: 'Toggle Flex Day' },
    { mode: 'activity', label: 'Activity', title: 'Mark as Activity' },
    { mode: 'reteach', label: 'Reteach', title: 'Mark as Reteach' },
    { mode: 'review', label: 'Review', title: 'Mark as Review' },
    { mode: 'cfa', label: 'CFA', title: 'Common Formative Assessment (displays CFA)' },
    { mode: 'pm', label: 'PM', title: 'Progress Monitoring (PM1, PM2, PM3, etc.)' },
    { mode: 'bm', label: 'BM', title: 'Benchmark (BM1, BM2, BM3, etc.)' },
    { mode: 'ca', label: 'CA', title: 'Common Assessment (displays CA)' },
  ];

  return (
    <div className="no-print fixed inset-0 z-50 flex justify-end">
      <div
        className="fixed inset-0 bg-slate-900/30 transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />

      <aside
        role="dialog"
        aria-modal="true"
        aria-label={`Edit pacing for ${formatLongDate(dateStr)}`}
        className="relative z-10 w-full max-w-xl bg-white h-full border-l border-slate-200 flex flex-col shadow-xl"
      >
        <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="text-xs font-medium text-slate-500 truncate">
              {calendar.name} ({yearConfig.label})
            </div>
            <div className="flex items-center gap-2.5 flex-wrap mt-0.5">
              <h2 className="text-lg font-bold text-slate-900">
                {formatLongDate(dateStr)}
              </h2>
              {dayTag && <DayTagBadge tag={dayTag} />}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close day editor"
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {nonStudentInfo && (
            <div className="p-3 rounded-lg bg-slate-100 border border-slate-300 flex items-start gap-2.5 text-xs text-slate-700">
              <AlertCircle className="w-4 h-4 text-slate-600 shrink-0 mt-0.5" />
              <div>
                <span className="font-bold">District Non-Student Day:</span>{' '}
                {nonStudentInfo.label} (
                {nonStudentInfo.type === 'pd'
                  ? 'PD Day'
                  : nonStudentInfo.type === 'holiday'
                  ? 'Holiday'
                  : 'No School / Break'}
                ). Multi-day pacing ranges skip this date automatically.
              </div>
            </div>
          )}

          {/* Day Type / Assessment Indicator */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-xs font-semibold text-slate-700">
                Day Type / Assessment Indicator
              </span>
              <span className="text-[11px] text-slate-400">
                Select one or more (e.g., CFA + Reteach)
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {dayTypeButtons.map((btn) => {
                let active = false;
                if (btn.mode === 'pm') {
                  active =
                    activeTagPanel === 'pm' ||
                    selectedDayTags.some((t) => t.toUpperCase().startsWith('PM'));
                } else if (btn.mode === 'bm') {
                  active =
                    activeTagPanel === 'bm' ||
                    selectedDayTags.some((t) => t.toUpperCase().startsWith('BM'));
                } else {
                  const label = FIXED_DAY_TYPE_LABELS[btn.mode];
                  active = Boolean(
                    label &&
                      selectedDayTags.some(
                        (t) => t.toUpperCase() === label.toUpperCase()
                      )
                  );
                }

                return (
                  <button
                    key={btn.mode}
                    type="button"
                    title={btn.title}
                    onClick={() => handleSelectTagMode(btn.mode)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {btn.label}
                  </button>
                );
              })}
            </div>

            {selectedDayTags.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-slate-500 mr-1">
                    Active ({dayTag.length}/{VALIDATION_LIMITS.ENTRY_DAY_TAG_MAX}):
                  </span>
                  {selectedDayTags.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => toggleDayTagValue(tag)}
                      title={`Click to remove ${tag}`}
                      className="inline-flex items-center gap-1 pl-0.5 pr-1.5 py-0.5 rounded bg-white border border-slate-300 hover:border-red-300 hover:bg-red-50 transition-colors cursor-pointer"
                    >
                      <DayTagBadge tag={tag} />
                      <X className="w-3 h-3 text-slate-400" />
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setDayTag('');
                    setActiveTagPanel(null);
                    setCustomSubTagInput('');
                    setTagLimitWarning(null);
                  }}
                  className="text-[11px] font-semibold text-slate-500 hover:text-red-700 cursor-pointer shrink-0"
                >
                  Clear all
                </button>
              </div>
            )}

            {(activeTagPanel === 'pm' || activeTagPanel === 'bm') && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs font-medium text-slate-700">
                    {activeTagPanel === 'pm'
                      ? 'Toggle Progress Monitoring label(s):'
                      : 'Toggle Benchmark label(s):'}
                  </span>
                  <div className="flex items-center gap-1">
                    {['1', '2', '3', '4'].map((num) => {
                      const preset = `${activeTagPanel.toUpperCase()}${num}`;
                      const isPresetActive = selectedDayTags.some(
                        (t) => t.toUpperCase() === preset
                      );
                      return (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => toggleDayTagValue(preset)}
                          className={`px-2 py-1 text-xs font-mono font-semibold rounded border cursor-pointer ${
                            isPresetActive
                              ? 'bg-indigo-600 text-white border-indigo-600'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {preset}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    maxLength={VALIDATION_LIMITS.ENTRY_DAY_TAG_MAX}
                    value={customSubTagInput}
                    onChange={(e) => setCustomSubTagInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && customSubTagInput.trim()) {
                        e.preventDefault();
                        toggleDayTagValue(customSubTagInput);
                        setCustomSubTagInput('');
                      }
                    }}
                    placeholder={
                      activeTagPanel === 'pm'
                        ? 'Or add custom label (e.g., PM Fall) and press Add'
                        : 'Or add custom label (e.g., BM Mid) and press Add'
                    }
                    className="flex-1 px-3 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
                  />
                  <button
                    type="button"
                    disabled={!customSubTagInput.trim()}
                    onClick={() => {
                      if (!customSubTagInput.trim()) return;
                      toggleDayTagValue(customSubTagInput);
                      setCustomSubTagInput('');
                    }}
                    className="px-3 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-lg disabled:opacity-40 cursor-pointer"
                  >
                    Add
                  </button>
                </div>
              </div>
            )}

            {tagLimitWarning && (
              <p className="text-xs font-medium text-amber-700">{tagLimitWarning}</p>
            )}
          </div>

          {/* Topic & Notes */}
          <div className="space-y-4">
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="day-topic"
                  className="text-xs font-semibold text-slate-700"
                >
                  Lesson / Pacing Topic
                </label>
                <span className="text-[11px] text-slate-400 tabular-nums">
                  {topic.length}/{VALIDATION_LIMITS.ENTRY_TOPIC_MAX}
                </span>
              </div>
              <input
                id="day-topic"
                type="text"
                maxLength={VALIDATION_LIMITS.ENTRY_TOPIC_MAX}
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder="e.g., Unit 3.2: Solving Multi-Step Ratio Problems"
                className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="day-notes"
                  className="text-xs font-semibold text-slate-700"
                >
                  Notes & Resource Links (Optional)
                </label>
                <span className="text-[11px] text-slate-400 tabular-nums">
                  {notes.length}/{VALIDATION_LIMITS.ENTRY_NOTES_MAX}
                </span>
              </div>
              <textarea
                id="day-notes"
                rows={3}
                maxLength={VALIDATION_LIMITS.ENTRY_NOTES_MAX}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Lesson activities, formative check, or slide deck link..."
                className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600 resize-y"
              />
            </div>
          </div>

          {/* Multi-Day Range Copy */}
          <div className="border border-slate-200 rounded-xl p-4 bg-slate-50/70">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                <CalendarRange className="w-4 h-4 text-slate-500" />
                <span>Apply across multiple days</span>
              </div>
              <button
                type="button"
                onClick={() => setApplyRangeOpen((prev) => !prev)}
                className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 cursor-pointer"
              >
                {applyRangeOpen ? 'Single day only' : 'Set date range'}
              </button>
            </div>

            {applyRangeOpen && (
              <div className="mt-3 pt-3 border-t border-slate-200 space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-500 mb-1">
                      Start Date
                    </label>
                    <input
                      type="date"
                      value={dateStr}
                      disabled
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-100 border border-slate-200 rounded-lg text-slate-600"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="range-end-date"
                      className="block text-[11px] font-medium text-slate-500 mb-1"
                    >
                      Through Date
                    </label>
                    <input
                      id="range-end-date"
                      type="date"
                      min={dateStr}
                      max={bounds.maxDate}
                      value={rangeEndDate}
                      onChange={(e) => setRangeEndDate(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-600"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={skipNonStudentDays}
                        onChange={(e) => setSkipNonStudentDays(e.target.checked)}
                        className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      />
                      Skip PD / Holidays
                    </label>
                    <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={includeWeekendsInRange}
                        onChange={(e) => setIncludeWeekendsInRange(e.target.checked)}
                        className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      />
                      Include weekends
                    </label>
                  </div>
                  <span className="text-xs font-medium text-slate-700 tabular-nums">
                    {rangeDates.length} {rangeDates.length === 1 ? 'day' : 'days'} selected
                    {rangeDates.length > 0
                      ? ` (${formatShortDate(rangeDates[0])}${
                          rangeDates.length > 1
                            ? ` – ${formatShortDate(rangeDates[rangeDates.length - 1])}`
                            : ''
                        })`
                      : ''}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 leading-snug">
                  First-time scheduled days are saved as your initial plan automatically. If you
                  add or remove days later, we&apos;ll ask whether students needed more/less time
                  or if you&apos;re fixing the plan.
                </p>
              </div>
            )}
          </div>

          {/* Standards Multi-Select */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-800">
                Tagged Standards ({activeSelectedIds.length}/{VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX})
              </h3>
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showUnassigned}
                  onChange={(e) => setShowUnassigned(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                Show unassigned
              </label>
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search standard code, domain, or keyword..."
                className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-indigo-600"
              />
            </div>

            <div className="space-y-4">
              {GROUP_META.map((group) => {
                if (group.type === 'unassigned' && !showUnassigned) {
                  const hasSelectedUnassigned = filteredStandards.some(
                    (s) => s.type === 'unassigned' && selectedIds.includes(s.id)
                  );
                  if (!hasSelectedUnassigned) return null;
                }

                const items = filteredStandards.filter((s) => s.type === group.type);
                if (items.length === 0) return null;

                return (
                  <div key={group.type} className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-slate-500">
                      {group.heading}
                    </div>
                    <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 overflow-hidden">
                      {items.map((std) => {
                        const checked = selectedIds.includes(std.id);
                        return (
                          <button
                            key={std.id}
                            type="button"
                            onClick={() => toggleStandard(std.id)}
                            className={`w-full text-left px-3.5 py-2.5 flex items-start gap-3 transition-colors cursor-pointer ${
                              checked ? 'bg-indigo-50/70' : 'bg-white hover:bg-slate-50'
                            }`}
                          >
                            <span
                              className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${
                                checked
                                  ? 'bg-indigo-600 border-indigo-600 text-white'
                                  : 'bg-white border-slate-300'
                              }`}
                            >
                              {checked && <Check className="w-3 h-3" />}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <StandardCodePill code={std.code} type={std.type} />
                                <span className="text-[11px] text-slate-500">
                                  Grade {std.gradeLevel} · {std.domain}
                                </span>
                              </div>
                              <p className="mt-1 text-xs text-slate-700 leading-relaxed line-clamp-2">
                                {std.description}
                              </p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}

              {filteredStandards.length === 0 && (
                <div className="p-6 text-center border border-dashed border-slate-200 rounded-xl text-xs text-slate-500">
                  No matching standards found. Toggle &ldquo;Show unassigned&rdquo; or classify
                  standards in the Standards tab.
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 space-y-3">
          {entry && (
            <div className="text-xs text-slate-500">
              Last updated by <span className="font-medium text-slate-700">{entry.updatedBy}</span>
              {formattedUpdatedAt ? ` on ${formattedUpdatedAt}` : ''}
            </div>
          )}

          <div className="flex items-center justify-between gap-3">
            <div>
              {entry &&
                (confirmDelete ? (
                  <div className="inline-flex items-center gap-2">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={handleDelete}
                      className="px-2.5 py-1.5 text-xs font-semibold text-white bg-red-600 rounded-lg hover:bg-red-700 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      Confirm clear
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => setConfirmDelete(false)}
                      className="px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 rounded-lg transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Clear day
                  </button>
                ))}
            </div>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving || (applyRangeOpen && rangeDates.length === 0)}
                onClick={handleSave}
                className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {saving
                  ? 'Saving...'
                  : applyRangeOpen && rangeDates.length > 1
                  ? `Apply to ${rangeDates.length} days`
                  : 'Save entry'}
              </button>
            </div>
          </div>
        </div>

        {pendingConfirmation && (
          <div className="absolute inset-0 z-20 bg-white flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4 bg-amber-50/60">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Confirm Schedule Change
                </h3>
                <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                  {pendingConfirmation.changes.length === 1
                    ? 'This standard already has scheduled days. Was this change because students needed more or less time, or are you revising/fixing an accidental entry?'
                    : 'These standards already have scheduled days. For each one, choose whether students needed more/less time or if you are revising/fixing an accidental entry.'}
                </p>
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={() => setPendingConfirmation(null)}
                aria-label="Back to day editor"
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-white rounded-lg transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
              {pendingConfirmation.changes.length > 1 && (
                <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-xs font-medium text-slate-600">
                    Apply to all {pendingConfirmation.changes.length} standards:
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const next: Record<string, 'keep_plan' | 'adjust_plan'> = {};
                        for (const c of pendingConfirmation.changes) {
                          next[c.standard.id] = 'keep_plan';
                        }
                        setDecisions(next);
                      }}
                      className="px-2.5 py-1 text-xs font-semibold text-amber-800 bg-amber-100 hover:bg-amber-200 rounded-lg transition-colors cursor-pointer"
                    >
                      All: More/Less Time
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const next: Record<string, 'keep_plan' | 'adjust_plan'> = {};
                        for (const c of pendingConfirmation.changes) {
                          next[c.standard.id] = 'adjust_plan';
                        }
                        setDecisions(next);
                      }}
                      className="px-2.5 py-1 text-xs font-semibold text-indigo-800 bg-indigo-100 hover:bg-indigo-200 rounded-lg transition-colors cursor-pointer"
                    >
                      All: Fixing / Updating Plan
                    </button>
                  </div>
                </div>
              )}

              {pendingConfirmation.changes.map((change) => {
                const { standard, oldCount, newCount, currentPlanned } = change;
                const stepDiff = newCount - oldCount;
                const isIncrease = stepDiff > 0;
                const varianceAfter = newCount - currentPlanned;
                const varianceLabel =
                  varianceAfter > 0
                    ? `+${varianceAfter}d`
                    : varianceAfter < 0
                    ? `${varianceAfter}d`
                    : 'On Plan (0d)';
                const selectedMode = decisions[standard.id];

                return (
                  <div
                    key={standard.id}
                    className="border border-slate-200 rounded-xl p-4 bg-white space-y-3"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <StandardCodePill code={standard.code} type={standard.type} />
                          <span className="text-xs font-semibold text-slate-700 tabular-nums">
                            {oldCount}d → {newCount}d (
                            {stepDiff > 0 ? `+${stepDiff}d` : `${stepDiff}d`})
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-slate-500 line-clamp-2">
                          {standard.description}
                        </p>
                      </div>
                      <span className="shrink-0 text-[11px] font-medium px-2 py-0.5 rounded bg-slate-100 text-slate-600 tabular-nums">
                        Plan: {currentPlanned}d
                      </span>
                    </div>

                    <div className="grid grid-cols-1 gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setDecisions((prev) => ({
                            ...prev,
                            [standard.id]: 'keep_plan',
                          }))
                        }
                        className={`text-left p-3 rounded-lg border-2 transition-colors cursor-pointer ${
                          selectedMode === 'keep_plan'
                            ? 'border-amber-600 bg-amber-50/70'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                          <Clock className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                          <span>
                            {newCount === 0
                              ? 'Removed / skipped in pacing (needed less time)'
                              : isIncrease
                              ? 'Students needed more time than planned'
                              : 'Students needed less time than planned'}
                          </span>
                        </div>
                        <p className="mt-1 pl-5 text-[11px] text-slate-600">
                          Keep {currentPlanned}d plan — Year Overview will show{' '}
                          <span className="font-semibold text-slate-800">{varianceLabel}</span>.
                        </p>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          setDecisions((prev) => ({
                            ...prev,
                            [standard.id]: 'adjust_plan',
                          }))
                        }
                        className={`text-left p-3 rounded-lg border-2 transition-colors cursor-pointer ${
                          selectedMode === 'adjust_plan'
                            ? 'border-indigo-600 bg-indigo-50/70'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                          <Edit3 className="w-3.5 h-3.5 text-indigo-700 shrink-0" />
                          <span>
                            {newCount === 0
                              ? 'Accidentally added / clearing entry (reset plan)'
                              : 'Just fixing a mistake / updating initial plan'}
                          </span>
                        </div>
                        <p className="mt-1 pl-5 text-[11px] text-slate-600">
                          {newCount === 0
                            ? `Clears the ${currentPlanned}d plan completely (returns to unscheduled with no variance).`
                            : `Updates planned days to ${newCount}d so Year Overview stays On Plan (0d variance).`}
                        </p>
                      </button>
                    </div>

                    {selectedMode === 'keep_plan' && (
                      <div>
                        <label
                          htmlFor={`pacing-note-${standard.id}`}
                          className="block text-[11px] font-medium text-slate-600 mb-1"
                        >
                          Optional note for Year Overview
                        </label>
                        <input
                          id={`pacing-note-${standard.id}`}
                          type="text"
                          maxLength={VALIDATION_LIMITS.STANDARD_PACING_NOTE_MAX}
                          value={decisionNotes[standard.id] ?? ''}
                          onChange={(e) =>
                            setDecisionNotes((prev) => ({
                              ...prev,
                              [standard.id]: e.target.value,
                            }))
                          }
                          placeholder="e.g., Added extra reteach day / Mastered faster than expected"
                          className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-amber-600"
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
              <button
                type="button"
                disabled={saving}
                onClick={() => setPendingConfirmation(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
              >
                Back
              </button>
              <div className="flex items-center gap-3">
                {!allChangesAnswered && (
                  <span className="text-[11px] text-slate-500">
                    Select an option above to continue
                  </span>
                )}
                <button
                  type="button"
                  disabled={saving || !allChangesAnswered}
                  onClick={handleConfirmPacingDecisions}
                  className="px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {saving ? 'Saving...' : 'Confirm & Save'}
                </button>
              </div>
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}

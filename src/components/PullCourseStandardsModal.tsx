import { Check, Layers, Loader2, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  CALENDAR_CATEGORIES,
  type CalendarDoc,
  type StandardDoc,
  type StandardType,
} from '../types/pacing';
import {
  getCourseKey,
  normalizeStandardCode,
  type ParsedStandardImportRow,
} from '../utils/calendarUtils';
import { CourseComboBadge } from './CourseComboBadge';

interface PullCourseStandardsModalProps {
  open: boolean;
  targetCalendar: CalendarDoc;
  calendars: CalendarDoc[];
  standards: StandardDoc[];
  onClose: () => void;
  onImport: (
    targetCalendarId: string,
    rows: ParsedStandardImportRow[],
    mode: 'append'
  ) => Promise<void>;
}

interface ComboPreset {
  id: string;
  label: string;
  description: string;
  matchCourse: (cal: CalendarDoc) => boolean;
}

function isGrade6to8(cal: CalendarDoc): boolean {
  const hay = `${getCourseKey(cal)} ${cal.name}`.toLowerCase();
  return /\b(6th|7th|8th)\b/.test(hay) && !/\bsdc\b/.test(hay);
}

function isElaCourse(cal: CalendarDoc): boolean {
  const hay = `${getCourseKey(cal)} ${cal.name}`.toLowerCase();
  return (
    isGrade6to8(cal) &&
    /(language arts|\bela\b|english)/.test(hay) &&
    !/\beld\b/.test(hay)
  );
}

function isSocialStudiesCourse(cal: CalendarDoc): boolean {
  const hay = `${getCourseKey(cal)} ${cal.name}`.toLowerCase();
  return isGrade6to8(cal) && /(social studies|history)/.test(hay);
}

function isMathCourse(cal: CalendarDoc): boolean {
  const hay = `${getCourseKey(cal)} ${cal.name}`.toLowerCase();
  return isGrade6to8(cal) && /\bmath\b/.test(hay);
}

function isScienceCourse(cal: CalendarDoc): boolean {
  const hay = `${getCourseKey(cal)} ${cal.name}`.toLowerCase();
  return isGrade6to8(cal) && /\bscience\b/.test(hay);
}

function isPeComboCourse(cal: CalendarDoc): boolean {
  const hay = `${getCourseKey(cal)} ${cal.name}`.toLowerCase();
  return /(?:\b(?:7th|8th)\b|7[-–]8)/.test(hay) && (cal.category === 'PE' || /\bpe\b/.test(hay));
}

const COMBO_PRESETS: ComboPreset[] = [
  {
    id: 'ela-ss-6-8',
    label: '6th–8th ELA + Social Studies',
    description: 'Selects 6th, 7th, and 8th ELA & Social Studies courses',
    matchCourse: (c) => isElaCourse(c) || isSocialStudiesCourse(c),
  },
  {
    id: 'math-sci-6-8',
    label: '6th–8th Math + Science',
    description: 'Selects 6th, 7th, and 8th Math & Science courses',
    matchCourse: (c) => isMathCourse(c) || isScienceCourse(c),
  },
  {
    id: 'ela-6-8',
    label: '6th–8th ELA Only',
    description: 'Selects 6th, 7th, and 8th Grade ELA courses',
    matchCourse: isElaCourse,
  },
  {
    id: 'ss-6-8',
    label: '6th–8th Social Studies Only',
    description: 'Selects 6th, 7th, and 8th Grade Social Studies courses',
    matchCourse: isSocialStudiesCourse,
  },
  {
    id: 'math-6-8',
    label: '6th–8th Math Only',
    description: 'Selects 6th, 7th, and 8th Grade Math courses',
    matchCourse: isMathCourse,
  },
  {
    id: 'sci-6-8',
    label: '6th–8th Science Only',
    description: 'Selects 6th, 7th, and 8th Grade Science courses',
    matchCourse: isScienceCourse,
  },
  {
    id: 'pe-7-8',
    label: '7th–8th PE',
    description: 'Selects 7th–8th PE courses',
    matchCourse: isPeComboCourse,
  },
];

function suggestPresetId(cal: CalendarDoc): string | null {
  const hay = `${getCourseKey(cal)} ${cal.name}`.toLowerCase();
  const hasEla = /(\bela\b|language arts|\benglish\b)/.test(hay);
  const hasSs = /(social studies|\bhistory\b)/.test(hay);
  const hasMath = /\bmath\b/.test(hay);
  const hasSci = /\bscience\b/.test(hay);
  const hasPe = cal.category === 'PE' || /\bpe\b/.test(hay);

  if (hasEla && hasSs) return 'ela-ss-6-8';
  if (hasMath && hasSci) return 'math-sci-6-8';
  if (hasEla) return 'ela-6-8';
  if (hasSs) return 'ss-6-8';
  if (hasMath) return 'math-6-8';
  if (hasSci) return 'sci-6-8';
  if (hasPe) return 'pe-7-8';
  return null;
}

export function PullCourseStandardsModal({
  open,
  targetCalendar,
  calendars,
  standards,
  onClose,
  onImport,
}: PullCourseStandardsModalProps) {
  const [selectedSourceIds, setSelectedSourceIds] = useState<string[]>([]);
  const [includedGrades, setIncludedGrades] = useState<string[]>([]);
  const [includedTypes, setIncludedTypes] = useState<StandardType[]>([
    'essential',
    'supporting',
    'unassigned',
  ]);
  const [preserveTypes, setPreserveTypes] = useState(true);
  const [importing, setImporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const recommendedPresetId = useMemo(
    () => suggestPresetId(targetCalendar),
    [targetCalendar]
  );

  const sourceCalendars = useMemo(
    () => calendars.filter((c) => c.id !== targetCalendar.id),
    [calendars, targetCalendar.id]
  );

  const countByCalendar = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of standards) {
      map.set(s.calendarId, (map.get(s.calendarId) || 0) + 1);
    }
    return map;
  }, [standards]);

  const targetExistingCodes = useMemo(() => {
    const set = new Set<string>();
    for (const s of standards) {
      if (s.calendarId === targetCalendar.id) {
        set.add(normalizeStandardCode(s.code).toLowerCase());
      }
    }
    return set;
  }, [standards, targetCalendar.id]);

  // Reset & pre-select matching preset courses whenever modal opens for a calendar
  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setIncludedTypes(['essential', 'supporting', 'unassigned']);
    setPreserveTypes(true);

    const preset = COMBO_PRESETS.find((p) => p.id === recommendedPresetId);
    if (preset) {
      const matchedIds = sourceCalendars
        .filter((c) => preset.matchCourse(c))
        .map((c) => c.id);
      setSelectedSourceIds(matchedIds);
    } else {
      setSelectedSourceIds([]);
    }
  }, [open, targetCalendar.id, recommendedPresetId, sourceCalendars]);

  useEffect(() => {
    if (!open) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !importing) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [open, importing, onClose]);

  // Available grades inside currently selected source courses
  const availableSourceGrades = useMemo(() => {
    const selectedSet = new Set(selectedSourceIds);
    const gradeSet = new Set<string>();
    for (const s of standards) {
      if (selectedSet.has(s.calendarId)) {
        gradeSet.add(s.gradeLevel);
      }
    }
    return Array.from(gradeSet).sort((a, b) => a.localeCompare(b));
  }, [standards, selectedSourceIds]);

  // Auto-select middle-school grade levels whenever source grades change
  useEffect(() => {
    setIncludedGrades((prev) => {
      const stillValid = prev.filter((g) => availableSourceGrades.includes(g));
      if (stillValid.length > 0) return stillValid;
      const middleSchoolDefaults = availableSourceGrades.filter(
        (g) => !['k', '1', '2', '3', '4', '5'].includes(g.trim().toLowerCase())
      );
      return middleSchoolDefaults.length > 0
        ? middleSchoolDefaults
        : availableSourceGrades;
    });
  }, [availableSourceGrades]);

  // Compute deduplicated new rows ready to pull into targetCalendar
  const previewResult = useMemo(() => {
    const sourceSet = new Set(selectedSourceIds);
    const gradeSet = new Set(includedGrades);
    const typeSet = new Set(includedTypes);

    const candidates = standards.filter(
      (s) =>
        sourceSet.has(s.calendarId) &&
        gradeSet.has(s.gradeLevel) &&
        typeSet.has(s.type)
    );

    // Prefer non-prerequisite definitions if the same standard code appears in multiple grades
    const sorted = [...candidates].sort((a, b) => {
      const rank = (t: StandardType) =>
        t === 'essential' ? 0 : t === 'supporting' ? 1 : t === 'unassigned' ? 2 : 3;
      const diff = rank(a.type) - rank(b.type);
      if (diff !== 0) return diff;
      return a.code.localeCompare(b.code);
    });

    const seenInImport = new Set<string>();
    const rows: ParsedStandardImportRow[] = [];
    let skippedExisting = 0;

    for (const s of sorted) {
      const codeKey = normalizeStandardCode(s.code).toLowerCase();
      if (!codeKey) continue;
      if (targetExistingCodes.has(codeKey)) {
        if (!seenInImport.has(codeKey)) {
          skippedExisting++;
          seenInImport.add(codeKey);
        }
        continue;
      }
      if (seenInImport.has(codeKey)) continue;
      seenInImport.add(codeKey);

      rows.push({
        code: normalizeStandardCode(s.code),
        description: s.description,
        gradeLevel: s.gradeLevel,
        domain: s.domain,
        type: preserveTypes ? s.type : 'unassigned',
        ngssModel: s.ngssModel,
      });
    }

    return { rows, skippedExisting };
  }, [
    standards,
    selectedSourceIds,
    includedGrades,
    includedTypes,
    preserveTypes,
    targetExistingCodes,
  ]);

  if (!open) return null;

  const toggleSourceCourse = (id: string) => {
    setSelectedSourceIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const applyPreset = (preset: ComboPreset) => {
    const matchedIds = sourceCalendars
      .filter((c) => preset.matchCourse(c))
      .map((c) => c.id);
    setSelectedSourceIds(matchedIds);
  };

  const toggleGrade = (grade: string) => {
    setIncludedGrades((prev) =>
      prev.includes(grade) ? prev.filter((g) => g !== grade) : [...prev, grade]
    );
  };

  const toggleType = (type: StandardType) => {
    setIncludedTypes((prev) =>
      prev.includes(type) ? prev.filter((t) => t !== type) : [...prev, type]
    );
  };

  const handleConfirmImport = async () => {
    if (previewResult.rows.length === 0) return;
    setErrorMsg(null);
    setImporting(true);
    try {
      await onImport(targetCalendar.id, previewResult.rows, 'append');
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to pull standards.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="no-print fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-slate-900/45"
        onClick={() => !importing && onClose()}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Pull Standards into ${targetCalendar.name}`}
        className="relative z-10 w-full max-w-3xl bg-white border border-slate-200 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <Layers className="w-4 h-4 text-indigo-600" />
              <h2 className="text-base font-bold text-slate-900">
                Pull Standards from Courses into {targetCalendar.name}
              </h2>
              <CourseComboBadge calendar={targetCalendar} compact />
            </div>
            <p className="text-xs text-slate-500 mt-1">
              Quickly load multi-grade standards (for example, 6th–8th ELA, Social Studies, Math,
              Science, or 7th–8th PE). Duplicates already in {targetCalendar.name} are skipped
              automatically.
            </p>
          </div>
          <button
            type="button"
            disabled={importing}
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* Quick Combo Presets */}
          <div className="space-y-2">
            <div className="text-xs font-semibold text-slate-700">
              Quick Combo Presets
            </div>
            <div className="flex flex-wrap gap-1.5">
              {COMBO_PRESETS.map((preset) => {
                const matchIds = sourceCalendars
                  .filter((c) => preset.matchCourse(c))
                  .map((c) => c.id);
                const isSelected =
                  matchIds.length > 0 &&
                  matchIds.length === selectedSourceIds.length &&
                  matchIds.every((id) => selectedSourceIds.includes(id));
                const isSuggested = preset.id === recommendedPresetId;

                return (
                  <button
                    key={preset.id}
                    type="button"
                    title={preset.description}
                    disabled={matchIds.length === 0}
                    onClick={() => applyPreset(preset)}
                    className={`px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                      isSelected
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : isSuggested
                        ? 'bg-purple-50 text-purple-900 border-purple-300 hover:bg-purple-100'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Source Course Checkboxes */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700">
                1. Choose Source Course(s) ({selectedSourceIds.length} selected)
              </span>
              {selectedSourceIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedSourceIds([])}
                  className="text-xs font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  Clear selection
                </button>
              )}
            </div>

            <div className="border border-slate-200 rounded-xl p-3 max-h-56 overflow-y-auto bg-slate-50/50 space-y-3">
              {CALENDAR_CATEGORIES.map((category) => {
                const items = sourceCalendars.filter((c) => c.category === category);
                if (items.length === 0) return null;
                return (
                  <div key={category} className="space-y-1.5">
                    <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">
                      {category}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {items.map((cal) => {
                        const checked = selectedSourceIds.includes(cal.id);
                        const stdCount = countByCalendar.get(cal.id) || 0;
                        return (
                          <button
                            key={cal.id}
                            type="button"
                            onClick={() => toggleSourceCourse(cal.id)}
                            className={`text-left px-2.5 py-2 rounded-lg border text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                              checked
                                ? 'bg-indigo-50 border-indigo-500 text-indigo-950 font-semibold'
                                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <span
                                className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                                  checked
                                    ? 'bg-indigo-600 border-indigo-600 text-white'
                                    : 'border-slate-300 bg-white'
                                }`}
                              >
                                {checked && <Check className="w-3 h-3" />}
                              </span>
                              <span className="truncate">{cal.name}</span>
                            </span>
                            <span className="text-[11px] text-slate-500 tabular-nums shrink-0">
                              {stdCount}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Grade & Classification Filters */}
          {selectedSourceIds.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-slate-50 border border-slate-200 rounded-xl p-4">
              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-700">
                  2. Grade Levels to Include
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {availableSourceGrades.map((grade) => {
                    const active = includedGrades.includes(grade);
                    return (
                      <button
                        key={grade}
                        type="button"
                        onClick={() => toggleGrade(grade)}
                        className={`px-2.5 py-1 text-xs font-semibold rounded-md border cursor-pointer transition-colors ${
                          active
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                        }`}
                      >
                        Grade {grade}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-700">
                  3. Classifications to Include
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { id: 'essential', label: 'Essential' },
                      { id: 'supporting', label: 'Supporting' },
                      { id: 'prerequisite', label: 'Prerequisite' },
                      { id: 'unassigned', label: 'Unassigned' },
                    ] as const
                  ).map((item) => {
                    const active = includedTypes.includes(item.id);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => toggleType(item.id)}
                        className={`px-2.5 py-1 text-xs font-semibold rounded-md border cursor-pointer transition-colors ${
                          active
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                        }`}
                      >
                        {item.label}
                      </button>
                    );
                  })}
                </div>

                <label className="inline-flex items-center gap-2 text-xs text-slate-700 pt-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={preserveTypes}
                    onChange={(e) => setPreserveTypes(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  Keep Essential / Supporting classifications from source courses
                </label>
              </div>
            </div>
          )}

          {/* Live Preview Strip */}
          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-slate-900 tabular-nums">
                {previewResult.rows.length} new{' '}
                {previewResult.rows.length === 1 ? 'standard' : 'standards'} ready to add
              </span>
              {previewResult.skippedExisting > 0 && (
                <span className="text-slate-500 tabular-nums">
                  {previewResult.skippedExisting} already in {targetCalendar.name} skipped
                </span>
              )}
            </div>
            {previewResult.rows.length > 0 ? (
              <div className="max-h-40 overflow-y-auto divide-y divide-slate-100 text-xs">
                {previewResult.rows.slice(0, 50).map((r) => (
                  <div
                    key={r.code}
                    className="px-4 py-2 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0 flex items-center gap-2">
                      <span className="font-mono font-bold text-indigo-700 shrink-0">
                        {r.code}
                      </span>
                      <span className="text-slate-500 shrink-0">Gr {r.gradeLevel}</span>
                      <span className="text-slate-700 truncate">{r.description}</span>
                    </div>
                    <span className="text-[11px] font-semibold capitalize text-slate-500 shrink-0">
                      {r.type}
                    </span>
                  </div>
                ))}
                {previewResult.rows.length > 50 && (
                  <div className="px-4 py-2 text-center text-[11px] text-slate-500">
                    +{previewResult.rows.length - 50} more standards ready to add
                  </div>
                )}
              </div>
            ) : (
              <div className="px-4 py-5 text-center text-xs text-slate-500">
                Select one or more source courses above to preview standards to pull.
              </div>
            )}
          </div>

          {errorMsg && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={importing}
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={importing || previewResult.rows.length === 0}
            onClick={() => void handleConfirmImport()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            {importing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {importing
              ? 'Adding Standards...'
              : `Add ${previewResult.rows.length} ${
                  previewResult.rows.length === 1 ? 'Standard' : 'Standards'
                }`}
          </button>
        </div>
      </div>
    </div>
  );
}

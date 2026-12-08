import {
  AlertCircle,
  AlertTriangle,
  Check,
  FileSpreadsheet,
  FileText,
  Upload,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CalendarDoc, StandardDoc, StandardType } from '../types/pacing';
import {
  getStandardDomainOptions,
  getStandardGradeOptions,
  normalizeStandardCode,
  parseStandardsImport,
  type ParsedStandardImportRow,
} from '../utils/calendarUtils';
import { StandardCodePill } from './StandardBadge';

export type BulkImportMode = 'append' | 'replace';

interface BulkImportModalProps {
  open: boolean;
  calendars: CalendarDoc[];
  standards: StandardDoc[];
  defaultCalendarId: string;
  onClose: () => void;
  onImport: (
    calendarId: string,
    rows: ParsedStandardImportRow[],
    mode: BulkImportMode
  ) => Promise<void>;
}

const SAMPLE_CSV = `code,description,gradeLevel,domain,type,ngssModel
7.RP.A.3,Use proportional relationships to solve multistep ratio and percent problems.,7,Ratios & Proportional Relationships,essential,none
6.RP.A.3c,Find a percent of a quantity as a rate per 100 and solve problems finding the whole.,6,Ratios & Proportional Relationships,prerequisite,none
MS-ESS3-3,Apply scientific principles to design a method for monitoring and minimizing a human impact on the environment.,7,Earth & Space Science,supporting,integrated`;

const SAMPLE_PLAIN_TEXT = `CCSS.ELA-Literacy.L.7.1.a
Explain the function of phrases and clauses in general and their function in specific sentences.
CCSS.ELA-Literacy.L.7.1.b
Choose among simple, compound, complex, and compound-complex sentences to signal differing relationships among ideas.
CCSS.ELA-Literacy.L.7.1.c
Place phrases and clauses within a sentence, recognizing and correcting misplaced and dangling modifiers.`;

function inferDefaultGradeForCalendar(cal: CalendarDoc | undefined): string {
  if (!cal) return '6-8';
  const text = `${cal.name} ${cal.category}`.toLowerCase();
  if (/\b6(?:th)?\b/.test(text) && !/\b[78]\b/.test(text)) return '6';
  if (/\b7(?:th)?\b/.test(text) && !/\b[68]\b/.test(text)) return '7';
  if (/\b8(?:th)?\b/.test(text) && !/\b[67]\b/.test(text)) return '8';
  if (/\b7-8\b|7th-8th/.test(text)) return '7-8';
  return '6-8';
}

export function BulkImportModal({
  open,
  calendars,
  standards,
  defaultCalendarId,
  onClose,
  onImport,
}: BulkImportModalProps) {
  const [targetCalendarId, setTargetCalendarId] = useState(defaultCalendarId);
  const [importMode, setImportMode] = useState<BulkImportMode>('append');
  const [defaultType, setDefaultType] = useState<StandardType>('unassigned');
  const [fallbackGrade, setFallbackGrade] = useState('6-8');
  const [fallbackDomain, setFallbackDomain] = useState('General');
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [rawText, setRawText] = useState('');
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  const targetCalendar = useMemo(
    () => calendars.find((c) => c.id === targetCalendarId),
    [calendars, targetCalendarId]
  );

  const targetStandards = useMemo(
    () => standards.filter((s) => s.calendarId === targetCalendarId),
    [standards, targetCalendarId]
  );

  const gradeOptions = useMemo(() => {
    const existingGrades = targetStandards.map((s) => s.gradeLevel);
    return getStandardGradeOptions(existingGrades, fallbackGrade);
  }, [targetStandards, fallbackGrade]);

  const domainOptions = useMemo(() => {
    const existingDomains = targetStandards.map((s) => s.domain);
    return getStandardDomainOptions(targetCalendar, existingDomains, fallbackDomain);
  }, [targetCalendar, targetStandards, fallbackDomain]);

  const prevInitKeyRef = useRef<string>('');

  useEffect(() => {
    if (open) {
      setTargetCalendarId(defaultCalendarId);
      setImportMode('append');
      setDefaultType('unassigned');
      setSkipDuplicates(true);
      setImportError(null);
    } else {
      prevInitKeyRef.current = '';
    }
  }, [open, defaultCalendarId]);

  useEffect(() => {
    if (!open) return;
    const initKey = `${targetCalendarId}`;
    if (prevInitKeyRef.current === initKey) return;
    prevInitKeyRef.current = initKey;

    const cal = calendars.find((c) => c.id === targetCalendarId);
    setFallbackGrade(inferDefaultGradeForCalendar(cal));
    const calDomains = standards
      .filter((s) => s.calendarId === targetCalendarId)
      .map((s) => s.domain);
    const opts = getStandardDomainOptions(cal, calDomains);
    setFallbackDomain(opts[0] || 'General');
  }, [open, targetCalendarId, calendars, standards]);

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

  const existingCodeSet = useMemo(() => {
    const set = new Set<string>();
    for (const s of targetStandards) {
      const norm = normalizeStandardCode(s.code).toLowerCase();
      if (norm) set.add(norm);
    }
    return set;
  }, [targetStandards]);

  const { rows, error, detectedFormat } = useMemo(() => {
    if (!rawText.trim()) {
      return { rows: [], error: null, detectedFormat: undefined };
    }
    return parseStandardsImport(rawText, {
      defaultType,
      defaultGradeLevel: fallbackGrade,
      defaultDomain: fallbackDomain,
      defaultNgssModel: targetCalendar?.isScience ? 'integrated' : 'none',
    });
  }, [
    rawText,
    defaultType,
    fallbackGrade,
    fallbackDomain,
    targetCalendar?.isScience,
  ]);

  const { filteredRows, duplicateCount } = useMemo(() => {
    if (rows.length === 0) {
      return { filteredRows: [] as ParsedStandardImportRow[], duplicateCount: 0 };
    }
    const seenInImport = new Set<string>();
    let dupes = 0;
    const out: ParsedStandardImportRow[] = [];
    for (const r of rows) {
      const key = normalizeStandardCode(r.code).toLowerCase();
      const alreadyInCourse = importMode === 'append' && existingCodeSet.has(key);
      if (alreadyInCourse) {
        dupes++;
        if (skipDuplicates) continue;
      }
      if (seenInImport.has(key)) continue;
      seenInImport.add(key);
      out.push(r);
    }
    return { filteredRows: out, duplicateCount: dupes };
  }, [rows, importMode, existingCodeSet, skipDuplicates]);

  if (!open) return null;

  const targetExistingCount = targetStandards.length;

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setRawText(reader.result);
        setImportError(null);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleConfirmImport = async () => {
    if (filteredRows.length === 0 || error) return;
    setImporting(true);
    setImportError(null);
    try {
      await onImport(targetCalendarId, filteredRows, importMode);
      setRawText('');
      onClose();
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : 'Unable to import standards.'
      );
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="no-print fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-slate-900/40"
        onClick={() => !importing && onClose()}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Bulk Import Standards"
        className="relative z-10 w-full max-w-3xl bg-white border border-slate-200 rounded-xl shadow-xl flex flex-col max-h-[90vh]"
      >
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Bulk Import Standards (Paste Text, CSV, or JSON)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Paste standards directly from a PDF/document (e.g. code on one line, description
              below) or upload a CSV/JSON file. Substandards normalize to lowercase automatically.
            </p>
          </div>
          <button
            type="button"
            disabled={importing}
            onClick={onClose}
            aria-label="Close bulk import"
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer disabled:opacity-45"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
            <div>
              <label
                htmlFor="import-calendar"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Target Calendar
              </label>
              <select
                id="import-calendar"
                value={targetCalendarId}
                onChange={(e) => setTargetCalendarId(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
              >
                {calendars.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.category})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2 sm:justify-end">
              <label className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                Upload File
                <input
                  type="file"
                  accept=".csv,.json,.txt,text/csv,application/json,text/plain"
                  onChange={handleFileUpload}
                  className="hidden"
                />
              </label>
              <button
                type="button"
                onClick={() => setRawText(SAMPLE_PLAIN_TEXT)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                Sample Text
              </button>
              <button
                type="button"
                onClick={() => setRawText(SAMPLE_CSV)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Sample CSV
              </button>
            </div>
          </div>

          {/* Defaults for Plain-Text / Unspecified Columns */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200">
            <div>
              <label
                htmlFor="import-default-type"
                className="block text-[11px] font-semibold text-slate-700 mb-1"
              >
                Default Priority (if not in file)
              </label>
              <select
                id="import-default-type"
                value={defaultType}
                onChange={(e) => setDefaultType(e.target.value as StandardType)}
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-indigo-600"
              >
                <option value="unassigned">Unassigned (Triage later)</option>
                <option value="essential">Essential</option>
                <option value="supporting">Supporting</option>
                <option value="prerequisite">Prerequisite</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="import-fallback-grade"
                className="block text-[11px] font-semibold text-slate-700 mb-1"
              >
                Fallback Grade Level
              </label>
              <select
                id="import-fallback-grade"
                value={fallbackGrade}
                onChange={(e) => setFallbackGrade(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-indigo-600"
              >
                {gradeOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="import-fallback-domain"
                className="block text-[11px] font-semibold text-slate-700 mb-1"
              >
                Fallback Domain / Strand
              </label>
              <select
                id="import-fallback-domain"
                value={fallbackDomain}
                onChange={(e) => setFallbackDomain(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-indigo-600"
              >
                {domainOptions.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Import Mode Selector */}
          <div className="space-y-2">
            <span className="block text-xs font-semibold text-slate-700">
              Import Mode
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setImportMode('append')}
                className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                  importMode === 'append'
                    ? 'bg-indigo-50/70 border-indigo-600 text-slate-900'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <div className="text-xs font-semibold">
                  Append to Existing Standards
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                  Keep current {targetExistingCount} standards and add new ones
                </div>
              </button>

              <button
                type="button"
                onClick={() => setImportMode('replace')}
                className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                  importMode === 'replace'
                    ? 'bg-amber-50/80 border-amber-500 text-slate-900'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <div className="text-xs font-semibold">
                  Replace Existing Standards
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                  Delete current {targetExistingCount} standards before importing
                </div>
              </button>
            </div>

            {importMode === 'replace' && targetExistingCount > 0 && (
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 flex items-start gap-2 text-xs text-amber-900">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <span>
                  Importing will permanently remove all{' '}
                  <span className="font-semibold tabular-nums">{targetExistingCount}</span>{' '}
                  existing standards from{' '}
                  <span className="font-semibold">
                    {targetCalendar?.name || targetCalendarId}
                  </span>{' '}
                  and replace them with the imported list below.
                </span>
              </div>
            )}
          </div>

          <div>
            <label
              htmlFor="import-raw"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              Paste plain-text standard list, CSV rows, or JSON array
            </label>
            <textarea
              id="import-raw"
              rows={7}
              value={rawText}
              onChange={(e) => {
                setRawText(e.target.value);
                setImportError(null);
              }}
              placeholder={SAMPLE_PLAIN_TEXT}
              className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:bg-white focus:border-indigo-600"
            />
          </div>

          {(error || importError) && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 flex items-start gap-2 text-xs text-red-800">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{importError || error}</span>
            </div>
          )}

          {rows.length > 0 && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-800 tabular-nums">
                  Preview ({filteredRows.length}{' '}
                  {filteredRows.length === 1 ? 'standard' : 'standards'} to import
                  {detectedFormat && (
                    <span className="text-slate-500 font-normal ml-1.5">
                      · Detected{' '}
                      {detectedFormat === 'text'
                        ? 'Plain Text'
                        : detectedFormat.toUpperCase()}
                    </span>
                  )}
                  )
                </span>
                <div className="flex items-center gap-3">
                  {importMode === 'append' && duplicateCount > 0 && (
                    <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={skipDuplicates}
                        onChange={(e) => setSkipDuplicates(e.target.checked)}
                        className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      />
                      <span className="tabular-nums">
                        Skip {duplicateCount} already in course
                      </span>
                    </label>
                  )}
                  <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                    <Check className="w-3.5 h-3.5" /> Validated
                  </span>
                </div>
              </div>

              {filteredRows.length === 0 ? (
                <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600 text-center">
                  All {duplicateCount} pasted standards already exist in this course.
                </div>
              ) : (
                <div className="border border-slate-200 rounded-lg overflow-hidden max-h-52 overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        <th className="px-3 py-2 font-semibold">Code</th>
                        <th className="px-3 py-2 font-semibold">Grade</th>
                        <th className="px-3 py-2 font-semibold">Domain</th>
                        <th className="px-3 py-2 font-semibold">Type</th>
                        <th className="px-3 py-2 font-semibold">Description</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredRows.slice(0, 60).map((r, idx) => (
                        <tr key={`${r.code}-${idx}`}>
                          <td className="px-3 py-2 whitespace-nowrap">
                            <StandardCodePill code={r.code} type={r.type} />
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap text-slate-600 tabular-nums">
                            {r.gradeLevel}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap text-slate-600">
                            {r.domain}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap capitalize text-slate-700">
                            {r.type}
                          </td>
                          <td className="px-3 py-2 text-slate-700 max-w-xs truncate">
                            {r.description}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-3">
          <button
            type="button"
            disabled={importing}
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer disabled:opacity-45"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={importing || filteredRows.length === 0 || Boolean(error)}
            onClick={handleConfirmImport}
            className={`px-4 py-2 text-xs font-semibold text-white rounded-lg disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer ${
              importMode === 'replace'
                ? 'bg-amber-600 hover:bg-amber-700'
                : 'bg-indigo-600 hover:bg-indigo-700'
            }`}
          >
            {importing
              ? 'Importing...'
              : importMode === 'replace'
              ? `Replace & Import ${filteredRows.length} ${
                  filteredRows.length === 1 ? 'Standard' : 'Standards'
                }`
              : `Import ${filteredRows.length} ${
                  filteredRows.length === 1 ? 'Standard' : 'Standards'
                }`}
          </button>
        </div>
      </div>
    </div>
  );
}

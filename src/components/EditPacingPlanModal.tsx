import { CheckCircle2, Clock, RotateCcw, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { VALIDATION_LIMITS, type StandardDoc } from '../types/pacing';
import { getStandardVerificationInfo } from '../utils/calendarUtils';
import { StandardCodePill } from './StandardBadge';

interface EditPacingPlanModalProps {
  standard: StandardDoc | null;
  actualDays: number;
  allowVerify?: boolean;
  onClose: () => void;
  onSave: (
    standardId: string,
    plannedDays: number | null,
    pacingNote: string,
    verifiedDays?: number | null
  ) => Promise<void>;
}

export function EditPacingPlanModal({
  standard,
  actualDays,
  allowVerify = false,
  onClose,
  onSave,
}: EditPacingPlanModalProps) {
  const [plannedInput, setPlannedInput] = useState('');
  const [verifiedInput, setVerifiedInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const lastInitStdIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!standard) {
      lastInitStdIdRef.current = null;
      return;
    }
    if (lastInitStdIdRef.current === standard.id) return;
    lastInitStdIdRef.current = standard.id;
    setErrorMsg(null);
    setPlannedInput(
      typeof standard.plannedDays === 'number' && Number.isFinite(standard.plannedDays)
        ? String(standard.plannedDays)
        : ''
    );
    if (
      typeof standard.verifiedDays === 'number' &&
      Number.isFinite(standard.verifiedDays)
    ) {
      setVerifiedInput(String(standard.verifiedDays));
    } else {
      setVerifiedInput(actualDays > 0 ? String(actualDays) : '');
    }
    setNoteInput(standard.pacingNote || '');
  }, [standard, actualDays]);

  useEffect(() => {
    if (!standard) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [standard, saving, onClose]);

  if (!standard) return null;

  const parseDaysInput = (raw: string): number | null => {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const num = Number(trimmed);
    if (!Number.isFinite(num) || num < 0) return null;
    return Math.min(Math.round(num), VALIDATION_LIMITS.STANDARD_PLANNED_DAYS_MAX);
  };

  const verificationInfo = getStandardVerificationInfo(standard, actualDays);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSaving(true);
    try {
      const nextPlanned = parseDaysInput(plannedInput);
      const nextVerified = allowVerify ? parseDaysInput(verifiedInput) : undefined;
      await onSave(standard.id, nextPlanned, noteInput, nextVerified);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save pacing plan.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="no-print fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-slate-900/40"
        onClick={() => !saving && onClose()}
        aria-hidden="true"
      />
      <form
        onSubmit={handleSubmit}
        role="dialog"
        aria-modal="true"
        aria-label={`Edit plan and verification for ${standard.code}`}
        className="relative z-10 w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-indigo-600" />
            <h2 className="text-sm font-bold text-slate-900">
              {allowVerify ? 'Edit Plan & Verify Actual Days' : 'Edit Pacing Plan & Note'}
            </h2>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Close modal"
            className="p-1 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <StandardCodePill code={standard.code} type={standard.type} />
              <span
                className={`px-2 py-0.5 rounded text-[11px] font-semibold tabular-nums ${
                  verificationInfo.state === 'verified'
                    ? 'bg-emerald-100 text-emerald-800'
                    : verificationInfo.state === 'changed'
                    ? 'bg-amber-100 text-amber-900'
                    : verificationInfo.state === 'unverified'
                    ? 'bg-indigo-100 text-indigo-800'
                    : 'bg-slate-200 text-slate-700'
                }`}
              >
                {verificationInfo.label}
              </span>
            </div>
            <p className="text-xs text-slate-600 line-clamp-2">{standard.description}</p>
            <div className="flex items-center justify-between text-xs tabular-nums bg-white border border-slate-200 rounded px-2.5 py-1.5">
              <span className="text-slate-500">Currently Scheduled on Calendar:</span>
              <strong className="text-slate-900">{actualDays}d</strong>
            </div>
          </div>

          <div className={allowVerify ? 'grid grid-cols-1 sm:grid-cols-2 gap-3' : ''}>
            <div>
              <label
                htmlFor="planned-days-input"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                Planned Days Target
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  id="planned-days-input"
                  type="number"
                  min={0}
                  max={VALIDATION_LIMITS.STANDARD_PLANNED_DAYS_MAX}
                  value={plannedInput}
                  onChange={(e) => setPlannedInput(e.target.value)}
                  placeholder="Unset"
                  className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600 tabular-nums"
                />
                {plannedInput !== '' && (
                  <button
                    type="button"
                    onClick={() => setPlannedInput('')}
                    title="Clear planned target"
                    className="p-1.5 text-slate-400 hover:text-red-600 border border-slate-200 rounded-lg cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <p className="text-[10px] text-slate-400 mt-1">
                Editable initial team pacing target.
              </p>
            </div>

            {allowVerify && (
              <div>
                <label
                  htmlFor="verified-days-input"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Verified Actual Days
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    id="verified-days-input"
                    type="number"
                    min={0}
                    max={VALIDATION_LIMITS.STANDARD_PLANNED_DAYS_MAX}
                    value={verifiedInput}
                    onChange={(e) => setVerifiedInput(e.target.value)}
                    placeholder="Not verified"
                    className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-600 tabular-nums"
                  />
                  {verifiedInput !== '' && (
                    <button
                      type="button"
                      onClick={() => setVerifiedInput('')}
                      title="Clear verification status"
                      className="p-1.5 text-slate-400 hover:text-red-600 border border-slate-200 rounded-lg cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                {actualDays > 0 && verifiedInput !== String(actualDays) && (
                  <button
                    type="button"
                    onClick={() => setVerifiedInput(String(actualDays))}
                    className="mt-1 inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 hover:text-emerald-900 cursor-pointer"
                  >
                    <CheckCircle2 className="w-3 h-3" />
                    Match scheduled ({actualDays}d)
                  </button>
                )}
              </div>
            )}
          </div>

          <div>
            <label
              htmlFor="pacing-note-input"
              className="block text-xs font-semibold text-slate-700 mb-1"
            >
              Reason / Reflection Note (Optional)
            </label>
            <textarea
              id="pacing-note-input"
              rows={3}
              maxLength={VALIDATION_LIMITS.STANDARD_PACING_NOTE_MAX}
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
              placeholder="e.g., Added 2 reteach days after CFA; assembly shortened period..."
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
            />
            <div className="text-right text-[10px] text-slate-400 tabular-nums mt-0.5">
              {noteInput.length}/{VALIDATION_LIMITS.STANDARD_PACING_NOTE_MAX}
            </div>
          </div>
          {errorMsg && (
            <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700">
              {errorMsg}
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="px-3.5 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-3.5 py-1.5 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
          >
            {saving
              ? 'Saving...'
              : allowVerify && parseDaysInput(verifiedInput) !== null
              ? 'Save & Verify'
              : 'Save Changes'}
          </button>
        </div>
      </form>
    </div>
  );
}

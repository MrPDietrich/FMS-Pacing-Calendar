import { Clock, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { VALIDATION_LIMITS, type StandardDoc } from '../types/pacing';
import { computeStandardPacingVariance } from '../utils/calendarUtils';
import { StandardCodePill } from './StandardBadge';

interface EditPacingPlanModalProps {
  standard: StandardDoc | null;
  actualDays: number;
  onClose: () => void;
  onSave: (
    standardId: string,
    plannedDays: number | null,
    pacingNote: string
  ) => Promise<void>;
}

export function EditPacingPlanModal({
  standard,
  actualDays,
  onClose,
  onSave,
}: EditPacingPlanModalProps) {
  const [noteInput, setNoteInput] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (standard) {
      setNoteInput(standard.pacingNote || '');
    }
  }, [standard]);

  if (!standard) return null;

  const variance = computeStandardPacingVariance(standard.plannedDays, actualDays);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave(standard.id, variance.planned, noteInput);
      onClose();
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
        aria-label={`Pacing Note for ${standard.code}`}
        className="relative z-10 w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-indigo-600" />
            <h2 className="text-sm font-bold text-slate-900">
              Pacing Adjustment Note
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
            <div className="flex items-center justify-between gap-2">
              <StandardCodePill code={standard.code} type={standard.type} />
              <span
                className={`px-2 py-0.5 rounded text-[11px] font-semibold tabular-nums ${
                  variance.status === 'increased'
                    ? 'bg-amber-100 text-amber-900'
                    : variance.status === 'decreased'
                    ? 'bg-sky-100 text-sky-900'
                    : variance.status === 'on-plan'
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-slate-200 text-slate-700'
                }`}
              >
                {variance.longLabel}
              </span>
            </div>
            <p className="text-xs text-slate-600 line-clamp-2">{standard.description}</p>
            <div className="grid grid-cols-2 gap-2 pt-1 text-xs tabular-nums">
              <div className="bg-white border border-slate-200 rounded px-2.5 py-1.5">
                <span className="text-slate-500">Initial Calendar Plan: </span>
                <strong className="text-slate-900">
                  {variance.planned !== null ? `${variance.planned}d` : '—'}
                </strong>
              </div>
              <div className="bg-white border border-slate-200 rounded px-2.5 py-1.5">
                <span className="text-slate-500">Current Actual: </span>
                <strong className="text-slate-900">{actualDays}d</strong>
              </div>
            </div>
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
              placeholder="e.g., Added 2 reteach days after CFA; students mastered faster than expected..."
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:border-indigo-600"
            />
            <div className="text-right text-[10px] text-slate-400 tabular-nums mt-0.5">
              {noteInput.length}/{VALIDATION_LIMITS.STANDARD_PACING_NOTE_MAX}
            </div>
          </div>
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
            {saving ? 'Saving...' : 'Save Note'}
          </button>
        </div>
      </form>
    </div>
  );
}

import { BookOpen, Check, ChevronDown, ChevronUp, Search, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  VALIDATION_LIMITS,
  type StandardDoc,
  type StandardType,
} from '../types/pacing';
import { StandardCodePill } from './StandardBadge';

const GROUP_META: { type: StandardType; heading: string }[] = [
  { type: 'essential', heading: 'Essential Standards' },
  { type: 'supporting', heading: 'Supporting Standards' },
  { type: 'prerequisite', heading: 'Prerequisite (Previous Grade)' },
  { type: 'unassigned', heading: 'Unassigned Standards' },
];

interface StandardsPickerListProps {
  standards: StandardDoc[];
  availableGrades: string[];
  selectedIds: string[];
  otherSelectedIds?: string[];
  onToggleStandard: (id: string) => void;
  accent: 'sky' | 'emerald';
  open: boolean;
  onToggleOpen: () => void;
}

export function StandardsPickerList({
  standards,
  availableGrades,
  selectedIds,
  otherSelectedIds = [],
  onToggleStandard,
  accent,
  open,
  onToggleOpen,
}: StandardsPickerListProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [gradeFilter, setGradeFilter] = useState('all');
  const [showUnassigned, setShowUnassigned] = useState(false);

  const effectiveGradeFilter =
    gradeFilter === 'all' || availableGrades.includes(gradeFilter)
      ? gradeFilter
      : 'all';

  const standardById = useMemo(() => {
    const map = new Map<string, StandardDoc>();
    for (const s of standards) {
      map.set(s.id, s);
    }
    return map;
  }, [standards]);

  const selectedStandards = useMemo(
    () =>
      selectedIds
        .map((id) => standardById.get(id))
        .filter((s): s is StandardDoc => Boolean(s)),
    [selectedIds, standardById]
  );

  const combinedDayCount = useMemo(
    () => new Set([...selectedIds, ...otherSelectedIds]).size,
    [selectedIds, otherSelectedIds]
  );

  const filteredStandards = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return standards.filter((s) => {
      if (!showUnassigned && s.type === 'unassigned' && !selectedIds.includes(s.id)) {
        return false;
      }
      if (effectiveGradeFilter !== 'all' && s.gradeLevel !== effectiveGradeFilter) {
        return false;
      }
      if (!q) return true;
      return (
        s.code.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.domain.toLowerCase().includes(q)
      );
    });
  }, [standards, showUnassigned, selectedIds, effectiveGradeFilter, searchQuery]);

  const styles =
    accent === 'sky'
      ? {
          divider: 'border-sky-200/70',
          heading: 'text-sky-950',
          icon: 'text-sky-700',
          toggleBtn: 'text-sky-700 hover:text-sky-900',
          focusBorder: 'focus:border-sky-600',
          checkedRow: 'bg-sky-50/80',
          checkedBox: 'bg-sky-600 border-sky-600 text-white',
          checkbox: 'text-sky-600 focus:ring-sky-500',
        }
      : {
          divider: 'border-emerald-200/70',
          heading: 'text-emerald-950',
          icon: 'text-emerald-700',
          toggleBtn: 'text-emerald-700 hover:text-emerald-900',
          focusBorder: 'focus:border-emerald-600',
          checkedRow: 'bg-emerald-50/80',
          checkedBox: 'bg-emerald-600 border-emerald-600 text-white',
          checkbox: 'text-emerald-600 focus:ring-emerald-500',
        };

  return (
    <div className={`pt-2 border-t ${styles.divider} space-y-2`}>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className={`flex items-center gap-1.5 text-xs font-semibold ${styles.heading}`}>
          <BookOpen className={`w-3.5 h-3.5 ${styles.icon}`} />
          <span>
            Standards ({selectedStandards.length}
            {combinedDayCount >= VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX - 3
              ? ` · ${combinedDayCount}/${VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX} day max`
              : ''}
            )
          </span>
        </div>

        <button
          type="button"
          onClick={onToggleOpen}
          className={`inline-flex items-center gap-1 text-[11px] font-semibold cursor-pointer ${styles.toggleBtn}`}
        >
          {open ? (
            <>
              Hide standards
              <ChevronUp className="w-3.5 h-3.5" />
            </>
          ) : (
            <>
              Pick standards
              <ChevronDown className="w-3.5 h-3.5" />
            </>
          )}
        </button>
      </div>

      {/* Selected standard summary pills (always visible, even when collapsed) */}
      {selectedStandards.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {selectedStandards.map((std) => (
            <button
              key={std.id}
              type="button"
              onClick={() => onToggleStandard(std.id)}
              title={`Click to remove ${std.code}: ${std.description}`}
              className="inline-flex items-center gap-1 pl-0.5 pr-1.5 py-0.5 rounded bg-white border border-slate-200 hover:border-red-300 hover:bg-red-50 transition-colors cursor-pointer"
            >
              <StandardCodePill code={std.code} type={std.type} />
              <X className="w-2.5 h-2.5 text-slate-400" />
            </button>
          ))}
        </div>
      )}

      {/* Collapsible compact standards checklist */}
      {open && (
        <div className="p-2.5 rounded-lg bg-white border border-slate-200 space-y-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search standard code, domain, or keyword..."
              className={`w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:bg-white ${styles.focusBorder}`}
            />
          </div>

          <div className="flex items-center justify-between gap-2 flex-wrap">
            {availableGrades.length > 1 ? (
              <div className="flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  onClick={() => setGradeFilter('all')}
                  className={`px-2 py-0.5 text-[11px] font-semibold rounded border transition-colors cursor-pointer ${
                    effectiveGradeFilter === 'all'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  All
                </button>
                {availableGrades.map((grade) => (
                  <button
                    key={grade}
                    type="button"
                    onClick={() => setGradeFilter(grade)}
                    className={`px-2 py-0.5 text-[11px] font-semibold rounded border transition-colors cursor-pointer ${
                      effectiveGradeFilter === grade
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    Gr {grade}
                  </button>
                ))}
              </div>
            ) : (
              <span />
            )}

            <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={showUnassigned}
                onChange={(e) => setShowUnassigned(e.target.checked)}
                className={`rounded border-slate-300 ${styles.checkbox}`}
              />
              Show unassigned
            </label>
          </div>

          <div className="max-h-56 overflow-y-auto space-y-2.5 pr-0.5">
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
                <div key={group.type} className="space-y-1">
                  <div className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                    {group.heading}
                  </div>
                  <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 overflow-hidden">
                    {items.map((std) => {
                      const checked = selectedIds.includes(std.id);
                      const atDayLimit =
                        !checked &&
                        !otherSelectedIds.includes(std.id) &&
                        combinedDayCount >= VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX;

                      return (
                        <button
                          key={std.id}
                          type="button"
                          disabled={atDayLimit}
                          onClick={() => onToggleStandard(std.id)}
                          className={`w-full text-left px-2.5 py-1.5 flex items-start gap-2.5 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                            checked ? styles.checkedRow : 'bg-white hover:bg-slate-50'
                          }`}
                        >
                          <span
                            className={`mt-0.5 w-3.5 h-3.5 rounded border flex items-center justify-center shrink-0 transition-colors ${
                              checked
                                ? styles.checkedBox
                                : 'bg-white border-slate-300'
                            }`}
                          >
                            {checked && <Check className="w-2.5 h-2.5" />}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <StandardCodePill code={std.code} type={std.type} />
                              <span className="text-[10px] text-slate-500">
                                Gr {std.gradeLevel} · {std.domain}
                              </span>
                            </div>
                            <p className="mt-0.5 text-[11px] text-slate-700 leading-snug line-clamp-2">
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
              <div className="p-4 text-center border border-dashed border-slate-200 rounded-lg text-[11px] text-slate-500">
                No matching standards found. Toggle &ldquo;Show unassigned&rdquo; or classify
                standards in the Standards tab.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

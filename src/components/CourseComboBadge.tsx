import type { CalendarDoc } from '../types/pacing';
import { formatComboLabel } from '../utils/calendarUtils';

interface CourseComboBadgeProps {
  calendar:
    | Pick<CalendarDoc, 'id' | 'courseKey' | 'isCombo' | 'comboGrades' | 'category'>
    | undefined;
  compact?: boolean;
}

export function CourseComboBadge({
  calendar,
  compact = false,
}: CourseComboBadgeProps) {
  const label = formatComboLabel(calendar);
  if (!label) return null;

  return (
    <span
      title={`Combination-grade class (${label})`}
      className={`inline-flex items-center font-bold rounded border bg-purple-50 text-purple-800 border-purple-200 whitespace-nowrap shrink-0 ${
        compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[11px]'
      }`}
    >
      {label}
    </span>
  );
}

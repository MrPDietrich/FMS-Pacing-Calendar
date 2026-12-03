export interface DayTagTheme {
  badgeClasses: string;
  cellClasses: string;
  stripeColorClass: string;
}

export function parseDayTags(rawTag: string | undefined): string[] {
  if (!rawTag) return [];
  const parts = rawTag
    .split(/\s*[+,]\s*/)
    .map((p) => p.trim())
    .filter(Boolean);

  const seen = new Set<string>();
  const unique: string[] = [];
  for (const part of parts) {
    const upper = part.toUpperCase();
    if (!seen.has(upper)) {
      seen.add(upper);
      unique.push(part);
    }
  }
  return unique;
}

export function formatDayTags(tags: string[]): string {
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const tag of tags) {
    const trimmed = tag.trim();
    if (!trimmed) continue;
    const upper = trimmed.toUpperCase();
    if (!seen.has(upper)) {
      seen.add(upper);
      cleaned.push(trimmed);
    }
  }
  return cleaned.join(' + ');
}

function getTagPriority(singleTag: string): number {
  const normalized = singleTag.trim().toUpperCase();
  if (normalized === 'CA' || normalized.startsWith('BM')) return 1;
  if (normalized.startsWith('PM')) return 2;
  if (normalized === 'CFA') return 3;
  if (normalized === 'RETEACH') return 4;
  if (normalized === 'REVIEW') return 5;
  if (normalized === 'ACTIVITY') return 6;
  if (normalized === 'FLEX DAY') return 7;
  if (normalized === 'REGULAR DAY') return 8;
  return 9;
}

export function getSingleDayTagTheme(singleTag: string | undefined): DayTagTheme | null {
  const normalized = (singleTag || '').trim().toUpperCase();
  if (!normalized) return null;

  if (normalized === 'REGULAR DAY') {
    return {
      badgeClasses: 'bg-slate-600 text-white border border-slate-600',
      cellClasses: 'bg-slate-50/90 hover:bg-slate-100/80',
      stripeColorClass: 'bg-slate-400',
    };
  }

  if (normalized === 'FLEX DAY') {
    return {
      badgeClasses: 'bg-teal-600 text-white border border-teal-600',
      cellClasses: 'bg-teal-50/85 hover:bg-teal-100/75',
      stripeColorClass: 'bg-teal-500',
    };
  }
  if (normalized === 'ACTIVITY') {
    return {
      badgeClasses: 'bg-cyan-600 text-white border border-cyan-600',
      cellClasses: 'bg-cyan-50/85 hover:bg-cyan-100/75',
      stripeColorClass: 'bg-cyan-500',
    };
  }
  if (normalized === 'RETEACH') {
    return {
      badgeClasses: 'bg-amber-600 text-white border border-amber-600',
      cellClasses: 'bg-amber-50/85 hover:bg-amber-100/75',
      stripeColorClass: 'bg-amber-500',
    };
  }
  if (normalized === 'REVIEW') {
    return {
      badgeClasses: 'bg-green-600 text-white border border-green-600',
      cellClasses: 'bg-green-50/85 hover:bg-green-100/75',
      stripeColorClass: 'bg-green-500',
    };
  }
  if (normalized === 'CFA') {
    return {
      badgeClasses: 'bg-purple-600 text-white border border-purple-600',
      cellClasses: 'bg-purple-50/85 hover:bg-purple-100/75',
      stripeColorClass: 'bg-purple-500',
    };
  }
  if (normalized.startsWith('PM')) {
    return {
      badgeClasses: 'bg-red-600 text-white border border-red-600',
      cellClasses: 'bg-red-50/85 hover:bg-red-100/75',
      stripeColorClass: 'bg-red-500',
    };
  }
  if (normalized.startsWith('BM') || normalized === 'CA') {
    return {
      badgeClasses: 'bg-blue-600 text-white border border-blue-600',
      cellClasses: 'bg-blue-50/85 hover:bg-blue-100/75',
      stripeColorClass: 'bg-blue-600',
    };
  }

  return {
    badgeClasses: 'bg-slate-700 text-white border border-slate-700',
    cellClasses: 'bg-slate-100/80 hover:bg-slate-200/70',
    stripeColorClass: 'bg-slate-500',
  };
}

export function getDayTagTheme(tag: string | undefined): DayTagTheme | null {
  const tags = parseDayTags(tag);
  if (tags.length === 0) return null;
  const primary = [...tags].sort(
    (a, b) => getTagPriority(a) - getTagPriority(b)
  )[0];
  return getSingleDayTagTheme(primary);
}

export function DayTagBadge({ tag }: { tag: string }) {
  const tags = parseDayTags(tag);
  if (tags.length === 0) return null;

  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {tags.map((item) => {
        const theme = getSingleDayTagTheme(item);
        if (!theme) return null;
        return (
          <span
            key={item}
            className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold leading-none whitespace-nowrap ${theme.badgeClasses}`}
          >
            {item}
          </span>
        );
      })}
    </span>
  );
}

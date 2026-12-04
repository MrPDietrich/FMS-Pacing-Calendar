import type {
  CalendarDoc,
  EntryDoc,
  NgssFilter,
  NgssModel,
  NonStudentDay,
  QuarterRange,
  SchoolYearConfigDoc,
  SchoolYearQuarters,
  StandardDoc,
} from '../types/pacing';

export interface SchoolMonth {
  key: string; // YYYY-MM
  label: string; // August 2026
  shortLabel: string; // Aug 2026
  year: number;
  monthIndex: number; // 0-indexed (7 = August)
}

export function buildSchoolYearMonths(
  startMonth = '2026-08',
  endMonth = '2027-06'
): SchoolMonth[] {
  const [sy, sm] = startMonth.split('-').map(Number);
  const [ey, em] = endMonth.split('-').map(Number);
  if (!sy || !sm || !ey || !em) {
    return buildSchoolYearMonths('2026-08', '2027-06');
  }

  const months: SchoolMonth[] = [];
  let y = sy;
  let m = sm; // 1-12
  let safety = 0;

  while ((y < ey || (y === ey && m <= em)) && safety < 18) {
    const d = new Date(y, m - 1, 1);
    const key = `${y}-${String(m).padStart(2, '0')}`;
    months.push({
      key,
      label: d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
      shortLabel: d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' }),
      year: y,
      monthIndex: m - 1,
    });
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
    safety++;
  }

  return months.length > 0 ? months : buildSchoolYearMonths('2026-08', '2027-06');
}

export const SCHOOL_YEAR_MONTHS: SchoolMonth[] = buildSchoolYearMonths('2026-08', '2027-06');

export function formatSchoolYearLabel(schoolYear: string): string {
  return schoolYear.replace('-', '–');
}

export function getNextSchoolYear(schoolYear: string): string {
  const [startStr, endStr] = schoolYear.split('-');
  const start = Number(startStr);
  const end = Number(endStr);
  if (!Number.isFinite(start) || !Number.isFinite(end)) {
    return '2027-2028';
  }
  return `${start + 1}-${end + 1}`;
}

export function buildDefaultQuartersForYear(schoolYear: string): SchoolYearQuarters {
  const [startStr, endStr] = schoolYear.split('-');
  const startYear = Number(startStr) || 2026;
  const endYear = Number(endStr) || startYear + 1;

  return {
    q1: { start: `${startYear}-08-17`, end: `${startYear}-10-16` },
    q2: { start: `${startYear}-10-19`, end: `${startYear}-12-18` },
    q3: { start: `${endYear}-01-05`, end: `${endYear}-03-19` },
    q4: { start: `${endYear}-03-22`, end: `${endYear}-06-04` },
  };
}

export function buildDefaultSchoolYearConfig(
  schoolYear: string
): Omit<SchoolYearConfigDoc, 'updatedBy' | 'updatedByUid' | 'updatedAt'> {
  const [startStr, endStr] = schoolYear.split('-');
  const startYear = Number(startStr) || 2026;
  const endYear = Number(endStr) || startYear + 1;

  return {
    schoolYear,
    label: formatSchoolYearLabel(schoolYear),
    startMonth: `${startYear}-08`,
    endMonth: `${endYear}-06`,
    quarters: buildDefaultQuartersForYear(schoolYear),
    nonStudentDays: [],
  };
}

export type QuarterId = 'Q1' | 'Q2' | 'Q3' | 'Q4';
export type SemesterId = 'S1' | 'S2';

export function getQuarterForDate(
  dateStr: string,
  quarters: SchoolYearQuarters | undefined
): QuarterId | null {
  if (!quarters) return null;
  const checks: { id: QuarterId; range: QuarterRange }[] = [
    { id: 'Q1', range: quarters.q1 },
    { id: 'Q2', range: quarters.q2 },
    { id: 'Q3', range: quarters.q3 },
    { id: 'Q4', range: quarters.q4 },
  ];
  for (const { id, range } of checks) {
    if (range.start && range.end && dateStr >= range.start && dateStr <= range.end) {
      return id;
    }
  }
  return null;
}

export function getSemesterForQuarter(quarter: QuarterId | null): SemesterId | null {
  if (quarter === 'Q1' || quarter === 'Q2') return 'S1';
  if (quarter === 'Q3' || quarter === 'Q4') return 'S2';
  return null;
}

export function getDefaultMonthKey(months: SchoolMonth[] = SCHOOL_YEAR_MONTHS): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const currentKey = `${y}-${m}`;
  const found = months.find((sm) => sm.key === currentKey);
  if (found) return found.key;
  if (months.length === 0) return '2026-08';
  if (currentKey < months[0].key) return months[0].key;
  return months[months.length - 1].key;
}

export function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getCourseKey(cal: Pick<CalendarDoc, 'id' | 'courseKey'>): string {
  if (cal.courseKey) return cal.courseKey;
  return cal.id.replace(/^\d{4}-\d{4}__/, '');
}

const DEFAULT_COMBO_COURSE_GRADES: Record<string, string> = {
  '7-8-grade-pe': '7-8',
  '7th-grade-pe': '7-8',
  '8th-grade-pe': '7-8',
  '6-8-sdc-ela-social-studies': '6-8',
  '6-8-sdc-math-science': '6-8',
};

export function getEffectiveComboInfo(
  cal: Pick<CalendarDoc, 'id' | 'courseKey' | 'isCombo' | 'comboGrades' | 'category'> | undefined
): { isCombo: boolean; comboGrades: string } {
  if (!cal) return { isCombo: false, comboGrades: '' };
  const key = getCourseKey(cal);
  const fallbackSpan =
    DEFAULT_COMBO_COURSE_GRADES[key] || (cal.category === 'SDC' ? '6-8' : '');

  if (typeof cal.isCombo === 'boolean') {
    if (!cal.isCombo) return { isCombo: false, comboGrades: '' };
    return {
      isCombo: true,
      comboGrades: cal.comboGrades?.trim() || fallbackSpan,
    };
  }

  if (fallbackSpan) {
    return { isCombo: true, comboGrades: fallbackSpan };
  }

  return { isCombo: false, comboGrades: '' };
}

export function formatComboLabel(
  cal: Pick<CalendarDoc, 'id' | 'courseKey' | 'isCombo' | 'comboGrades' | 'category'> | undefined
): string | null {
  const { isCombo, comboGrades } = getEffectiveComboInfo(cal);
  if (!isCombo) return null;
  if (!comboGrades) return 'Combo';
  return `${comboGrades} Combo`;
}

export interface CalendarCell {
  dateStr: string; // YYYY-MM-DD
  dayNumber: number;
  isCurrentMonth: boolean;
  isWeekend: boolean;
  dayOfWeek: number; // 0 = Sun, 1 = Mon, ..., 6 = Sat
}

/**
 * Generates calendar grid weeks starting on Monday.
 * When showWeekends is false, each week has 5 cells (Mon-Fri).
 * Weeks that fall completely outside the month (e.g. Sat/Sun only) are omitted in Mon-Fri mode.
 */
export function buildMonthGrid(
  year: number,
  monthIndex: number,
  showWeekends: boolean
): CalendarCell[][] {
  const firstDayOfMonth = new Date(year, monthIndex, 1);
  const lastDayOfMonth = new Date(year, monthIndex + 1, 0);

  // Monday = 0, Tuesday = 1, ..., Sunday = 6
  const startOffset = (firstDayOfMonth.getDay() + 6) % 7;
  const gridStart = new Date(year, monthIndex, 1 - startOffset);

  const endOffset = (7 - ((lastDayOfMonth.getDay() + 6) % 7) - 1 + 7) % 7;
  const gridEnd = new Date(year, monthIndex + 1, lastDayOfMonth.getDate() + endOffset);

  const weeks: CalendarCell[][] = [];
  const cursor = new Date(gridStart);

  while (cursor <= gridEnd) {
    const week: CalendarCell[] = [];
    for (let i = 0; i < 7; i++) {
      const cellDate = new Date(cursor);
      const dayOfWeek = cellDate.getDay();
      const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
      const y = cellDate.getFullYear();
      const m = String(cellDate.getMonth() + 1).padStart(2, '0');
      const d = String(cellDate.getDate()).padStart(2, '0');
      const cell: CalendarCell = {
        dateStr: `${y}-${m}-${d}`,
        dayNumber: cellDate.getDate(),
        isCurrentMonth: cellDate.getMonth() === monthIndex,
        isWeekend,
        dayOfWeek,
      };
      if (showWeekends || !isWeekend) {
        week.push(cell);
      }
      cursor.setDate(cursor.getDate() + 1);
    }

    if (showWeekends) {
      weeks.push(week);
    } else {
      if (week.some((c) => c.isCurrentMonth)) {
        weeks.push(week);
      }
    }
  }

  return weeks;
}

export function formatLongDate(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return date.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatShortDate(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
}

export function getSchoolYearDateBounds(config: SchoolYearConfigDoc | undefined): {
  minDate: string;
  maxDate: string;
} {
  const startMonth = config?.startMonth || '2026-08';
  const endMonth = config?.endMonth || '2027-06';
  const [ey, em] = endMonth.split('-').map(Number);
  const lastDay = ey && em ? new Date(ey, em, 0).getDate() : 30;
  return {
    minDate: `${startMonth}-01`,
    maxDate: `${endMonth}-${String(lastDay).padStart(2, '0')}`,
  };
}

export function getDatesInRange(
  startDateStr: string,
  endDateStr: string,
  includeWeekends: boolean,
  minDate = '2026-08-01',
  maxDate = '2027-06-30',
  skipDatesSet?: Set<string>
): string[] {
  const [sy, sm, sd] = startDateStr.split('-').map(Number);
  const [ey, em, ed] = endDateStr.split('-').map(Number);
  const start = new Date(sy, sm - 1, sd);
  const end = new Date(ey, em - 1, ed);
  if (end < start) return [startDateStr];

  const dates: string[] = [];
  const cursor = new Date(start);
  let safety = 0;
  while (cursor <= end && safety < 380) {
    const dow = cursor.getDay();
    const isWeekend = dow === 0 || dow === 6;
    if (includeWeekends || !isWeekend) {
      const y = cursor.getFullYear();
      const m = String(cursor.getMonth() + 1).padStart(2, '0');
      const d = String(cursor.getDate()).padStart(2, '0');
      const iso = `${y}-${m}-${d}`;
      if (iso >= minDate && iso <= maxDate && (!skipDatesSet || !skipDatesSet.has(iso))) {
        dates.push(iso);
      }
    }
    cursor.setDate(cursor.getDate() + 1);
    safety++;
  }
  return dates;
}

export function getInstructionalDaysInWindow(
  startDateStr: string,
  endDateStr: string,
  nonStudentDays: NonStudentDay[] = []
): string[] {
  const nonStudentSet = new Set(nonStudentDays.map((d) => d.date));
  return getDatesInRange(
    startDateStr,
    endDateStr,
    false,
    startDateStr,
    endDateStr,
    nonStudentSet
  );
}

export interface CopiedEntryPayload {
  date: string;
  topic: string;
  notes: string;
  dayTag: string;
  standardIds: string[];
}

/**
 * Maps entries from a source school year onto consecutive instructional days
 * in a target school year, preserving multi-day lesson sequences and skipping
 * target weekends, holidays, breaks, and PD days.
 */
export function buildInstructionalCopyPlan(
  sourceEntries: EntryDoc[],
  sourceConfig: Pick<SchoolYearConfigDoc, 'startMonth' | 'endMonth' | 'quarters' | 'nonStudentDays'>,
  targetConfig: Pick<SchoolYearConfigDoc, 'startMonth' | 'endMonth' | 'quarters' | 'nonStudentDays'>,
  standardIdMap: Map<string, string>,
  overrideTargetStartDate?: string
): CopiedEntryPayload[] {
  const nonEmptyEntries = [...sourceEntries]
    .filter((e) => e.topic || e.notes || e.dayTag || e.standardIds.length > 0)
    .sort((a, b) => a.date.localeCompare(b.date));

  if (nonEmptyEntries.length === 0) return [];

  const sourceNonStudentSet = new Set(sourceConfig.nonStudentDays.map((d) => d.date));
  const targetNonStudentSet = new Set(targetConfig.nonStudentDays.map((d) => d.date));

  const sourceStart = sourceConfig.quarters.q1.start || `${sourceConfig.startMonth}-01`;
  const sourceEnd = sourceConfig.quarters.q4.end || `${sourceConfig.endMonth}-30`;
  const targetStart =
    overrideTargetStartDate || targetConfig.quarters.q1.start || `${targetConfig.startMonth}-01`;
  const targetEnd = targetConfig.quarters.q4.end || `${targetConfig.endMonth}-30`;

  const sourceInstDays = getDatesInRange(
    sourceStart,
    sourceEnd,
    false,
    `${sourceConfig.startMonth}-01`,
    `${sourceConfig.endMonth}-31`,
    sourceNonStudentSet
  );
  const targetInstDays = getDatesInRange(
    targetStart,
    targetEnd,
    false,
    `${targetConfig.startMonth}-01`,
    `${targetConfig.endMonth}-31`,
    targetNonStudentSet
  );

  if (targetInstDays.length === 0) return [];

  const sourceIndexByDate = new Map<string, number>();
  sourceInstDays.forEach((d, idx) => sourceIndexByDate.set(d, idx));

  const results: CopiedEntryPayload[] = [];
  let nextAvailableTargetIdx = 0;

  for (const entry of nonEmptyEntries) {
    let sourceIdx = sourceIndexByDate.get(entry.date);
    if (sourceIdx === undefined) {
      const nextIdx = sourceInstDays.findIndex((d) => d >= entry.date);
      sourceIdx = nextIdx >= 0 ? nextIdx : sourceInstDays.length - 1;
      if (sourceIdx < 0) sourceIdx = 0;
    }

    const mappedIdx = Math.max(nextAvailableTargetIdx, sourceIdx);
    if (mappedIdx >= targetInstDays.length) {
      break;
    }

    const targetDate = targetInstDays[mappedIdx];
    nextAvailableTargetIdx = mappedIdx + 1;

    const mappedStandardIds = Array.from(
      new Set(
        entry.standardIds
          .map((oldId) => standardIdMap.get(oldId))
          .filter((id): id is string => Boolean(id))
      )
    );

    results.push({
      date: targetDate,
      topic: entry.topic || '',
      notes: entry.notes || '',
      dayTag: entry.dayTag || '',
      standardIds: mappedStandardIds,
    });
  }

  return results;
}

export function matchesNgssFilter(
  standard: Pick<StandardDoc, 'ngssModel'>,
  isScienceCalendar: boolean,
  ngssFilter: NgssFilter
): boolean {
  if (!isScienceCalendar || ngssFilter === 'all') {
    return true;
  }
  if (standard.ngssModel === 'none' || standard.ngssModel === 'both') {
    return true;
  }
  return standard.ngssModel === ngssFilter;
}

export type PacingVarianceStatus = 'unset' | 'increased' | 'decreased' | 'on-plan';

export interface PacingVariance {
  planned: number | null;
  actual: number;
  diff: number | null;
  status: PacingVarianceStatus;
  shortLabel: string;
  longLabel: string;
}

export function getEffectivePlannedDays(
  plannedDays: number | null | undefined,
  actualDays: number
): number | null {
  if (typeof plannedDays === 'number' && Number.isFinite(plannedDays)) {
    return Math.min(Math.max(0, Math.round(plannedDays)), 365);
  }
  return actualDays > 0 ? Math.min(Math.max(0, Math.round(actualDays)), 365) : null;
}

export function computeStandardPacingVariance(
  plannedDays: number | null | undefined,
  actualDays: number
): PacingVariance {
  const planned = getEffectivePlannedDays(plannedDays, actualDays);
  if (planned === null) {
    return {
      planned: null,
      actual: actualDays,
      diff: null,
      status: 'unset',
      shortLabel: '—',
      longLabel: 'Not Scheduled Yet',
    };
  }
  const diff = actualDays - planned;
  if (diff > 0) {
    return {
      planned,
      actual: actualDays,
      diff,
      status: 'increased',
      shortLabel: `+${diff}d`,
      longLabel: `+${diff}d (Took Longer)`,
    };
  }
  if (diff < 0) {
    return {
      planned,
      actual: actualDays,
      diff,
      status: 'decreased',
      shortLabel: `${diff}d`,
      longLabel: `${diff}d (Took Less)`,
    };
  }
  return {
    planned,
    actual: actualDays,
    diff: 0,
    status: 'on-plan',
    shortLabel: 'On Plan',
    longLabel: 'On Plan (0d)',
  };
}

export interface EntrySeriesInfo {
  startDate: string;
  endDate: string;
  dates: string[];
}

function getEntrySeriesSignature(
  entry: Pick<EntryDoc, 'topic' | 'notes' | 'dayTag' | 'standardIds'>
): string {
  const topic = (entry.topic || '').trim();
  const notes = (entry.notes || '').trim();
  const dayTag = (entry.dayTag || '').trim();
  const sortedIds = [...(entry.standardIds || [])].sort().join('|');
  return `${topic}\u0000${notes}\u0000${dayTag}\u0000${sortedIds}`;
}

function hasEntrySeriesContent(
  entry: Pick<EntryDoc, 'topic' | 'notes' | 'dayTag' | 'standardIds'>
): boolean {
  return Boolean(
    entry.topic?.trim() ||
      entry.notes?.trim() ||
      entry.dayTag?.trim() ||
      entry.standardIds.length > 0
  );
}

function shiftIsoDate(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d + deltaDays);
  const yy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function isWeekendIso(dateStr: string): boolean {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dow = new Date(y, m - 1, d).getDay();
  return dow === 0 || dow === 6;
}

/**
 * Finds the contiguous multi-day lesson series containing `dateStr` by matching
 * identical saved entries across neighboring instructional days (spanning over
 * weekends and district non-student days).
 */
export function findContiguousEntrySeries(
  calendarId: string,
  dateStr: string,
  entries: EntryDoc[],
  nonStudentDays: NonStudentDay[] = []
): EntrySeriesInfo {
  const entryByDate = new Map<string, EntryDoc>();
  for (const e of entries) {
    if (e.calendarId === calendarId) {
      entryByDate.set(e.date, e);
    }
  }

  const anchor = entryByDate.get(dateStr);
  if (!anchor || !hasEntrySeriesContent(anchor)) {
    return { startDate: dateStr, endDate: dateStr, dates: [dateStr] };
  }

  const targetSig = getEntrySeriesSignature(anchor);
  const nonStudentSet = new Set(nonStudentDays.map((d) => d.date));
  const seriesDates: string[] = [dateStr];

  for (const direction of [-1, 1] as const) {
    let steps = 1;
    while (steps <= 120) {
      const candidateDate = shiftIsoDate(dateStr, direction * steps);
      const candidateEntry = entryByDate.get(candidateDate);

      if (candidateEntry && hasEntrySeriesContent(candidateEntry)) {
        if (getEntrySeriesSignature(candidateEntry) === targetSig) {
          seriesDates.push(candidateDate);
          steps++;
          continue;
        }
        break;
      }

      if (isWeekendIso(candidateDate) || nonStudentSet.has(candidateDate)) {
        steps++;
        continue;
      }

      break;
    }
  }

  seriesDates.sort((a, b) => a.localeCompare(b));
  return {
    startDate: seriesDates[0],
    endDate: seriesDates[seriesDates.length - 1],
    dates: seriesDates,
  };
}

export interface ScheduledStandardDayChange {
  standard: StandardDoc;
  oldCount: number;
  newCount: number;
  currentPlanned: number;
}

export function detectScheduledStandardDayChanges(
  calendarId: string,
  calendarEntries: EntryDoc[],
  calendarStandards: StandardDoc[],
  mutation:
    | { type: 'single'; date: string; standardIds: string[] }
    | { type: 'range'; dates: string[]; standardIds: string[]; clearDates?: string[] }
    | { type: 'delete'; date: string }
    | { type: 'deleteRange'; dates: string[] }
): ScheduledStandardDayChange[] {
  const oldCounts = new Map<string, number>();
  const simulated = new Map<string, string[]>();

  for (const e of calendarEntries) {
    if (e.calendarId !== calendarId) continue;
    const uniqueIds = Array.from(new Set(e.standardIds));
    simulated.set(e.date, uniqueIds);
    for (const stdId of uniqueIds) {
      oldCounts.set(stdId, (oldCounts.get(stdId) || 0) + 1);
    }
  }

  if (mutation.type === 'single') {
    simulated.set(mutation.date, Array.from(new Set(mutation.standardIds)));
  } else if (mutation.type === 'range') {
    const keepSet = new Set(mutation.dates);
    if (mutation.clearDates) {
      for (const clearDate of mutation.clearDates) {
        if (!keepSet.has(clearDate)) {
          simulated.delete(clearDate);
        }
      }
    }
    const clean = Array.from(new Set(mutation.standardIds));
    for (const d of mutation.dates) {
      simulated.set(d, clean);
    }
  } else if (mutation.type === 'delete') {
    simulated.delete(mutation.date);
  } else {
    for (const d of mutation.dates) {
      simulated.delete(d);
    }
  }

  const newCounts = new Map<string, number>();
  for (const ids of simulated.values()) {
    for (const stdId of ids) {
      newCounts.set(stdId, (newCounts.get(stdId) || 0) + 1);
    }
  }

  const changes: ScheduledStandardDayChange[] = [];
  for (const std of calendarStandards) {
    if (std.calendarId !== calendarId) continue;
    const oldC = oldCounts.get(std.id) || 0;
    const newC = newCounts.get(std.id) || 0;

    if (oldC > 0 && newC !== oldC) {
      const currentPlanned =
        typeof std.plannedDays === 'number' && Number.isFinite(std.plannedDays)
          ? std.plannedDays
          : oldC;
      changes.push({
        standard: std,
        oldCount: oldC,
        newCount: newC,
        currentPlanned,
      });
    } else if (
      oldC === 0 &&
      newC > 0 &&
      typeof std.plannedDays === 'number' &&
      Number.isFinite(std.plannedDays) &&
      std.plannedDays > 0 &&
      std.plannedDays !== newC
    ) {
      changes.push({
        standard: std,
        oldCount: 0,
        newCount: newC,
        currentPlanned: std.plannedDays,
      });
    }
  }

  return changes;
}

export interface ParsedStandardImportRow {
  code: string;
  description: string;
  gradeLevel: string;
  domain: string;
  type: 'essential' | 'supporting' | 'prerequisite' | 'unassigned';
  ngssModel: NgssModel;
  plannedDays?: number | null;
  pacingNote?: string;
}

function normalizeType(val: string | undefined): ParsedStandardImportRow['type'] {
  const v = (val || '').trim().toLowerCase();
  if (v === 'essential' || v === 'supporting' || v === 'prerequisite' || v === 'unassigned') {
    return v;
  }
  return 'unassigned';
}

function normalizeNgss(val: string | undefined): NgssModel {
  const v = (val || '').trim().toLowerCase();
  if (v === 'integrated' || v === 'discipline-specific' || v === 'both' || v === 'none') {
    return v;
  }
  if (v === 'preferred integrated') return 'integrated';
  return 'none';
}

function normalizePlannedDays(val: unknown): number | null | undefined {
  if (val === undefined) return undefined;
  if (val === null) return null;
  if (typeof val === 'string') {
    const trimmed = val.trim().toLowerCase();
    if (!trimmed) return undefined;
    if (trimmed === 'null' || trimmed === 'none') return null;
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed < 0) return undefined;
    return Math.min(Math.round(parsed), 365);
  }
  if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
    return Math.min(Math.round(val), 365);
  }
  return undefined;
}

function parseCsvLines(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(field.trim());
        field = '';
      } else if (ch === '\r' && next === '\n') {
        row.push(field.trim());
        rows.push(row);
        row = [];
        field = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        row.push(field.trim());
        rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    rows.push(row);
  }

  return rows.filter((r) => r.some((cell) => cell.length > 0));
}

export function parseStandardsImport(rawText: string): {
  rows: ParsedStandardImportRow[];
  error: string | null;
} {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { rows: [], error: 'Paste JSON or CSV data, or upload a file.' };
  }

  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      const rows: ParsedStandardImportRow[] = [];
      for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        const code = String(item.code || '').trim();
        const description = String(item.description || '').trim();
        if (!code || !description) continue;
        const plannedDays = normalizePlannedDays(item.plannedDays);
        const pacingNote =
          typeof item.pacingNote === 'string' && item.pacingNote.trim()
            ? item.pacingNote.trim().slice(0, 500)
            : undefined;
        rows.push({
          code: code.slice(0, 40),
          description: description.slice(0, 1500),
          gradeLevel: String(item.gradeLevel || '6-8').trim().slice(0, 16) || '6-8',
          domain: String(item.domain || 'General').trim().slice(0, 120) || 'General',
          type: normalizeType(item.type),
          ngssModel: normalizeNgss(item.ngssModel),
          ...(plannedDays !== undefined ? { plannedDays } : {}),
          ...(pacingNote ? { pacingNote } : {}),
        });
      }
      if (rows.length === 0) {
        return {
          rows: [],
          error: 'No valid standard objects found. Each object needs at least "code" and "description".',
        };
      }
      return { rows, error: null };
    } catch {
      return { rows: [], error: 'Invalid JSON syntax. Please check brackets and quotes.' };
    }
  }

  const csvRows = parseCsvLines(trimmed);
  if (csvRows.length === 0) {
    return { rows: [], error: 'No rows found in CSV input.' };
  }

  const headerRow = csvRows[0].map((h) => h.toLowerCase());
  const hasHeader =
    headerRow.includes('code') && (headerRow.includes('description') || headerRow.includes('desc'));

  const dataRows = hasHeader ? csvRows.slice(1) : csvRows;
  const colIdx = {
    code: hasHeader ? headerRow.indexOf('code') : 0,
    description: hasHeader
      ? headerRow.indexOf('description') !== -1
        ? headerRow.indexOf('description')
        : headerRow.indexOf('desc')
      : 1,
    gradeLevel: hasHeader ? headerRow.indexOf('gradelevel') : 2,
    domain: hasHeader ? headerRow.indexOf('domain') : 3,
    type: hasHeader ? headerRow.indexOf('type') : 4,
    ngssModel: hasHeader ? headerRow.indexOf('ngssmodel') : 5,
    plannedDays: hasHeader
      ? headerRow.indexOf('planneddays') !== -1
        ? headerRow.indexOf('planneddays')
        : headerRow.indexOf('planned_days')
      : 6,
    pacingNote: hasHeader
      ? headerRow.indexOf('pacingnote') !== -1
        ? headerRow.indexOf('pacingnote')
        : headerRow.indexOf('pacing_note')
      : 7,
  };

  const rows: ParsedStandardImportRow[] = [];
  for (const r of dataRows) {
    const code = (r[colIdx.code] || '').trim();
    const description = (r[colIdx.description] || '').trim();
    if (!code || !description) continue;
    const plannedDays =
      colIdx.plannedDays >= 0 ? normalizePlannedDays(r[colIdx.plannedDays]) : undefined;
    const pacingNoteRaw =
      colIdx.pacingNote >= 0 ? (r[colIdx.pacingNote] || '').trim().slice(0, 500) : '';
    rows.push({
      code: code.slice(0, 40),
      description: description.slice(0, 1500),
      gradeLevel:
        (colIdx.gradeLevel >= 0 ? r[colIdx.gradeLevel] : '')?.trim().slice(0, 16) || '6-8',
      domain:
        (colIdx.domain >= 0 ? r[colIdx.domain] : '')?.trim().slice(0, 120) || 'General',
      type: normalizeType(colIdx.type >= 0 ? r[colIdx.type] : undefined),
      ngssModel: normalizeNgss(colIdx.ngssModel >= 0 ? r[colIdx.ngssModel] : undefined),
      ...(plannedDays !== undefined ? { plannedDays } : {}),
      ...(pacingNoteRaw ? { pacingNote: pacingNoteRaw } : {}),
    });
  }

  if (rows.length === 0) {
    return {
      rows: [],
      error:
        'No valid CSV rows found. Expected columns: code,description,gradeLevel,domain,type,ngssModel',
    };
  }

  return { rows, error: null };
}

import type { CSSProperties } from 'react';
import {
  DEFAULT_SCHOOL_CALENDAR_TAGS,
  VALIDATION_LIMITS,
  type CalendarDoc,
  type CourseTeacherDoc,
  type CourseUnitDoc,
  type EntryDoc,
  type LabEquipmentDoc,
  type LabRoomId,
  type LessonLink,
  type NgssFilter,
  type NgssModel,
  type NonStudentDay,
  type QuarterRange,
  type SchoolEventDoc,
  type SchoolYearConfigDoc,
  type SchoolYearQuarters,
  type StandardDoc,
  type TeacherColorKey,
  type TeacherEntryDoc,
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

export const DEFAULT_PE_TEACHER_1 = 'Mr. Johnson';
export const DEFAULT_PE_TEACHER_2 = 'Mr. Sancen';

export interface ResolvedPeTeachers {
  teacher1Name: string;
  teacher2Name: string;
  teacher1Short: string;
  teacher2Short: string;
}

export interface ParsedPeTeacherTopics {
  johnson: string;
  sancen: string;
  other: string;
  hasTeacherEntries: boolean;
}

export function formatPeTeacherShortLabel(name: string, fallback: string): string {
  const clean = name.trim().replace(/\s+/g, ' ');
  if (!clean) return fallback;

  // Preserve colon-safe concise badges (colons act as topic delimiters)
  const safe = clean.replace(/:/g, '').trim();
  if (!safe) return fallback;

  const honorificMatch = safe.match(
    /^(mr\.?|mrs\.?|ms\.?|miss|mx\.?|dr\.?|coach)\s+(.+)$/i
  );
  if (honorificMatch) {
    const title = honorificMatch[1];
    const restParts = honorificMatch[2].trim().split(/\s+/).filter(Boolean);
    const lastWord = restParts[restParts.length - 1] || honorificMatch[2].trim();
    const initial = lastWord.charAt(0).toUpperCase();
    return `${title} ${initial}`.slice(0, 16);
  }

  if (safe.length <= 12) {
    return safe;
  }

  const words = safe.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    const lastInitial = words[words.length - 1].charAt(0).toUpperCase();
    const compact = `${words[0]} ${lastInitial}`;
    return compact.length <= 14 ? compact : compact.slice(0, 14);
  }

  return safe.slice(0, 14);
}

export function resolvePeSharedTeachers(
  cal?: Pick<CalendarDoc, 'teacher1Name' | 'teacher2Name'> | null
): ResolvedPeTeachers {
  const raw1 = (cal?.teacher1Name || '').replace(/:/g, '').trim().replace(/\s+/g, ' ');
  const raw2 = (cal?.teacher2Name || '').replace(/:/g, '').trim().replace(/\s+/g, ' ');

  const teacher1Name = raw1 || DEFAULT_PE_TEACHER_1;
  const teacher2Name = raw2 || DEFAULT_PE_TEACHER_2;

  let teacher1Short = formatPeTeacherShortLabel(teacher1Name, 'Mr. J');
  let teacher2Short = formatPeTeacherShortLabel(teacher2Name, 'Mr. S');

  if (teacher1Short.toLowerCase() === teacher2Short.toLowerCase()) {
    const safe1 = teacher1Name.replace(/:/g, '').trim();
    const safe2 = teacher2Name.replace(/:/g, '').trim();
    if (safe1.toLowerCase() !== safe2.toLowerCase()) {
      teacher1Short = safe1.slice(0, 18);
      teacher2Short = safe2.slice(0, 18);
    } else {
      teacher1Short = `${safe1.slice(0, 14)} (1)`;
      teacher2Short = `${safe2.slice(0, 14)} (2)`;
    }
  }

  return {
    teacher1Name,
    teacher2Name,
    teacher1Short,
    teacher2Short,
  };
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeMarkerKey(marker: string): string {
  return marker.toLowerCase().replace(/\./g, '').replace(/\s+/g, ' ').trim();
}

/**
 * Parses a combined PE topic string such as "Mr. J: Fitness / Mr. S: Basketball"
 * into individual fields for Teacher 1 and Teacher 2 while preserving any untagged text
 * or internal slashes (e.g., "7/8", "Run/Walk").
 */
export function parsePeTeacherTopics(
  rawTopic: string | undefined,
  teachers?: ResolvedPeTeachers
): ParsedPeTeacherTopics {
  const raw = (rawTopic || '').trim();
  if (!raw) {
    return { johnson: '', sancen: '', other: '', hasTeacherEntries: false };
  }

  const resolved = teachers ?? resolvePeSharedTeachers(undefined);
  const slotByKey = new Map<string, 'johnson' | 'sancen'>();
  const markerPatterns = new Map<string, string>();

  const registerMarker = (
    rawLabel: string,
    slot: 'johnson' | 'sancen',
    allowOverride = false
  ) => {
    const clean = rawLabel.replace(/:/g, '').trim().replace(/\s+/g, ' ');
    if (!clean) return;
    const key = normalizeMarkerKey(clean);
    if (!key) return;
    if (slotByKey.has(key) && !allowOverride) return;
    slotByKey.set(key, slot);

    // Allow optional period after honorifics/abbreviations (e.g. "Mr." or "Mr")
    const escaped = escapeRegExp(clean).replace(/\\\./g, '\\.?');
    markerPatterns.set(key, escaped);
  };

  // Register active configured teacher names & short badges first
  const sameFullNames =
    normalizeMarkerKey(resolved.teacher1Name) === normalizeMarkerKey(resolved.teacher2Name);
  registerMarker(resolved.teacher1Name, 'johnson', true);
  registerMarker(resolved.teacher1Short, 'johnson', true);
  registerMarker(resolved.teacher2Name, 'sancen', !sameFullNames);
  registerMarker(resolved.teacher2Short, 'sancen', true);

  // Register legacy defaults without overriding active custom names
  registerMarker('Mr. Johnson', 'johnson', false);
  registerMarker('Mr. J', 'johnson', false);
  registerMarker('Mr. Sancen', 'sancen', false);
  registerMarker('Mr. S', 'sancen', false);

  const sortedPatterns = Array.from(markerPatterns.values()).sort(
    (a, b) => b.length - a.length
  );
  const markerRegex = new RegExp(
    `(?:^|\\s*[/|;\\n]\\s*|\\s+)(${sortedPatterns.join('|')})\\s*:`,
    'gi'
  );

  const matches: Array<{
    teacher: 'johnson' | 'sancen';
    sepStart: number;
    contentStart: number;
  }> = [];

  let m: RegExpExecArray | null;
  while ((m = markerRegex.exec(raw)) !== null) {
    const key = normalizeMarkerKey(m[1]);
    const teacher = slotByKey.get(key) ?? 'johnson';
    matches.push({
      teacher,
      sepStart: m.index,
      contentStart: m.index + m[0].length,
    });
  }

  if (matches.length === 0) {
    return { johnson: '', sancen: '', other: raw, hasTeacherEntries: false };
  }

  const leading = raw.slice(0, matches[0].sepStart).trim();
  let johnson = '';
  let sancen = '';
  const extraOtherParts: string[] = leading ? [leading] : [];

  for (let i = 0; i < matches.length; i++) {
    const cur = matches[i];
    const nextSepStart = i + 1 < matches.length ? matches[i + 1].sepStart : raw.length;
    const segment = raw.slice(cur.contentStart, nextSepStart).trim();
    if (!segment) continue;
    if (cur.teacher === 'johnson') {
      johnson = johnson ? `${johnson} / ${segment}` : segment;
    } else {
      sancen = sancen ? `${sancen} / ${segment}` : segment;
    }
  }

  return {
    johnson,
    sancen,
    other: extraOtherParts.join(' / '),
    hasTeacherEntries: Boolean(johnson || sancen),
  };
}

export function resolvePeTeacherStandardIds(
  entry:
    | Pick<EntryDoc, 'topic' | 'standardIds' | 'johnsonStandardIds' | 'sancenStandardIds'>
    | undefined,
  teachers?: ResolvedPeTeachers
): {
  johnsonIds: string[];
  sancenIds: string[];
  unassignedSharedIds: string[];
  hasTeacherSplit: boolean;
} {
  if (!entry) {
    return {
      johnsonIds: [],
      sancenIds: [],
      unassignedSharedIds: [],
      hasTeacherSplit: false,
    };
  }

  const allIds = Array.from(new Set(entry.standardIds || []));
  const hasExplicitJ = Array.isArray(entry.johnsonStandardIds);
  const hasExplicitS = Array.isArray(entry.sancenStandardIds);

  if (hasExplicitJ || hasExplicitS) {
    const johnsonIds = Array.from(new Set(entry.johnsonStandardIds || []));
    const sancenIds = Array.from(new Set(entry.sancenStandardIds || []));
    const claimed = new Set([...johnsonIds, ...sancenIds]);
    const unassignedSharedIds = allIds.filter((id) => !claimed.has(id));
    return {
      johnsonIds,
      sancenIds,
      unassignedSharedIds,
      hasTeacherSplit: johnsonIds.length > 0 || sancenIds.length > 0,
    };
  }

  const parsed = parsePeTeacherTopics(entry.topic, teachers);
  const hasJ = Boolean(parsed.johnson.trim());
  const hasS = Boolean(parsed.sancen.trim());
  const hasOther = Boolean(parsed.other.trim());

  if (hasJ && !hasS && !hasOther) {
    return {
      johnsonIds: allIds,
      sancenIds: [],
      unassignedSharedIds: [],
      hasTeacherSplit: allIds.length > 0,
    };
  }
  if (hasS && !hasJ && !hasOther) {
    return {
      johnsonIds: [],
      sancenIds: allIds,
      unassignedSharedIds: [],
      hasTeacherSplit: allIds.length > 0,
    };
  }

  return {
    johnsonIds: [],
    sancenIds: [],
    unassignedSharedIds: allIds,
    hasTeacherSplit: false,
  };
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

export function getMondayOfWeek(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  const date = new Date(y, m - 1, d);
  const startOffset = (date.getDay() + 6) % 7; // Mon=0 .. Sun=6
  date.setDate(date.getDate() - startOffset);
  const ry = date.getFullYear();
  const rm = String(date.getMonth() + 1).padStart(2, '0');
  const rd = String(date.getDate()).padStart(2, '0');
  return `${ry}-${rm}-${rd}`;
}

export function shiftWeekDate(dateStr: string, deltaWeeks: number): string {
  const monday = getMondayOfWeek(dateStr);
  const [y, m, d] = monday.split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  const date = new Date(y, m - 1, d + deltaWeeks * 7);
  const ry = date.getFullYear();
  const rm = String(date.getMonth() + 1).padStart(2, '0');
  const rd = String(date.getDate()).padStart(2, '0');
  return `${ry}-${rm}-${rd}`;
}

export function buildWeekCells(
  anchorDateStr: string,
  showWeekends: boolean,
  activeMonthKey?: string
): CalendarCell[] {
  const monday = getMondayOfWeek(anchorDateStr);
  const [y, m, d] = monday.split('-').map(Number);
  if (!y || !m || !d) return [];
  const start = new Date(y, m - 1, d);
  const cells: CalendarCell[] = [];

  for (let i = 0; i < 7; i++) {
    const cellDate = new Date(start);
    cellDate.setDate(start.getDate() + i);
    const dayOfWeek = cellDate.getDay();
    const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
    if (!showWeekends && isWeekend) continue;
    const cy = cellDate.getFullYear();
    const cm = String(cellDate.getMonth() + 1).padStart(2, '0');
    const cd = String(cellDate.getDate()).padStart(2, '0');
    const dateStr = `${cy}-${cm}-${cd}`;
    cells.push({
      dateStr,
      dayNumber: cellDate.getDate(),
      isCurrentMonth: activeMonthKey ? dateStr.slice(0, 7) === activeMonthKey : true,
      isWeekend,
      dayOfWeek,
    });
  }
  return cells;
}

export function getDefaultWeekStartForMonth(
  monthKey: string,
  todayIso: string
): string {
  if (todayIso.slice(0, 7) === monthKey) {
    return getMondayOfWeek(todayIso);
  }
  const [y, m] = monthKey.split('-').map(Number);
  if (!y || !m) return `${monthKey}-01`;
  const grid = buildMonthGrid(y, m - 1, true);
  const firstSchoolWeek =
    grid.find((week) =>
      week.some((c) => c.isCurrentMonth && !c.isWeekend)
    ) || grid[0];
  return firstSchoolWeek?.[0]?.dateStr || `${monthKey}-01`;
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

export function getSchoolYearDateBounds(
  config: Pick<SchoolYearConfigDoc, 'startMonth' | 'endMonth'> | undefined
): {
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
  links?: LessonLink[];
  standardIds: string[];
  johnsonStandardIds?: string[];
  sancenStandardIds?: string[];
  labRoom?: LabRoomId;
  labEquipmentIds?: string[];
  dateLocked?: boolean;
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
    .filter(
      (e) =>
        e.topic.trim() ||
        e.notes.trim() ||
        (e.dayTag || '').trim() ||
        (e.links?.length || 0) > 0 ||
        e.standardIds.length > 0
    )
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

    const mapIdList = (ids?: string[]) =>
      Array.from(
        new Set(
          (ids || [])
            .map((oldId) => standardIdMap.get(oldId))
            .filter((id): id is string => Boolean(id))
        )
      );

    const mappedStandardIds = mapIdList(entry.standardIds);
    const mappedJohnsonIds = Array.isArray(entry.johnsonStandardIds)
      ? mapIdList(entry.johnsonStandardIds)
      : undefined;
    const mappedSancenIds = Array.isArray(entry.sancenStandardIds)
      ? mapIdList(entry.sancenStandardIds)
      : undefined;

    const cleanLinks = sanitizeLessonLinks(entry.links);
    results.push({
      date: targetDate,
      topic: entry.topic || '',
      notes: entry.notes || '',
      dayTag: entry.dayTag || '',
      ...(cleanLinks.length > 0 ? { links: cleanLinks } : {}),
      standardIds: mappedStandardIds,
      ...(mappedJohnsonIds !== undefined ? { johnsonStandardIds: mappedJohnsonIds } : {}),
      ...(mappedSancenIds !== undefined ? { sancenStandardIds: mappedSancenIds } : {}),
      ...(entry.labRoom ? { labRoom: entry.labRoom } : {}),
      ...(Array.isArray(entry.labEquipmentIds) && entry.labEquipmentIds.length > 0
        ? { labEquipmentIds: Array.from(new Set(entry.labEquipmentIds)) }
        : {}),
      ...(entry.dateLocked && hasLockableAssessmentTag(entry.dayTag)
        ? { dateLocked: true }
        : {}),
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

export function getEffectivePlannedDays(
  plannedDays: number | null | undefined,
  actualDays: number
): number | null {
  if (typeof plannedDays === 'number' && Number.isFinite(plannedDays)) {
    return Math.min(Math.max(0, Math.round(plannedDays)), 365);
  }
  return actualDays > 0 ? Math.min(Math.max(0, Math.round(actualDays)), 365) : null;
}

export interface EntrySeriesInfo {
  startDate: string;
  endDate: string;
  dates: string[];
}

function getEntrySeriesSignature(
  entry: Pick<
    EntryDoc,
    | 'topic'
    | 'notes'
    | 'dayTag'
    | 'links'
    | 'standardIds'
    | 'johnsonStandardIds'
    | 'sancenStandardIds'
    | 'labRoom'
    | 'labEquipmentIds'
    | 'dateLocked'
  >
): string {
  const topic = (entry.topic || '').trim();
  const notes = (entry.notes || '').trim();
  const dayTag = (entry.dayTag || '').trim();
  const linksKey = sanitizeLessonLinks(entry.links)
    .map((l) => `${l.label}::${l.url}`)
    .join('|');
  const sortedIds = [...(entry.standardIds || [])].sort().join('|');
  const sortedJIds = [...(entry.johnsonStandardIds || [])].sort().join('|');
  const sortedSIds = [...(entry.sancenStandardIds || [])].sort().join('|');
  const labRoom = entry.labRoom || '';
  const sortedLabIds = [...(entry.labEquipmentIds || [])].sort().join('|');
  const locked = entry.dateLocked && hasLockableAssessmentTag(entry.dayTag) ? '1' : '0';
  return `${topic}\u0000${notes}\u0000${dayTag}\u0000${linksKey}\u0000${sortedIds}\u0000${sortedJIds}\u0000${sortedSIds}\u0000${labRoom}\u0000${sortedLabIds}\u0000${locked}`;
}

function hasEntrySeriesContent(
  entry: Pick<
    EntryDoc,
    | 'topic'
    | 'notes'
    | 'dayTag'
    | 'links'
    | 'standardIds'
    | 'johnsonStandardIds'
    | 'sancenStandardIds'
    | 'labEquipmentIds'
  >
): boolean {
  return Boolean(
    entry.topic?.trim() ||
      entry.notes?.trim() ||
      entry.dayTag?.trim() ||
      (entry.links?.length || 0) > 0 ||
      entry.standardIds.length > 0 ||
      (entry.johnsonStandardIds?.length || 0) > 0 ||
      (entry.sancenStandardIds?.length || 0) > 0 ||
      (entry.labEquipmentIds?.length || 0) > 0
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



export function normalizeStandardCode(code: string): string {
  const trimmed = code.trim();
  if (!trimmed) return '';
  if (/^WL\./i.test(trimmed)) return trimmed;

  // Normalize trailing dotted single-letter substandard (e.g. L.7.4.A -> L.7.4.a)
  let normalized = trimmed.replace(
    /(\d)\.([A-Z])$/,
    (_m, digit: string, ch: string) => `${digit}.${ch.toLowerCase()}`
  );

  // Normalize trailing attached single-letter substandard in dotted/coded standards
  // (e.g. 7.EE.B.4A -> 7.EE.B.4a, L.5.4A -> L.5.4a, MU:Pr4.2.E.5A -> MU:Pr4.2.E.5a)
  if (/[.:-]/.test(normalized)) {
    normalized = normalized.replace(
      /(\d)([A-Z])$/,
      (_m, digit: string, ch: string) => `${digit}${ch.toLowerCase()}`
    );
    normalized = normalized.replace(
      /(\d)\(([A-Z])\)$/,
      (_m, digit: string, ch: string) => `${digit}(${ch.toLowerCase()})`
    );
  }

  return normalized;
}

const STANDARD_GRADE_PRESETS = [
  '6',
  '7',
  '8',
  '6-8',
  '7-8',
  '5',
  '4',
  '3',
  '2',
  '1',
  'K',
  '6-7',
  'K-5',
];

export function formatStandardGradeLabel(grade: string): string {
  const clean = grade.trim();
  if (!clean) return 'Grade 6–8';
  return clean.includes('-') ? `Grades ${clean.replace(/-/g, '–')}` : `Grade ${clean}`;
}

export function getStandardGradeOptions(
  existingGrades: string[],
  currentGrade?: string
): { value: string; label: string }[] {
  const seen = new Set<string>();
  const ordered: string[] = [];

  const add = (g: string | undefined) => {
    const clean = (g || '').trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    ordered.push(clean);
  };

  for (const g of STANDARD_GRADE_PRESETS) add(g);
  for (const g of [...existingGrades].sort()) add(g);
  add(currentGrade);

  return ordered.map((value) => ({
    value,
    label: formatStandardGradeLabel(value),
  }));
}

export function getStandardDomainOptions(
  calendar: Pick<CalendarDoc, 'name' | 'category' | 'isScience'> | undefined,
  existingDomains: string[],
  currentDomain?: string
): string[] {
  const text = `${calendar?.name || ''} ${calendar?.category || ''}`.toLowerCase();
  const isSdc = calendar?.category === 'SDC' || /\bsdc\b/.test(text);
  const curated: string[] = [];

  const isEla = /\bela\b|language arts|english|reading|writing/.test(text);
  const isMath = /\bmath\b|mathematics|algebra|geometry/.test(text);
  const isScience = Boolean(calendar?.isScience) || /\bscience\b/.test(text);
  const isSocialStudies = /social studies|history|civics|geography/.test(text);
  const isPe = /\bpe\b|physical education/.test(text);
  const isArt = /\bart\b|visual art/.test(text);
  const isMusic = /\bband\b|\bmusic\b|\bchoir\b|\borchestra\b/.test(text);
  const isCte = /\bcte\b|career|digital media|technology/.test(text);
  const isSpanish = /spanish|world language|french/.test(text);

  if (isSdc && (isEla || isSocialStudies)) {
    curated.push(
      'ELA · Reading Literature',
      'ELA · Reading Informational Text',
      'ELA · Writing',
      'ELA · Speaking & Listening',
      'ELA · Language',
      'Foundational Reading',
      'Social Studies · Early Civilizations',
      'Social Studies · Ancient Greece',
      'Social Studies · Ancient Rome',
      'Social Studies · Medieval World History',
      'Social Studies · Medieval Europe',
      'Social Studies · The Renaissance',
      'Social Studies · Age of Exploration',
      'Social Studies · U.S. Constitution',
      'Social Studies · Early Republic',
      'Social Studies · Westward Expansion',
      'Social Studies · Civil War & Reconstruction',
      'Social Studies · World History & Geography',
      'Social Studies · U.S. History & Geography',
      'Social Studies · Historical & Social Sciences Analysis'
    );
  } else if (isSdc && (isMath || isScience)) {
    curated.push(
      'Math · Ratios & Proportional Relationships',
      'Math · The Number System',
      'Math · Expressions & Equations',
      'Math · Functions',
      'Math · Geometry',
      'Math · Statistics & Probability',
      'Number & Operations in Base Ten',
      'Number & Operations—Fractions',
      'Science · Physical Science',
      'Science · Life Science',
      'Science · Earth & Space Science',
      'Science · Engineering Design'
    );
  } else {
    if (isEla) {
      curated.push(
        'Reading Literature',
        'Reading Informational Text',
        'Writing',
        'Speaking & Listening',
        'Language',
        'Foundational Reading'
      );
    }
    if (isMath) {
      curated.push(
        'Ratios & Proportional Relationships',
        'The Number System',
        'Expressions & Equations',
        'Functions',
        'Geometry',
        'Statistics & Probability',
        'Number & Operations—Fractions',
        'Number & Operations in Base Ten',
        'Operations & Algebraic Thinking',
        'Measurement & Data'
      );
    }
    if (isScience) {
      curated.push(
        'Physical Science',
        'Life Science',
        'Earth & Space Science',
        'Engineering Design',
        'Earth Systems'
      );
    }
    if (isSocialStudies) {
      curated.push(
        'Early Civilizations',
        'Ancient Greece',
        'Ancient Rome',
        'Geographic Foundations',
        'Medieval World History',
        'Medieval Europe',
        'The Renaissance',
        'Age of Exploration',
        'U.S. Constitution',
        'Early Republic',
        'Westward Expansion',
        'Civil War & Reconstruction',
        'Enlightenment Foundations',
        'World History & Geography',
        'U.S. History & Geography',
        'Historical & Social Sciences Analysis'
      );
    }
    if (isPe) {
      curated.push(
        'Motor Skills & Movement',
        'Movement Concepts',
        'Physical Fitness',
        'Fitness Concepts',
        'Social Interaction'
      );
    }
    if (isArt) {
      curated.push('Creating', 'Presenting', 'Responding', 'Connecting');
    }
    if (isMusic) {
      curated.push('Creating', 'Performing', 'Responding', 'Connecting', 'Music Literacy');
    }
    if (isCte) {
      curated.push(
        'Arts, Media & Entertainment',
        'Foundation Standards',
        'Digital Citizenship',
        'Career Readiness',
        'Technology Foundations'
      );
    }
    if (isSpanish) {
      curated.push(
        'Communication (Interpretive)',
        'Communication (Interpersonal)',
        'Communication (Presentational)',
        'Cultures',
        'Connections',
        'Comparisons',
        'Communities',
        'Structures',
        'Language Foundations'
      );
    }
  }

  const seen = new Set<string>();
  const result: string[] = [];
  const add = (domain: string | undefined) => {
    const clean = (domain || '').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    result.push(clean);
  };

  for (const d of curated) add(d);
  for (const d of [...existingDomains].sort()) add(d);
  add(currentDomain);
  add('General');

  return result;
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

export interface StandardsImportOptions {
  defaultType?: ParsedStandardImportRow['type'];
  defaultGradeLevel?: string;
  defaultDomain?: string;
  defaultNgssModel?: NgssModel;
}

function stripStandardCodePrefix(raw: string): string {
  return raw
    .trim()
    .replace(/^(?:CA\.)?CCSS\.(?:ELA-Literacy|Math\.Content|Math\.Practice)\./i, '')
    .replace(/\*+$/, '')
    .trim();
}

function looksLikeStandardCode(rawToken: string): boolean {
  const cleaned = stripStandardCodePrefix(rawToken).replace(/[*.,;:]+$/, '');
  if (!cleaned || cleaned.length < 2 || cleaned.length > 40) return false;
  if (/\s/.test(cleaned)) return false;
  if (!/\d/.test(cleaned) || !/[A-Za-z]/.test(cleaned)) return false;
  // Standard patterns like L.7.1.a, 7.EE.B.4, MS-ESS3-3, CA.HSS.7.1, WL.CM1.N, VA:Cr1.1.7a
  return /^[A-Za-z0-9]+(?:[.:-][A-Za-z0-9()]+)+$/.test(cleaned);
}

export function inferGradeFromStandardCode(code: string): string | null {
  const clean = stripStandardCodePrefix(code);
  const elaMatch = clean.match(/^(?:RL|RI|RF|W|SL|L|RH|RST|WHST)\.([K0-9-]+)(?:\.|$)/i);
  if (elaMatch) return elaMatch[1].toUpperCase();

  const mathMatch = clean.match(/^([K]|[1-8])\.(?:RP|NS|EE|F|G|SP|NBT|NF|OA|MD)(?:\.|$)/i);
  if (mathMatch) return mathMatch[1].toUpperCase();

  const hssMatch = clean.match(/^(?:CA\.)?HSS\.([678])\./i);
  if (hssMatch) return hssMatch[1];

  const peMatch = clean.match(/^PE\.([678])\./i);
  if (peMatch) return peMatch[1];

  const vapaMatch = clean.match(/^[A-Z]{2}:[A-Za-z0-9.]+\.([678])[a-z]?$/i);
  if (vapaMatch) return vapaMatch[1];

  if (/^MS-(?:PS|LS|ESS|ETS)/i.test(clean)) return '6-8';
  return null;
}

export function inferDomainFromStandardCode(code: string): string | null {
  const clean = stripStandardCodePrefix(code).toUpperCase();
  if (/^RL\./.test(clean)) return 'Reading Literature';
  if (/^RI\./.test(clean)) return 'Reading Informational Text';
  if (/^RF\./.test(clean)) return 'Foundational Reading';
  if (/^(?:W|WHST)\./.test(clean)) return 'Writing';
  if (/^SL\./.test(clean)) return 'Speaking & Listening';
  if (/^L\./.test(clean)) return 'Language';
  if (/^RH\./.test(clean)) return 'Reading History/Social Studies';
  if (/^RST\./.test(clean)) return 'Reading Science & Technical';

  if (/^(?:[K1-8]\.)?RP\./.test(clean) || /^[K1-8]\.RP$/.test(clean)) {
    return 'Ratios & Proportional Relationships';
  }
  if (/^(?:[K1-8]\.)?NS\./.test(clean)) return 'The Number System';
  if (/^(?:[K1-8]\.)?EE\./.test(clean)) return 'Expressions & Equations';
  if (/^(?:[K1-8]\.)?F\./.test(clean)) return 'Functions';
  if (/^(?:[K1-8]\.)?G\./.test(clean)) return 'Geometry';
  if (/^(?:[K1-8]\.)?SP\./.test(clean)) return 'Statistics & Probability';
  if (/^(?:[K1-8]\.)?NBT\./.test(clean)) return 'Number & Operations in Base Ten';
  if (/^(?:[K1-8]\.)?NF\./.test(clean)) return 'Number & Operations—Fractions';
  if (/^(?:[K1-8]\.)?OA\./.test(clean)) return 'Operations & Algebraic Thinking';
  if (/^(?:[K1-8]\.)?MD\./.test(clean)) return 'Measurement & Data';

  if (/^MS-PS/.test(clean)) return 'Physical Science';
  if (/^MS-LS/.test(clean)) return 'Life Science';
  if (/^MS-ESS/.test(clean)) return 'Earth & Space Science';
  if (/^MS-ETS/.test(clean)) return 'Engineering Design';

  return null;
}

function parsePlainTextStandards(
  rawText: string,
  options?: StandardsImportOptions
): ParsedStandardImportRow[] {
  const fallbackType = options?.defaultType || 'unassigned';
  const fallbackGrade = options?.defaultGradeLevel?.trim() || '6-8';
  const fallbackDomain = options?.defaultDomain?.trim() || 'General';
  const fallbackNgss = options?.defaultNgssModel || 'none';

  const lines = rawText.split(/\r?\n/);
  const entries: Array<{ code: string; descParts: string[] }> = [];
  let current: { code: string; descParts: string[] } | null = null;

  const flushCurrent = () => {
    if (!current) return;
    const desc = current.descParts.join(' ').replace(/\s+/g, ' ').trim();
    if (current.code && desc) {
      entries.push({ code: current.code, descParts: [desc] });
    }
    current = null;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushCurrent();
      continue;
    }

    // 1. Standalone standard code line (e.g. "CCSS.ELA-Literacy.W.7.1.a" or "L.7.4.a")
    if (looksLikeStandardCode(line)) {
      flushCurrent();
      current = {
        code: normalizeStandardCode(stripStandardCodePrefix(line)).slice(0, 40),
        descParts: [],
      };
      continue;
    }

    // 2. Single-line "CODE: Description", "CODE - Description", "CODE — Description", or "CODE\tDescription"
    const inlineMatch = line.match(
      /^(\S+)\s*(?:\t|[—–]|:\s+|\s+-\s+|\s{2,})(.+)$/
    );
    if (inlineMatch && looksLikeStandardCode(inlineMatch[1])) {
      flushCurrent();
      const code = normalizeStandardCode(stripStandardCodePrefix(inlineMatch[1])).slice(0, 40);
      const rest = inlineMatch[2].trim();
      current = {
        code,
        descParts: rest ? [rest] : [],
      };
      continue;
    }

    // 3. Description line belonging to the current code
    if (current) {
      current.descParts.push(line);
    }
  }
  flushCurrent();

  return entries.map((item) => {
    const inferredGrade = inferGradeFromStandardCode(item.code) || fallbackGrade;
    const inferredDomain = inferDomainFromStandardCode(item.code) || fallbackDomain;
    const inferredNgss: NgssModel = /^MS-(?:PS|LS|ESS|ETS)/i.test(item.code)
      ? fallbackNgss !== 'none'
        ? fallbackNgss
        : 'integrated'
      : fallbackNgss;

    return {
      code: item.code,
      description: item.descParts[0].slice(0, 1500),
      gradeLevel: inferredGrade.slice(0, 16),
      domain: inferredDomain.slice(0, 120),
      type: fallbackType,
      ngssModel: inferredNgss,
    };
  });
}

export function parseStandardsImport(
  rawText: string,
  options?: StandardsImportOptions
): {
  rows: ParsedStandardImportRow[];
  error: string | null;
  detectedFormat?: 'json' | 'csv' | 'text';
} {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return {
      rows: [],
      error: 'Paste JSON, CSV, or plain-text standards (e.g., CCSS/NGSS code + description), or upload a file.',
    };
  }

  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      const rows: ParsedStandardImportRow[] = [];
      for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        const code = normalizeStandardCode(
          stripStandardCodePrefix(String(item.code || ''))
        );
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
          gradeLevel:
            String(
              item.gradeLevel ||
                inferGradeFromStandardCode(code) ||
                options?.defaultGradeLevel ||
                '6-8'
            )
              .trim()
              .slice(0, 16) || '6-8',
          domain:
            String(
              item.domain ||
                inferDomainFromStandardCode(code) ||
                options?.defaultDomain ||
                'General'
            )
              .trim()
              .slice(0, 120) || 'General',
          type: item.type ? normalizeType(item.type) : options?.defaultType || 'unassigned',
          ngssModel: item.ngssModel
            ? normalizeNgss(item.ngssModel)
            : options?.defaultNgssModel || 'none',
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
      return { rows, error: null, detectedFormat: 'json' };
    } catch {
      return { rows: [], error: 'Invalid JSON syntax. Please check brackets and quotes.' };
    }
  }

  // Detect CSV vs Plain-Text Standard List
  const csvRows = parseCsvLines(trimmed);
  const firstRowLower = (csvRows[0] || []).map((h) => h.toLowerCase());
  const hasCsvHeader =
    firstRowLower.includes('code') &&
    (firstRowLower.includes('description') || firstRowLower.includes('desc'));
  const looksLikeHeaderlessCsv =
    !hasCsvHeader &&
    csvRows.length > 0 &&
    csvRows[0].length >= 3 &&
    looksLikeStandardCode(csvRows[0][0] || '');

  if (hasCsvHeader || looksLikeHeaderlessCsv) {
    const dataRows = hasCsvHeader ? csvRows.slice(1) : csvRows;
    const colIdx = {
      code: hasCsvHeader ? firstRowLower.indexOf('code') : 0,
      description: hasCsvHeader
        ? firstRowLower.indexOf('description') !== -1
          ? firstRowLower.indexOf('description')
          : firstRowLower.indexOf('desc')
        : 1,
      gradeLevel: hasCsvHeader ? firstRowLower.indexOf('gradelevel') : 2,
      domain: hasCsvHeader ? firstRowLower.indexOf('domain') : 3,
      type: hasCsvHeader ? firstRowLower.indexOf('type') : 4,
      ngssModel: hasCsvHeader ? firstRowLower.indexOf('ngssmodel') : 5,
      plannedDays: hasCsvHeader
        ? firstRowLower.indexOf('planneddays') !== -1
          ? firstRowLower.indexOf('planneddays')
          : firstRowLower.indexOf('planned_days')
        : 6,
      pacingNote: hasCsvHeader
        ? firstRowLower.indexOf('pacingnote') !== -1
          ? firstRowLower.indexOf('pacingnote')
          : firstRowLower.indexOf('pacing_note')
        : 7,
    };

    const rows: ParsedStandardImportRow[] = [];
    for (const r of dataRows) {
      const code = normalizeStandardCode(
        stripStandardCodePrefix(r[colIdx.code] || '')
      );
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
          (colIdx.gradeLevel >= 0 ? r[colIdx.gradeLevel] : '')?.trim().slice(0, 16) ||
          inferGradeFromStandardCode(code) ||
          options?.defaultGradeLevel ||
          '6-8',
        domain:
          (colIdx.domain >= 0 ? r[colIdx.domain] : '')?.trim().slice(0, 120) ||
          inferDomainFromStandardCode(code) ||
          options?.defaultDomain ||
          'General',
        type:
          colIdx.type >= 0 && r[colIdx.type]?.trim()
            ? normalizeType(r[colIdx.type])
            : options?.defaultType || 'unassigned',
        ngssModel:
          colIdx.ngssModel >= 0 && r[colIdx.ngssModel]?.trim()
            ? normalizeNgss(r[colIdx.ngssModel])
            : options?.defaultNgssModel || 'none',
        ...(plannedDays !== undefined ? { plannedDays } : {}),
        ...(pacingNoteRaw ? { pacingNote: pacingNoteRaw } : {}),
      });
    }

    if (rows.length > 0) {
      return { rows, error: null, detectedFormat: 'csv' };
    }
  }

  // Fallback to Plain-Text Standards Parser
  const textRows = parsePlainTextStandards(trimmed, options);
  if (textRows.length > 0) {
    return { rows: textRows, error: null, detectedFormat: 'text' };
  }

  return {
    rows: [],
    error:
      'Could not detect standards. Paste JSON, CSV (code,description,...), or plain text with a standard code followed by its description (e.g., CCSS.ELA-Literacy.L.7.1.a on one line and the text below it).',
  };
}

export const LAB_ROOM_LABELS: Record<LabRoomId, string> = {
  '6th-lab': '6th Grade Lab',
  '7-8-lab': '7th/8th Grade Lab',
};

export const LAB_ROOM_SHORT_LABELS: Record<LabRoomId, string> = {
  '6th-lab': '6th Lab',
  '7-8-lab': '7/8 Lab',
};

export function hasLabDayTag(dayTag: string | undefined): boolean {
  if (!dayTag) return false;
  return dayTag
    .split(/\s*[+,]\s*/)
    .some((part) => part.trim().toUpperCase() === 'LAB');
}

export function getLockableAssessmentTags(dayTag: string | undefined): string[] {
  if (!dayTag) return [];
  const tags: string[] = [];
  for (const part of dayTag.split(/\s*[+,]\s*/)) {
    const clean = part.trim();
    if (!clean) continue;
    const upper = clean.toUpperCase();
    if (upper === 'CA' || upper.startsWith('BM') || upper.startsWith('PM')) {
      tags.push(clean);
    }
  }
  return tags;
}

export function hasLockableAssessmentTag(dayTag: string | undefined): boolean {
  return getLockableAssessmentTags(dayTag).length > 0;
}

export function isEntryDateLocked(
  entry: Pick<EntryDoc, 'dateLocked' | 'dayTag'> | undefined | null
): boolean {
  return Boolean(entry?.dateLocked && hasLockableAssessmentTag(entry.dayTag));
}

export function getAllowedLabRoomsForCalendar(
  cal:
    | Pick<CalendarDoc, 'id' | 'courseKey' | 'name' | 'category' | 'isScience' | 'isCombo' | 'comboGrades'>
    | undefined
    | null
): LabRoomId[] {
  if (!cal || !cal.isScience) return [];
  const combo = getEffectiveComboInfo(cal);
  if (combo.isCombo || cal.category === 'SDC') {
    const grades = combo.comboGrades || cal.name;
    const has6 = /\b6(?:th)?\b/i.test(grades);
    const has78 = /\b(?:7|8)(?:th)?\b/i.test(grades);
    if (has6 && has78) return ['6th-lab', '7-8-lab'];
    if (has6) return ['6th-lab'];
    if (has78) return ['7-8-lab'];
    return ['6th-lab', '7-8-lab'];
  }
  if (cal.category === '6th Grade Core' || (/\b6(?:th)?\b/i.test(cal.name) && !/\b(?:7|8)\b/i.test(cal.name))) {
    return ['6th-lab'];
  }
  if (cal.category === '7th Grade Core' || cal.category === '8th Grade Core' || /\b(?:7|8)(?:th)?\b/i.test(cal.name)) {
    return ['7-8-lab'];
  }
  return ['6th-lab', '7-8-lab'];
}

export function getDefaultLabRoomForCalendar(
  cal:
    | Pick<CalendarDoc, 'id' | 'courseKey' | 'name' | 'category' | 'isScience' | 'isCombo' | 'comboGrades'>
    | undefined
    | null
): LabRoomId {
  const allowed = getAllowedLabRoomsForCalendar(cal);
  return allowed[0] || '7-8-lab';
}

export function resolveEntryLabRoom(
  entry: Pick<EntryDoc, 'labRoom'> | undefined | null,
  cal:
    | Pick<CalendarDoc, 'id' | 'courseKey' | 'name' | 'category' | 'isScience' | 'isCombo' | 'comboGrades'>
    | undefined
    | null
): LabRoomId {
  const allowed = getAllowedLabRoomsForCalendar(cal);
  if (entry?.labRoom && (allowed.length === 0 || allowed.includes(entry.labRoom))) {
    return entry.labRoom;
  }
  return getDefaultLabRoomForCalendar(cal);
}

// -----------------------------------------------------------------------------
// Teacher Sub-Calendar Helpers (Multi-Teacher Courses & Teacher Workspace)
// -----------------------------------------------------------------------------

export interface TeacherColorTheme {
  label: string;
  badgeBg: string;
  badgeText: string;
  badgeBorder: string;
  dotBg: string;
  cardBg: string;
  cardBorder: string;
  cardHoverBorder: string;
  tabActive: string;
  headerBg: string;
}

export const TEACHER_COLOR_THEMES: Record<TeacherColorKey, TeacherColorTheme> = {
  sky: {
    label: 'Sky Blue',
    badgeBg: 'bg-sky-100',
    badgeText: 'text-sky-900',
    badgeBorder: 'border-sky-200',
    dotBg: 'bg-sky-500',
    cardBg: 'bg-sky-50/70',
    cardBorder: 'border-sky-200',
    cardHoverBorder: 'hover:border-sky-400',
    tabActive: 'bg-sky-600 text-white border-sky-600',
    headerBg: 'bg-sky-50/90',
  },
  emerald: {
    label: 'Emerald',
    badgeBg: 'bg-emerald-100',
    badgeText: 'text-emerald-900',
    badgeBorder: 'border-emerald-200',
    dotBg: 'bg-emerald-500',
    cardBg: 'bg-emerald-50/70',
    cardBorder: 'border-emerald-200',
    cardHoverBorder: 'hover:border-emerald-400',
    tabActive: 'bg-emerald-600 text-white border-emerald-600',
    headerBg: 'bg-emerald-50/90',
  },
  violet: {
    label: 'Violet',
    badgeBg: 'bg-violet-100',
    badgeText: 'text-violet-900',
    badgeBorder: 'border-violet-200',
    dotBg: 'bg-violet-500',
    cardBg: 'bg-violet-50/70',
    cardBorder: 'border-violet-200',
    cardHoverBorder: 'hover:border-violet-400',
    tabActive: 'bg-violet-600 text-white border-violet-600',
    headerBg: 'bg-violet-50/90',
  },
  amber: {
    label: 'Amber',
    badgeBg: 'bg-amber-100',
    badgeText: 'text-amber-950',
    badgeBorder: 'border-amber-200',
    dotBg: 'bg-amber-500',
    cardBg: 'bg-amber-50/70',
    cardBorder: 'border-amber-200',
    cardHoverBorder: 'hover:border-amber-400',
    tabActive: 'bg-amber-600 text-white border-amber-600',
    headerBg: 'bg-amber-50/90',
  },
  rose: {
    label: 'Rose',
    badgeBg: 'bg-rose-100',
    badgeText: 'text-rose-900',
    badgeBorder: 'border-rose-200',
    dotBg: 'bg-rose-500',
    cardBg: 'bg-rose-50/70',
    cardBorder: 'border-rose-200',
    cardHoverBorder: 'hover:border-rose-400',
    tabActive: 'bg-rose-600 text-white border-rose-600',
    headerBg: 'bg-rose-50/90',
  },
  teal: {
    label: 'Teal',
    badgeBg: 'bg-teal-100',
    badgeText: 'text-teal-900',
    badgeBorder: 'border-teal-200',
    dotBg: 'bg-teal-500',
    cardBg: 'bg-teal-50/70',
    cardBorder: 'border-teal-200',
    cardHoverBorder: 'hover:border-teal-400',
    tabActive: 'bg-teal-600 text-white border-teal-600',
    headerBg: 'bg-teal-50/90',
  },
  indigo: {
    label: 'Indigo',
    badgeBg: 'bg-indigo-100',
    badgeText: 'text-indigo-900',
    badgeBorder: 'border-indigo-200',
    dotBg: 'bg-indigo-500',
    cardBg: 'bg-indigo-50/70',
    cardBorder: 'border-indigo-200',
    cardHoverBorder: 'hover:border-indigo-400',
    tabActive: 'bg-indigo-600 text-white border-indigo-600',
    headerBg: 'bg-indigo-50/90',
  },
  orange: {
    label: 'Orange',
    badgeBg: 'bg-orange-100',
    badgeText: 'text-orange-950',
    badgeBorder: 'border-orange-200',
    dotBg: 'bg-orange-500',
    cardBg: 'bg-orange-50/70',
    cardBorder: 'border-orange-200',
    cardHoverBorder: 'hover:border-orange-400',
    tabActive: 'bg-orange-600 text-white border-orange-600',
    headerBg: 'bg-orange-50/90',
  },
};

export function normalizeTeacherKey(displayName: string): string {
  const cleaned = displayName
    .toLowerCase()
    .replace(/['’.]/g, '')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return cleaned || 'teacher';
}

export function resolveTeacherShortLabel(
  displayName: string,
  customShortLabel?: string
): string {
  const custom = (customShortLabel || '').replace(/:/g, '').trim().slice(0, 16);
  if (custom) return custom;
  return formatPeTeacherShortLabel(displayName, 'Teacher');
}

export function isCourseUsingTeacherSubCalendars(
  cal: Pick<CalendarDoc, 'id' | 'courseKey' | 'name' | 'category' | 'useTeacherSubCalendars'> | undefined | null,
  courseTeachersForCal?: CourseTeacherDoc[]
): boolean {
  if (!cal) return false;
  if (cal.useTeacherSubCalendars === true) return true;
  if (cal.useTeacherSubCalendars === false) return false;
  return Boolean(courseTeachersForCal && courseTeachersForCal.length > 0);
}

export function entryHasAnyContent(
  entry:
    | Pick<
        EntryDoc,
        | 'topic'
        | 'notes'
        | 'dayTag'
        | 'links'
        | 'standardIds'
        | 'johnsonStandardIds'
        | 'sancenStandardIds'
        | 'labEquipmentIds'
      >
    | undefined
    | null
): boolean {
  if (!entry) return false;
  return Boolean(
    entry.topic?.trim() ||
      entry.notes?.trim() ||
      entry.dayTag?.trim() ||
      (entry.links?.length || 0) > 0 ||
      (entry.standardIds?.length || 0) > 0 ||
      (entry.johnsonStandardIds?.length || 0) > 0 ||
      (entry.sancenStandardIds?.length || 0) > 0 ||
      (entry.labEquipmentIds?.length || 0) > 0
  );
}

export function isValidHttpUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed.length < 8 || trimmed.length > 500) return false;
  return /^https?:\/\/\S+/i.test(trimmed);
}

function normalizeHttpUrl(raw: string): string {
  return raw
    .trim()
    .slice(0, 500)
    .replace(/^https?:\/\//i, (match) => match.toLowerCase());
}

export function sanitizeLessonLinks(
  links: LessonLink[] | undefined | null
): LessonLink[] {
  if (!Array.isArray(links)) return [];
  const cleaned: LessonLink[] = [];
  const seenUrls = new Set<string>();
  for (const item of links) {
    if (!item) continue;
    const rawUrl = normalizeHttpUrl(String(item.url || ''));
    if (!isValidHttpUrl(rawUrl)) continue;
    const normUrl = rawUrl.toLowerCase();
    if (seenUrls.has(normUrl)) continue;
    seenUrls.add(normUrl);
    const rawLabel = String(item.label || '').trim().slice(0, 60) || 'Lesson Resource';
    cleaned.push({ label: rawLabel, url: rawUrl });
    if (cleaned.length >= 8) break;
  }
  return cleaned;
}

export function mergeLessonLinks(
  ...groups: (LessonLink[] | undefined | null)[]
): LessonLink[] {
  const merged: LessonLink[] = [];
  const seenUrls = new Set<string>();
  for (const grp of groups) {
    if (!Array.isArray(grp)) continue;
    for (const item of grp) {
      if (!item) continue;
      const cleanUrl = normalizeHttpUrl(String(item.url || ''));
      if (!isValidHttpUrl(cleanUrl)) continue;
      const key = cleanUrl.toLowerCase();
      if (seenUrls.has(key)) continue;
      seenUrls.add(key);
      merged.push({
        label: String(item.label || '').trim().slice(0, 60) || 'Link',
        url: cleanUrl,
      });
      if (merged.length >= 8) return merged;
    }
  }
  return merged;
}

export function teacherEntryToEntryDoc(tEntry: TeacherEntryDoc): EntryDoc {
  return {
    id: tEntry.id,
    calendarId: tEntry.calendarId,
    date: tEntry.date,
    topic: tEntry.topic,
    notes: tEntry.notes,
    dayTag: tEntry.dayTag,
    links: tEntry.links ? [...tEntry.links] : undefined,
    standardIds: [...(tEntry.standardIds || [])],
    labRoom: tEntry.labRoom,
    labEquipmentIds: tEntry.labEquipmentIds ? [...tEntry.labEquipmentIds] : undefined,
    dateLocked: tEntry.dateLocked,
    schoolYear: tEntry.schoolYear,
    updatedBy: tEntry.updatedBy,
    updatedByUid: tEntry.updatedByUid,
    updatedAt: tEntry.updatedAt,
  };
}

export function findContiguousTeacherEntrySeries(
  calendarId: string,
  teacherId: string,
  dateStr: string,
  teacherEntries: TeacherEntryDoc[],
  nonStudentDays: NonStudentDay[] = []
): EntrySeriesInfo {
  const asEntries = teacherEntries
    .filter((e) => e.calendarId === calendarId && e.teacherId === teacherId)
    .map(teacherEntryToEntryDoc);
  return findContiguousEntrySeries(calendarId, dateStr, asEntries, nonStudentDays);
}

export function buildEffectiveEntriesForTeacher(
  calendarId: string,
  teacherId: string,
  sharedEntries: EntryDoc[],
  teacherEntries: TeacherEntryDoc[]
): EntryDoc[] {
  const byDate = new Map<string, EntryDoc>();
  for (const se of sharedEntries) {
    if (se.calendarId === calendarId && entryHasAnyContent(se)) {
      byDate.set(se.date, {
        ...se,
        links: se.links ? [...se.links] : undefined,
        standardIds: [...(se.standardIds || [])],
      });
    }
  }
  for (const te of teacherEntries) {
    if (te.calendarId !== calendarId || te.teacherId !== teacherId) continue;
    const existing = byDate.get(te.date);
    if (!existing) {
      byDate.set(te.date, teacherEntryToEntryDoc(te));
    } else {
      const mergedStdIds = Array.from(
        new Set([...(existing.standardIds || []), ...(te.standardIds || [])])
      );
      const mergedTopics = [te.topic?.trim(), existing.topic?.trim()]
        .filter(Boolean)
        .join(' · ');
      const mergedTags = [existing.dayTag?.trim(), te.dayTag?.trim()]
        .filter(Boolean)
        .join(' + ');
      const mergedLinks = mergeLessonLinks(te.links, existing.links);
      byDate.set(te.date, {
        ...existing,
        topic: mergedTopics || existing.topic || te.topic,
        notes: [te.notes?.trim(), existing.notes?.trim()].filter(Boolean).join('\n'),
        dayTag: mergedTags || undefined,
        links: mergedLinks.length > 0 ? mergedLinks : undefined,
        standardIds: mergedStdIds,
        labRoom: te.labRoom || existing.labRoom,
        labEquipmentIds: Array.from(
          new Set([...(existing.labEquipmentIds || []), ...(te.labEquipmentIds || [])])
        ),
        dateLocked: Boolean(existing.dateLocked || te.dateLocked),
      });
    }
  }
  return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
}

// -----------------------------------------------------------------------------
// Subject-Specific Day Type Tags
// -----------------------------------------------------------------------------

export type SubjectDayTagMode =
  | 'flex'
  | 'activity'
  | 'reteach'
  | 'review'
  | 'cfa'
  | 'pm'
  | 'bm'
  | 'ca'
  | 'lab';

export interface SubjectDayTagOption {
  mode: SubjectDayTagMode;
  label: string;
  title: string;
}

export function getAllowedDayTagOptionsForCalendar(
  cal: Pick<CalendarDoc, 'id' | 'courseKey' | 'name' | 'category' | 'isScience'> | undefined | null
): SubjectDayTagOption[] {
  if (!cal) {
    return [
      { mode: 'pm', label: 'PM', title: 'Progress Monitoring' },
      { mode: 'ca', label: 'CA', title: 'Common Assessment' },
    ];
  }

  const key = getCourseKey(cal).toLowerCase();
  const nameLower = cal.name.toLowerCase();

  const isMath = key.includes('math') || /\bmath\b/i.test(nameLower);
  const isEla =
    key.includes('ela') ||
    key.includes('language-arts') ||
    /\b(ela|english|language arts)\b/i.test(nameLower);
  const isSocialStudies =
    key.includes('social-studies') || /\b(social studies|history)\b/i.test(nameLower);
  const isScience = Boolean(cal.isScience);

  const hasMathOrEla = isMath || isEla;
  const needsCa = isSocialStudies || isScience || !hasMathOrEla;

  const options: SubjectDayTagOption[] = [];

  if (hasMathOrEla) {
    options.push(
      { mode: 'flex', label: 'Flex Day', title: 'Toggle Flex Day' },
      { mode: 'activity', label: 'Activity', title: 'Mark as Activity' },
      { mode: 'reteach', label: 'Reteach', title: 'Mark as Reteach' },
      { mode: 'review', label: 'Review', title: 'Mark as Review' },
      { mode: 'cfa', label: 'CFA', title: 'Common Formative Assessment' },
      { mode: 'pm', label: 'PM', title: 'Progress Monitoring' },
      { mode: 'bm', label: 'BM', title: 'Benchmark Assessment' }
    );
  } else {
    options.push({ mode: 'pm', label: 'PM', title: 'Progress Monitoring' });
  }

  if (needsCa) {
    const caTitle =
      isMath && isScience
        ? 'Common Assessment (Science)'
        : isEla && isSocialStudies
        ? 'Common Assessment (Social Studies)'
        : 'Common Assessment';
    options.push({ mode: 'ca', label: 'CA', title: caTitle });
  }

  if (isScience) {
    options.push({
      mode: 'lab',
      label: 'Lab',
      title: 'Science Lab & Shared Equipment',
    });
  }

  return options;
}

// -----------------------------------------------------------------------------
// Lab Double-Booking Conflict Detector
// -----------------------------------------------------------------------------

export interface LabBookingConflict {
  sourceLabel: string; // e.g. "7th Grade Science (Mr. Smith)" or "6th Grade Science"
  calendarId: string;
  teacherId?: string;
  labRoom: LabRoomId;
  overlappingEquipmentIds: string[];
  overlappingEquipmentNames: string[];
  topic?: string;
}

export function findLabBookingConflicts(params: {
  dateStr: string;
  labRoom: LabRoomId;
  labEquipmentIds: string[];
  currentCalendarId: string;
  currentTeacherId?: string | null; // undefined/null when checking shared entry
  calendars: CalendarDoc[];
  entries: EntryDoc[];
  courseTeachers: CourseTeacherDoc[];
  teacherEntries: TeacherEntryDoc[];
  labEquipment: LabEquipmentDoc[];
}): LabBookingConflict[] {
  const {
    dateStr,
    labRoom,
    labEquipmentIds,
    currentCalendarId,
    currentTeacherId,
    calendars,
    entries,
    courseTeachers,
    teacherEntries,
    labEquipment,
  } = params;

  const calById = new Map(calendars.map((c) => [c.id, c]));
  const teacherById = new Map(courseTeachers.map((t) => [t.id, t]));
  const eqById = new Map(labEquipment.map((e) => [e.id, e]));
  const selectedEqSet = new Set(labEquipmentIds);
  const conflicts: LabBookingConflict[] = [];

  for (const e of entries) {
    if (e.date !== dateStr) continue;
    if (e.calendarId === currentCalendarId && !currentTeacherId) continue;
    const cal = calById.get(e.calendarId);
    if (!cal || !cal.isScience || !hasLabDayTag(e.dayTag)) continue;
    const otherRoom = resolveEntryLabRoom(e, cal);
    if (otherRoom !== labRoom) continue;
    const overlappingIds = (e.labEquipmentIds || []).filter((id) => selectedEqSet.has(id));
    conflicts.push({
      sourceLabel: cal.name,
      calendarId: cal.id,
      labRoom: otherRoom,
      overlappingEquipmentIds: overlappingIds,
      overlappingEquipmentNames: overlappingIds
        .map((id) => eqById.get(id)?.name || '')
        .filter(Boolean),
      topic: e.topic,
    });
  }

  for (const te of teacherEntries) {
    if (te.date !== dateStr) continue;
    if (te.calendarId === currentCalendarId && currentTeacherId === te.teacherId) continue;
    const cal = calById.get(te.calendarId);
    if (!cal || !cal.isScience || !hasLabDayTag(te.dayTag)) continue;
    const teacher = teacherById.get(te.teacherId);
    const otherRoom = resolveEntryLabRoom(te, cal);
    if (otherRoom !== labRoom) continue;
    const overlappingIds = (te.labEquipmentIds || []).filter((id) => selectedEqSet.has(id));
    conflicts.push({
      sourceLabel: teacher ? `${cal.name} (${teacher.displayName})` : cal.name,
      calendarId: cal.id,
      teacherId: te.teacherId,
      labRoom: otherRoom,
      overlappingEquipmentIds: overlappingIds,
      overlappingEquipmentNames: overlappingIds
        .map((id) => eqById.get(id)?.name || '')
        .filter(Boolean),
      topic: te.topic,
    });
  }

  return conflicts;
}

// -----------------------------------------------------------------------------
// Standard Verification Status Helpers (Background Tracking + Verify/Finalize)
// -----------------------------------------------------------------------------

export type StandardVerificationState =
  | 'unscheduled'
  | 'verified'
  | 'changed'
  | 'unverified';

export interface StandardVerificationInfo {
  state: StandardVerificationState;
  actualDays: number;
  verifiedDays: number | null;
  deltaFromVerified: number | null;
  label: string;
}

export function getStandardVerificationInfo(
  std: Pick<StandardDoc, 'verifiedDays'>,
  actualDays: number
): StandardVerificationInfo {
  const verified =
    typeof std.verifiedDays === 'number' && Number.isFinite(std.verifiedDays)
      ? std.verifiedDays
      : null;

  if (actualDays === 0 && verified === null) {
    return {
      state: 'unscheduled',
      actualDays: 0,
      verifiedDays: null,
      deltaFromVerified: null,
      label: 'Not scheduled',
    };
  }

  if (verified !== null && verified === actualDays) {
    return {
      state: 'verified',
      actualDays,
      verifiedDays: verified,
      deltaFromVerified: 0,
      label: `Verified: ${verified}d`,
    };
  }

  if (verified !== null && verified !== actualDays) {
    const diff = actualDays - verified;
    const sign = diff > 0 ? `+${diff}d` : `${diff}d`;
    return {
      state: 'changed',
      actualDays,
      verifiedDays: verified,
      deltaFromVerified: diff,
      label: `${verified}d → ${actualDays}d (${sign})`,
    };
  }

  return {
    state: 'unverified',
    actualDays,
    verifiedDays: null,
    deltaFromVerified: null,
    label: `Pending (${actualDays}d)`,
  };
}

export function getUnitsForDate(
  dateStr: string,
  units: CourseUnitDoc[]
): CourseUnitDoc[] {
  return units.filter((u) => dateStr >= u.startDate && dateStr <= u.endDate);
}

export function getNonStudentCellStyle(ns: NonStudentDay) {
  if (ns.type === 'pd') {
    return {
      cell: 'bg-blue-100/95 hover:bg-blue-200/80',
      stripe: 'bg-blue-900',
      badge: 'bg-blue-900 text-white',
      short: 'PD Day',
    };
  }
  return {
    cell: 'bg-yellow-200/90 hover:bg-yellow-300/80',
    stripe: 'bg-yellow-400',
    badge: 'bg-yellow-400 text-yellow-950 border border-yellow-500',
    short: ns.type === 'holiday' ? 'Holiday' : 'No School',
  };
}

// -----------------------------------------------------------------------------
// School Calendar Helpers
// -----------------------------------------------------------------------------

export function resolveSchoolCalendarTags(
  yearConfig?: Pick<SchoolYearConfigDoc, 'schoolCalendarTags'> | null
): string[] {
  if (yearConfig && Array.isArray(yearConfig.schoolCalendarTags)) {
    return yearConfig.schoolCalendarTags;
  }
  return [...DEFAULT_SCHOOL_CALENDAR_TAGS];
}

export interface SchoolEventTagTheme {
  badgeClasses: string;
  cardClasses: string;
  accentBarClass: string;
  dotClass: string;
}

const SCHOOL_EVENT_TAG_PALETTE: SchoolEventTagTheme[] = [
  {
    badgeClasses: 'bg-indigo-600 text-white border border-indigo-600',
    cardClasses: 'bg-indigo-50/85 border-indigo-200 hover:bg-indigo-100/80',
    accentBarClass: 'bg-indigo-600',
    dotClass: 'bg-indigo-600',
  },
  {
    badgeClasses: 'bg-emerald-600 text-white border border-emerald-600',
    cardClasses: 'bg-emerald-50/85 border-emerald-200 hover:bg-emerald-100/80',
    accentBarClass: 'bg-emerald-600',
    dotClass: 'bg-emerald-600',
  },
  {
    badgeClasses: 'bg-amber-600 text-white border border-amber-600',
    cardClasses: 'bg-amber-50/85 border-amber-200 hover:bg-amber-100/80',
    accentBarClass: 'bg-amber-500',
    dotClass: 'bg-amber-600',
  },
  {
    badgeClasses: 'bg-rose-600 text-white border border-rose-600',
    cardClasses: 'bg-rose-50/85 border-rose-200 hover:bg-rose-100/80',
    accentBarClass: 'bg-rose-600',
    dotClass: 'bg-rose-600',
  },
  {
    badgeClasses: 'bg-sky-600 text-white border border-sky-600',
    cardClasses: 'bg-sky-50/85 border-sky-200 hover:bg-sky-100/80',
    accentBarClass: 'bg-sky-600',
    dotClass: 'bg-sky-600',
  },
  {
    badgeClasses: 'bg-violet-600 text-white border border-violet-600',
    cardClasses: 'bg-violet-50/85 border-violet-200 hover:bg-violet-100/80',
    accentBarClass: 'bg-violet-600',
    dotClass: 'bg-violet-600',
  },
  {
    badgeClasses: 'bg-teal-600 text-white border border-teal-600',
    cardClasses: 'bg-teal-50/85 border-teal-200 hover:bg-teal-100/80',
    accentBarClass: 'bg-teal-600',
    dotClass: 'bg-teal-600',
  },
  {
    badgeClasses: 'bg-cyan-700 text-white border border-cyan-700',
    cardClasses: 'bg-cyan-50/85 border-cyan-200 hover:bg-cyan-100/80',
    accentBarClass: 'bg-cyan-600',
    dotClass: 'bg-cyan-600',
  },
];

const SCHOOL_TAG_THEME_OVERRIDES: Record<string, SchoolEventTagTheme> = {
  'PBIS RALLY': SCHOOL_EVENT_TAG_PALETTE[2],
  'HONOR ROLL ASSEMBLY': SCHOOL_EVENT_TAG_PALETTE[1],
  'SPIRIT DAY': SCHOOL_EVENT_TAG_PALETTE[3],
  'PARENT CONFERENCES': SCHOOL_EVENT_TAG_PALETTE[6],
  'I-READY INFORM': SCHOOL_EVENT_TAG_PALETTE[4],
  'ELA SBAC': SCHOOL_EVENT_TAG_PALETTE[0],
  'MATH SBAC': SCHOOL_EVENT_TAG_PALETTE[5],
  CAST: SCHOOL_EVENT_TAG_PALETTE[7],
  ELPAC: {
    badgeClasses: 'bg-orange-600 text-white border border-orange-600',
    cardClasses: 'bg-orange-50/85 border-orange-200 hover:bg-orange-100/80',
    accentBarClass: 'bg-orange-500',
    dotClass: 'bg-orange-600',
  },
};

const DEFAULT_SCHOOL_EVENT_THEME: SchoolEventTagTheme = {
  badgeClasses: 'bg-slate-700 text-white border border-slate-700',
  cardClasses:
    'bg-slate-200/80 border-slate-400/75 hover:bg-slate-200 hover:border-slate-400',
  accentBarClass: 'bg-slate-600',
  dotClass: 'bg-slate-700',
};

export function getSchoolEventTagTheme(tag: string): SchoolEventTagTheme {
  const upper = tag.trim().toUpperCase();
  if (!upper) return DEFAULT_SCHOOL_EVENT_THEME;
  const direct = SCHOOL_TAG_THEME_OVERRIDES[upper];
  if (direct) return direct;
  let hash = 0;
  for (let i = 0; i < upper.length; i++) {
    hash = (hash * 31 + upper.charCodeAt(i)) >>> 0;
  }
  return SCHOOL_EVENT_TAG_PALETTE[hash % SCHOOL_EVENT_TAG_PALETTE.length];
}

export function getPrimarySchoolEventTheme(tags: string[]): SchoolEventTagTheme {
  if (!tags || tags.length === 0) return DEFAULT_SCHOOL_EVENT_THEME;
  return getSchoolEventTagTheme(tags[0]);
}

export interface SchoolEventColorPreset {
  hex: string;
  label: string;
}

export const SCHOOL_EVENT_COLOR_PRESETS: SchoolEventColorPreset[] = [
  { hex: '#4f46e5', label: 'Indigo' },
  { hex: '#2563eb', label: 'Blue' },
  { hex: '#0284c7', label: 'Sky' },
  { hex: '#0d9488', label: 'Teal' },
  { hex: '#059669', label: 'Emerald' },
  { hex: '#d97706', label: 'Amber' },
  { hex: '#ea580c', label: 'Orange' },
  { hex: '#e11d48', label: 'Rose' },
  { hex: '#7c3aed', label: 'Violet' },
  { hex: '#475569', label: 'Slate' },
];

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export function normalizeSchoolEventHexColor(raw?: string | null): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  return VALIDATION_LIMITS.SCHOOL_EVENT_COLOR_PATTERN.test(trimmed) ? trimmed : null;
}

export function hexToRgb(hex: string): RgbColor | null {
  const norm = normalizeSchoolEventHexColor(hex);
  if (!norm) return null;
  return {
    r: parseInt(norm.slice(1, 3), 16),
    g: parseInt(norm.slice(3, 5), 16),
    b: parseInt(norm.slice(5, 7), 16),
  };
}

export function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((n) => n.toString(16).padStart(2, '0'))
      .join('')
  );
}

export function hslToHex(hue: number, saturation = 78, lightness = 46): string {
  const h = ((hue % 360) + 360) % 360;
  const s = Math.max(0, Math.min(100, saturation)) / 100;
  const l = Math.max(0, Math.min(100, lightness)) / 100;

  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;

  let rPrime = 0;
  let gPrime = 0;
  let bPrime = 0;

  if (h < 60) {
    rPrime = c;
    gPrime = x;
  } else if (h < 120) {
    rPrime = x;
    gPrime = c;
  } else if (h < 180) {
    gPrime = c;
    bPrime = x;
  } else if (h < 240) {
    gPrime = x;
    bPrime = c;
  } else if (h < 300) {
    rPrime = x;
    bPrime = c;
  } else {
    rPrime = c;
    bPrime = x;
  }

  return rgbToHex((rPrime + m) * 255, (gPrime + m) * 255, (bPrime + m) * 255);
}

export function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const rgb = hexToRgb(hex);
  if (!rgb) return { h: 243, s: 78, l: 46 };
  const r = rgb.r / 255;
  const g = rgb.g / 255;
  const b = rgb.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;

  if (d === 0) {
    return { h: 215, s: 0, l: Math.round(l * 100) };
  }

  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) {
    h = (g - b) / d + (g < b ? 6 : 0);
  } else if (max === g) {
    h = (b - r) / d + 2;
  } else {
    h = (r - g) / d + 4;
  }
  return {
    h: Math.round((h * 60) % 360),
    s: Math.round(s * 100),
    l: Math.round(l * 100),
  };
}

function mixRgb(a: RgbColor, b: RgbColor, ratioB: number): RgbColor {
  const ratioA = 1 - ratioB;
  return {
    r: Math.round(a.r * ratioA + b.r * ratioB),
    g: Math.round(a.g * ratioA + b.g * ratioB),
    b: Math.round(a.b * ratioA + b.b * ratioB),
  };
}

function channelToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function getRelativeLuminance(rgb: RgbColor): number {
  return (
    0.2126 * channelToLinear(rgb.r) +
    0.7152 * channelToLinear(rgb.g) +
    0.0722 * channelToLinear(rgb.b)
  );
}

export interface SchoolEventVisuals {
  customHex: string | null;
  isDark: boolean;
  cardClasses: string;
  cardStyle?: CSSProperties;
  titleClass: string;
  metaClass: string;
  iconClass: string;
  notesClass: string;
  linkClass: string;
  dotClass: string;
  dotStyle?: CSSProperties;
  tintHex: string | null;
  tintRgb: RgbColor | null;
}

export function getSchoolEventVisuals(
  ev: Pick<SchoolEventDoc, 'tags' | 'color'>
): SchoolEventVisuals {
  const customHex = normalizeSchoolEventHexColor(ev.color);
  const rgb = customHex ? hexToRgb(customHex) : null;

  if (customHex && rgb) {
    const relLum = getRelativeLuminance(rgb);
    const isDark = relLum <= 0.235;
    const isUltraDark = relLum < 0.05;
    const BLACK: RgbColor = { r: 0, g: 0, b: 0 };
    const WHITE: RgbColor = { r: 255, g: 255, b: 255 };

    const bgHoverRgb = isUltraDark
      ? mixRgb(rgb, WHITE, 0.12)
      : mixRgb(rgb, BLACK, 0.1);
    const borderRgb = isUltraDark
      ? mixRgb(rgb, WHITE, 0.22)
      : mixRgb(rgb, BLACK, 0.18);
    const borderHoverRgb = isUltraDark
      ? mixRgb(rgb, WHITE, 0.32)
      : mixRgb(rgb, BLACK, 0.28);

    const bgHoverHex = rgbToHex(bgHoverRgb.r, bgHoverRgb.g, bgHoverRgb.b);
    const borderHex = rgbToHex(borderRgb.r, borderRgb.g, borderRgb.b);
    const borderHoverHex = rgbToHex(
      borderHoverRgb.r,
      borderHoverRgb.g,
      borderHoverRgb.b
    );

    return {
      customHex,
      isDark,
      cardClasses: 'school-event-custom-card',
      cardStyle: {
        '--ev-bg': customHex,
        '--ev-bg-hover': bgHoverHex,
        '--ev-border': borderHex,
        '--ev-border-hover': borderHoverHex,
      } as CSSProperties,
      titleClass: isDark ? 'text-white' : 'text-slate-900',
      metaClass: isDark ? 'text-white/85' : 'text-slate-600',
      iconClass: isDark ? 'text-white/80' : 'text-slate-400',
      notesClass: isDark ? 'text-white/90' : 'text-slate-700',
      linkClass: isDark ? 'text-white' : 'text-indigo-700',
      dotClass: '',
      dotStyle: { backgroundColor: customHex },
      tintHex: customHex,
      tintRgb: rgb,
    };
  }

  const theme = getPrimarySchoolEventTheme(ev.tags || []);
  return {
    customHex: null,
    isDark: false,
    cardClasses: theme.cardClasses,
    cardStyle: undefined,
    titleClass: 'text-slate-900',
    metaClass: 'text-slate-600',
    iconClass: 'text-slate-400',
    notesClass: 'text-slate-700',
    linkClass: 'text-indigo-700',
    dotClass: theme.dotClass,
    dotStyle: undefined,
    tintHex: null,
    tintRgb: null,
  };
}

export function buildSchoolEventsByDateMap(
  events: SchoolEventDoc[]
): Map<string, SchoolEventDoc[]> {
  const map = new Map<string, SchoolEventDoc[]>();
  for (const ev of events) {
    const uniqueDates = Array.from(new Set(ev.dates || []));
    for (const d of uniqueDates) {
      const list = map.get(d) || [];
      list.push(ev);
      map.set(d, list);
    }
  }
  for (const [dateStr, list] of map.entries()) {
    list.sort((a, b) => a.startDate.localeCompare(b.startDate) || a.title.localeCompare(b.title));
    map.set(dateStr, list);
  }
  return map;
}

export function getPreviousSchoolYear(schoolYear: string): string | null {
  const [startStr, endStr] = schoolYear.split('-');
  const start = Number(startStr);
  const end = Number(endStr);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start <= 2020) {
    return null;
  }
  return `${start - 1}-${end - 1}`;
}

export function getMatchingPriorYearMonthKey(
  activeMonthKey: string,
  activeSchoolYear: string,
  priorYearConfig: Pick<SchoolYearConfigDoc, 'schoolYear' | 'startMonth' | 'endMonth'>
): string {
  const priorMonths = buildSchoolYearMonths(priorYearConfig.startMonth, priorYearConfig.endMonth);
  if (priorMonths.length === 0) return priorYearConfig.startMonth;

  const [, mStr] = activeMonthKey.split('-');
  const activeStartYear = Number(activeSchoolYear.split('-')[0]);
  const currentYearNum = Number(activeMonthKey.split('-')[0]);
  const priorStartYear = Number(priorYearConfig.schoolYear.split('-')[0]);

  if (
    Number.isFinite(activeStartYear) &&
    Number.isFinite(currentYearNum) &&
    Number.isFinite(priorStartYear) &&
    mStr
  ) {
    const yearDelta = priorStartYear - activeStartYear;
    const candidateKey = `${currentYearNum + yearDelta}-${mStr}`;
    const exact = priorMonths.find((m) => m.key === candidateKey);
    if (exact) return exact.key;
  }

  const sameCalendarMonth = priorMonths.find((m) => m.key.slice(5, 7) === mStr);
  return sameCalendarMonth ? sameCalendarMonth.key : priorMonths[0].key;
}

export interface SchoolWeekEventSegment {
  event: SchoolEventDoc;
  lane: number;
  startCol: number;
  endCol: number;
  span: number;
  startDateStr: string;
  endDateStr: string;
  continuesFromPrevWeek: boolean;
  continuesToNextWeek: boolean;
}

function hasAdjacentEventDayAcrossBoundary(
  eventDateSet: Set<string>,
  boundaryDateStr: string,
  direction: -1 | 1,
  showWeekends: boolean,
  nonStudentDateSet?: Set<string>
): boolean {
  for (let step = 1; step <= 6; step++) {
    const candidate = shiftIsoDate(boundaryDateStr, direction * step);
    if (eventDateSet.has(candidate)) {
      return true;
    }
    if ((!showWeekends && isWeekendIso(candidate)) || nonStudentDateSet?.has(candidate)) {
      continue;
    }
    return false;
  }
  return false;
}

/**
 * Assigns school events appearing in a single calendar week row into fixed horizontal lanes
 * and merges consecutive days into continuous horizontal spanning segments so multi-day
 * events stay aligned on the same horizontal row instead of staircasing.
 */
export function buildSchoolWeekLanes(
  weekCells: ReadonlyArray<{ dateStr: string }>,
  events: ReadonlyArray<SchoolEventDoc>,
  showWeekends = false,
  nonStudentDateSet?: Set<string>
): SchoolWeekEventSegment[][] {
  const colCount = weekCells.length;
  if (colCount === 0 || events.length === 0) return [];

  const colByDate = new Map<string, number>();
  for (let i = 0; i < colCount; i++) {
    colByDate.set(weekCells[i].dateStr, i);
  }

  const weekFirstDate = weekCells[0].dateStr;
  const weekLastDate = weekCells[colCount - 1].dateStr;

  interface WeekEventItem {
    event: SchoolEventDoc;
    dateSet: Set<string>;
    cols: number[];
    firstCol: number;
    spanInWeek: number;
    isMultiDay: boolean;
    runs: Array<{ startCol: number; endCol: number }>;
  }

  const weekItems: WeekEventItem[] = [];

  for (const ev of events) {
    const dateSet = new Set(ev.dates || []);
    const colSet = new Set<number>();
    for (const d of dateSet) {
      const col = colByDate.get(d);
      if (col !== undefined) colSet.add(col);
    }
    if (colSet.size === 0) continue;

    const cols = Array.from(colSet).sort((a, b) => a - b);
    const runs: Array<{ startCol: number; endCol: number }> = [];
    let runStart = cols[0];
    let runPrev = cols[0];
    for (let i = 1; i < cols.length; i++) {
      if (cols[i] === runPrev + 1) {
        runPrev = cols[i];
      } else {
        runs.push({ startCol: runStart, endCol: runPrev });
        runStart = cols[i];
        runPrev = cols[i];
      }
    }
    runs.push({ startCol: runStart, endCol: runPrev });

    weekItems.push({
      event: ev,
      dateSet,
      cols,
      firstCol: cols[0],
      spanInWeek: cols.length,
      isMultiDay: dateSet.size > 1 || cols.length > 1,
      runs,
    });
  }

  // Place multi-day events first (left-to-right, widest span first), then single-day events
  weekItems.sort(
    (a, b) =>
      Number(b.isMultiDay) - Number(a.isMultiDay) ||
      a.firstCol - b.firstCol ||
      b.spanInWeek - a.spanInWeek ||
      a.event.startDate.localeCompare(b.event.startDate) ||
      a.event.title.localeCompare(b.event.title)
  );

  const laneOccupiedCols: Array<Set<number>> = [];
  const lanes: SchoolWeekEventSegment[][] = [];

  for (const item of weekItems) {
    let targetLane = -1;
    for (let l = 0; l < laneOccupiedCols.length; l++) {
      const occupied = laneOccupiedCols[l];
      const hasCollision = item.cols.some((c) => occupied.has(c));
      if (!hasCollision) {
        targetLane = l;
        break;
      }
    }

    if (targetLane === -1) {
      targetLane = lanes.length;
      laneOccupiedCols.push(new Set<number>());
      lanes.push([]);
    }

    const occupied = laneOccupiedCols[targetLane];
    for (const c of item.cols) occupied.add(c);

    for (const run of item.runs) {
      lanes[targetLane].push({
        event: item.event,
        lane: targetLane,
        startCol: run.startCol,
        endCol: run.endCol,
        span: run.endCol - run.startCol + 1,
        startDateStr: weekCells[run.startCol].dateStr,
        endDateStr: weekCells[run.endCol].dateStr,
        continuesFromPrevWeek:
          run.startCol === 0 &&
          hasAdjacentEventDayAcrossBoundary(
            item.dateSet,
            weekFirstDate,
            -1,
            showWeekends,
            nonStudentDateSet
          ),
        continuesToNextWeek:
          run.endCol === colCount - 1 &&
          hasAdjacentEventDayAcrossBoundary(
            item.dateSet,
            weekLastDate,
            1,
            showWeekends,
            nonStudentDateSet
          ),
      });
    }
  }

  for (const lane of lanes) {
    lane.sort((a, b) => a.startCol - b.startCol);
  }

  return lanes;
}

export const SCHOOL_EVENT_WEEKDAY_OPTIONS: ReadonlyArray<{ value: number; short: string }> = [
  { value: 1, short: 'Mon' },
  { value: 2, short: 'Tue' },
  { value: 3, short: 'Wed' },
  { value: 4, short: 'Thu' },
  { value: 5, short: 'Fri' },
  { value: 6, short: 'Sat' },
  { value: 0, short: 'Sun' },
];

const WEEKDAY_SHORT_BY_DOW: Record<number, string> = {
  0: 'Sun',
  1: 'Mon',
  2: 'Tue',
  3: 'Wed',
  4: 'Thu',
  5: 'Fri',
  6: 'Sat',
};

const MON_FIRST_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

function getUtcWeekDiffFromMondays(anchorDateStr: string, targetDateStr: string): number {
  const anchorMon = getMondayOfWeek(anchorDateStr);
  const targetMon = getMondayOfWeek(targetDateStr);
  const [ay, am, ad] = anchorMon.split('-').map(Number);
  const [ty, tm, td] = targetMon.split('-').map(Number);
  if (!ay || !am || !ad || !ty || !tm || !td) return 0;
  const diffDays = Math.round(
    (Date.UTC(ty, tm - 1, td) - Date.UTC(ay, am - 1, ad)) / 86_400_000
  );
  return Math.round(diffDays / 7);
}

export function getSchoolYearInstructionalBounds(
  config: Pick<SchoolYearConfigDoc, 'startMonth' | 'endMonth' | 'quarters'> | undefined
): {
  minDate: string;
  maxDate: string;
  schoolStart: string;
  schoolEnd: string;
} {
  const { minDate, maxDate } = getSchoolYearDateBounds(config);
  const isoPattern = /^\d{4}-\d{2}-\d{2}$/;
  const rawStart = config?.quarters?.q1?.start || '';
  const rawEnd = config?.quarters?.q4?.end || '';

  const schoolStart =
    isoPattern.test(rawStart) && rawStart >= minDate && rawStart <= maxDate
      ? rawStart
      : minDate;
  const schoolEnd =
    isoPattern.test(rawEnd) && rawEnd >= schoolStart && rawEnd <= maxDate
      ? rawEnd
      : maxDate;

  return { minDate, maxDate, schoolStart, schoolEnd };
}

export interface GenerateRepeatingSchoolDatesParams {
  startDate: string;
  endDate: string;
  weekdays: number[]; // 0=Sun, 1=Mon, ..., 6=Sat
  intervalWeeks: 1 | 2;
  minDate: string;
  maxDate: string;
  skipDatesSet?: Set<string>;
  phaseAnchorDate?: string;
}

export function generateRepeatingSchoolDates(
  params: GenerateRepeatingSchoolDatesParams
): { dates: string[]; skippedNonStudentDates: string[] } {
  const {
    startDate,
    endDate,
    weekdays,
    intervalWeeks,
    minDate,
    maxDate,
    skipDatesSet,
    phaseAnchorDate,
  } = params;

  if (!startDate || !endDate || weekdays.length === 0) {
    return { dates: [], skippedNonStudentDates: [] };
  }

  const clampedStart = startDate < minDate ? minDate : startDate;
  const clampedEnd = endDate > maxDate ? maxDate : endDate;
  if (clampedEnd < clampedStart) {
    return { dates: [], skippedNonStudentDates: [] };
  }

  const [sy, sm, sd] = clampedStart.split('-').map(Number);
  const [ey, em, ed] = clampedEnd.split('-').map(Number);
  if (!sy || !sm || !sd || !ey || !em || !ed) {
    return { dates: [], skippedNonStudentDates: [] };
  }

  const start = new Date(sy, sm - 1, sd);
  const end = new Date(ey, em - 1, ed);
  const weekdaySet = new Set(weekdays);
  const anchorForPhase = phaseAnchorDate || clampedStart;

  const dates: string[] = [];
  const skippedNonStudentDates: string[] = [];
  const cursor = new Date(start);
  let safety = 0;

  while (cursor <= end && safety < 450) {
    const dow = cursor.getDay();
    if (weekdaySet.has(dow)) {
      const y = cursor.getFullYear();
      const m = String(cursor.getMonth() + 1).padStart(2, '0');
      const d = String(cursor.getDate()).padStart(2, '0');
      const iso = `${y}-${m}-${d}`;

      const weekDiff = intervalWeeks === 2 ? getUtcWeekDiffFromMondays(anchorForPhase, iso) : 0;
      const matchesCadence = intervalWeeks === 1 || ((weekDiff % 2) + 2) % 2 === 0;

      if (matchesCadence) {
        if (skipDatesSet && skipDatesSet.has(iso)) {
          skippedNonStudentDates.push(iso);
        } else {
          dates.push(iso);
        }
      }
    }
    cursor.setDate(cursor.getDate() + 1);
    safety++;
  }

  return { dates, skippedNonStudentDates };
}

export type SchoolEventScheduleKind = 'single' | 'range' | 'repeat' | 'custom';

export interface SchoolEventScheduleInfo {
  kind: SchoolEventScheduleKind;
  weekdays: number[];
  intervalWeeks: 1 | 2;
  summaryLabel: string;
  shortRepeatLabel: string | null;
}

export function formatWeekdayListShort(weekdays: number[]): string {
  const ordered = MON_FIRST_ORDER.filter((d) => weekdays.includes(d));
  if (ordered.length === 0) return '';
  if (
    ordered.length === 5 &&
    ordered[0] === 1 &&
    ordered[1] === 2 &&
    ordered[2] === 3 &&
    ordered[3] === 4 &&
    ordered[4] === 5
  ) {
    return 'Mon–Fri';
  }
  return ordered.map((d) => WEEKDAY_SHORT_BY_DOW[d]).join(', ');
}

export function analyzeSchoolEventSchedule(
  rawDates: ReadonlyArray<string> | undefined,
  nonStudentDateSet?: Set<string>
): SchoolEventScheduleInfo {
  const dates = Array.from(new Set(rawDates || [])).sort();
  if (dates.length === 0) {
    return {
      kind: 'single',
      weekdays: [],
      intervalWeeks: 1,
      summaryLabel: '',
      shortRepeatLabel: null,
    };
  }

  const dowSet = new Set<number>();
  const weekKeySet = new Set<string>();
  for (const iso of dates) {
    const [y, m, d] = iso.split('-').map(Number);
    if (!y || !m || !d) continue;
    dowSet.add(new Date(y, m - 1, d).getDay());
    weekKeySet.add(getMondayOfWeek(iso));
  }
  const weekdays = MON_FIRST_ORDER.filter((d) => dowSet.has(d));

  if (dates.length === 1) {
    return {
      kind: 'single',
      weekdays,
      intervalWeeks: 1,
      summaryLabel: formatShortDate(dates[0]),
      shortRepeatLabel: null,
    };
  }

  const first = dates[0];
  const last = dates[dates.length - 1];
  const hasWeekend = weekdays.some((w) => w === 0 || w === 6);
  const contiguousExpected = getDatesInRange(
    first,
    last,
    hasWeekend,
    first,
    last,
    nonStudentDateSet
  );
  const contiguousDensity =
    contiguousExpected.length > 0 ? dates.length / contiguousExpected.length : 0;

  if (
    (weekKeySet.size === 1 && (contiguousDensity >= 0.7 || weekdays.length >= 3)) ||
    (weekKeySet.size <= 4 && contiguousDensity >= 0.85 && weekdays.length >= 4)
  ) {
    return {
      kind: 'range',
      weekdays,
      intervalWeeks: 1,
      summaryLabel: `${formatShortDate(first)} – ${formatShortDate(last)} (${dates.length}d)`,
      shortRepeatLabel: null,
    };
  }

  if (
    weekKeySet.size >= 2 &&
    weekdays.length <= 5 &&
    (weekdays.length === 1 || dates.length >= weekdays.length * 2)
  ) {
    let allEvenWeeks = true;
    let hasLaterWeek = false;
    for (const d of dates) {
      const diff = getUtcWeekDiffFromMondays(first, d);
      if (diff > 0) hasLaterWeek = true;
      if (diff % 2 !== 0) {
        allEvenWeeks = false;
        break;
      }
    }
    const intervalWeeks: 1 | 2 = allEvenWeeks && hasLaterWeek ? 2 : 1;
    const weekdayText = formatWeekdayListShort(weekdays);
    const shortRepeatLabel =
      intervalWeeks === 2 ? `Every 2 wks (${weekdayText})` : `Every ${weekdayText}`;
    return {
      kind: 'repeat',
      weekdays,
      intervalWeeks,
      shortRepeatLabel,
      summaryLabel: `${shortRepeatLabel} · ${formatShortDate(first)} – ${formatShortDate(last)} (${dates.length} dates)`,
    };
  }

  return {
    kind: 'custom',
    weekdays,
    intervalWeeks: 1,
    shortRepeatLabel: null,
    summaryLabel: `${dates.length} dates · ${formatShortDate(first)} – ${formatShortDate(last)}`,
  };
}

export function buildSuggestedCopyDateForActiveYear(
  priorStartDate: string,
  priorSchoolYear: string,
  activeSchoolYear: string
): string {
  const [, mPart, dPart] = priorStartDate.split('-');
  const activeStartYr = Number(activeSchoolYear.split('-')[0]);
  const priorStartYr = Number(priorSchoolYear.split('-')[0]);
  const evYr = Number(priorStartDate.slice(0, 4));
  const shiftedYr =
    Number.isFinite(activeStartYr) &&
    Number.isFinite(priorStartYr) &&
    Number.isFinite(evYr)
      ? evYr + (activeStartYr - priorStartYr)
      : activeStartYr;
  const isLeapShifted =
    (shiftedYr % 4 === 0 && shiftedYr % 100 !== 0) || shiftedYr % 400 === 0;
  const safeDay =
    mPart === '02' && dPart === '29' && !isLeapShifted ? '28' : dPart;
  return `${shiftedYr}-${mPart}-${safeDay}`;
}




import ExcelJS from 'exceljs';
import type { User } from 'firebase/auth';
import { clearCachedSheetsAccessToken, requestSheetsAccessToken } from '../lib/firebase';
import type {
  CalendarDoc,
  CourseTeacherDoc,
  EntryDoc,
  LabEquipmentDoc,
  NgssFilter,
  NonStudentDay,
  SchoolEventDoc,
  SchoolYearConfigDoc,
  StandardDoc,
  TeacherEntryDoc,
} from '../types/pacing';
import {
  analyzeSchoolEventSchedule,
  buildMonthGrid,
  buildSchoolEventsByDateMap,
  buildSchoolYearMonths,
  entryHasAnyContent,
  formatShortDate,
  getQuarterForDate,
  getSchoolEventVisuals,
  getStandardVerificationInfo,
  hasLabDayTag,
  isCourseUsingTeacherSubCalendars,
  LAB_ROOM_SHORT_LABELS,
  matchesNgssFilter,
  resolveEntryLabRoom,
  teacherEntryToEntryDoc,
  type SchoolMonth,
} from './calendarUtils';
import { parseDayTags } from '../components/DayTagBadge';

interface Rgb {
  r: number;
  g: number;
  b: number;
  argb: string;
}

function getExportTagPriority(singleTag: string): number {
  const normalized = singleTag.trim().toUpperCase();
  if (normalized === 'CA' || normalized.startsWith('BM')) return 1;
  if (normalized.startsWith('PM')) return 2;
  if (normalized === 'CFA') return 3;
  if (normalized === 'ASSESSMENT' || normalized === 'ASSESSMENTS') return 4;
  if (normalized === 'LAB') return 5;
  if (normalized === 'RETEACH') return 6;
  if (normalized === 'REVIEW') return 7;
  if (normalized === 'ACTIVITY') return 8;
  if (normalized === 'FLEX DAY') return 9;
  if (normalized === 'REGULAR DAY') return 10;
  return 11;
}

function getTagExportColor(dayTag?: string, nonStudent?: NonStudentDay): Rgb | null {
  if (nonStudent) {
    if (nonStudent.type === 'pd') return { r: 191, g: 219, b: 254, argb: 'FFBFDBFE' };
    return { r: 254, g: 240, b: 138, argb: 'FFFEF08A' };
  }
  const tags = parseDayTags(dayTag);
  if (tags.length === 0) return null;
  const primary = [...tags].sort(
    (a, b) => getExportTagPriority(a) - getExportTagPriority(b)
  )[0];
  const normalized = primary.trim().toUpperCase();
  if (normalized === 'REGULAR DAY') return { r: 241, g: 245, b: 249, argb: 'FFF1F5F9' };
  if (normalized === 'FLEX DAY') return { r: 204, g: 251, b: 241, argb: 'FFCCFBF1' };
  if (normalized === 'ACTIVITY') return { r: 207, g: 250, b: 254, argb: 'FFCFFAFE' };
  if (normalized === 'LAB') return { r: 255, g: 237, b: 213, argb: 'FFFFEDD5' };
  if (normalized === 'RETEACH') return { r: 254, g: 243, b: 199, argb: 'FFFEF3C7' };
  if (normalized === 'REVIEW') return { r: 220, g: 252, b: 231, argb: 'FFDCFCE7' };
  if (normalized === 'ASSESSMENT' || normalized === 'ASSESSMENTS') {
    return { r: 224, g: 231, b: 255, argb: 'FFE0E7FF' };
  }
  if (normalized === 'CFA') return { r: 243, g: 232, b: 255, argb: 'FFF3E8FF' };
  if (normalized.startsWith('PM')) return { r: 254, g: 202, b: 202, argb: 'FFFECACA' };
  if (normalized.startsWith('BM') || normalized === 'CA') {
    return { r: 219, g: 234, b: 254, argb: 'FFDBEAFE' };
  }
  return { r: 226, g: 232, b: 240, argb: 'FFE2E8F0' };
}

function buildCellText(
  dayNumber: number,
  entry: EntryDoc | undefined,
  teacherDayEntries: Array<{ teacher: CourseTeacherDoc; entry: TeacherEntryDoc }>,
  nonStudent: NonStudentDay | undefined,
  standardMap: Map<string, StandardDoc>,
  calendar: CalendarDoc,
  ngssFilter: NgssFilter,
  labEquipmentMap: Map<string, LabEquipmentDoc>
): string {
  const lines: string[] = [];
  const headerParts: string[] = [String(dayNumber)];
  if (nonStudent) {
    const typeLabel =
      nonStudent.type === 'pd'
        ? 'PD DAY'
        : nonStudent.type === 'holiday'
        ? 'HOLIDAY'
        : 'NO SCHOOL';
    headerParts.push(`[${typeLabel}]`);
  }
  const primaryTags: string[] = [];
  if (entry?.dayTag) primaryTags.push(entry.dayTag);
  for (const item of teacherDayEntries) {
    if (item.entry.dayTag) primaryTags.push(`${item.teacher.shortLabel}: ${item.entry.dayTag}`);
  }
  if (primaryTags.length > 0) {
    headerParts.push(`[${primaryTags.join(' | ')}]`);
  }
  lines.push(headerParts.join('  '));

  if (nonStudent) {
    lines.push(nonStudent.label);
  }
  const resolveCodes = (ids: string[]) =>
    ids
      .map((id) => standardMap.get(id))
      .filter((s): s is StandardDoc =>
        Boolean(s && matchesNgssFilter(s, calendar.isScience, ngssFilter))
      )
      .map((s) => s.code);

  if (entry?.topic) {
    lines.push(teacherDayEntries.length > 0 ? `Shared: ${entry.topic}` : entry.topic);
  }
  const taggedCodes = resolveCodes(entry?.standardIds || []);
  if (taggedCodes.length > 0) {
    lines.push(`Stds: ${taggedCodes.join(', ')}`);
  }

  for (const { teacher, entry: tEntry } of teacherDayEntries) {
    const tCodes = resolveCodes(tEntry.standardIds || []);
    const label = tEntry.topic?.trim()
      ? `${teacher.shortLabel}: ${tEntry.topic.trim()}`
      : teacher.shortLabel;
    lines.push(tCodes.length > 0 ? `${label} (${tCodes.join(', ')})` : label);
    if (calendar.isScience && hasLabDayTag(tEntry.dayTag)) {
      const eqNames = (tEntry.labEquipmentIds || [])
        .map((id) => labEquipmentMap.get(id)?.name)
        .filter((n): n is string => Boolean(n));
      if (eqNames.length > 0) {
        const room = resolveEntryLabRoom(tEntry, calendar);
        lines.push(`${teacher.shortLabel} ${LAB_ROOM_SHORT_LABELS[room]}: ${eqNames.join(', ')}`);
      }
    }
    if (tEntry.links && tEntry.links.length > 0) {
      lines.push(
        `${teacher.shortLabel} Links: ${tEntry.links
          .map((l) => `${l.label}: ${l.url}`)
          .join(' | ')}`
      );
    }
    if (tEntry.notes?.trim()) {
      lines.push(`${teacher.shortLabel} Notes: ${tEntry.notes.trim().slice(0, 140)}`);
    }
  }

  if (entry && calendar.isScience && hasLabDayTag(entry.dayTag)) {
    const eqNames = (entry.labEquipmentIds || [])
      .map((id) => labEquipmentMap.get(id)?.name)
      .filter((n): n is string => Boolean(n));
    if (eqNames.length > 0) {
      const room = resolveEntryLabRoom(entry, calendar);
      lines.push(`${LAB_ROOM_SHORT_LABELS[room]}: ${eqNames.join(', ')}`);
    }
  }

  if (entry?.links && entry.links.length > 0) {
    lines.push(
      `Links: ${entry.links.map((l) => `${l.label}: ${l.url}`).join(' | ')}`
    );
  }

  if (entry?.notes?.trim()) {
    lines.push(
      teacherDayEntries.length > 0
        ? `Shared Notes: ${entry.notes.trim().slice(0, 140)}`
        : entry.notes.trim().slice(0, 140)
    );
  }

  return lines.join('\n');
}

interface ExportContext {
  calendar: CalendarDoc;
  yearConfig: SchoolYearConfigDoc;
  entries: EntryDoc[];
  standards: StandardDoc[];
  labEquipment?: LabEquipmentDoc[];
  courseTeachers?: CourseTeacherDoc[];
  teacherEntries?: TeacherEntryDoc[];
  viewTeacherId?: string | null;
  ngssFilter: NgssFilter;
  showWeekends: boolean;
  scope: 'month' | 'year';
  activeMonthKey: string;
}

function prepareExportMaps(ctx: ExportContext) {
  const calTeachers = [...(ctx.courseTeachers || [])]
    .filter((t) => t.calendarId === ctx.calendar.id)
    .sort((a, b) => a.order - b.order || a.displayName.localeCompare(b.displayName));
  const useSubCalendars = isCourseUsingTeacherSubCalendars(ctx.calendar, calTeachers);
  const isSharedOnlyScope = Boolean(useSubCalendars && ctx.viewTeacherId === '__shared__');
  const activeTeacher =
    useSubCalendars && ctx.viewTeacherId && !isSharedOnlyScope
      ? calTeachers.find((t) => t.id === ctx.viewTeacherId) || null
      : null;

  const entryMap = new Map<string, EntryDoc>();
  for (const e of ctx.entries) {
    if (e.calendarId === ctx.calendar.id) {
      entryMap.set(e.date, e);
    }
  }

  const teacherEntriesByDate = new Map<
    string,
    Array<{ teacher: CourseTeacherDoc; entry: TeacherEntryDoc }>
  >();
  if (useSubCalendars && calTeachers.length > 0 && !isSharedOnlyScope) {
    const tMap = new Map(calTeachers.map((t) => [t.id, t]));
    for (const te of ctx.teacherEntries || []) {
      if (te.calendarId !== ctx.calendar.id) continue;
      if (activeTeacher && te.teacherId !== activeTeacher.id) continue;
      const teacher = tMap.get(te.teacherId);
      if (!teacher || !entryHasAnyContent(te)) continue;
      if (activeTeacher) {
        // When exporting a single teacher sub-calendar, merge cleanly into entryMap unless shared also exists
        const existingShared = entryMap.get(te.date);
        if (!existingShared || !entryHasAnyContent(existingShared)) {
          entryMap.set(te.date, teacherEntryToEntryDoc(te));
          continue;
        }
      }
      const list = teacherEntriesByDate.get(te.date) || [];
      list.push({ teacher, entry: te });
      teacherEntriesByDate.set(te.date, list);
    }
  }

  const exportTitleName = activeTeacher
    ? `${ctx.calendar.name} (${activeTeacher.displayName})`
    : isSharedOnlyScope
    ? `${ctx.calendar.name} (Shared Events Only)`
    : useSubCalendars
    ? `${ctx.calendar.name} (All Teachers)`
    : ctx.calendar.name;

  const standardMap = new Map<string, StandardDoc>();
  const courseStandards: StandardDoc[] = [];
  for (const s of ctx.standards) {
    if (s.calendarId === ctx.calendar.id) {
      standardMap.set(s.id, s);
      if (s.type !== 'unassigned' && matchesNgssFilter(s, ctx.calendar.isScience, ctx.ngssFilter)) {
        courseStandards.push(s);
      }
    }
  }
  const labEquipmentMap = new Map<string, LabEquipmentDoc>();
  for (const item of ctx.labEquipment || []) {
    labEquipmentMap.set(item.id, item);
  }
  const nonStudentMap = new Map<string, NonStudentDay>();
  for (const ns of ctx.yearConfig.nonStudentDays) {
    nonStudentMap.set(ns.date, ns);
  }

  const allMonths = buildSchoolYearMonths(ctx.yearConfig.startMonth, ctx.yearConfig.endMonth);
  const monthsToExport: SchoolMonth[] =
    ctx.scope === 'month'
      ? allMonths.filter((m) => m.key === ctx.activeMonthKey)
      : allMonths;

  const activeTeacherIdSet = new Set(calTeachers.map((t) => t.id));
  const overviewEntries: EntryDoc[] = isSharedOnlyScope
    ? ctx.entries.filter((e) => e.calendarId === ctx.calendar.id)
    : useSubCalendars
    ? [
        ...ctx.entries.filter((e) => e.calendarId === ctx.calendar.id),
        ...(ctx.teacherEntries || [])
          .filter(
            (te) =>
              te.calendarId === ctx.calendar.id &&
              activeTeacherIdSet.has(te.teacherId) &&
              (!activeTeacher || te.teacherId === activeTeacher.id)
          )
          .map(teacherEntryToEntryDoc),
      ]
    : ctx.entries;

  return {
    exportTitleName,
    entryMap,
    teacherEntriesByDate,
    overviewEntries,
    standardMap,
    labEquipmentMap,
    courseStandards,
    nonStudentMap,
    monthsToExport: monthsToExport.length > 0 ? monthsToExport : allMonths.slice(0, 1),
  };
}

function computeOverviewRows(
  courseStandards: StandardDoc[],
  entries: EntryDoc[],
  calendarId: string,
  yearConfig: SchoolYearConfigDoc
) {
  const courseEntries = entries.filter((e) => e.calendarId === calendarId);
  return courseStandards.map((std) => {
    const datesByQ: Record<'Q1' | 'Q2' | 'Q3' | 'Q4', Set<string>> = {
      Q1: new Set(),
      Q2: new Set(),
      Q3: new Set(),
      Q4: new Set(),
    };
    const allDatesSet = new Set<string>();
    for (const e of courseEntries) {
      if (!e.standardIds.includes(std.id)) continue;
      allDatesSet.add(e.date);
      const q = getQuarterForDate(e.date, yearConfig.quarters);
      if (q) datesByQ[q].add(e.date);
    }
    const allDates = Array.from(allDatesSet).sort();
    const q1Dates = Array.from(datesByQ.Q1).sort();
    const q2Dates = Array.from(datesByQ.Q2).sort();
    const q3Dates = Array.from(datesByQ.Q3).sort();
    const q4Dates = Array.from(datesByQ.Q4).sort();
    const fmt = (sorted: string[]) => {
      if (sorted.length === 0) return '—';
      return sorted.length === 1
        ? `1d (${formatShortDate(sorted[0])})`
        : `${sorted.length}d (${formatShortDate(sorted[0])}–${formatShortDate(sorted[sorted.length - 1])})`;
    };

    const verification = getStandardVerificationInfo(std, allDates.length);

    return {
      code: std.code,
      type: std.type,
      gradeLevel: std.gradeLevel,
      domain: std.domain,
      q1: fmt(q1Dates),
      q2: fmt(q2Dates),
      s1Count: q1Dates.length + q2Dates.length,
      q3: fmt(q3Dates),
      q4: fmt(q4Dates),
      s2Count: q3Dates.length + q4Dates.length,
      plannedDays:
        typeof std.plannedDays === 'number' && Number.isFinite(std.plannedDays)
          ? String(std.plannedDays)
          : allDates.length > 0
          ? String(allDates.length)
          : '—',
      totalDays: allDates.length,
      verifiedLabel:
        verification.verifiedDays !== null ? `${verification.verifiedDays}d` : '—',
      verificationStatus: verification.label,
      pacingNote: std.pacingNote?.trim() || '',
      description: std.description,
    };
  });
}

export async function exportCalendarToXlsx(ctx: ExportContext): Promise<void> {
  const {
    exportTitleName,
    entryMap,
    teacherEntriesByDate,
    overviewEntries,
    standardMap,
    labEquipmentMap,
    courseStandards,
    nonStudentMap,
    monthsToExport,
  } = prepareExportMaps(ctx);
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Pacing Calendar Tracker';
  workbook.created = new Date();

  const colCount = ctx.showWeekends ? 7 : 5;
  const dayHeaders = ctx.showWeekends
    ? ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
    : ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];

  for (const month of monthsToExport) {
    const ws = workbook.addWorksheet(month.shortLabel, {
      pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 1 },
    });

    ws.columns = Array.from({ length: colCount }, () => ({ width: 28 }));

    // Title Banner
    ws.mergeCells(1, 1, 1, colCount);
    const titleCell = ws.getCell(1, 1);
    titleCell.value = `${exportTitleName} — ${month.label} (${ctx.yearConfig.label} Pacing Calendar)`;
    titleCell.font = { bold: true, size: 13, color: { argb: 'FF0F172A' } };
    titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEEF2FF' } };
    titleCell.alignment = { vertical: 'middle', horizontal: 'left' };
    ws.getRow(1).height = 28;

    // Day Header Row
    const headerRow = ws.getRow(2);
    headerRow.height = 22;
    dayHeaders.forEach((h, idx) => {
      const cell = headerRow.getCell(idx + 1);
      cell.value = h;
      cell.font = { bold: true, size: 10, color: { argb: 'FF334155' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        bottom: { style: 'medium', color: { argb: 'FF94A3B8' } },
        left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      };
    });

    const weeks = buildMonthGrid(month.year, month.monthIndex, ctx.showWeekends);
    weeks.forEach((week, wIdx) => {
      const excelRow = ws.getRow(3 + wIdx);
      excelRow.height = 96;
      week.forEach((cellInfo, cIdx) => {
        const cell = excelRow.getCell(cIdx + 1);
        const entry = entryMap.get(cellInfo.dateStr);
        const teacherDayItems = teacherEntriesByDate.get(cellInfo.dateStr) || [];
        const nonStudent = nonStudentMap.get(cellInfo.dateStr);
        cell.value = buildCellText(
          cellInfo.dayNumber,
          entry,
          teacherDayItems,
          nonStudent,
          standardMap,
          ctx.calendar,
          ctx.ngssFilter,
          labEquipmentMap
        );
        cell.alignment = { vertical: 'top', horizontal: 'left', wrapText: true };
        cell.font = {
          size: 9.5,
          color: { argb: cellInfo.isCurrentMonth ? 'FF0F172A' : 'FF64748B' },
        };

        const effectiveTag = entry?.dayTag || teacherDayItems.find((i) => i.entry.dayTag)?.entry.dayTag;
        const tagColor = getTagExportColor(effectiveTag, nonStudent);
        const fillArgb = tagColor
          ? tagColor.argb
          : cellInfo.isCurrentMonth
          ? 'FFFFFFFF'
          : 'FFF8FAFC';

        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fillArgb } };
        cell.border = {
          top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
          bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
          left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
          right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        };
      });
    });
  }

  if (ctx.scope === 'year') {
    const overviewWs = workbook.addWorksheet('Year Overview', {
      pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    });
    overviewWs.columns = [
      { width: 16 },
      { width: 13 },
      { width: 8 },
      { width: 24 },
      { width: 18 },
      { width: 18 },
      { width: 10 },
      { width: 18 },
      { width: 18 },
      { width: 10 },
      { width: 10 },
      { width: 10 },
      { width: 18 },
      { width: 30 },
      { width: 46 },
    ];
    overviewWs.mergeCells(1, 1, 1, 15);
    const title = overviewWs.getCell(1, 1);
    title.value = `${exportTitleName} — ${ctx.yearConfig.label} Standards Year Overview`;
    title.font = { bold: true, size: 13, color: { argb: 'FF0F172A' } };
    title.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEEF2FF' } };
    overviewWs.getRow(1).height = 26;

    overviewWs.mergeCells(2, 1, 2, 15);
    const qInfo = overviewWs.getCell(2, 1);
    const { q1, q2, q3, q4 } = ctx.yearConfig.quarters;
    qInfo.value = `Semester 1: Q1 (${q1.start} to ${q1.end}) · Q2 (${q2.start} to ${q2.end})   |   Semester 2: Q3 (${q3.start} to ${q3.end}) · Q4 (${q4.start} to ${q4.end})`;
    qInfo.font = { size: 9.5, color: { argb: 'FF475569' } };
    overviewWs.getRow(2).height = 20;

    const headers = [
      'Code',
      'Type',
      'Grade',
      'Domain',
      'Q1 (S1)',
      'Q2 (S1)',
      'S1 Days',
      'Q3 (S2)',
      'Q4 (S2)',
      'S2 Days',
      'Planned',
      'Scheduled',
      'Verification',
      'Notes',
      'Standard Description',
    ];
    const hRow = overviewWs.getRow(3);
    hRow.height = 22;
    headers.forEach((h, i) => {
      const c = hRow.getCell(i + 1);
      c.value = h;
      c.font = { bold: true, size: 10, color: { argb: 'FFFFFFFF' } };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
      c.alignment = { vertical: 'middle', horizontal: 'left' };
    });

    const rows = computeOverviewRows(
      courseStandards,
      overviewEntries,
      ctx.calendar.id,
      ctx.yearConfig
    );
    rows.forEach((r, idx) => {
      const row = overviewWs.getRow(4 + idx);
      row.values = [
        r.code,
        r.type,
        r.gradeLevel,
        r.domain,
        r.q1,
        r.q2,
        r.s1Count,
        r.q3,
        r.q4,
        r.s2Count,
        r.plannedDays,
        r.totalDays,
        r.verificationStatus,
        r.pacingNote,
        r.description,
      ];
      row.alignment = { vertical: 'top', wrapText: true };
      row.height = 36;
    });
  }

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const suffix = ctx.scope === 'month' ? ctx.activeMonthKey : ctx.yearConfig.schoolYear;
  a.href = url;
  a.download = `${exportTitleName.replace(/[^a-zA-Z0-9_-]+/g, '_')}_${suffix}.xlsx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function toSheetsColor(rgb: Rgb | null, fallback: { red: number; green: number; blue: number }) {
  if (!rgb) return fallback;
  return {
    red: Number((rgb.r / 255).toFixed(3)),
    green: Number((rgb.g / 255).toFixed(3)),
    blue: Number((rgb.b / 255).toFixed(3)),
  };
}

function makeSheetTextCell(
  value: string,
  opts?: {
    bold?: boolean;
    fontSize?: number;
    bg?: { red: number; green: number; blue: number };
    fg?: { red: number; green: number; blue: number };
    horizontalAlignment?: 'LEFT' | 'CENTER';
    verticalAlignment?: 'TOP' | 'MIDDLE';
    bordered?: boolean;
  }
) {
  const borderSide = opts?.bordered
    ? { style: 'SOLID', width: 1, color: { red: 0.796, green: 0.835, blue: 0.882 } }
    : undefined;
  return {
    userEnteredValue: { stringValue: value },
    userEnteredFormat: {
      backgroundColor: opts?.bg || { red: 1, green: 1, blue: 1 },
      wrapStrategy: 'WRAP',
      verticalAlignment: opts?.verticalAlignment || 'TOP',
      horizontalAlignment: opts?.horizontalAlignment || 'LEFT',
      textFormat: {
        bold: Boolean(opts?.bold),
        fontSize: opts?.fontSize || 9,
        foregroundColor: opts?.fg || { red: 0.059, green: 0.09, blue: 0.165 },
      },
      ...(borderSide
        ? {
            borders: {
              top: borderSide,
              bottom: borderSide,
              left: borderSide,
              right: borderSide,
            },
          }
        : {}),
    },
  };
}

export async function exportCalendarToGoogleSheets(
  user: User,
  ctx: ExportContext
): Promise<{ spreadsheetId: string; spreadsheetUrl: string; title: string }> {
  const {
    exportTitleName,
    entryMap,
    teacherEntriesByDate,
    overviewEntries,
    standardMap,
    labEquipmentMap,
    courseStandards,
    nonStudentMap,
    monthsToExport,
  } = prepareExportMaps(ctx);

  const colCount = ctx.showWeekends ? 7 : 5;
  const dayHeaders = ctx.showWeekends
    ? ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
    : ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];

  const sheetsPayload: Record<string, unknown>[] = [];

  monthsToExport.forEach((month, mIdx) => {
    const weeks = buildMonthGrid(month.year, month.monthIndex, ctx.showWeekends);
    const titleRowCells = [
      makeSheetTextCell(
        `${exportTitleName} — ${month.label} (${ctx.yearConfig.label} Pacing Calendar)`,
        {
          bold: true,
          fontSize: 12,
          bg: { red: 0.933, green: 0.949, blue: 1 },
          verticalAlignment: 'MIDDLE',
        }
      ),
      ...Array.from({ length: colCount - 1 }, () =>
        makeSheetTextCell('', { bg: { red: 0.933, green: 0.949, blue: 1 } })
      ),
    ];

    const headerRowCells = dayHeaders.map((day) =>
      makeSheetTextCell(day, {
        bold: true,
        fontSize: 10,
        bg: { red: 0.973, green: 0.98, blue: 0.988 },
        horizontalAlignment: 'CENTER',
        verticalAlignment: 'MIDDLE',
        bordered: true,
      })
    );

    const weekRows = weeks.map((week) => ({
      values: week.map((cellInfo) => {
        const entry = entryMap.get(cellInfo.dateStr);
        const teacherDayItems = teacherEntriesByDate.get(cellInfo.dateStr) || [];
        const nonStudent = nonStudentMap.get(cellInfo.dateStr);
        const text = buildCellText(
          cellInfo.dayNumber,
          entry,
          teacherDayItems,
          nonStudent,
          standardMap,
          ctx.calendar,
          ctx.ngssFilter,
          labEquipmentMap
        );
        const effectiveTag = entry?.dayTag || teacherDayItems.find((i) => i.entry.dayTag)?.entry.dayTag;
        const tagColor = getTagExportColor(effectiveTag, nonStudent);
        const defaultBg = cellInfo.isCurrentMonth
          ? { red: 1, green: 1, blue: 1 }
          : { red: 0.973, green: 0.98, blue: 0.988 };

        return makeSheetTextCell(text, {
          fontSize: 9,
          bg: toSheetsColor(tagColor, defaultBg),
          fg: cellInfo.isCurrentMonth
            ? { red: 0.059, green: 0.09, blue: 0.165 }
            : { red: 0.392, green: 0.455, blue: 0.545 },
          bordered: true,
        });
      }),
    }));

    sheetsPayload.push({
      properties: {
        sheetId: mIdx + 1,
        title: month.shortLabel,
        gridProperties: {
          rowCount: 2 + weeks.length,
          columnCount: colCount,
          frozenRowCount: 2,
        },
      },
      data: [
        {
          startRow: 0,
          startColumn: 0,
          rowData: [{ values: titleRowCells }, { values: headerRowCells }, ...weekRows],
          rowMetadata: [
            { pixelSize: 34 },
            { pixelSize: 28 },
            ...weeks.map(() => ({ pixelSize: 122 })),
          ],
          columnMetadata: Array.from({ length: colCount }, () => ({ pixelSize: 220 })),
        },
      ],
      merges: [
        {
          sheetId: mIdx + 1,
          startRowIndex: 0,
          endRowIndex: 1,
          startColumnIndex: 0,
          endColumnIndex: colCount,
        },
      ],
    });
  });

  if (ctx.scope === 'year') {
    const overviewRows = computeOverviewRows(
      courseStandards,
      overviewEntries,
      ctx.calendar.id,
      ctx.yearConfig
    );
    const { q1, q2, q3, q4 } = ctx.yearConfig.quarters;
    const overviewHeader = [
      'Code',
      'Type',
      'Grade',
      'Domain',
      'Q1 (S1)',
      'Q2 (S1)',
      'S1 Days',
      'Q3 (S2)',
      'Q4 (S2)',
      'S2 Days',
      'Planned',
      'Scheduled',
      'Verification',
      'Notes',
      'Standard Description',
    ];
    const sheetId = monthsToExport.length + 1;

    sheetsPayload.push({
      properties: {
        sheetId,
        title: 'Year Overview',
        gridProperties: {
          rowCount: Math.max(4, 3 + overviewRows.length),
          columnCount: 15,
          frozenRowCount: 3,
        },
      },
      data: [
        {
          startRow: 0,
          startColumn: 0,
          rowData: [
            {
              values: [
                makeSheetTextCell(
                  `${exportTitleName} — ${ctx.yearConfig.label} Standards Year Overview`,
                  {
                    bold: true,
                    fontSize: 12,
                    bg: { red: 0.933, green: 0.949, blue: 1 },
                    verticalAlignment: 'MIDDLE',
                  }
                ),
                ...Array.from({ length: 14 }, () =>
                  makeSheetTextCell('', { bg: { red: 0.933, green: 0.949, blue: 1 } })
                ),
              ],
            },
            {
              values: [
                makeSheetTextCell(
                  `Semester 1: Q1 (${q1.start} to ${q1.end}) · Q2 (${q2.start} to ${q2.end})  |  Semester 2: Q3 (${q3.start} to ${q3.end}) · Q4 (${q4.start} to ${q4.end})`,
                  { fontSize: 9, bg: { red: 0.973, green: 0.98, blue: 0.988 } }
                ),
                ...Array.from({ length: 14 }, () =>
                  makeSheetTextCell('', { bg: { red: 0.973, green: 0.98, blue: 0.988 } })
                ),
              ],
            },
            {
              values: overviewHeader.map((h) =>
                makeSheetTextCell(h, {
                  bold: true,
                  fontSize: 10,
                  bg: { red: 0.118, green: 0.161, blue: 0.231 },
                  fg: { red: 1, green: 1, blue: 1 },
                  verticalAlignment: 'MIDDLE',
                  bordered: true,
                })
              ),
            },
            ...overviewRows.map((r) => ({
              values: [
                makeSheetTextCell(r.code, { bold: true, bordered: true }),
                makeSheetTextCell(r.type, { bordered: true }),
                makeSheetTextCell(r.gradeLevel, { bordered: true }),
                makeSheetTextCell(r.domain, { bordered: true }),
                makeSheetTextCell(r.q1, { bordered: true }),
                makeSheetTextCell(r.q2, { bordered: true }),
                makeSheetTextCell(String(r.s1Count), { bordered: true }),
                makeSheetTextCell(r.q3, { bordered: true }),
                makeSheetTextCell(r.q4, { bordered: true }),
                makeSheetTextCell(String(r.s2Count), { bordered: true }),
                makeSheetTextCell(r.plannedDays, { bordered: true }),
                makeSheetTextCell(String(r.totalDays), { bold: true, bordered: true }),
                makeSheetTextCell(r.verificationStatus, { bold: true, bordered: true }),
                makeSheetTextCell(r.pacingNote, { bordered: true }),
                makeSheetTextCell(r.description, { bordered: true }),
              ],
            })),
          ],
          rowMetadata: [
            { pixelSize: 32 },
            { pixelSize: 24 },
            { pixelSize: 28 },
            ...overviewRows.map(() => ({ pixelSize: 48 })),
          ],
          columnMetadata: [
            { pixelSize: 120 },
            { pixelSize: 95 },
            { pixelSize: 65 },
            { pixelSize: 170 },
            { pixelSize: 145 },
            { pixelSize: 145 },
            { pixelSize: 75 },
            { pixelSize: 145 },
            { pixelSize: 145 },
            { pixelSize: 75 },
            { pixelSize: 80 },
            { pixelSize: 80 },
            { pixelSize: 90 },
            { pixelSize: 220 },
            { pixelSize: 360 },
          ],
        },
      ],
      merges: [
        { sheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: 15 },
        { sheetId, startRowIndex: 1, endRowIndex: 2, startColumnIndex: 0, endColumnIndex: 15 },
      ],
    });
  }

  const spreadsheetTitle =
    ctx.scope === 'month'
      ? `${exportTitleName} — ${monthsToExport[0].label} Pacing Calendar`
      : `${exportTitleName} — ${ctx.yearConfig.label} Pacing Calendar`;

  const createRequest = async (token: string) =>
    fetch('https://sheets.googleapis.com/v4/spreadsheets', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        properties: { title: spreadsheetTitle },
        sheets: sheetsPayload,
      }),
    });

  let accessToken = await requestSheetsAccessToken(user);
  let res = await createRequest(accessToken);

  if (res.status === 401) {
    clearCachedSheetsAccessToken();
    accessToken = await requestSheetsAccessToken(user);
    res = await createRequest(accessToken);
  }

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Google Sheets export failed (${res.status}): ${errText.slice(0, 200)}`);
  }

  const data = (await res.json()) as { spreadsheetId: string; spreadsheetUrl: string };
  return {
    spreadsheetId: data.spreadsheetId,
    spreadsheetUrl: data.spreadsheetUrl,
    title: spreadsheetTitle,
  };
}

// -----------------------------------------------------------------------------
// School Calendar Export (.xlsx & Google Sheets)
// -----------------------------------------------------------------------------

interface SchoolExportContext {
  yearConfig: SchoolYearConfigDoc;
  schoolEvents: SchoolEventDoc[];
  showWeekends: boolean;
  scope: 'month' | 'year';
  activeMonthKey: string;
}

function buildSchoolEventCellText(
  dayNumber: number,
  events: SchoolEventDoc[],
  nonStudent: NonStudentDay | undefined
): string {
  const lines: string[] = [];
  const headerParts: string[] = [String(dayNumber)];
  if (nonStudent) {
    const typeLabel =
      nonStudent.type === 'pd'
        ? 'PD DAY'
        : nonStudent.type === 'holiday'
        ? 'HOLIDAY'
        : 'NO SCHOOL';
    headerParts.push(`[${typeLabel}]`);
  }
  lines.push(headerParts.join('  '));
  if (nonStudent) {
    lines.push(nonStudent.label);
  }
  for (const ev of events) {
    const tagPrefix = ev.tags.length > 0 ? `[${ev.tags.join(', ')}] ` : '';
    const locSuffix = ev.location?.trim() ? ` (${ev.location.trim()})` : '';
    lines.push(`• ${tagPrefix}${ev.title}${locSuffix}`);
    if (ev.links && ev.links.length > 0) {
      lines.push(`  Links: ${ev.links.map((l) => `${l.label}: ${l.url}`).join(' | ')}`);
    }
    if (ev.notes?.trim()) {
      lines.push(`  Notes: ${ev.notes.trim().slice(0, 140)}`);
    }
  }
  return lines.join('\n');
}

export async function exportSchoolCalendarToXlsx(ctx: SchoolExportContext): Promise<void> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'School Calendar';
  workbook.created = new Date();

  const nonStudentMap = new Map<string, NonStudentDay>();
  for (const ns of ctx.yearConfig.nonStudentDays) {
    nonStudentMap.set(ns.date, ns);
  }
  const eventsByDate = buildSchoolEventsByDateMap(ctx.schoolEvents);
  const allMonths = buildSchoolYearMonths(ctx.yearConfig.startMonth, ctx.yearConfig.endMonth);
  const monthsToExport: SchoolMonth[] =
    ctx.scope === 'month'
      ? allMonths.filter((m) => m.key === ctx.activeMonthKey)
      : allMonths;
  const resolvedMonths = monthsToExport.length > 0 ? monthsToExport : allMonths.slice(0, 1);

  const colCount = ctx.showWeekends ? 7 : 5;
  const dayHeaders = ctx.showWeekends
    ? ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
    : ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];

  for (const month of resolvedMonths) {
    const ws = workbook.addWorksheet(month.shortLabel, {
      pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 1 },
    });
    ws.columns = Array.from({ length: colCount }, () => ({ width: 30 }));

    ws.mergeCells(1, 1, 1, colCount);
    const titleCell = ws.getCell(1, 1);
    titleCell.value = `School Calendar — ${month.label} (${ctx.yearConfig.label})`;
    titleCell.font = { bold: true, size: 13, color: { argb: 'FF0F172A' } };
    titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEEF2FF' } };
    titleCell.alignment = { vertical: 'middle', horizontal: 'left' };
    ws.getRow(1).height = 28;

    const headerRow = ws.getRow(2);
    headerRow.height = 22;
    dayHeaders.forEach((h, idx) => {
      const cell = headerRow.getCell(idx + 1);
      cell.value = h;
      cell.font = { bold: true, size: 10, color: { argb: 'FF334155' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        bottom: { style: 'medium', color: { argb: 'FF94A3B8' } },
        left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      };
    });

    const weeks = buildMonthGrid(month.year, month.monthIndex, ctx.showWeekends);
    weeks.forEach((week, wIdx) => {
      const excelRow = ws.getRow(3 + wIdx);
      excelRow.height = 98;
      week.forEach((cellInfo, cIdx) => {
        const cell = excelRow.getCell(cIdx + 1);
        const dayEvents = eventsByDate.get(cellInfo.dateStr) || [];
        const nonStudent = nonStudentMap.get(cellInfo.dateStr);
        cell.value = buildSchoolEventCellText(cellInfo.dayNumber, dayEvents, nonStudent);
        cell.alignment = { vertical: 'top', horizontal: 'left', wrapText: true };
        cell.font = {
          size: 9.5,
          color: { argb: cellInfo.isCurrentMonth ? 'FF0F172A' : 'FF64748B' },
        };
        const nsColor = nonStudent ? getTagExportColor(undefined, nonStudent) : null;
        const firstCustomVisual =
          dayEvents
            .map((ev) => getSchoolEventVisuals(ev))
            .find((v) => v.tintHex !== null) ?? null;
        const customArgb = firstCustomVisual?.tintHex
          ? `FF${firstCustomVisual.tintHex.slice(1).toUpperCase()}`
          : null;
        const fillArgb = nsColor
          ? nsColor.argb
          : customArgb
          ? customArgb
          : dayEvents.length > 0
          ? 'FFEEF2FF'
          : cellInfo.isCurrentMonth
          ? 'FFFFFFFF'
          : 'FFF8FAFC';

        if (!nsColor && firstCustomVisual?.isDark) {
          cell.font = { size: 9.5, color: { argb: 'FFFFFFFF' } };
        }

        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fillArgb } };
        cell.border = {
          top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
          bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
          left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
          right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        };
      });
    });
  }

  // Event List sheet for easy scanning
  const visibleEvents =
    ctx.scope === 'month'
      ? ctx.schoolEvents.filter((ev) =>
          ev.dates.some((d) => d.startsWith(ctx.activeMonthKey))
        )
      : ctx.schoolEvents;

  const listWs = workbook.addWorksheet('Event List', {
    pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });
  listWs.columns = [
    { width: 34 },
    { width: 32 },
    { width: 26 },
    { width: 24 },
    { width: 32 },
    { width: 42 },
  ];
  listWs.mergeCells(1, 1, 1, 6);
  const listTitle = listWs.getCell(1, 1);
  listTitle.value = `School Calendar Events — ${ctx.yearConfig.label}`;
  listTitle.font = { bold: true, size: 13, color: { argb: 'FF0F172A' } };
  listTitle.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEEF2FF' } };
  listWs.getRow(1).height = 26;

  const listHeader = listWs.getRow(2);
  listHeader.height = 22;
  ['Dates', 'Title', 'Tags', 'Location', 'Links', 'Notes'].forEach((h, i) => {
    const c = listHeader.getCell(i + 1);
    c.value = h;
    c.font = { bold: true, size: 10, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
  });

  const nonStudentDateSet = new Set(nonStudentMap.keys());
  visibleEvents
    .slice()
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.title.localeCompare(b.title))
    .forEach((ev, idx) => {
      const r = listWs.getRow(3 + idx);
      const dateSpan =
        ev.dates.length > 1
          ? analyzeSchoolEventSchedule(ev.dates, nonStudentDateSet).summaryLabel
          : formatShortDate(ev.startDate);
      r.values = [
        dateSpan,
        ev.title,
        ev.tags.join(', '),
        ev.location || '',
        (ev.links || []).map((l) => `${l.label}: ${l.url}`).join(' | '),
        ev.notes || '',
      ];
      r.alignment = { vertical: 'top', wrapText: true };
      r.height = 30;
    });

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const suffix = ctx.scope === 'month' ? ctx.activeMonthKey : ctx.yearConfig.schoolYear;
  a.href = url;
  a.download = `School_Calendar_${suffix}.xlsx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export async function exportSchoolCalendarToGoogleSheets(
  user: User,
  ctx: SchoolExportContext
): Promise<{ spreadsheetId: string; spreadsheetUrl: string; title: string }> {
  const nonStudentMap = new Map<string, NonStudentDay>();
  for (const ns of ctx.yearConfig.nonStudentDays) {
    nonStudentMap.set(ns.date, ns);
  }
  const eventsByDate = buildSchoolEventsByDateMap(ctx.schoolEvents);
  const allMonths = buildSchoolYearMonths(ctx.yearConfig.startMonth, ctx.yearConfig.endMonth);
  const monthsToExport: SchoolMonth[] =
    ctx.scope === 'month'
      ? allMonths.filter((m) => m.key === ctx.activeMonthKey)
      : allMonths;
  const resolvedMonths = monthsToExport.length > 0 ? monthsToExport : allMonths.slice(0, 1);

  const colCount = ctx.showWeekends ? 7 : 5;
  const dayHeaders = ctx.showWeekends
    ? ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
    : ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];

  const sheetsPayload: Record<string, unknown>[] = [];

  resolvedMonths.forEach((month, mIdx) => {
    const weeks = buildMonthGrid(month.year, month.monthIndex, ctx.showWeekends);
    const titleRowCells = [
      makeSheetTextCell(`School Calendar — ${month.label} (${ctx.yearConfig.label})`, {
        bold: true,
        fontSize: 12,
        bg: { red: 0.933, green: 0.949, blue: 1 },
        verticalAlignment: 'MIDDLE',
      }),
      ...Array.from({ length: colCount - 1 }, () =>
        makeSheetTextCell('', { bg: { red: 0.933, green: 0.949, blue: 1 } })
      ),
    ];
    const headerRowCells = dayHeaders.map((day) =>
      makeSheetTextCell(day, {
        bold: true,
        fontSize: 10,
        bg: { red: 0.973, green: 0.98, blue: 0.988 },
        horizontalAlignment: 'CENTER',
        verticalAlignment: 'MIDDLE',
        bordered: true,
      })
    );
    const weekRows = weeks.map((week) => ({
      values: week.map((cellInfo) => {
        const dayEvents = eventsByDate.get(cellInfo.dateStr) || [];
        const nonStudent = nonStudentMap.get(cellInfo.dateStr);
        const text = buildSchoolEventCellText(cellInfo.dayNumber, dayEvents, nonStudent);
        const nsColor = nonStudent ? getTagExportColor(undefined, nonStudent) : null;
        const firstCustomVisual =
          dayEvents
            .map((ev) => getSchoolEventVisuals(ev))
            .find((v) => v.tintRgb !== null) ?? null;
        const firstCustomRgb = firstCustomVisual?.tintRgb ?? null;
        const defaultBg = firstCustomRgb
          ? {
              red: Number((firstCustomRgb.r / 255).toFixed(3)),
              green: Number((firstCustomRgb.g / 255).toFixed(3)),
              blue: Number((firstCustomRgb.b / 255).toFixed(3)),
            }
          : dayEvents.length > 0
          ? { red: 0.933, green: 0.949, blue: 1 }
          : cellInfo.isCurrentMonth
          ? { red: 1, green: 1, blue: 1 }
          : { red: 0.973, green: 0.98, blue: 0.988 };

        return makeSheetTextCell(text, {
          fontSize: 9,
          bg: toSheetsColor(nsColor, defaultBg),
          fg:
            !nsColor && firstCustomVisual?.isDark
              ? { red: 1, green: 1, blue: 1 }
              : cellInfo.isCurrentMonth
              ? { red: 0.059, green: 0.09, blue: 0.165 }
              : { red: 0.392, green: 0.455, blue: 0.545 },
          bordered: true,
        });
      }),
    }));

    sheetsPayload.push({
      properties: {
        sheetId: mIdx + 1,
        title: month.shortLabel,
        gridProperties: {
          rowCount: 2 + weeks.length,
          columnCount: colCount,
          frozenRowCount: 2,
        },
      },
      data: [
        {
          startRow: 0,
          startColumn: 0,
          rowData: [{ values: titleRowCells }, { values: headerRowCells }, ...weekRows],
          rowMetadata: [
            { pixelSize: 34 },
            { pixelSize: 28 },
            ...weeks.map(() => ({ pixelSize: 122 })),
          ],
          columnMetadata: Array.from({ length: colCount }, () => ({ pixelSize: 220 })),
        },
      ],
      merges: [
        {
          sheetId: mIdx + 1,
          startRowIndex: 0,
          endRowIndex: 1,
          startColumnIndex: 0,
          endColumnIndex: colCount,
        },
      ],
    });
  });

  const spreadsheetTitle =
    ctx.scope === 'month'
      ? `School Calendar — ${resolvedMonths[0].label}`
      : `School Calendar — ${ctx.yearConfig.label}`;

  const createRequest = async (token: string) =>
    fetch('https://sheets.googleapis.com/v4/spreadsheets', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        properties: { title: spreadsheetTitle },
        sheets: sheetsPayload,
      }),
    });

  let accessToken = await requestSheetsAccessToken(user);
  let res = await createRequest(accessToken);
  if (res.status === 401) {
    clearCachedSheetsAccessToken();
    accessToken = await requestSheetsAccessToken(user);
    res = await createRequest(accessToken);
  }
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Google Sheets export failed (${res.status}): ${errText.slice(0, 200)}`);
  }
  const data = (await res.json()) as { spreadsheetId: string; spreadsheetUrl: string };
  return {
    spreadsheetId: data.spreadsheetId,
    spreadsheetUrl: data.spreadsheetUrl,
    title: spreadsheetTitle,
  };
}


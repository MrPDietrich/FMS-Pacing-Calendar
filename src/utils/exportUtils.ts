import ExcelJS from 'exceljs';
import type { User } from 'firebase/auth';
import { clearCachedSheetsAccessToken, requestSheetsAccessToken } from '../lib/firebase';
import type {
  CalendarDoc,
  EntryDoc,
  NgssFilter,
  NonStudentDay,
  SchoolYearConfigDoc,
  StandardDoc,
} from '../types/pacing';
import {
  buildMonthGrid,
  buildSchoolYearMonths,
  computeStandardPacingVariance,
  formatShortDate,
  getQuarterForDate,
  isPeSharedTeachersCourse,
  matchesNgssFilter,
  parsePeTeacherTopics,
  resolvePeSharedTeachers,
  resolvePeTeacherStandardIds,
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
  if (normalized === 'RETEACH') return 4;
  if (normalized === 'REVIEW') return 5;
  if (normalized === 'ACTIVITY') return 6;
  if (normalized === 'FLEX DAY') return 7;
  if (normalized === 'REGULAR DAY') return 8;
  return 9;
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
  if (normalized === 'RETEACH') return { r: 254, g: 243, b: 199, argb: 'FFFEF3C7' };
  if (normalized === 'REVIEW') return { r: 220, g: 252, b: 231, argb: 'FFDCFCE7' };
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
  nonStudent: NonStudentDay | undefined,
  standardMap: Map<string, StandardDoc>,
  calendar: CalendarDoc,
  ngssFilter: NgssFilter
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
  if (entry?.dayTag) {
    headerParts.push(`[${entry.dayTag}]`);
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

  const isPeShared = isPeSharedTeachersCourse(calendar);
  const peTeachers = isPeShared ? resolvePeSharedTeachers(calendar) : undefined;
  const peParsed =
    entry?.topic && isPeShared ? parsePeTeacherTopics(entry.topic, peTeachers) : null;
  const peStdSplit =
    entry && isPeShared ? resolvePeTeacherStandardIds(entry, peTeachers) : null;

  const jCodes = peStdSplit ? resolveCodes(peStdSplit.johnsonIds) : [];
  const sCodes = peStdSplit ? resolveCodes(peStdSplit.sancenIds) : [];
  const unassignedCodes = peStdSplit ? resolveCodes(peStdSplit.unassignedSharedIds) : [];

  if (
    isPeShared &&
    peTeachers &&
    (peParsed?.hasTeacherEntries || jCodes.length > 0 || sCodes.length > 0)
  ) {
    if (peParsed?.other) lines.push(peParsed.other);
    if (peParsed?.johnson || jCodes.length > 0) {
      const label = peParsed?.johnson
        ? `${peTeachers.teacher1Short}: ${peParsed.johnson}`
        : peTeachers.teacher1Short;
      lines.push(jCodes.length > 0 ? `${label} (${jCodes.join(', ')})` : label);
    }
    if (peParsed?.sancen || sCodes.length > 0) {
      const label = peParsed?.sancen
        ? `${peTeachers.teacher2Short}: ${peParsed.sancen}`
        : peTeachers.teacher2Short;
      lines.push(sCodes.length > 0 ? `${label} (${sCodes.join(', ')})` : label);
    }
    if (unassignedCodes.length > 0) {
      lines.push(`Stds: ${unassignedCodes.join(', ')}`);
    }
  } else {
    if (entry?.topic) {
      lines.push(entry.topic);
    }
    const taggedCodes = resolveCodes(entry?.standardIds || []);
    if (taggedCodes.length > 0) {
      lines.push(`Stds: ${taggedCodes.join(', ')}`);
    }
  }

  if (entry?.notes) {
    lines.push(entry.notes.slice(0, 140));
  }

  return lines.join('\n');
}

interface ExportContext {
  calendar: CalendarDoc;
  yearConfig: SchoolYearConfigDoc;
  entries: EntryDoc[];
  standards: StandardDoc[];
  ngssFilter: NgssFilter;
  showWeekends: boolean;
  scope: 'month' | 'year';
  activeMonthKey: string;
}

function prepareExportMaps(ctx: ExportContext) {
  const entryMap = new Map<string, EntryDoc>();
  for (const e of ctx.entries) {
    if (e.calendarId === ctx.calendar.id) {
      entryMap.set(e.date, e);
    }
  }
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
  const nonStudentMap = new Map<string, NonStudentDay>();
  for (const ns of ctx.yearConfig.nonStudentDays) {
    nonStudentMap.set(ns.date, ns);
  }

  const allMonths = buildSchoolYearMonths(ctx.yearConfig.startMonth, ctx.yearConfig.endMonth);
  const monthsToExport: SchoolMonth[] =
    ctx.scope === 'month'
      ? allMonths.filter((m) => m.key === ctx.activeMonthKey)
      : allMonths;

  return {
    entryMap,
    standardMap,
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
    const datesByQ: Record<'Q1' | 'Q2' | 'Q3' | 'Q4', string[]> = {
      Q1: [],
      Q2: [],
      Q3: [],
      Q4: [],
    };
    const allDates: string[] = [];
    for (const e of courseEntries) {
      if (!e.standardIds.includes(std.id)) continue;
      allDates.push(e.date);
      const q = getQuarterForDate(e.date, yearConfig.quarters);
      if (q) datesByQ[q].push(e.date);
    }
    allDates.sort();
    const fmt = (list: string[]) => {
      if (list.length === 0) return '—';
      const sorted = [...list].sort();
      return sorted.length === 1
        ? `1d (${formatShortDate(sorted[0])})`
        : `${sorted.length}d (${formatShortDate(sorted[0])}–${formatShortDate(sorted[sorted.length - 1])})`;
    };

    const variance = computeStandardPacingVariance(std.plannedDays, allDates.length);

    return {
      code: std.code,
      type: std.type,
      gradeLevel: std.gradeLevel,
      domain: std.domain,
      q1: fmt(datesByQ.Q1),
      q2: fmt(datesByQ.Q2),
      s1Count: datesByQ.Q1.length + datesByQ.Q2.length,
      q3: fmt(datesByQ.Q3),
      q4: fmt(datesByQ.Q4),
      s2Count: datesByQ.Q3.length + datesByQ.Q4.length,
      plannedDays: variance.planned !== null ? String(variance.planned) : '—',
      totalDays: allDates.length,
      varianceLabel: variance.shortLabel,
      pacingNote: std.pacingNote?.trim() || '',
      description: std.description,
    };
  });
}

export async function exportCalendarToXlsx(ctx: ExportContext): Promise<void> {
  const { entryMap, standardMap, courseStandards, nonStudentMap, monthsToExport } =
    prepareExportMaps(ctx);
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
    titleCell.value = `${ctx.calendar.name} — ${month.label} (${ctx.yearConfig.label} Pacing Calendar)`;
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
        const nonStudent = nonStudentMap.get(cellInfo.dateStr);
        cell.value = buildCellText(
          cellInfo.dayNumber,
          entry,
          nonStudent,
          standardMap,
          ctx.calendar,
          ctx.ngssFilter
        );
        cell.alignment = { vertical: 'top', horizontal: 'left', wrapText: true };
        cell.font = {
          size: 9.5,
          color: { argb: cellInfo.isCurrentMonth ? 'FF0F172A' : 'FF64748B' },
        };

        const tagColor = getTagExportColor(entry?.dayTag, nonStudent);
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
      { width: 12 },
      { width: 30 },
      { width: 46 },
    ];
    overviewWs.mergeCells(1, 1, 1, 15);
    const title = overviewWs.getCell(1, 1);
    title.value = `${ctx.calendar.name} — ${ctx.yearConfig.label} Standards Year Overview`;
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
      'Actual',
      'Diff (+/-)',
      'Adjustment Note',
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
      ctx.entries,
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
        r.varianceLabel,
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
  a.download = `${ctx.calendar.name.replace(/[^a-zA-Z0-9_-]+/g, '_')}_${suffix}.xlsx`;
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
  const { entryMap, standardMap, courseStandards, nonStudentMap, monthsToExport } =
    prepareExportMaps(ctx);

  const colCount = ctx.showWeekends ? 7 : 5;
  const dayHeaders = ctx.showWeekends
    ? ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
    : ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];

  const sheetsPayload: Record<string, unknown>[] = [];

  monthsToExport.forEach((month, mIdx) => {
    const weeks = buildMonthGrid(month.year, month.monthIndex, ctx.showWeekends);
    const titleRowCells = [
      makeSheetTextCell(
        `${ctx.calendar.name} — ${month.label} (${ctx.yearConfig.label} Pacing Calendar)`,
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
        const nonStudent = nonStudentMap.get(cellInfo.dateStr);
        const text = buildCellText(
          cellInfo.dayNumber,
          entry,
          nonStudent,
          standardMap,
          ctx.calendar,
          ctx.ngssFilter
        );
        const tagColor = getTagExportColor(entry?.dayTag, nonStudent);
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
      ctx.entries,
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
      'Actual',
      'Diff (+/-)',
      'Adjustment Note',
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
                  `${ctx.calendar.name} — ${ctx.yearConfig.label} Standards Year Overview`,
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
                makeSheetTextCell(r.varianceLabel, { bold: true, bordered: true }),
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
      ? `${ctx.calendar.name} — ${monthsToExport[0].label} Pacing Calendar`
      : `${ctx.calendar.name} — ${ctx.yearConfig.label} Pacing Calendar`;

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

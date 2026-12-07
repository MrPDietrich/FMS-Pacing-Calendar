import {
  VALIDATION_LIMITS,
  type CalendarDoc,
  type EntryDoc,
  type LessonDockDayPayload,
  type LessonDockItemDoc,
  type LessonLink,
  type SchoolYearConfigDoc,
  type TeacherScope,
} from '../types/pacing';
import type { BatchEntryOperation } from '../services/pacingService';
import {
  findContiguousEntrySeries,
  findContiguousPeTeacherSeries,
  formatPeTeacherTopics,
  formatShortDate,
  getDatesInRange,
  getLockableAssessmentTags,
  getSchoolYearDateBounds,
  hasLockableAssessmentTag,
  isEntryDateLocked,
  isPeSharedTeachersCourse,
  parsePeTeacherTopics,
  resolvePeSharedTeachers,
  resolvePeTeacherStandardIds,
  sanitizeLessonLinks,
  type ResolvedPeTeachers,
} from './calendarUtils';

export type ArrangeUnitMode = 'single' | 'block';
export type ArrangeDropMode = 'bump' | 'dock';

export interface DockCreatePayload {
  id: string;
  calendarId: string;
  schoolYear: string;
  title: string;
  teacherScope: TeacherScope;
  teacherId?: string;
  sourceStartDate?: string;
  days: LessonDockDayPayload[];
}

export interface AffectedAssessmentWarning {
  date: string;
  tags: string[];
  topic: string;
  outcome: 'pushed-back' | 'moved-to-dock';
  newDate?: string;
}

export interface ArrangeUndoEntrySnapshot {
  date: string;
  previousEntry: EntryDoc | null;
}

export interface ArrangeUndoSnapshot {
  id: string;
  label: string;
  calendarId: string;
  teacherId?: string;
  entrySnapshots: ArrangeUndoEntrySnapshot[];
  createdDockIds: string[];
  deletedDockItems: LessonDockItemDoc[];
}

export interface ArrangeExecutionPlan {
  summary: string;
  blockedReason?: string;
  entryOps: BatchEntryOperation[];
  dockCreates: DockCreatePayload[];
  dockDeletes: string[];
  affectedAssessments: AffectedAssessmentWarning[];
  undoSnapshot: ArrangeUndoSnapshot;
}

function makeDockId(): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `dock_${Date.now()}_${rand}`.slice(0, VALIDATION_LIMITS.ID_MAX);
}

export function getArrangeInstructionalDays(
  yearConfig: SchoolYearConfigDoc
): string[] {
  const bounds = getSchoolYearDateBounds(yearConfig);
  const nonStudentSet = new Set(yearConfig.nonStudentDays.map((d) => d.date));
  return getDatesInRange(
    bounds.minDate,
    bounds.maxDate,
    false,
    bounds.minDate,
    bounds.maxDate,
    nonStudentSet
  );
}

export function entryHasContentForScope(
  entry: EntryDoc | undefined,
  scope: TeacherScope,
  peTeachers?: ResolvedPeTeachers
): boolean {
  if (!entry) return false;
  if (scope === 'all') {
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
  const parsed = parsePeTeacherTopics(entry.topic, peTeachers);
  const resolved = resolvePeTeacherStandardIds(entry, peTeachers);
  if (scope === 'johnson') {
    return Boolean(parsed.johnson.trim() || resolved.johnsonIds.length > 0);
  }
  return Boolean(parsed.sancen.trim() || resolved.sancenIds.length > 0);
}

export function extractDockPayloadFromEntry(
  entry: EntryDoc,
  scope: TeacherScope,
  peTeachers?: ResolvedPeTeachers
): LessonDockDayPayload {
  if (scope === 'all') {
    const cleanLinks = sanitizeLessonLinks(entry.links);
    return {
      topic: entry.topic || '',
      notes: entry.notes || '',
      dayTag: entry.dayTag || '',
      ...(cleanLinks.length > 0 ? { links: cleanLinks } : {}),
      standardIds: [...(entry.standardIds || [])],
      ...(Array.isArray(entry.johnsonStandardIds)
        ? { johnsonStandardIds: [...entry.johnsonStandardIds] }
        : {}),
      ...(Array.isArray(entry.sancenStandardIds)
        ? { sancenStandardIds: [...entry.sancenStandardIds] }
        : {}),
      ...(entry.labRoom ? { labRoom: entry.labRoom } : {}),
      ...(Array.isArray(entry.labEquipmentIds) && entry.labEquipmentIds.length > 0
        ? { labEquipmentIds: [...entry.labEquipmentIds] }
        : {}),
      ...(isEntryDateLocked(entry) ? { dateLocked: true } : {}),
    };
  }

  const parsed = parsePeTeacherTopics(entry.topic, peTeachers);
  const resolved = resolvePeTeacherStandardIds(entry, peTeachers);
  const otherScope: TeacherScope = scope === 'johnson' ? 'sancen' : 'johnson';
  const otherHasContent = entryHasContentForScope(entry, otherScope, peTeachers);

  return {
    topic: scope === 'johnson' ? parsed.johnson : parsed.sancen,
    notes: otherHasContent ? '' : entry.notes || '',
    dayTag: otherHasContent ? '' : entry.dayTag || '',
    standardIds:
      scope === 'johnson' ? [...resolved.johnsonIds] : [...resolved.sancenIds],
    ...( !otherHasContent && isEntryDateLocked(entry) ? { dateLocked: true } : {}),
  };
}

function makeDockTitle(
  days: LessonDockDayPayload[],
  scope: TeacherScope,
  peTeachers?: ResolvedPeTeachers
): string {
  const firstTopic = days.find((d) => d.topic.trim())?.topic.trim();
  const firstTag = days.find((d) => d.dayTag.trim())?.dayTag.trim();
  const base = firstTopic || firstTag || 'Untitled Lesson';
  if (scope === 'johnson' && peTeachers) {
    return `${peTeachers.teacher1Short}: ${base}`.slice(
      0,
      VALIDATION_LIMITS.LESSON_DOCK_TITLE_MAX
    );
  }
  if (scope === 'sancen' && peTeachers) {
    return `${peTeachers.teacher2Short}: ${base}`.slice(
      0,
      VALIDATION_LIMITS.LESSON_DOCK_TITLE_MAX
    );
  }
  return base.slice(0, VALIDATION_LIMITS.LESSON_DOCK_TITLE_MAX);
}

interface WorkingEntryData {
  topic: string;
  notes: string;
  dayTag: string;
  links?: LessonLink[];
  standardIds: string[];
  johnsonStandardIds?: string[];
  sancenStandardIds?: string[];
  labRoom?: EntryDoc['labRoom'];
  labEquipmentIds?: string[];
  dateLocked?: boolean;
}

function entryToWorking(entry: EntryDoc): WorkingEntryData {
  const cleanLinks = sanitizeLessonLinks(entry.links);
  return {
    topic: entry.topic || '',
    notes: entry.notes || '',
    dayTag: entry.dayTag || '',
    ...(cleanLinks.length > 0 ? { links: cleanLinks } : {}),
    standardIds: [...(entry.standardIds || [])],
    ...(Array.isArray(entry.johnsonStandardIds)
      ? { johnsonStandardIds: [...entry.johnsonStandardIds] }
      : {}),
    ...(Array.isArray(entry.sancenStandardIds)
      ? { sancenStandardIds: [...entry.sancenStandardIds] }
      : {}),
    ...(entry.labRoom ? { labRoom: entry.labRoom } : {}),
    ...(Array.isArray(entry.labEquipmentIds) && entry.labEquipmentIds.length > 0
      ? { labEquipmentIds: [...entry.labEquipmentIds] }
      : {}),
    ...(isEntryDateLocked(entry) ? { dateLocked: true } : {}),
  };
}

function mergeDayTags(a: string, b: string): string {
  const parts = [...(a ? a.split(/\s*[+,]\s*/) : []), ...(b ? b.split(/\s*[+,]\s*/) : [])]
    .map((s) => s.trim())
    .filter(Boolean);
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const p of parts) {
    const u = p.toUpperCase();
    if (!seen.has(u)) {
      seen.add(u);
      unique.push(p);
    }
  }
  return unique.join(' + ').slice(0, VALIDATION_LIMITS.ENTRY_DAY_TAG_MAX);
}

function clearScopeFromWorking(
  existing: WorkingEntryData | undefined,
  scope: TeacherScope,
  peTeachers?: ResolvedPeTeachers
): WorkingEntryData | undefined {
  if (!existing) return undefined;
  if (scope === 'all') return undefined;

  const parsed = parsePeTeacherTopics(existing.topic, peTeachers);
  const resolved = resolvePeTeacherStandardIds(
    {
      topic: existing.topic,
      standardIds: existing.standardIds,
      johnsonStandardIds: existing.johnsonStandardIds,
      sancenStandardIds: existing.sancenStandardIds,
    },
    peTeachers
  );

  const nextJ = scope === 'johnson' ? '' : parsed.johnson;
  const nextS = scope === 'sancen' ? '' : parsed.sancen;
  const nextJIds = scope === 'johnson' ? [] : resolved.johnsonIds;
  const nextSIds = scope === 'sancen' ? [] : resolved.sancenIds;
  const nextStandardIds = Array.from(
    new Set([...nextJIds, ...nextSIds, ...resolved.unassignedSharedIds])
  ).slice(0, VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX);
  const nextTopic = formatPeTeacherTopics(nextJ, nextS, parsed.other, peTeachers).slice(
    0,
    VALIDATION_LIMITS.ENTRY_TOPIC_MAX
  );

  const hasRemaining = Boolean(
    nextTopic.trim() || nextStandardIds.length > 0
  );
  if (!hasRemaining) return undefined;

  return {
    ...existing,
    topic: nextTopic,
    standardIds: nextStandardIds,
    johnsonStandardIds: nextJIds,
    sancenStandardIds: nextSIds,
  };
}

function applyPayloadToWorking(
  host: WorkingEntryData | undefined,
  payload: LessonDockDayPayload,
  scope: TeacherScope,
  isPeCourse: boolean,
  peTeachers?: ResolvedPeTeachers
): WorkingEntryData {
  if (scope === 'all' || !isPeCourse) {
    const cleanDayTag = (payload.dayTag || '').slice(0, VALIDATION_LIMITS.ENTRY_DAY_TAG_MAX);
    const cleanLinks = sanitizeLessonLinks(payload.links);
    return {
      topic: (payload.topic || '').slice(0, VALIDATION_LIMITS.ENTRY_TOPIC_MAX),
      notes: (payload.notes || '').slice(0, VALIDATION_LIMITS.ENTRY_NOTES_MAX),
      dayTag: cleanDayTag,
      ...(cleanLinks.length > 0 ? { links: cleanLinks } : {}),
      standardIds: [...(payload.standardIds || [])].slice(
        0,
        VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX
      ),
      ...(Array.isArray(payload.johnsonStandardIds)
        ? {
            johnsonStandardIds: [...payload.johnsonStandardIds].slice(
              0,
              VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX
            ),
          }
        : {}),
      ...(Array.isArray(payload.sancenStandardIds)
        ? {
            sancenStandardIds: [...payload.sancenStandardIds].slice(
              0,
              VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX
            ),
          }
        : {}),
      ...(payload.labRoom ? { labRoom: payload.labRoom } : {}),
      ...(Array.isArray(payload.labEquipmentIds) && payload.labEquipmentIds.length > 0
        ? {
            labEquipmentIds: [...payload.labEquipmentIds].slice(
              0,
              VALIDATION_LIMITS.ENTRY_LAB_EQUIPMENT_IDS_MAX
            ),
          }
        : {}),
      ...(payload.dateLocked && hasLockableAssessmentTag(cleanDayTag)
        ? { dateLocked: true }
        : {}),
    };
  }

  const parsedHost = parsePeTeacherTopics(host?.topic, peTeachers);
  const resolvedHost = resolvePeTeacherStandardIds(
    host
      ? {
          topic: host.topic,
          standardIds: host.standardIds,
          johnsonStandardIds: host.johnsonStandardIds,
          sancenStandardIds: host.sancenStandardIds,
        }
      : undefined,
    peTeachers
  );

  // Allow placing a full dock item or another single-teacher payload cleanly
  const cleanPayloadTopic = payload.topic.trim();
  const nextJ = scope === 'johnson' ? cleanPayloadTopic : parsedHost.johnson;
  const nextS = scope === 'sancen' ? cleanPayloadTopic : parsedHost.sancen;
  const nextTopic = formatPeTeacherTopics(nextJ, nextS, parsedHost.other, peTeachers).slice(
    0,
    VALIDATION_LIMITS.ENTRY_TOPIC_MAX
  );

  const nextJIds =
    scope === 'johnson'
      ? [...(payload.standardIds || [])]
      : resolvedHost.johnsonIds;
  const nextSIds =
    scope === 'sancen'
      ? [...(payload.standardIds || [])]
      : resolvedHost.sancenIds;

  const nextStandardIds = Array.from(
    new Set([...nextJIds, ...nextSIds, ...resolvedHost.unassignedSharedIds])
  ).slice(0, VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX);

  const otherHasContent = Boolean(
    (scope === 'johnson' ? parsedHost.sancen : parsedHost.johnson).trim() ||
      parsedHost.other.trim() ||
      (scope === 'johnson' ? resolvedHost.sancenIds : resolvedHost.johnsonIds).length > 0
  );

  const nextNotes = otherHasContent
    ? host?.notes?.trim()
      ? host.notes
      : payload.notes
    : payload.notes;
  const nextDayTag = otherHasContent
    ? mergeDayTags(host?.dayTag || '', payload.dayTag || '')
    : payload.dayTag || '';

  return {
    topic: nextTopic,
    notes: (nextNotes || '').slice(0, VALIDATION_LIMITS.ENTRY_NOTES_MAX),
    dayTag: (nextDayTag || '').slice(0, VALIDATION_LIMITS.ENTRY_DAY_TAG_MAX),
    standardIds: nextStandardIds,
    johnsonStandardIds: nextJIds.slice(0, VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX),
    sancenStandardIds: nextSIds.slice(0, VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX),
    ...(host?.dateLocked && hasLockableAssessmentTag(nextDayTag)
      ? { dateLocked: true }
      : {}),
  };
}

function workingEqualsEntry(
  working: WorkingEntryData | undefined,
  entry: EntryDoc | undefined
): boolean {
  if (!working && !entry) return true;
  if (!working || !entry) return false;
  if ((working.topic || '') !== (entry.topic || '')) return false;
  if ((working.notes || '') !== (entry.notes || '')) return false;
  if ((working.dayTag || '') !== (entry.dayTag || '')) return false;
  if (Boolean(working.dateLocked) !== isEntryDateLocked(entry)) return false;
  if ((working.labRoom || '') !== (entry.labRoom || '')) return false;
  const arrEq = (a?: string[], b?: string[]) => {
    const aa = a || [];
    const bb = b || [];
    if (aa.length !== bb.length) return false;
    return aa.every((v, idx) => v === bb[idx]);
  };
  if (!arrEq(working.standardIds, entry.standardIds)) return false;
  if (!arrEq(working.johnsonStandardIds, entry.johnsonStandardIds)) return false;
  if (!arrEq(working.sancenStandardIds, entry.sancenStandardIds)) return false;
  if (!arrEq(working.labEquipmentIds, entry.labEquipmentIds)) return false;
  const wLinks = sanitizeLessonLinks(working.links);
  const eLinks = sanitizeLessonLinks(entry.links);
  if (wLinks.length !== eLinks.length) return false;
  if (wLinks.some((l, idx) => l.label !== eLinks[idx].label || l.url !== eLinks[idx].url)) {
    return false;
  }
  return true;
}

export function resolveSourceDatesForArrange(params: {
  calendar: CalendarDoc;
  anchorDate: string;
  entries: EntryDoc[];
  yearConfig: SchoolYearConfigDoc;
  unitMode: ArrangeUnitMode;
  teacherScope: TeacherScope;
}): string[] {
  const { calendar, anchorDate, entries, yearConfig, unitMode, teacherScope } = params;
  if (unitMode === 'single') {
    return [anchorDate];
  }
  const isPe = isPeSharedTeachersCourse(calendar);
  const peTeachers = isPe ? resolvePeSharedTeachers(calendar) : undefined;
  if (isPe && teacherScope !== 'all') {
    const series = findContiguousPeTeacherSeries(
      calendar.id,
      anchorDate,
      teacherScope,
      entries,
      yearConfig.nonStudentDays,
      peTeachers
    );
    return series.dates;
  }
  const series = findContiguousEntrySeries(
    calendar.id,
    anchorDate,
    entries,
    yearConfig.nonStudentDays
  );
  return series.dates;
}

function buildPlanDiffAndWarnings(params: {
  calendarId: string;
  teacherId?: string;
  summary: string;
  undoLabel: string;
  originalByDate: Map<string, EntryDoc>;
  workingByDate: Map<string, WorkingEntryData>;
  dockCreates: DockCreatePayload[];
  dockDeletes: string[];
  deletedDockItems: LessonDockItemDoc[];
  pushedAssessmentTrackers?: AffectedAssessmentWarning[];
}): ArrangeExecutionPlan {
  const {
    calendarId,
    teacherId,
    summary,
    undoLabel,
    originalByDate,
    workingByDate,
    dockCreates,
    dockDeletes,
    deletedDockItems,
    pushedAssessmentTrackers = [],
  } = params;

  const allDates = Array.from(
    new Set([...originalByDate.keys(), ...workingByDate.keys()])
  ).sort((a, b) => a.localeCompare(b));

  const entryOps: BatchEntryOperation[] = [];
  const entrySnapshots: ArrangeUndoEntrySnapshot[] = [];

  for (const date of allDates) {
    const orig = originalByDate.get(date);
    const next = workingByDate.get(date);
    if (workingEqualsEntry(next, orig)) continue;

    entrySnapshots.push({
      date,
      previousEntry: orig ? { ...orig } : null,
    });

    if (!next) {
      entryOps.push({ kind: 'delete', date });
    } else {
      entryOps.push({
        kind: 'set',
        date,
        topic: next.topic,
        notes: next.notes,
        dayTag: next.dayTag,
        ...(next.links && next.links.length > 0 ? { links: next.links } : {}),
        standardIds: next.standardIds,
        ...(Array.isArray(next.johnsonStandardIds)
          ? { johnsonStandardIds: next.johnsonStandardIds }
          : {}),
        ...(Array.isArray(next.sancenStandardIds)
          ? { sancenStandardIds: next.sancenStandardIds }
          : {}),
        ...(next.labRoom ? { labRoom: next.labRoom } : {}),
        ...(Array.isArray(next.labEquipmentIds) && next.labEquipmentIds.length > 0
          ? { labEquipmentIds: next.labEquipmentIds }
          : {}),
        ...(next.dateLocked && hasLockableAssessmentTag(next.dayTag)
          ? { dateLocked: true }
          : { dateLocked: false }),
      });
    }
  }

  return {
    summary,
    entryOps,
    dockCreates,
    dockDeletes,
    affectedAssessments: pushedAssessmentTrackers,
    undoSnapshot: {
      id: `undo_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      label: undoLabel,
      calendarId,
      ...(teacherId ? { teacherId } : {}),
      entrySnapshots,
      createdDockIds: dockCreates.map((d) => d.id),
      deletedDockItems,
    },
  };
}

function emptyBlockedPlan(
  calendarId: string,
  blockedReason: string
): ArrangeExecutionPlan {
  return {
    summary: '',
    blockedReason,
    entryOps: [],
    dockCreates: [],
    dockDeletes: [],
    affectedAssessments: [],
    undoSnapshot: {
      id: `blocked_${Date.now()}`,
      label: '',
      calendarId,
      entrySnapshots: [],
      createdDockIds: [],
      deletedDockItems: [],
    },
  };
}

/**
 * Computes an Arrange Mode plan for moving `incomingDays` onto `targetStartDate`
 * (used for both calendar->calendar drags and Lesson Dock->calendar drops).
 */
export function computePlaceSequencePlan(params: {
  calendar: CalendarDoc;
  yearConfig: SchoolYearConfigDoc;
  entries: EntryDoc[];
  targetStartDate: string;
  incomingDays: LessonDockDayPayload[];
  teacherScope: TeacherScope;
  teacherId?: string;
  externalLockedEntries?: EntryDoc[];
  dropMode: ArrangeDropMode;
  vacateSourceDates?: string[];
  consumedDockItem?: LessonDockItemDoc;
  summary: string;
  undoLabel: string;
}): ArrangeExecutionPlan {
  const {
    calendar,
    yearConfig,
    entries,
    targetStartDate,
    incomingDays,
    teacherScope,
    teacherId,
    externalLockedEntries = [],
    dropMode,
    vacateSourceDates = [],
    consumedDockItem,
    summary,
    undoLabel,
  } = params;

  const isPe = isPeSharedTeachersCourse(calendar);
  const effectiveScope: TeacherScope = !teacherId && isPe ? teacherScope : 'all';
  const peTeachers = !teacherId && isPe ? resolvePeSharedTeachers(calendar) : undefined;

  const originalByDate = new Map<string, EntryDoc>();
  const workingByDate = new Map<string, WorkingEntryData>();
  for (const e of entries) {
    if (e.calendarId !== calendar.id) continue;
    originalByDate.set(e.date, e);
    workingByDate.set(e.date, entryToWorking(e));
  }

  const externalLockedByDate = new Map<string, EntryDoc>();
  for (const ext of externalLockedEntries) {
    if (ext.calendarId === calendar.id && isEntryDateLocked(ext)) {
      externalLockedByDate.set(ext.date, ext);
    }
  }

  // 1. Verify none of the source dates being vacated are locked
  for (const srcDate of vacateSourceDates) {
    const srcEntry = originalByDate.get(srcDate);
    if (isEntryDateLocked(srcEntry)) {
      const tags = getLockableAssessmentTags(srcEntry?.dayTag).join(' + ');
      return emptyBlockedPlan(
        calendar.id,
        `Cannot move ${tags} on ${formatShortDate(srcDate)} because its date is locked.`
      );
    }
  }

  // 2. Verify targetStartDate itself is not locked (by teacher OR shared milestone)
  const targetStartEntry = originalByDate.get(targetStartDate);
  const targetSharedLock = externalLockedByDate.get(targetStartDate);
  if (isEntryDateLocked(targetStartEntry) || targetSharedLock) {
    const lockSource = isEntryDateLocked(targetStartEntry) ? targetStartEntry : targetSharedLock;
    const tags = getLockableAssessmentTags(lockSource?.dayTag).join(' + ');
    return emptyBlockedPlan(
      calendar.id,
      `Cannot drop onto ${formatShortDate(targetStartDate)} because ${tags} is locked on that date${
        targetSharedLock ? ' (Shared Subject-Wide Event)' : ''
      }.`
    );
  }

  // 3. Build instructional day sequence
  const instructionalDays = getArrangeInstructionalDays(yearConfig);
  const startIdx = instructionalDays.indexOf(targetStartDate);
  if (startIdx < 0) {
    return emptyBlockedPlan(
      calendar.id,
      `${formatShortDate(targetStartDate)} is a weekend or non-student day. Drop onto an instructional school day.`
    );
  }

  const isDateLockedInOriginal = (date: string): boolean =>
    isEntryDateLocked(originalByDate.get(date)) || externalLockedByDate.has(date);

  // Find target slots for the incoming block, skipping locked dates so locked BM/PM/CA stay put
  const targetSlots: string[] = [];
  for (let i = startIdx; i < instructionalDays.length && targetSlots.length < incomingDays.length; i++) {
    const cand = instructionalDays[i];
    if (isDateLockedInOriginal(cand)) continue;
    targetSlots.push(cand);
  }

  if (targetSlots.length < incomingDays.length) {
    return emptyBlockedPlan(
      calendar.id,
      `Only ${targetSlots.length} unlocked instructional day${targetSlots.length === 1 ? '' : 's'} remain from ${formatShortDate(targetStartDate)} through the end of the school year.`
    );
  }

  // 4. Vacate source dates first
  for (const srcDate of vacateSourceDates) {
    const cur = workingByDate.get(srcDate);
    const cleared = clearScopeFromWorking(cur, effectiveScope, peTeachers);
    if (cleared) {
      workingByDate.set(srcDate, cleared);
    } else {
      workingByDate.delete(srcDate);
    }
  }

  const dockCreates: DockCreatePayload[] = [];
  const affectedAssessments: AffectedAssessmentWarning[] = [];

  // Track if any moved source lockable assessment itself shifted to a LATER date
  if (vacateSourceDates.length > 0) {
    vacateSourceDates.forEach((srcDate, idx) => {
      const srcOrig = originalByDate.get(srcDate);
      const destDate = targetSlots[idx];
      if (!srcOrig || !destDate) return;
      const incomingPayload = incomingDays[idx];
      if (incomingPayload && hasLockableAssessmentTag(incomingPayload.dayTag) && destDate > srcDate) {
        affectedAssessments.push({
          date: srcDate,
          newDate: destDate,
          tags: getLockableAssessmentTags(incomingPayload.dayTag),
          topic: incomingPayload.topic || srcOrig.topic || '',
          outcome: 'pushed-back',
        });
      }
    });
  }

  const hasContentAtSlotForScope = (date: string): boolean => {
    const w = workingByDate.get(date);
    if (!w) return false;
    if (effectiveScope === 'all') {
      return Boolean(
        w.topic.trim() ||
          w.notes.trim() ||
          w.dayTag.trim() ||
          (w.links?.length || 0) > 0 ||
          w.standardIds.length > 0 ||
          (w.labEquipmentIds?.length || 0) > 0
      );
    }
    const parsed = parsePeTeacherTopics(w.topic, peTeachers);
    const resolved = resolvePeTeacherStandardIds(
      {
        topic: w.topic,
        standardIds: w.standardIds,
        johnsonStandardIds: w.johnsonStandardIds,
        sancenStandardIds: w.sancenStandardIds,
      },
      peTeachers
    );
    return effectiveScope === 'johnson'
      ? Boolean(parsed.johnson.trim() || resolved.johnsonIds.length > 0)
      : Boolean(parsed.sancen.trim() || resolved.sancenIds.length > 0);
  };

  const extractSliceFromWorking = (w: WorkingEntryData): LessonDockDayPayload => {
    if (effectiveScope === 'all') {
      const cleanLinks = sanitizeLessonLinks(w.links);
      return {
        topic: w.topic,
        notes: w.notes,
        dayTag: w.dayTag,
        ...(cleanLinks.length > 0 ? { links: cleanLinks } : {}),
        standardIds: [...w.standardIds],
        ...(Array.isArray(w.johnsonStandardIds)
          ? { johnsonStandardIds: [...w.johnsonStandardIds] }
          : {}),
        ...(Array.isArray(w.sancenStandardIds)
          ? { sancenStandardIds: [...w.sancenStandardIds] }
          : {}),
        ...(w.labRoom ? { labRoom: w.labRoom } : {}),
        ...(Array.isArray(w.labEquipmentIds) && w.labEquipmentIds.length > 0
          ? { labEquipmentIds: [...w.labEquipmentIds] }
          : {}),
        ...(w.dateLocked ? { dateLocked: true } : {}),
      };
    }
    const parsed = parsePeTeacherTopics(w.topic, peTeachers);
    const resolved = resolvePeTeacherStandardIds(
      {
        topic: w.topic,
        standardIds: w.standardIds,
        johnsonStandardIds: w.johnsonStandardIds,
        sancenStandardIds: w.sancenStandardIds,
      },
      peTeachers
    );
    const otherHasContent =
      effectiveScope === 'johnson'
        ? Boolean(parsed.sancen.trim() || resolved.sancenIds.length > 0)
        : Boolean(parsed.johnson.trim() || resolved.johnsonIds.length > 0);

    return {
      topic: effectiveScope === 'johnson' ? parsed.johnson : parsed.sancen,
      notes: otherHasContent ? '' : w.notes,
      dayTag: otherHasContent ? '' : w.dayTag,
      standardIds:
        effectiveScope === 'johnson'
          ? [...resolved.johnsonIds]
          : [...resolved.sancenIds],
    };
  };

  // 5. Collect displaced slices currently sitting on targetSlots BEFORE overwriting
  const displaced: Array<{ origDate: string; slice: LessonDockDayPayload }> = [];
  for (const slotDate of targetSlots) {
    if (!hasContentAtSlotForScope(slotDate)) continue;
    const w = workingByDate.get(slotDate)!;
    displaced.push({
      origDate: slotDate,
      slice: extractSliceFromWorking(w),
    });
  }

  // 6. Write incoming days onto targetSlots
  targetSlots.forEach((slotDate, idx) => {
    const existingHost = workingByDate.get(slotDate);
    workingByDate.set(
      slotDate,
      applyPayloadToWorking(existingHost, incomingDays[idx], effectiveScope, isPe, peTeachers)
    );
  });

  // 7. Handle displaced items according to dropMode ('dock' vs 'bump')
  if (displaced.length > 0) {
    if (dropMode === 'dock') {
      // Group contiguous displaced items into one or multiple clean Lesson Dock cards?
      // If a contiguous multi-day series was displaced, keep it grouped nicely or create one dock item per displaced run
      const dockId = makeDockId();
      const daysPayload = displaced.map((d) => d.slice);
      dockCreates.push({
        id: dockId,
        calendarId: calendar.id,
        schoolYear: calendar.schoolYear,
        title: makeDockTitle(daysPayload, effectiveScope, peTeachers),
        teacherScope: effectiveScope,
        ...(teacherId ? { teacherId } : {}),
        sourceStartDate: displaced[0].origDate,
        days: daysPayload.slice(0, VALIDATION_LIMITS.LESSON_DOCK_DAYS_MAX),
      });

      for (const item of displaced) {
        if (hasLockableAssessmentTag(item.slice.dayTag)) {
          affectedAssessments.push({
            date: item.origDate,
            tags: getLockableAssessmentTags(item.slice.dayTag),
            topic: item.slice.topic,
            outcome: 'moved-to-dock',
          });
        }
      }
    } else {
      // Bump / Ripple Shift Mode
      const claimedSet = new Set(targetSlots);
      const dayIndexMap = new Map<string, number>();
      instructionalDays.forEach((d, idx) => dayIndexMap.set(d, idx));

      let minNextIdx = -1;
      const queue = [...displaced];

      while (queue.length > 0) {
        const current = queue.shift()!;
        const origIdx = dayIndexMap.get(current.origDate) ?? -1;
        let candidateIdx = Math.max(origIdx + 1, minNextIdx + 1);

        while (candidateIdx < instructionalDays.length) {
          const candDate = instructionalDays[candidateIdx];
          if (!claimedSet.has(candDate) && !isDateLockedInOriginal(candDate)) {
            break;
          }
          candidateIdx++;
        }

        if (candidateIdx >= instructionalDays.length) {
          return emptyBlockedPlan(
            calendar.id,
            `Cannot bump "${current.slice.topic || 'lesson'}" from ${formatShortDate(current.origDate)} past the end of the ${calendar.schoolYear} school year.`
          );
        }

        const destDate = instructionalDays[candidateIdx];
        minNextIdx = candidateIdx;

        // If destDate currently holds content for this scope, enqueue it to ripple forward too
        if (hasContentAtSlotForScope(destDate)) {
          const existingAtDest = workingByDate.get(destDate)!;
          queue.push({
            origDate: destDate,
            slice: extractSliceFromWorking(existingAtDest),
          });
        }

        const existingHost = workingByDate.get(destDate);
        workingByDate.set(
          destDate,
          applyPayloadToWorking(existingHost, current.slice, effectiveScope, isPe, peTeachers)
        );

        if (hasLockableAssessmentTag(current.slice.dayTag) && destDate > current.origDate) {
          affectedAssessments.push({
            date: current.origDate,
            newDate: destDate,
            tags: getLockableAssessmentTags(current.slice.dayTag),
            topic: current.slice.topic,
            outcome: 'pushed-back',
          });
        }
      }
    }
  }

  return buildPlanDiffAndWarnings({
    calendarId: calendar.id,
    teacherId,
    summary,
    undoLabel,
    originalByDate,
    workingByDate,
    dockCreates,
    dockDeletes: consumedDockItem ? [consumedDockItem.id] : [],
    deletedDockItems: consumedDockItem ? [consumedDockItem] : [],
    pushedAssessmentTrackers: affectedAssessments,
  });
}

/**
 * Moves a calendar single day or multi-day block directly into the Lesson Dock.
 */
export function computeSendCalendarToDockPlan(params: {
  calendar: CalendarDoc;
  yearConfig: SchoolYearConfigDoc;
  entries: EntryDoc[];
  anchorDate: string;
  unitMode: ArrangeUnitMode;
  teacherScope: TeacherScope;
  teacherId?: string;
}): ArrangeExecutionPlan {
  const { calendar, yearConfig, entries, anchorDate, unitMode, teacherScope, teacherId } = params;
  const isPe = isPeSharedTeachersCourse(calendar);
  const effectiveScope: TeacherScope = !teacherId && isPe ? teacherScope : 'all';
  const peTeachers = !teacherId && isPe ? resolvePeSharedTeachers(calendar) : undefined;

  const originalByDate = new Map<string, EntryDoc>();
  const workingByDate = new Map<string, WorkingEntryData>();
  for (const e of entries) {
    if (e.calendarId !== calendar.id) continue;
    originalByDate.set(e.date, e);
    workingByDate.set(e.date, entryToWorking(e));
  }

  const sourceDates = resolveSourceDatesForArrange({
    calendar,
    anchorDate,
    entries,
    yearConfig,
    unitMode,
    teacherScope: effectiveScope,
  });

  const daysPayload: LessonDockDayPayload[] = [];
  const affectedAssessments: AffectedAssessmentWarning[] = [];

  for (const srcDate of sourceDates) {
    const srcEntry = originalByDate.get(srcDate);
    if (!srcEntry || !entryHasContentForScope(srcEntry, effectiveScope, peTeachers)) {
      continue;
    }
    if (isEntryDateLocked(srcEntry)) {
      const tags = getLockableAssessmentTags(srcEntry.dayTag).join(' + ');
      return emptyBlockedPlan(
        calendar.id,
        `Cannot dock ${tags} on ${formatShortDate(srcDate)} because its date is locked.`
      );
    }
    const payload = extractDockPayloadFromEntry(srcEntry, effectiveScope, peTeachers);
    daysPayload.push(payload);
    if (hasLockableAssessmentTag(payload.dayTag)) {
      affectedAssessments.push({
        date: srcDate,
        tags: getLockableAssessmentTags(payload.dayTag),
        topic: payload.topic,
        outcome: 'moved-to-dock',
      });
    }

    const cleared = clearScopeFromWorking(workingByDate.get(srcDate), effectiveScope, peTeachers);
    if (cleared) {
      workingByDate.set(srcDate, cleared);
    } else {
      workingByDate.delete(srcDate);
    }
  }

  if (daysPayload.length === 0) {
    return emptyBlockedPlan(
      calendar.id,
      `There is no saved lesson content on ${formatShortDate(anchorDate)} to move to Lesson Dock.`
    );
  }

  const title = makeDockTitle(daysPayload, effectiveScope, peTeachers);
  const dockCreate: DockCreatePayload = {
    id: makeDockId(),
    calendarId: calendar.id,
    schoolYear: calendar.schoolYear,
    title,
    teacherScope: effectiveScope,
    ...(teacherId ? { teacherId } : {}),
    sourceStartDate: sourceDates[0],
    days: daysPayload.slice(0, VALIDATION_LIMITS.LESSON_DOCK_DAYS_MAX),
  };

  return buildPlanDiffAndWarnings({
    calendarId: calendar.id,
    teacherId,
    summary: `Moved "${title}" (${daysPayload.length}d) to Lesson Dock`,
    undoLabel: `Dock "${title}"`,
    originalByDate,
    workingByDate,
    dockCreates: [dockCreate],
    dockDeletes: [],
    deletedDockItems: [],
    pushedAssessmentTrackers: affectedAssessments,
  });
}

/**
 * Moves a calendar single day or multi-day block onto another calendar date.
 */
export function computeCalendarToCalendarMovePlan(params: {
  calendar: CalendarDoc;
  yearConfig: SchoolYearConfigDoc;
  entries: EntryDoc[];
  sourceAnchorDate: string;
  targetStartDate: string;
  unitMode: ArrangeUnitMode;
  dropMode: ArrangeDropMode;
  teacherScope: TeacherScope;
  teacherId?: string;
  externalLockedEntries?: EntryDoc[];
}): ArrangeExecutionPlan {
  const {
    calendar,
    yearConfig,
    entries,
    sourceAnchorDate,
    targetStartDate,
    unitMode,
    dropMode,
    teacherScope,
    teacherId,
    externalLockedEntries,
  } = params;

  const isPe = isPeSharedTeachersCourse(calendar);
  const effectiveScope: TeacherScope = !teacherId && isPe ? teacherScope : 'all';
  const peTeachers = !teacherId && isPe ? resolvePeSharedTeachers(calendar) : undefined;

  const sourceDates = resolveSourceDatesForArrange({
    calendar,
    anchorDate: sourceAnchorDate,
    entries,
    yearConfig,
    unitMode,
    teacherScope: effectiveScope,
  });

  if (sourceDates[0] === targetStartDate) {
    return emptyBlockedPlan(calendar.id, '');
  }

  const byDate = new Map<string, EntryDoc>();
  for (const e of entries) {
    if (e.calendarId === calendar.id) byDate.set(e.date, e);
  }

  const incomingDays: LessonDockDayPayload[] = [];
  const validSourceDates: string[] = [];
  for (const d of sourceDates) {
    const entry = byDate.get(d);
    if (!entry || !entryHasContentForScope(entry, effectiveScope, peTeachers)) continue;
    validSourceDates.push(d);
    incomingDays.push(extractDockPayloadFromEntry(entry, effectiveScope, peTeachers));
  }

  if (incomingDays.length === 0) {
    return emptyBlockedPlan(
      calendar.id,
      `No saved lesson content on ${formatShortDate(sourceAnchorDate)} to move.`
    );
  }

  const label = makeDockTitle(incomingDays, effectiveScope, peTeachers);
  return computePlaceSequencePlan({
    calendar,
    yearConfig,
    entries,
    targetStartDate,
    incomingDays,
    teacherScope: effectiveScope,
    teacherId,
    externalLockedEntries,
    dropMode,
    vacateSourceDates: validSourceDates,
    summary: `Moved "${label}" (${incomingDays.length}d) to ${formatShortDate(targetStartDate)}`,
    undoLabel: `Move "${label}" to ${formatShortDate(targetStartDate)}`,
  });
}

/**
 * Places a parked Lesson Dock item onto a target calendar date.
 */
export function computeDockToCalendarPlacePlan(params: {
  calendar: CalendarDoc;
  yearConfig: SchoolYearConfigDoc;
  entries: EntryDoc[];
  dockItem: LessonDockItemDoc;
  targetStartDate: string;
  dropMode: ArrangeDropMode;
  teacherId?: string;
  externalLockedEntries?: EntryDoc[];
}): ArrangeExecutionPlan {
  const {
    calendar,
    yearConfig,
    entries,
    dockItem,
    targetStartDate,
    dropMode,
    teacherId,
    externalLockedEntries,
  } = params;
  const isPe = isPeSharedTeachersCourse(calendar);
  const effectiveScope: TeacherScope = !teacherId && isPe ? dockItem.teacherScope : 'all';

  return computePlaceSequencePlan({
    calendar,
    yearConfig,
    entries,
    targetStartDate,
    incomingDays: dockItem.days,
    teacherScope: effectiveScope,
    teacherId,
    externalLockedEntries,
    dropMode,
    consumedDockItem: dockItem,
    summary: `Placed "${dockItem.title}" (${dockItem.days.length}d) on ${formatShortDate(targetStartDate)}`,
    undoLabel: `Place "${dockItem.title}"`,
  });
}

/**
 * Converts a saved ArrangeUndoSnapshot back into exact inverse operations.
 */
export function buildUndoOperationsFromSnapshot(snapshot: ArrangeUndoSnapshot): {
  entryOps: BatchEntryOperation[];
  dockCreates: DockCreatePayload[];
  dockDeletes: string[];
} {
  const entryOps: BatchEntryOperation[] = snapshot.entrySnapshots.map((snap) => {
    if (!snap.previousEntry) {
      return { kind: 'delete', date: snap.date };
    }
    const prev = snap.previousEntry;
    const cleanLinks = sanitizeLessonLinks(prev.links);
    return {
      kind: 'set',
      date: prev.date,
      topic: prev.topic || '',
      notes: prev.notes || '',
      dayTag: prev.dayTag || '',
      ...(cleanLinks.length > 0 ? { links: cleanLinks } : {}),
      standardIds: [...(prev.standardIds || [])],
      ...(Array.isArray(prev.johnsonStandardIds)
        ? { johnsonStandardIds: [...prev.johnsonStandardIds] }
        : {}),
      ...(Array.isArray(prev.sancenStandardIds)
        ? { sancenStandardIds: [...prev.sancenStandardIds] }
        : {}),
      ...(prev.labRoom ? { labRoom: prev.labRoom } : {}),
      ...(Array.isArray(prev.labEquipmentIds) && prev.labEquipmentIds.length > 0
        ? { labEquipmentIds: [...prev.labEquipmentIds] }
        : {}),
      dateLocked: isEntryDateLocked(prev),
    };
  });

  const dockCreates: DockCreatePayload[] = snapshot.deletedDockItems.map((item) => ({
    id: item.id,
    calendarId: item.calendarId,
    schoolYear: item.schoolYear,
    title: item.title,
    teacherScope: item.teacherScope,
    ...(item.teacherId ? { teacherId: item.teacherId } : {}),
    ...(item.sourceStartDate ? { sourceStartDate: item.sourceStartDate } : {}),
    days: item.days,
  }));

  const dockDeletes = [...snapshot.createdDockIds];

  return { entryOps, dockCreates, dockDeletes };
}

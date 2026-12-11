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
  formatShortDate,
  getDatesInRange,
  getLockableAssessmentTags,
  getSchoolYearDateBounds,
  hasLockableAssessmentTag,
  isEntryDateLocked,
  sanitizeLessonLinks,
} from './calendarUtils';

export type ArrangeUnitMode = 'single' | 'block';
export type ArrangeDropMode = 'swap' | 'bump' | 'dock';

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
  _scope: TeacherScope = 'all'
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

export function extractDockPayloadFromEntry(
  entry: EntryDoc,
  _scope: TeacherScope = 'all'
): LessonDockDayPayload {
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

function makeDockTitle(days: LessonDockDayPayload[]): string {
  const firstTopic = days.find((d) => d.topic.trim())?.topic.trim();
  const firstTag = days.find((d) => d.dayTag.trim())?.dayTag.trim();
  const base = firstTopic || firstTag || 'Untitled Lesson';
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

function applyPayloadToWorking(payload: LessonDockDayPayload): WorkingEntryData {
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
  const { calendar, anchorDate, entries, yearConfig, unitMode } = params;
  if (unitMode === 'single') {
    return [anchorDate];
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
    teacherId,
    externalLockedEntries = [],
    dropMode,
    vacateSourceDates = [],
    consumedDockItem,
    summary,
    undoLabel,
  } = params;

  const effectiveScope: TeacherScope = 'all';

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
    workingByDate.delete(srcDate);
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
    return Boolean(
      w.topic.trim() ||
        w.notes.trim() ||
        w.dayTag.trim() ||
        (w.links?.length || 0) > 0 ||
        w.standardIds.length > 0 ||
        (w.labEquipmentIds?.length || 0) > 0
    );
  };

  const extractSliceFromWorking = (w: WorkingEntryData): LessonDockDayPayload => {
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
  };

  // 5. Collect displaced slices currently sitting on targetSlots BEFORE overwriting.
  // Note: Source dates were vacated in Step 4 so overlapping block moves don't treat
  // the moved block's own days as displaced.
  const displaced: Array<{ origDate: string; slice: LessonDockDayPayload }> = [];
  for (const slotDate of targetSlots) {
    if (!hasContentAtSlotForScope(slotDate)) continue;
    const w = workingByDate.get(slotDate)!;
    displaced.push({
      origDate: slotDate,
      slice: extractSliceFromWorking(w),
    });
  }

  // 5b. For Swap Places on calendar-to-calendar moves, pair non-overlapping target
  // slots (T \ V) 1-to-1 with freed source slots (V \ T) BEFORE Step 6 overwrites T.
  const vacateSet = new Set(vacateSourceDates);
  const targetSet = new Set(targetSlots);
  const freedSourceSlots = vacateSourceDates.filter((d) => !targetSet.has(d));
  const swapTargetSlots = targetSlots.filter((d) => !vacateSet.has(d));
  const swapPairs: Array<{
    origDate: string;
    destDate: string;
    slice: LessonDockDayPayload | null;
  }> = [];
  if (dropMode === 'swap' && vacateSourceDates.length > 0) {
    const pairCount = Math.min(freedSourceSlots.length, swapTargetSlots.length);
    for (let i = 0; i < pairCount; i++) {
      const origDate = swapTargetSlots[i];
      const destDate = freedSourceSlots[i];
      const existing = originalByDate.get(origDate);
      const slice =
        existing && entryHasContentForScope(existing, effectiveScope)
          ? extractSliceFromWorking(entryToWorking(existing))
          : null;
      swapPairs.push({ origDate, destDate, slice });
    }
  }

  // 6. Write incoming days onto targetSlots
  targetSlots.forEach((slotDate, idx) => {
    workingByDate.set(slotDate, applyPayloadToWorking(incomingDays[idx]));
  });

  let resolvedSummary = summary;
  let resolvedUndoLabel = undoLabel;

  // 7. Handle displaced items according to dropMode ('swap' vs 'dock' vs 'bump')
  if (dropMode === 'swap' && vacateSourceDates.length > 0) {
    const swappedSlices: LessonDockDayPayload[] = [];
    for (const pair of swapPairs) {
      if (!pair.slice) continue;
      swappedSlices.push(pair.slice);
      workingByDate.set(pair.destDate, applyPayloadToWorking(pair.slice));

      if (hasLockableAssessmentTag(pair.slice.dayTag) && pair.destDate > pair.origDate) {
        affectedAssessments.push({
          date: pair.origDate,
          newDate: pair.destDate,
          tags: getLockableAssessmentTags(pair.slice.dayTag),
          topic: pair.slice.topic,
          outcome: 'pushed-back',
        });
      }
    }

    if (swappedSlices.length > 0) {
      const sourceLabel = makeDockTitle(incomingDays);
      const targetLabel = makeDockTitle(swappedSlices);
      if (incomingDays.length === 1 && swappedSlices.length === 1) {
        resolvedSummary = `Swapped "${sourceLabel}" (${formatShortDate(
          vacateSourceDates[0]
        )}) with "${targetLabel}" (${formatShortDate(targetStartDate)})`;
      } else {
        resolvedSummary = `Swapped "${sourceLabel}" (${incomingDays.length}d) with "${targetLabel}"`;
      }
      resolvedUndoLabel = `Swap "${sourceLabel}" & "${targetLabel}"`;
    }
  } else if (displaced.length > 0) {
    if (dropMode === 'dock' || dropMode === 'swap') {
      // Group contiguous displaced items into one or multiple clean Lesson Dock cards?
      // If a contiguous multi-day series was displaced, keep it grouped nicely or create one dock item per displaced run
      const dockId = makeDockId();
      const daysPayload = displaced.map((d) => d.slice);
      dockCreates.push({
        id: dockId,
        calendarId: calendar.id,
        schoolYear: calendar.schoolYear,
        title: makeDockTitle(daysPayload),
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

        workingByDate.set(destDate, applyPayloadToWorking(current.slice));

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
    summary: resolvedSummary,
    undoLabel: resolvedUndoLabel,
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
  const { calendar, yearConfig, entries, anchorDate, unitMode, teacherId } = params;
  const effectiveScope: TeacherScope = 'all';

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
    if (!srcEntry || !entryHasContentForScope(srcEntry, effectiveScope)) {
      continue;
    }
    if (isEntryDateLocked(srcEntry)) {
      const tags = getLockableAssessmentTags(srcEntry.dayTag).join(' + ');
      return emptyBlockedPlan(
        calendar.id,
        `Cannot dock ${tags} on ${formatShortDate(srcDate)} because its date is locked.`
      );
    }
    const payload = extractDockPayloadFromEntry(srcEntry, effectiveScope);
    daysPayload.push(payload);
    if (hasLockableAssessmentTag(payload.dayTag)) {
      affectedAssessments.push({
        date: srcDate,
        tags: getLockableAssessmentTags(payload.dayTag),
        topic: payload.topic,
        outcome: 'moved-to-dock',
      });
    }

    workingByDate.delete(srcDate);
  }

  if (daysPayload.length === 0) {
    return emptyBlockedPlan(
      calendar.id,
      `There is no saved lesson content on ${formatShortDate(anchorDate)} to move to Lesson Dock.`
    );
  }

  const title = makeDockTitle(daysPayload);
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
    teacherId,
    externalLockedEntries,
  } = params;

  const effectiveScope: TeacherScope = 'all';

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
    if (!entry || !entryHasContentForScope(entry, effectiveScope)) continue;
    validSourceDates.push(d);
    incomingDays.push(extractDockPayloadFromEntry(entry, effectiveScope));
  }

  if (incomingDays.length === 0) {
    return emptyBlockedPlan(
      calendar.id,
      `No saved lesson content on ${formatShortDate(sourceAnchorDate)} to move.`
    );
  }

  const label = makeDockTitle(incomingDays);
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
  const effectiveScope: TeacherScope = 'all';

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

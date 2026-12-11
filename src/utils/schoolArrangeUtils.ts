import type { SchoolEventDoc, SchoolYearConfigDoc } from '../types/pacing';
import {
  formatShortDate,
  getDatesInRange,
  getSchoolYearDateBounds,
} from './calendarUtils';

export type SchoolArrangeUnitMode = 'single' | 'block';
export type SchoolArrangeUnitPreference = 'ask' | 'single' | 'block';
export type SchoolArrangeDropMode = 'swap' | 'stack' | 'bump';

export interface SchoolEventDateUpdate {
  eventId: string;
  dates: string[];
}

export interface SchoolArrangeUndoSnapshot {
  id: string;
  label: string;
  schoolYear: string;
  previousEvents: SchoolEventDateUpdate[];
}

export interface SchoolArrangeExecutionPlan {
  summary: string;
  blockedReason?: string;
  updates: SchoolEventDateUpdate[];
  undoSnapshot: SchoolArrangeUndoSnapshot;
}

function emptyBlockedPlan(
  schoolYear: string,
  blockedReason: string
): SchoolArrangeExecutionPlan {
  return {
    summary: '',
    blockedReason,
    updates: [],
    undoSnapshot: {
      id: `school_blocked_${Date.now()}`,
      label: '',
      schoolYear,
      previousEvents: [],
    },
  };
}

function diffCalendarDays(fromIso: string, toIso: string): number {
  const [fy, fm, fd] = fromIso.split('-').map(Number);
  const [ty, tm, td] = toIso.split('-').map(Number);
  if (!fy || !fm || !fd || !ty || !tm || !td) return 0;
  return Math.round(
    (Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000
  );
}

function shiftCalendarIso(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  const dt = new Date(y, m - 1, d + deltaDays);
  const yy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function getSchoolInstructionalDays(yearConfig: SchoolYearConfigDoc): string[] {
  const { minDate, maxDate } = getSchoolYearDateBounds(yearConfig);
  const nonStudentSet = new Set(
    (yearConfig.nonStudentDays || []).map((d) => d.date)
  );
  return getDatesInRange(minDate, maxDate, false, minDate, maxDate, nonStudentSet);
}

function datesArraysEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function computeShiftedEventDates(params: {
  event: SchoolEventDoc;
  anchorDate: string;
  targetDate: string;
  unitMode: SchoolArrangeUnitMode;
  yearConfig: SchoolYearConfigDoc;
  instructionalDays: string[];
  instIndexMap: Map<string, number>;
  minDate: string;
  maxDate: string;
}): { dates?: string[]; error?: string } {
  const {
    event,
    anchorDate,
    targetDate,
    unitMode,
    instructionalDays,
    instIndexMap,
    minDate,
    maxDate,
    yearConfig,
  } = params;

  const sortedOrig = Array.from(new Set(event.dates || [])).sort();
  if (sortedOrig.length === 0) {
    return { error: `"${event.title}" has no dates to move.` };
  }

  if (unitMode === 'single' || sortedOrig.length === 1) {
    if (!sortedOrig.includes(anchorDate)) {
      return {
        error: `"${event.title}" is not scheduled on ${formatShortDate(anchorDate)}.`,
      };
    }
    if (targetDate === anchorDate) {
      return { dates: sortedOrig };
    }
    if (sortedOrig.includes(targetDate)) {
      return {
        error: `"${event.title}" is already scheduled on ${formatShortDate(targetDate)}.`,
      };
    }
    if (targetDate < minDate || targetDate > maxDate) {
      return {
        error: `${formatShortDate(targetDate)} is outside the ${yearConfig.label} school year.`,
      };
    }
    const next = sortedOrig
      .map((d) => (d === anchorDate ? targetDate : d))
      .sort();
    return { dates: Array.from(new Set(next)).sort() };
  }

  // Whole-event shift: preserve instructional-day spacing when both anchor, target,
  // and all event days are instructional school days; otherwise fall back to calendar day delta.
  const srcInstIdx = instIndexMap.get(anchorDate);
  const dstInstIdx = instIndexMap.get(targetDate);
  const allOrigAreInst = sortedOrig.every((d) => instIndexMap.has(d));

  if (
    srcInstIdx !== undefined &&
    dstInstIdx !== undefined &&
    allOrigAreInst
  ) {
    const stepDelta = dstInstIdx - srcInstIdx;
    const shifted: string[] = [];
    for (const d of sortedOrig) {
      const idx = instIndexMap.get(d)!;
      const nextIdx = idx + stepDelta;
      if (nextIdx < 0 || nextIdx >= instructionalDays.length) {
        return {
          error: `Cannot shift "${event.title}" past the bounds of the ${yearConfig.label} school year.`,
        };
      }
      shifted.push(instructionalDays[nextIdx]);
    }
    return { dates: Array.from(new Set(shifted)).sort() };
  }

  const calDelta = diffCalendarDays(anchorDate, targetDate);
  const shiftedCal: string[] = [];
  for (const d of sortedOrig) {
    const nextIso = shiftCalendarIso(d, calDelta);
    if (nextIso < minDate || nextIso > maxDate) {
      return {
        error: `Cannot shift "${event.title}" outside the ${yearConfig.label} school year.`,
      };
    }
    shiftedCal.push(nextIso);
  }
  return { dates: Array.from(new Set(shiftedCal)).sort() };
}

export function computeSchoolEventArrangePlan(params: {
  yearConfig: SchoolYearConfigDoc;
  schoolEvents: SchoolEventDoc[];
  sourceEventId: string;
  sourceAnchorDate: string;
  targetDate: string;
  targetEventId?: string;
  unitMode: SchoolArrangeUnitMode;
  targetUnitMode?: SchoolArrangeUnitMode;
  dropMode: SchoolArrangeDropMode;
}): SchoolArrangeExecutionPlan {
  const {
    yearConfig,
    schoolEvents,
    sourceEventId,
    sourceAnchorDate,
    targetDate,
    targetEventId,
    unitMode,
    targetUnitMode: requestedTargetUnitMode,
    dropMode,
  } = params;

  const schoolYear = yearConfig.schoolYear;
  const sourceEvent = schoolEvents.find((ev) => ev.id === sourceEventId);
  if (!sourceEvent) {
    return emptyBlockedPlan(schoolYear, 'Selected school event could not be found.');
  }

  if (targetDate === sourceAnchorDate && (!targetEventId || targetEventId === sourceEventId)) {
    return emptyBlockedPlan(schoolYear, '');
  }

  const { minDate, maxDate } = getSchoolYearDateBounds(yearConfig);
  if (targetDate < minDate || targetDate > maxDate) {
    return emptyBlockedPlan(
      schoolYear,
      `${formatShortDate(targetDate)} is outside the ${yearConfig.label} school year.`
    );
  }

  const instructionalDays = getSchoolInstructionalDays(yearConfig);
  const instIndexMap = new Map<string, number>();
  instructionalDays.forEach((d, idx) => instIndexMap.set(d, idx));

  const originalDatesById = new Map<string, string[]>();
  const workingDatesById = new Map<string, string[]>();
  const eventById = new Map<string, SchoolEventDoc>();
  for (const ev of schoolEvents) {
    const clean = Array.from(new Set(ev.dates || [])).sort();
    originalDatesById.set(ev.id, clean);
    workingDatesById.set(ev.id, [...clean]);
    eventById.set(ev.id, ev);
  }

  // Compute destination dates for sourceEvent
  const sourceShift = computeShiftedEventDates({
    event: sourceEvent,
    anchorDate: sourceAnchorDate,
    targetDate,
    unitMode,
    yearConfig,
    instructionalDays,
    instIndexMap,
    minDate,
    maxDate,
  });
  if (sourceShift.error || !sourceShift.dates) {
    return emptyBlockedPlan(
      schoolYear,
      sourceShift.error || 'Unable to move this event to the chosen date.'
    );
  }
  const nextSourceDates = sourceShift.dates;

  let summary =
    unitMode === 'single' || (originalDatesById.get(sourceEvent.id)?.length || 0) <= 1
      ? `Moved "${sourceEvent.title}" from ${formatShortDate(sourceAnchorDate)} to ${formatShortDate(targetDate)}`
      : `Shifted "${sourceEvent.title}" (${nextSourceDates.length}d) to ${formatShortDate(targetDate)}`;

  if (dropMode === 'swap') {
    // Determine which event (if any) to swap with
    let swapTargetEvent: SchoolEventDoc | undefined;
    if (targetEventId && targetEventId !== sourceEvent.id) {
      swapTargetEvent = eventById.get(targetEventId);
    } else if (!targetEventId) {
      const othersOnTarget = schoolEvents.filter(
        (ev) =>
          ev.id !== sourceEvent.id &&
          (originalDatesById.get(ev.id) || []).includes(targetDate)
      );
      if (othersOnTarget.length === 1) {
        swapTargetEvent = othersOnTarget[0];
      } else if (othersOnTarget.length > 1) {
        return emptyBlockedPlan(
          schoolYear,
          `${othersOnTarget.length} events are scheduled on ${formatShortDate(targetDate)}. Drag directly onto the event bar you want to swap with, or switch "On Overlap" to Keep Both.`
        );
      }
    }

    if (swapTargetEvent) {
      if (targetDate === sourceAnchorDate) {
        return emptyBlockedPlan(
          schoolYear,
          `"${sourceEvent.title}" and "${swapTargetEvent.title}" are already on ${formatShortDate(targetDate)}.`
        );
      }
      const targetOrigLen = originalDatesById.get(swapTargetEvent.id)?.length || 0;
      const resolvedTargetUnit = requestedTargetUnitMode ?? unitMode;
      const targetUnitMode: SchoolArrangeUnitMode =
        targetOrigLen <= 1 || resolvedTargetUnit === 'single'
          ? 'single'
          : 'block';

      const targetShift = computeShiftedEventDates({
        event: swapTargetEvent,
        anchorDate: targetDate,
        targetDate: sourceAnchorDate,
        unitMode: targetUnitMode,
        yearConfig,
        instructionalDays,
        instIndexMap,
        minDate,
        maxDate,
      });
      if (targetShift.error || !targetShift.dates) {
        return emptyBlockedPlan(
          schoolYear,
          targetShift.error ||
            `Unable to swap "${swapTargetEvent.title}" to ${formatShortDate(sourceAnchorDate)}.`
        );
      }
      workingDatesById.set(swapTargetEvent.id, targetShift.dates);
      summary = `Swapped "${sourceEvent.title}" (${formatShortDate(sourceAnchorDate)}) with "${swapTargetEvent.title}" (${formatShortDate(targetDate)})`;
    }

    workingDatesById.set(sourceEvent.id, nextSourceDates);
  } else if (dropMode === 'stack') {
    workingDatesById.set(sourceEvent.id, nextSourceDates);
  } else {
    // Bump Forward: place sourceEvent on nextSourceDates, and shift any colliding dates of other events forward
    const claimedSet = new Set<string>(nextSourceDates);

    workingDatesById.set(sourceEvent.id, nextSourceDates);

    const occupiedGlobal = new Set<string>(nextSourceDates);
    const otherEvents = schoolEvents
      .filter((ev) => ev.id !== sourceEvent.id)
      .slice()
      .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.title.localeCompare(b.title));

    for (const other of otherEvents) {
      const origOtherDates = originalDatesById.get(other.id) || [];
      for (const d of origOtherDates) {
        if (!claimedSet.has(d)) {
          occupiedGlobal.add(d);
        }
      }
    }

    let bumpedCount = 0;
    for (const other of otherEvents) {
      const origOtherDates = originalDatesById.get(other.id) || [];
      const colliding = origOtherDates.filter((d) => claimedSet.has(d));
      if (colliding.length === 0) continue;

      const updatedSet = new Set(origOtherDates.filter((d) => !claimedSet.has(d)));
      for (const colDate of colliding) {
        const startIdx = instIndexMap.get(colDate);
        let candidateIdx =
          startIdx !== undefined
            ? startIdx + 1
            : instructionalDays.findIndex((d) => d > colDate);
        if (candidateIdx < 0) candidateIdx = instructionalDays.length;

        while (candidateIdx < instructionalDays.length) {
          const cand = instructionalDays[candidateIdx];
          if (!occupiedGlobal.has(cand) && !updatedSet.has(cand)) {
            break;
          }
          candidateIdx++;
        }

        if (candidateIdx >= instructionalDays.length) {
          return emptyBlockedPlan(
            schoolYear,
            `Cannot bump "${other.title}" from ${formatShortDate(colDate)} past the end of the ${yearConfig.label} school year.`
          );
        }

        const nextDate = instructionalDays[candidateIdx];
        updatedSet.add(nextDate);
        occupiedGlobal.add(nextDate);
        bumpedCount++;
      }
      workingDatesById.set(other.id, Array.from(updatedSet).sort());
    }

    if (bumpedCount > 0) {
      summary = `${summary} (bumped ${bumpedCount} overlapping ${bumpedCount === 1 ? 'date' : 'dates'})`;
    }
  }

  const updates: SchoolEventDateUpdate[] = [];
  const previousEvents: SchoolEventDateUpdate[] = [];
  for (const ev of schoolEvents) {
    const orig = originalDatesById.get(ev.id) || [];
    const next = workingDatesById.get(ev.id) || [];
    if (!datesArraysEqual(orig, next)) {
      updates.push({ eventId: ev.id, dates: next });
      previousEvents.push({ eventId: ev.id, dates: orig });
    }
  }

  return {
    summary,
    updates,
    undoSnapshot: {
      id: `school_undo_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      label: summary,
      schoolYear,
      previousEvents,
    },
  };
}

import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { ALLOWED_DOMAIN, SCHOOL_YEAR } from '../config/authConfig';
import { SEED_CALENDARS, SEED_STANDARDS } from '../data/seedData';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  VALIDATION_LIMITS,
  type CalendarCategory,
  type CalendarDoc,
  type EntryDoc,
  type NgssModel,
  type SchoolYearConfigDoc,
  type StandardDoc,
  type StandardType,
} from '../types/pacing';
import {
  buildDefaultSchoolYearConfig,
  buildInstructionalCopyPlan,
  getCourseKey,
  type ParsedStandardImportRow,
} from '../utils/calendarUtils';

export function getStaffAttribution(user: User): string {
  const name = user.displayName?.trim();
  const email = user.email?.trim();
  const raw = name && email ? `${name} (${email})` : name || email || 'Staff Member';
  return raw.slice(0, VALIDATION_LIMITS.UPDATED_BY_MAX);
}

export function slugifyCalendarId(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return base || `course-${Date.now()}`;
}

function makeStandardDocId(calendarId: string, suffix?: string): string {
  const rand = suffix || Math.random().toString(36).slice(2, 8);
  return `${calendarId}__std_${Date.now()}_${rand}`.slice(0, VALIDATION_LIMITS.ID_MAX);
}

export async function upsertStaffProfile(user: User): Promise<void> {
  if (!user.email) return;
  const path = `staffProfiles/${user.uid}`;
  try {
    await setDoc(doc(db, 'staffProfiles', user.uid), {
      uid: user.uid,
      email: user.email.trim().toLowerCase().slice(0, 120),
      displayName: (user.displayName?.trim() || user.email).slice(0, 120),
      lastSeenAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal if profile upsert hits transient issue
    console.warn(`Unable to update staff profile at ${path}`);
  }
}

export async function seedInitialDataIfNeeded(user: User): Promise<void> {
  const BATCH_CHUNK_SIZE = 15;
  const updatedBy = getStaffAttribution(user);

  // Check bootstrap marker first: once schoolYears/2026-2027 exists, initial seeding
  // has already completed so any courses intentionally deleted by an admin stay deleted.
  const defaultYearPath = `schoolYears/${SCHOOL_YEAR}`;
  let yearExistedBefore = false;
  try {
    const yearSnap = await getDoc(doc(db, 'schoolYears', SCHOOL_YEAR));
    yearExistedBefore = yearSnap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, defaultYearPath);
  }

  if (yearExistedBefore) {
    return;
  }

  let existingCalIds = new Set<string>();
  try {
    const existingCalSnap = await getDocs(
      query(collection(db, 'calendars'), where('schoolYear', '==', SCHOOL_YEAR))
    );
    existingCalIds = new Set(existingCalSnap.docs.map((d) => d.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'calendars');
  }

  const missingCalendars = SEED_CALENDARS.filter((c) => !existingCalIds.has(c.id));
  const newlySeededCalIds = new Set(missingCalendars.map((c) => c.id));

  if (missingCalendars.length > 0) {
    try {
      for (let i = 0; i < missingCalendars.length; i += BATCH_CHUNK_SIZE) {
        const chunk = missingCalendars.slice(i, i + BATCH_CHUNK_SIZE);
        const batch = writeBatch(db);
        for (const cal of chunk) {
          const ref = doc(db, 'calendars', cal.id);
          batch.set(ref, {
            id: cal.id,
            courseKey: cal.id,
            name: cal.name.slice(0, VALIDATION_LIMITS.CALENDAR_NAME_MAX),
            category: cal.category,
            isScience: cal.isScience,
            ...(cal.isCombo
              ? {
                  isCombo: true,
                  ...(cal.comboGrades
                    ? {
                        comboGrades: cal.comboGrades.slice(
                          0,
                          VALIDATION_LIMITS.CALENDAR_COMBO_GRADES_MAX
                        ),
                      }
                    : {}),
                }
              : {}),
            order: cal.order,
            schoolYear: SCHOOL_YEAR,
            createdByUid: user.uid,
            updatedBy,
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'calendars');
    }
  }

  if (newlySeededCalIds.size > 0) {
    let existingStdIds = new Set<string>();
    try {
      const existingStdSnap = await getDocs(
        query(collection(db, 'standards'), where('schoolYear', '==', SCHOOL_YEAR))
      );
      existingStdIds = new Set(existingStdSnap.docs.map((d) => d.id));
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'standards');
    }

    const missingStandards = SEED_STANDARDS.filter(
      (std) => newlySeededCalIds.has(std.calendarId) && !existingStdIds.has(std.id)
    );
    if (missingStandards.length > 0) {
      try {
        for (let i = 0; i < missingStandards.length; i += BATCH_CHUNK_SIZE) {
          const chunk = missingStandards.slice(i, i + BATCH_CHUNK_SIZE);
          const batch = writeBatch(db);
          for (const std of chunk) {
            const ref = doc(db, 'standards', std.id);
            batch.set(ref, {
              calendarId: std.calendarId,
              code: std.code.slice(0, VALIDATION_LIMITS.STANDARD_CODE_MAX),
              description: std.description.slice(0, VALIDATION_LIMITS.STANDARD_DESC_MAX),
              gradeLevel: std.gradeLevel.slice(0, VALIDATION_LIMITS.STANDARD_GRADE_MAX),
              domain: std.domain.slice(0, VALIDATION_LIMITS.STANDARD_DOMAIN_MAX),
              type: std.type,
              ngssModel: std.ngssModel,
              schoolYear: SCHOOL_YEAR,
              updatedBy,
              updatedByUid: user.uid,
              updatedAt: serverTimestamp(),
            });
          }
          await batch.commit();
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, 'standards');
      }
    }
  }

  // Write the 2026-2027 schoolYears config doc last as the bootstrap completion marker
  try {
    const defaults = buildDefaultSchoolYearConfig(SCHOOL_YEAR);
    await setDoc(doc(db, 'schoolYears', SCHOOL_YEAR), {
      ...defaults,
      updatedBy,
      updatedByUid: user.uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, defaultYearPath);
  }
}

export async function saveSchoolYearConfig(
  user: User,
  config: Omit<SchoolYearConfigDoc, 'updatedBy' | 'updatedByUid' | 'updatedAt'>
): Promise<void> {
  const path = `schoolYears/${config.schoolYear}`;
  try {
    const cleanNonStudentDays = config.nonStudentDays
      .slice(0, VALIDATION_LIMITS.NON_STUDENT_DAYS_MAX)
      .map((d) => ({
        date: d.date,
        type: d.type,
        label: d.label.trim().slice(0, VALIDATION_LIMITS.NON_STUDENT_LABEL_MAX) || 'No School',
      }))
      .sort((a, b) => a.date.localeCompare(b.date));

    await setDoc(doc(db, 'schoolYears', config.schoolYear), {
      schoolYear: config.schoolYear,
      label: config.label.trim().slice(0, 32),
      startMonth: config.startMonth,
      endMonth: config.endMonth,
      quarters: config.quarters,
      nonStudentDays: cleanNonStudentDays,
      updatedBy: getStaffAttribution(user),
      updatedByUid: user.uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export interface YearBundle {
  config: SchoolYearConfigDoc;
  calendars: CalendarDoc[];
  standards: StandardDoc[];
  entries: EntryDoc[];
}

export async function fetchYearBundle(schoolYear: string): Promise<YearBundle> {
  try {
    const [yearSnap, calSnap, stdSnap, entrySnap] = await Promise.all([
      getDoc(doc(db, 'schoolYears', schoolYear)),
      getDocs(query(collection(db, 'calendars'), where('schoolYear', '==', schoolYear))),
      getDocs(query(collection(db, 'standards'), where('schoolYear', '==', schoolYear))),
      getDocs(query(collection(db, 'entries'), where('schoolYear', '==', schoolYear))),
    ]);

    const config: SchoolYearConfigDoc = yearSnap.exists()
      ? (yearSnap.data() as SchoolYearConfigDoc)
      : {
          ...buildDefaultSchoolYearConfig(schoolYear),
          updatedBy: 'System',
          updatedByUid: 'system',
        };

    const calendars = calSnap.docs
      .map((d) => ({ ...(d.data() as Omit<CalendarDoc, 'id'>), id: d.id }))
      .sort((a, b) => a.order - b.order);

    const standards = stdSnap.docs
      .map((d) => ({ ...(d.data() as Omit<StandardDoc, 'id'>), id: d.id }))
      .sort((a, b) => a.code.localeCompare(b.code));

    const entries = entrySnap.docs.map((d) => ({
      ...(d.data() as Omit<EntryDoc, 'id'>),
      id: d.id,
    }));

    return { config, calendars, standards, entries };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `schoolYears/${schoolYear}`);
  }
}

export async function createNewSchoolYear(params: {
  user: User;
  targetConfig: Omit<SchoolYearConfigDoc, 'updatedBy' | 'updatedByUid' | 'updatedAt'>;
  sourceSchoolYear: string;
  copyMode: 'clean-slate' | 'copy-pacing';
}): Promise<{ calendarsCreated: number; standardsCreated: number; entriesCreated: number }> {
  const { user, targetConfig, sourceSchoolYear, copyMode } = params;
  const targetYear = targetConfig.schoolYear;
  const updatedBy = getStaffAttribution(user);

  const sourceBundle = await fetchYearBundle(sourceSchoolYear);
  const existingTargetSnap = await getDocs(
    query(collection(db, 'calendars'), where('schoolYear', '==', targetYear))
  );
  const existingTargetCalIds = new Set(existingTargetSnap.docs.map((d) => d.id));

  // 1. Save target schoolYearConfig
  await saveSchoolYearConfig(user, targetConfig);

  // 2. Create calendars (preserving courseKey across years)
  const calendarIdMap = new Map<string, string>();
  const newCalendarsPayload: Array<{
    id: string;
    courseKey: string;
    name: string;
    category: CalendarCategory;
    isScience: boolean;
    isCombo?: boolean;
    comboGrades?: string;
    teacher1Name?: string;
    teacher2Name?: string;
    order: number;
  }> = [];

  for (const srcCal of sourceBundle.calendars) {
    const courseKey = getCourseKey(srcCal);
    const newCalId = `${targetYear}__${courseKey}`.slice(0, VALIDATION_LIMITS.ID_MAX);
    calendarIdMap.set(srcCal.id, newCalId);
    if (!existingTargetCalIds.has(newCalId)) {
      const cleanComboGrades =
        typeof srcCal.comboGrades === 'string'
          ? srcCal.comboGrades
              .trim()
              .slice(0, VALIDATION_LIMITS.CALENDAR_COMBO_GRADES_MAX)
          : '';
      const cleanTeacher1 =
        typeof srcCal.teacher1Name === 'string'
          ? srcCal.teacher1Name
              .replace(/:/g, '')
              .trim()
              .slice(0, VALIDATION_LIMITS.CALENDAR_TEACHER_NAME_MAX)
          : '';
      const cleanTeacher2 =
        typeof srcCal.teacher2Name === 'string'
          ? srcCal.teacher2Name
              .replace(/:/g, '')
              .trim()
              .slice(0, VALIDATION_LIMITS.CALENDAR_TEACHER_NAME_MAX)
          : '';
      newCalendarsPayload.push({
        id: newCalId,
        courseKey,
        name: srcCal.name.slice(0, VALIDATION_LIMITS.CALENDAR_NAME_MAX),
        category: srcCal.category,
        isScience: srcCal.isScience,
        ...(typeof srcCal.isCombo === 'boolean' ? { isCombo: srcCal.isCombo } : {}),
        ...(cleanComboGrades ? { comboGrades: cleanComboGrades } : {}),
        ...(cleanTeacher1 ? { teacher1Name: cleanTeacher1 } : {}),
        ...(cleanTeacher2 ? { teacher2Name: cleanTeacher2 } : {}),
        order: srcCal.order,
      });
    }
  }

  for (let i = 0; i < newCalendarsPayload.length; i += 15) {
    const chunk = newCalendarsPayload.slice(i, i + 15);
    const batch = writeBatch(db);
    for (const cal of chunk) {
      batch.set(doc(db, 'calendars', cal.id), {
        id: cal.id,
        courseKey: cal.courseKey,
        name: cal.name,
        category: cal.category,
        isScience: cal.isScience,
        ...(typeof cal.isCombo === 'boolean' ? { isCombo: cal.isCombo } : {}),
        ...(cal.comboGrades ? { comboGrades: cal.comboGrades } : {}),
        ...(cal.teacher1Name ? { teacher1Name: cal.teacher1Name } : {}),
        ...(cal.teacher2Name ? { teacher2Name: cal.teacher2Name } : {}),
        order: cal.order,
        schoolYear: targetYear,
        createdByUid: user.uid,
        updatedBy,
        updatedAt: serverTimestamp(),
      });
    }
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'calendars');
    }
  }

  // 3. Clone all standards with their Essential/Supporting/Prerequisite/NGSS classifications
  const existingTargetStdSnap = await getDocs(
    query(collection(db, 'standards'), where('schoolYear', '==', targetYear))
  );
  const existingByCalAndCode = new Map<string, string>();
  for (const d of existingTargetStdSnap.docs) {
    const data = d.data() as StandardDoc;
    existingByCalAndCode.set(
      `${data.calendarId}__${data.code.trim().toLowerCase()}`,
      d.id
    );
  }

  const standardIdMap = new Map<string, string>();
  const standardsToCreate: Array<{
    newId: string;
    calendarId: string;
    sourceStandardId: string;
    std: StandardDoc;
  }> = [];

  sourceBundle.standards.forEach((srcStd, idx) => {
    const targetCalId = calendarIdMap.get(srcStd.calendarId);
    if (!targetCalId) return;

    const existingId = existingByCalAndCode.get(
      `${targetCalId}__${srcStd.code.trim().toLowerCase()}`
    );
    if (existingId) {
      standardIdMap.set(srcStd.id, existingId);
      return;
    }

    const newStdId = `${targetCalId}__s${idx}_${Math.random().toString(36).slice(2, 6)}`.slice(
      0,
      VALIDATION_LIMITS.ID_MAX
    );
    standardIdMap.set(srcStd.id, newStdId);
    standardsToCreate.push({
      newId: newStdId,
      calendarId: targetCalId,
      sourceStandardId: srcStd.id,
      std: srcStd,
    });
  });

  // 4a. Prepare copied pacing plan first so newly copied standards inherit exact plannedDays
  const allPlannedWrites: Array<{
    calendarId: string;
    date: string;
    topic: string;
    notes: string;
    dayTag: string;
    standardIds: string[];
    johnsonStandardIds?: string[];
    sancenStandardIds?: string[];
  }> = [];
  const copiedDaysByNewStdId = new Map<string, number>();

  if (copyMode === 'copy-pacing') {
    const entriesBySourceCal = new Map<string, EntryDoc[]>();
    for (const entry of sourceBundle.entries) {
      const list = entriesBySourceCal.get(entry.calendarId) || [];
      list.push(entry);
      entriesBySourceCal.set(entry.calendarId, list);
    }

    for (const srcCal of sourceBundle.calendars) {
      const targetCalId = calendarIdMap.get(srcCal.id);
      if (!targetCalId) continue;
      const srcEntries = entriesBySourceCal.get(srcCal.id) || [];
      const plan = buildInstructionalCopyPlan(
        srcEntries,
        sourceBundle.config,
        targetConfig,
        standardIdMap
      );
      for (const p of plan) {
        allPlannedWrites.push({ calendarId: targetCalId, ...p });
        for (const newStdId of p.standardIds) {
          copiedDaysByNewStdId.set(newStdId, (copiedDaysByNewStdId.get(newStdId) || 0) + 1);
        }
      }
    }
  }

  for (let i = 0; i < standardsToCreate.length; i += 15) {
    const chunk = standardsToCreate.slice(i, i + 15);
    const batch = writeBatch(db);
    for (const item of chunk) {
      const copiedCount = copiedDaysByNewStdId.get(item.newId) || 0;
      const rawPlanned =
        typeof item.std.plannedDays === 'number' && Number.isFinite(item.std.plannedDays)
          ? item.std.plannedDays
          : copyMode === 'copy-pacing' && copiedCount > 0
          ? copiedCount
          : null;
      const plannedDaysPayload =
        rawPlanned !== null
          ? {
              plannedDays: Math.min(
                Math.max(0, Math.round(rawPlanned)),
                VALIDATION_LIMITS.STANDARD_PLANNED_DAYS_MAX
              ),
            }
          : {};
      batch.set(doc(db, 'standards', item.newId), {
        calendarId: item.calendarId,
        sourceStandardId: item.sourceStandardId,
        code: item.std.code.slice(0, VALIDATION_LIMITS.STANDARD_CODE_MAX),
        description: item.std.description.slice(0, VALIDATION_LIMITS.STANDARD_DESC_MAX),
        gradeLevel: item.std.gradeLevel.slice(0, VALIDATION_LIMITS.STANDARD_GRADE_MAX),
        domain: item.std.domain.slice(0, VALIDATION_LIMITS.STANDARD_DOMAIN_MAX),
        type: item.std.type,
        ngssModel: item.std.ngssModel,
        ...plannedDaysPayload,
        schoolYear: targetYear,
        updatedBy,
        updatedByUid: user.uid,
        updatedAt: serverTimestamp(),
      });
    }
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'standards');
    }
  }

  // 4b. Write copied pacing entries mapped onto instructional days
  let entriesCreated = 0;
  if (copyMode === 'copy-pacing') {
    for (let i = 0; i < allPlannedWrites.length; i += 15) {
      const chunk = allPlannedWrites.slice(i, i + 15);
      const batch = writeBatch(db);
      for (const item of chunk) {
        const entryId = `${item.calendarId}__${item.date}`;
        batch.set(doc(db, 'entries', entryId), {
          calendarId: item.calendarId,
          date: item.date,
          topic: item.topic.slice(0, VALIDATION_LIMITS.ENTRY_TOPIC_MAX),
          notes: item.notes.slice(0, VALIDATION_LIMITS.ENTRY_NOTES_MAX),
          dayTag: item.dayTag.slice(0, VALIDATION_LIMITS.ENTRY_DAY_TAG_MAX),
          standardIds: item.standardIds.slice(0, VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX),
          ...(Array.isArray(item.johnsonStandardIds)
            ? {
                johnsonStandardIds: item.johnsonStandardIds.slice(
                  0,
                  VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX
                ),
              }
            : {}),
          ...(Array.isArray(item.sancenStandardIds)
            ? {
                sancenStandardIds: item.sancenStandardIds.slice(
                  0,
                  VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX
                ),
              }
            : {}),
          schoolYear: targetYear,
          updatedBy,
          updatedByUid: user.uid,
          updatedAt: serverTimestamp(),
        });
      }
      try {
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, 'entries');
      }
      entriesCreated += chunk.length;
    }
  }

  return {
    calendarsCreated: newCalendarsPayload.length,
    standardsCreated: standardsToCreate.length,
    entriesCreated,
  };
}

export async function copyCoursePacingFromPriorYear(params: {
  user: User;
  sourceCalendarId: string;
  sourceSchoolYear: string;
  targetCalendarId: string;
  targetSchoolYear: string;
  sourceConfig: SchoolYearConfigDoc;
  targetConfig: SchoolYearConfigDoc;
  targetStandards: StandardDoc[];
  overrideTargetStartDate?: string;
}): Promise<number> {
  const {
    user,
    sourceCalendarId,
    sourceSchoolYear,
    targetCalendarId,
    targetSchoolYear,
    sourceConfig,
    targetConfig,
    targetStandards,
    overrideTargetStartDate,
  } = params;

  const sourceBundle = await fetchYearBundle(sourceSchoolYear);
  const srcStandards = sourceBundle.standards.filter((s) => s.calendarId === sourceCalendarId);
  const srcEntries = sourceBundle.entries.filter((e) => e.calendarId === sourceCalendarId);

  const targetBySourceId = new Map<string, string>();
  const targetByCode = new Map<string, string>();
  for (const tStd of targetStandards) {
    if (tStd.calendarId !== targetCalendarId) continue;
    if (tStd.sourceStandardId) {
      targetBySourceId.set(tStd.sourceStandardId, tStd.id);
    }
    targetByCode.set(tStd.code.trim().toLowerCase(), tStd.id);
  }

  const standardIdMap = new Map<string, string>();
  for (const sStd of srcStandards) {
    const matched =
      targetBySourceId.get(sStd.id) || targetByCode.get(sStd.code.trim().toLowerCase());
    if (matched) {
      standardIdMap.set(sStd.id, matched);
    }
  }

  const plan = buildInstructionalCopyPlan(
    srcEntries,
    sourceConfig,
    targetConfig,
    standardIdMap,
    overrideTargetStartDate
  );

  const updatedBy = getStaffAttribution(user);
  try {
    for (let i = 0; i < plan.length; i += 15) {
      const chunk = plan.slice(i, i + 15);
      const batch = writeBatch(db);
      for (const item of chunk) {
        const entryId = `${targetCalendarId}__${item.date}`;
        batch.set(doc(db, 'entries', entryId), {
          calendarId: targetCalendarId,
          date: item.date,
          topic: item.topic.slice(0, VALIDATION_LIMITS.ENTRY_TOPIC_MAX),
          notes: item.notes.slice(0, VALIDATION_LIMITS.ENTRY_NOTES_MAX),
          dayTag: item.dayTag.slice(0, VALIDATION_LIMITS.ENTRY_DAY_TAG_MAX),
          standardIds: item.standardIds.slice(0, VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX),
          ...(Array.isArray(item.johnsonStandardIds)
            ? {
                johnsonStandardIds: item.johnsonStandardIds.slice(
                  0,
                  VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX
                ),
              }
            : {}),
          ...(Array.isArray(item.sancenStandardIds)
            ? {
                sancenStandardIds: item.sancenStandardIds.slice(
                  0,
                  VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX
                ),
              }
            : {}),
          schoolYear: targetSchoolYear,
          updatedBy,
          updatedByUid: user.uid,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }

    // Automatically initialize plannedDays on target standards that do not have a baseline yet
    const copiedCountByTargetStdId = new Map<string, number>();
    for (const item of plan) {
      for (const id of item.standardIds) {
        copiedCountByTargetStdId.set(id, (copiedCountByTargetStdId.get(id) || 0) + 1);
      }
    }
    const baselineUpdates: Array<{ standardId: string; plannedDays: number }> = [];
    for (const tStd of targetStandards) {
      if (tStd.calendarId !== targetCalendarId) continue;
      if (tStd.plannedDays === null || tStd.plannedDays === undefined) {
        const count = copiedCountByTargetStdId.get(tStd.id) || 0;
        if (count > 0) {
          baselineUpdates.push({ standardId: tStd.id, plannedDays: count });
        }
      }
    }
    if (baselineUpdates.length > 0) {
      await setBaselinePlannedDays(user, baselineUpdates);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'entries');
  }

  return plan.length;
}

export async function exportFullBackupPayload(): Promise<Record<string, unknown>> {
  try {
    const [yearsSnap, calSnap, stdSnap, entrySnap] = await Promise.all([
      getDocs(query(collection(db, 'schoolYears'), where('schoolYear', '>=', '2020'))),
      getDocs(query(collection(db, 'calendars'), where('schoolYear', '>=', '2020'))),
      getDocs(query(collection(db, 'standards'), where('schoolYear', '>=', '2020'))),
      getDocs(query(collection(db, 'entries'), where('schoolYear', '>=', '2020'))),
    ]);

    return {
      exportedAt: new Date().toISOString(),
      app: 'Middle School Pacing Calendar & Essential Standards Tracker',
      schoolYears: yearsSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
      calendars: calSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
      standards: stdSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
      entries: entrySnap.docs.map((d) => ({ id: d.id, ...d.data() })),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'backup');
  }
}

export interface FullBackupPayload {
  exportedAt?: string;
  app?: string;
  schoolYears: Array<Record<string, unknown>>;
  calendars: Array<Record<string, unknown>>;
  standards: Array<Record<string, unknown>>;
  entries: Array<Record<string, unknown>>;
}

export function parseFullBackupJson(rawText: string): FullBackupPayload {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('Selected file is not valid JSON.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Backup JSON must be an object.');
  }
  const obj = parsed as Record<string, unknown>;
  const schoolYears = Array.isArray(obj.schoolYears)
    ? (obj.schoolYears.filter((x) => x && typeof x === 'object') as Array<Record<string, unknown>>)
    : [];
  const calendars = Array.isArray(obj.calendars)
    ? (obj.calendars.filter((x) => x && typeof x === 'object') as Array<Record<string, unknown>>)
    : [];
  const standards = Array.isArray(obj.standards)
    ? (obj.standards.filter((x) => x && typeof x === 'object') as Array<Record<string, unknown>>)
    : [];
  const entries = Array.isArray(obj.entries)
    ? (obj.entries.filter((x) => x && typeof x === 'object') as Array<Record<string, unknown>>)
    : [];

  if (
    schoolYears.length === 0 &&
    calendars.length === 0 &&
    standards.length === 0 &&
    entries.length === 0
  ) {
    throw new Error('Backup file does not contain any school years, calendars, standards, or entries.');
  }

  return {
    exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : undefined,
    app: typeof obj.app === 'string' ? obj.app : undefined,
    schoolYears,
    calendars,
    standards,
    entries,
  };
}

export async function importFullBackupPayload(
  user: User,
  payload: FullBackupPayload,
  mode: 'missing-only' | 'merge-overwrite' = 'missing-only'
): Promise<{
  schoolYearsRestored: number;
  calendarsRestored: number;
  standardsRestored: number;
  entriesRestored: number;
}> {
  const updatedBy = getStaffAttribution(user);
  const validYearRe = /^20[2-4][0-9]-20[2-4][0-9]$/;
  const validIdRe = /^[A-Za-z0-9_-]{1,128}$/;
  const validDateRe = /^\d{4}-\d{2}-\d{2}$/;
  const validMonthRe = /^\d{4}-\d{2}$/;
  const validCategories: CalendarCategory[] = [
    '6th Grade Core',
    '7th Grade Core',
    '8th Grade Core',
    'VAPA',
    'PE',
    'SDC',
  ];
  const validTypes: StandardType[] = ['essential', 'supporting', 'prerequisite', 'unassigned'];
  const validNgss: NgssModel[] = ['integrated', 'discipline-specific', 'both', 'none'];

  const [existingYearsSnap, existingCalsSnap, existingStdsSnap, existingEntriesSnap] =
    await Promise.all([
      getDocs(query(collection(db, 'schoolYears'), where('schoolYear', '>=', '2020'))),
      getDocs(query(collection(db, 'calendars'), where('schoolYear', '>=', '2020'))),
      getDocs(query(collection(db, 'standards'), where('schoolYear', '>=', '2020'))),
      getDocs(query(collection(db, 'entries'), where('schoolYear', '>=', '2020'))),
    ]);

  const existingYearIds = new Set(existingYearsSnap.docs.map((d) => d.id));
  const existingCalIds = new Set(existingCalsSnap.docs.map((d) => d.id));
  const existingStdIds = new Set(existingStdsSnap.docs.map((d) => d.id));
  const existingEntryIds = new Set(existingEntriesSnap.docs.map((d) => d.id));

  let schoolYearsRestored = 0;
  let calendarsRestored = 0;
  let standardsRestored = 0;
  let entriesRestored = 0;

  // 1. Restore schoolYears
  for (const raw of payload.schoolYears) {
    const sy = String(raw.schoolYear || raw.id || '').trim();
    if (!validYearRe.test(sy)) continue;
    if (mode === 'missing-only' && existingYearIds.has(sy)) continue;

    const defaults = buildDefaultSchoolYearConfig(sy);
    const startMonth =
      typeof raw.startMonth === 'string' && validMonthRe.test(raw.startMonth)
        ? raw.startMonth
        : defaults.startMonth;
    const endMonth =
      typeof raw.endMonth === 'string' && validMonthRe.test(raw.endMonth)
        ? raw.endMonth
        : defaults.endMonth;
    const rawQ = (raw.quarters && typeof raw.quarters === 'object'
      ? raw.quarters
      : {}) as Record<string, { start?: string; end?: string }>;
    const pickQ = (k: 'q1' | 'q2' | 'q3' | 'q4') => ({
      start:
        typeof rawQ[k]?.start === 'string' && validDateRe.test(rawQ[k].start!)
          ? rawQ[k].start!
          : defaults.quarters[k].start,
      end:
        typeof rawQ[k]?.end === 'string' && validDateRe.test(rawQ[k].end!)
          ? rawQ[k].end!
          : defaults.quarters[k].end,
    });
    const nonStudentDays = Array.isArray(raw.nonStudentDays)
      ? raw.nonStudentDays
          .filter(
            (ns): ns is { date: string; type: string; label: string } =>
              Boolean(ns && typeof ns === 'object' && validDateRe.test(String((ns as Record<string, unknown>).date || '')))
          )
          .slice(0, VALIDATION_LIMITS.NON_STUDENT_DAYS_MAX)
          .map((ns) => {
            const nsType: 'pd' | 'holiday' | 'break' =
              ns.type === 'pd' || ns.type === 'holiday' || ns.type === 'break'
                ? ns.type
                : 'holiday';
            return {
              date: ns.date,
              type: nsType,
              label:
                String(ns.label || 'No School')
                  .trim()
                  .slice(0, VALIDATION_LIMITS.NON_STUDENT_LABEL_MAX) || 'No School',
            };
          })
      : [];

    await saveSchoolYearConfig(user, {
      schoolYear: sy,
      label: (typeof raw.label === 'string' ? raw.label : defaults.label).trim().slice(0, 32) || defaults.label,
      startMonth,
      endMonth,
      quarters: {
        q1: pickQ('q1'),
        q2: pickQ('q2'),
        q3: pickQ('q3'),
        q4: pickQ('q4'),
      },
      nonStudentDays,
    });
    existingYearIds.add(sy);
    schoolYearsRestored++;
  }

  // 2. Restore calendars
  const calCreates: Array<Record<string, unknown>> = [];
  const calUpdates: Array<{ id: string; data: Record<string, unknown> }> = [];
  for (const raw of payload.calendars) {
    const id = String(raw.id || '').trim();
    const sy = String(raw.schoolYear || '').trim();
    if (!validIdRe.test(id) || !validYearRe.test(sy)) continue;
    const category = validCategories.includes(raw.category as CalendarCategory)
      ? (raw.category as CalendarCategory)
      : 'VAPA';
    const name = String(raw.name || 'Course').trim().slice(0, VALIDATION_LIMITS.CALENDAR_NAME_MAX) || 'Course';
    const isScience = Boolean(raw.isScience);
    const hasExplicitCombo = typeof raw.isCombo === 'boolean';
    const isCombo = hasExplicitCombo ? Boolean(raw.isCombo) : undefined;
    const comboGrades =
      typeof raw.comboGrades === 'string'
        ? raw.comboGrades
            .trim()
            .slice(0, VALIDATION_LIMITS.CALENDAR_COMBO_GRADES_MAX)
        : '';
    const hasTeacher1 = typeof raw.teacher1Name === 'string';
    const hasTeacher2 = typeof raw.teacher2Name === 'string';
    const teacher1Name = hasTeacher1
      ? (raw.teacher1Name as string)
          .replace(/:/g, '')
          .trim()
          .slice(0, VALIDATION_LIMITS.CALENDAR_TEACHER_NAME_MAX)
      : undefined;
    const teacher2Name = hasTeacher2
      ? (raw.teacher2Name as string)
          .replace(/:/g, '')
          .trim()
          .slice(0, VALIDATION_LIMITS.CALENDAR_TEACHER_NAME_MAX)
      : undefined;
    const order =
      typeof raw.order === 'number' && Number.isFinite(raw.order)
        ? Math.min(Math.max(0, Math.round(raw.order)), 1000)
        : 0;
    const courseKey =
      typeof raw.courseKey === 'string' && validIdRe.test(raw.courseKey.trim())
        ? raw.courseKey.trim()
        : undefined;

    if (!existingCalIds.has(id)) {
      calCreates.push({
        id,
        ...(courseKey ? { courseKey } : {}),
        name,
        category,
        isScience,
        ...(typeof isCombo === 'boolean' ? { isCombo } : {}),
        ...(comboGrades ? { comboGrades } : {}),
        ...(teacher1Name ? { teacher1Name } : {}),
        ...(teacher2Name ? { teacher2Name } : {}),
        order,
        schoolYear: sy,
        createdByUid: user.uid,
        updatedBy,
        updatedAt: serverTimestamp(),
      });
      existingCalIds.add(id);
    } else if (mode === 'merge-overwrite') {
      calUpdates.push({
        id,
        data: {
          name,
          category,
          isScience,
          ...(typeof isCombo === 'boolean' ? { isCombo } : {}),
          ...(comboGrades || isCombo === false ? { comboGrades } : {}),
          ...(teacher1Name !== undefined ? { teacher1Name } : {}),
          ...(teacher2Name !== undefined ? { teacher2Name } : {}),
          order,
          ...(courseKey ? { courseKey } : {}),
          updatedBy,
          updatedAt: serverTimestamp(),
        },
      });
    }
  }

  try {
    for (let i = 0; i < calCreates.length; i += 15) {
      const batch = writeBatch(db);
      for (const item of calCreates.slice(i, i + 15)) {
        batch.set(doc(db, 'calendars', String(item.id)), item);
      }
      await batch.commit();
      calendarsRestored += Math.min(15, calCreates.length - i);
    }
    for (let i = 0; i < calUpdates.length; i += 100) {
      const batch = writeBatch(db);
      for (const item of calUpdates.slice(i, i + 100)) {
        batch.update(doc(db, 'calendars', item.id), item.data);
      }
      await batch.commit();
      calendarsRestored += Math.min(100, calUpdates.length - i);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'calendars');
  }

  // 3. Restore standards
  const stdCreates: Array<{ id: string; data: Record<string, unknown> }> = [];
  const stdUpdates: Array<{ id: string; data: Record<string, unknown> }> = [];
  for (const raw of payload.standards) {
    const id = String(raw.id || '').trim();
    const calendarId = String(raw.calendarId || '').trim();
    const sy = String(raw.schoolYear || '').trim();
    if (!validIdRe.test(id) || !validIdRe.test(calendarId) || !validYearRe.test(sy)) continue;
    if (!existingCalIds.has(calendarId)) continue;

    const code = String(raw.code || '').trim().slice(0, VALIDATION_LIMITS.STANDARD_CODE_MAX);
    const description = String(raw.description || '')
      .trim()
      .slice(0, VALIDATION_LIMITS.STANDARD_DESC_MAX);
    const gradeLevel = String(raw.gradeLevel || '6')
      .trim()
      .slice(0, VALIDATION_LIMITS.STANDARD_GRADE_MAX) || '6';
    const domain = String(raw.domain || 'General')
      .trim()
      .slice(0, VALIDATION_LIMITS.STANDARD_DOMAIN_MAX) || 'General';
    if (!code || !description) continue;

    const type = validTypes.includes(raw.type as StandardType)
      ? (raw.type as StandardType)
      : 'unassigned';
    const ngssModel = validNgss.includes(raw.ngssModel as NgssModel)
      ? (raw.ngssModel as NgssModel)
      : 'none';
    const plannedDays = sanitizePlannedDays(
      typeof raw.plannedDays === 'number' || raw.plannedDays === null
        ? raw.plannedDays
        : undefined
    );
    const pacingNote =
      typeof raw.pacingNote === 'string'
        ? raw.pacingNote.trim().slice(0, VALIDATION_LIMITS.STANDARD_PACING_NOTE_MAX)
        : undefined;
    const sourceStandardId =
      typeof raw.sourceStandardId === 'string' && validIdRe.test(raw.sourceStandardId.trim())
        ? raw.sourceStandardId.trim()
        : undefined;

    if (!existingStdIds.has(id)) {
      stdCreates.push({
        id,
        data: {
          calendarId,
          ...(sourceStandardId ? { sourceStandardId } : {}),
          code,
          description,
          gradeLevel,
          domain,
          type,
          ngssModel,
          ...(plannedDays !== null ? { plannedDays } : {}),
          ...(pacingNote ? { pacingNote } : {}),
          schoolYear: sy,
          updatedBy,
          updatedByUid: user.uid,
          updatedAt: serverTimestamp(),
        },
      });
      existingStdIds.add(id);
    } else if (mode === 'merge-overwrite') {
      stdUpdates.push({
        id,
        data: {
          code,
          description,
          gradeLevel,
          domain,
          type,
          ngssModel,
          plannedDays,
          pacingNote: pacingNote ?? '',
          updatedBy,
          updatedByUid: user.uid,
          updatedAt: serverTimestamp(),
        },
      });
    }
  }

  try {
    for (let i = 0; i < stdCreates.length; i += 15) {
      const batch = writeBatch(db);
      for (const item of stdCreates.slice(i, i + 15)) {
        batch.set(doc(db, 'standards', item.id), item.data);
      }
      await batch.commit();
      standardsRestored += Math.min(15, stdCreates.length - i);
    }
    for (let i = 0; i < stdUpdates.length; i += 100) {
      const batch = writeBatch(db);
      for (const item of stdUpdates.slice(i, i + 100)) {
        batch.update(doc(db, 'standards', item.id), item.data);
      }
      await batch.commit();
      standardsRestored += Math.min(100, stdUpdates.length - i);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'standards');
  }

  // 4. Restore entries
  const entryCreates: Array<{ id: string; data: Record<string, unknown> }> = [];
  const entryUpdates: Array<{ id: string; data: Record<string, unknown> }> = [];
  for (const raw of payload.entries) {
    const calendarId = String(raw.calendarId || '').trim();
    const date = String(raw.date || '').trim();
    const sy = String(raw.schoolYear || '').trim();
    if (!validIdRe.test(calendarId) || !validDateRe.test(date) || !validYearRe.test(sy)) {
      continue;
    }
    if (!existingCalIds.has(calendarId)) continue;

    const entryId = `${calendarId}__${date}`;
    if (!validIdRe.test(entryId)) continue;

    const topic = String(raw.topic || '')
      .trim()
      .slice(0, VALIDATION_LIMITS.ENTRY_TOPIC_MAX);
    const notes = String(raw.notes || '')
      .trim()
      .slice(0, VALIDATION_LIMITS.ENTRY_NOTES_MAX);
    const dayTag = String(raw.dayTag || '')
      .trim()
      .slice(0, VALIDATION_LIMITS.ENTRY_DAY_TAG_MAX);
    const sanitizeStdIdList = (val: unknown) =>
      Array.isArray(val)
        ? Array.from(
            new Set(val.filter((sid): sid is string => typeof sid === 'string' && validIdRe.test(sid)))
          ).slice(0, VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX)
        : undefined;

    const standardIds = sanitizeStdIdList(raw.standardIds) ?? [];
    const johnsonStandardIds = sanitizeStdIdList(raw.johnsonStandardIds);
    const sancenStandardIds = sanitizeStdIdList(raw.sancenStandardIds);

    if (!existingEntryIds.has(entryId)) {
      entryCreates.push({
        id: entryId,
        data: {
          calendarId,
          date,
          topic,
          notes,
          dayTag,
          standardIds,
          ...(johnsonStandardIds !== undefined ? { johnsonStandardIds } : {}),
          ...(sancenStandardIds !== undefined ? { sancenStandardIds } : {}),
          schoolYear: sy,
          updatedBy,
          updatedByUid: user.uid,
          updatedAt: serverTimestamp(),
        },
      });
      existingEntryIds.add(entryId);
    } else if (mode === 'merge-overwrite') {
      entryUpdates.push({
        id: entryId,
        data: {
          topic,
          notes,
          dayTag,
          standardIds,
          ...(johnsonStandardIds !== undefined ? { johnsonStandardIds } : {}),
          ...(sancenStandardIds !== undefined ? { sancenStandardIds } : {}),
          updatedBy,
          updatedByUid: user.uid,
          updatedAt: serverTimestamp(),
        },
      });
    }
  }

  try {
    for (let i = 0; i < entryCreates.length; i += 15) {
      const batch = writeBatch(db);
      for (const item of entryCreates.slice(i, i + 15)) {
        batch.set(doc(db, 'entries', item.id), item.data);
      }
      await batch.commit();
      entriesRestored += Math.min(15, entryCreates.length - i);
    }
    for (let i = 0; i < entryUpdates.length; i += 100) {
      const batch = writeBatch(db);
      for (const item of entryUpdates.slice(i, i + 100)) {
        batch.update(doc(db, 'entries', item.id), item.data);
      }
      await batch.commit();
      entriesRestored += Math.min(100, entryUpdates.length - i);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'entries');
  }

  return {
    schoolYearsRestored,
    calendarsRestored,
    standardsRestored,
    entriesRestored,
  };
}

export interface PacingAdjustmentDecision {
  mode: 'keep_plan' | 'adjust_plan';
  note?: string;
}

export interface CalendarEntryMutationContext {
  calendarEntries: EntryDoc[];
  calendarStandards: StandardDoc[];
  pacingDecisions?: Record<string, PacingAdjustmentDecision>;
}

async function syncAutoPlannedBaselines(
  user: User,
  calendarId: string,
  simulatedStandardIdsByDate: Map<string, string[]>,
  touchedStandardIds: Set<string>,
  context: CalendarEntryMutationContext
): Promise<void> {
  const oldCounts = new Map<string, number>();
  for (const e of context.calendarEntries) {
    if (e.calendarId !== calendarId) continue;
    for (const stdId of e.standardIds) {
      oldCounts.set(stdId, (oldCounts.get(stdId) || 0) + 1);
    }
  }

  const newCounts = new Map<string, number>();
  for (const stdIds of simulatedStandardIdsByDate.values()) {
    for (const stdId of stdIds) {
      newCounts.set(stdId, (newCounts.get(stdId) || 0) + 1);
    }
  }

  const updates: Array<{
    standardId: string;
    plannedDays: number | null;
    pacingNote?: string;
  }> = [];

  for (const std of context.calendarStandards) {
    if (std.calendarId !== calendarId) continue;
    const oldC = oldCounts.get(std.id) || 0;
    const newC = newCounts.get(std.id) || 0;
    const decision = context.pacingDecisions?.[std.id];

    if (decision) {
      if (decision.mode === 'adjust_plan') {
        const nextPlanned = newC > 0 ? newC : null;
        const trimmedNote = decision.note?.trim();
        updates.push({
          standardId: std.id,
          plannedDays: nextPlanned,
          ...(trimmedNote
            ? { pacingNote: trimmedNote }
            : newC === 0 && std.pacingNote
            ? { pacingNote: '' }
            : {}),
        });
      } else {
        const hasPersistedPlan =
          std.plannedDays !== null && std.plannedDays !== undefined;
        const nextPlanned = hasPersistedPlan
          ? (std.plannedDays as number)
          : oldC;
        const trimmedNote = decision.note?.trim();
        if (!hasPersistedPlan || (trimmedNote && trimmedNote.length > 0)) {
          updates.push({
            standardId: std.id,
            plannedDays: nextPlanned,
            ...(trimmedNote ? { pacingNote: trimmedNote } : {}),
          });
        }
      }
      continue;
    }

    if (std.plannedDays !== null && std.plannedDays !== undefined) continue;

    if (oldC === 0 && newC > 0) {
      // Standard just entered on the calendar for the first time -> initial plan = newC
      updates.push({ standardId: std.id, plannedDays: newC });
    } else if (oldC > 0 && (newC !== oldC || touchedStandardIds.has(std.id))) {
      // Standard already had days before automatic tracking -> lock in prior count oldC
      updates.push({ standardId: std.id, plannedDays: oldC });
    }
  }

  if (updates.length > 0) {
    await setBaselinePlannedDays(user, updates);
  }
}

export async function saveEntry(
  user: User,
  calendarId: string,
  date: string,
  topic: string,
  notes: string,
  dayTag: string,
  standardIds: string[],
  schoolYear: string = SCHOOL_YEAR,
  context?: CalendarEntryMutationContext
): Promise<void> {
  const entryId = `${calendarId}__${date}`;
  const path = `entries/${entryId}`;
  try {
    const cleanIds = Array.from(new Set(standardIds)).slice(
      0,
      VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX
    );
    await setDoc(doc(db, 'entries', entryId), {
      calendarId,
      date,
      topic: topic.trim().slice(0, VALIDATION_LIMITS.ENTRY_TOPIC_MAX),
      notes: notes.trim().slice(0, VALIDATION_LIMITS.ENTRY_NOTES_MAX),
      dayTag: dayTag.trim().slice(0, VALIDATION_LIMITS.ENTRY_DAY_TAG_MAX),
      standardIds: cleanIds,
      schoolYear,
      updatedBy: getStaffAttribution(user),
      updatedByUid: user.uid,
      updatedAt: serverTimestamp(),
    });

    if (context) {
      const simulated = new Map<string, string[]>();
      let prevIdsForDate: string[] = [];
      for (const e of context.calendarEntries) {
        if (e.calendarId !== calendarId) continue;
        simulated.set(e.date, e.standardIds);
        if (e.date === date) prevIdsForDate = e.standardIds;
      }
      simulated.set(date, cleanIds);
      const touched = new Set<string>([...prevIdsForDate, ...cleanIds]);
      await syncAutoPlannedBaselines(user, calendarId, simulated, touched, context);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function applyEntryToDateRange(
  user: User,
  calendarId: string,
  dates: string[],
  topic: string,
  notes: string,
  dayTag: string,
  standardIds: string[],
  schoolYear: string = SCHOOL_YEAR,
  context?: CalendarEntryMutationContext,
  clearDates: string[] = []
): Promise<void> {
  const path = 'entries';
  try {
    const cleanIds = Array.from(new Set(standardIds)).slice(
      0,
      VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX
    );
    const updatedBy = getStaffAttribution(user);
    const cleanTopic = topic.trim().slice(0, VALIDATION_LIMITS.ENTRY_TOPIC_MAX);
    const cleanNotes = notes.trim().slice(0, VALIDATION_LIMITS.ENTRY_NOTES_MAX);
    const cleanDayTag = dayTag.trim().slice(0, VALIDATION_LIMITS.ENTRY_DAY_TAG_MAX);

    const dateSet = new Set(dates);
    const datesToDelete = Array.from(new Set(clearDates)).filter(
      (d) => !dateSet.has(d)
    );
    const deleteSet = new Set(datesToDelete);

    const ops: Array<{ kind: 'set' | 'delete'; date: string }> = [
      ...dates.map((date) => ({ kind: 'set' as const, date })),
      ...datesToDelete.map((date) => ({ kind: 'delete' as const, date })),
    ];

    for (let i = 0; i < ops.length; i += 15) {
      const chunk = ops.slice(i, i + 15);
      const batch = writeBatch(db);
      for (const op of chunk) {
        const entryId = `${calendarId}__${op.date}`;
        const entryRef = doc(db, 'entries', entryId);
        if (op.kind === 'set') {
          batch.set(entryRef, {
            calendarId,
            date: op.date,
            topic: cleanTopic,
            notes: cleanNotes,
            dayTag: cleanDayTag,
            standardIds: cleanIds,
            schoolYear,
            updatedBy,
            updatedByUid: user.uid,
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.delete(entryRef);
        }
      }
      await batch.commit();
    }

    if (context) {
      const simulated = new Map<string, string[]>();
      const touched = new Set<string>(cleanIds);
      for (const e of context.calendarEntries) {
        if (e.calendarId !== calendarId) continue;
        if (deleteSet.has(e.date)) {
          e.standardIds.forEach((id) => touched.add(id));
          continue;
        }
        simulated.set(e.date, e.standardIds);
        if (dateSet.has(e.date)) {
          e.standardIds.forEach((id) => touched.add(id));
        }
      }
      for (const d of dates) {
        simulated.set(d, cleanIds);
      }
      await syncAutoPlannedBaselines(user, calendarId, simulated, touched, context);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export type BatchEntryOperation =
  | {
      kind: 'set';
      date: string;
      topic: string;
      notes: string;
      dayTag: string;
      standardIds: string[];
      johnsonStandardIds?: string[];
      sancenStandardIds?: string[];
    }
  | {
      kind: 'delete';
      date: string;
    };

export async function applyBatchEntryOperations(
  user: User,
  calendarId: string,
  operations: BatchEntryOperation[],
  schoolYear: string = SCHOOL_YEAR,
  context?: CalendarEntryMutationContext
): Promise<void> {
  if (operations.length === 0) return;
  const path = 'entries';
  try {
    const updatedBy = getStaffAttribution(user);
    const dedupedByDate = new Map<string, BatchEntryOperation>();
    for (const op of operations) {
      dedupedByDate.set(op.date, op);
    }
    const finalOps = Array.from(dedupedByDate.values());

    for (let i = 0; i < finalOps.length; i += 15) {
      const chunk = finalOps.slice(i, i + 15);
      const batch = writeBatch(db);
      for (const op of chunk) {
        const entryId = `${calendarId}__${op.date}`;
        const entryRef = doc(db, 'entries', entryId);
        if (op.kind === 'set') {
          const cleanIds = Array.from(new Set(op.standardIds)).slice(
            0,
            VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX
          );
          const cleanJIds = Array.isArray(op.johnsonStandardIds)
            ? Array.from(new Set(op.johnsonStandardIds)).slice(
                0,
                VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX
              )
            : undefined;
          const cleanSIds = Array.isArray(op.sancenStandardIds)
            ? Array.from(new Set(op.sancenStandardIds)).slice(
                0,
                VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX
              )
            : undefined;
          batch.set(entryRef, {
            calendarId,
            date: op.date,
            topic: op.topic.trim().slice(0, VALIDATION_LIMITS.ENTRY_TOPIC_MAX),
            notes: op.notes.trim().slice(0, VALIDATION_LIMITS.ENTRY_NOTES_MAX),
            dayTag: op.dayTag.trim().slice(0, VALIDATION_LIMITS.ENTRY_DAY_TAG_MAX),
            standardIds: cleanIds,
            ...(cleanJIds !== undefined ? { johnsonStandardIds: cleanJIds } : {}),
            ...(cleanSIds !== undefined ? { sancenStandardIds: cleanSIds } : {}),
            schoolYear,
            updatedBy,
            updatedByUid: user.uid,
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.delete(entryRef);
        }
      }
      await batch.commit();
    }

    if (context) {
      const simulated = new Map<string, string[]>();
      const touched = new Set<string>();
      for (const e of context.calendarEntries) {
        if (e.calendarId !== calendarId) continue;
        simulated.set(e.date, e.standardIds);
      }
      for (const op of finalOps) {
        const prevIds = simulated.get(op.date) || [];
        prevIds.forEach((id) => touched.add(id));
        if (op.kind === 'delete') {
          simulated.delete(op.date);
        } else {
          const cleanIds = Array.from(new Set(op.standardIds)).slice(
            0,
            VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX
          );
          cleanIds.forEach((id) => touched.add(id));
          simulated.set(op.date, cleanIds);
        }
      }
      await syncAutoPlannedBaselines(user, calendarId, simulated, touched, context);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteEntry(
  calendarId: string,
  date: string,
  user?: User,
  context?: CalendarEntryMutationContext
): Promise<void> {
  const entryId = `${calendarId}__${date}`;
  const path = `entries/${entryId}`;
  try {
    if (user && context) {
      const simulated = new Map<string, string[]>();
      const touched = new Set<string>();
      for (const e of context.calendarEntries) {
        if (e.calendarId !== calendarId) continue;
        if (e.date === date) {
          e.standardIds.forEach((id) => touched.add(id));
          continue;
        }
        simulated.set(e.date, e.standardIds);
      }
      await syncAutoPlannedBaselines(user, calendarId, simulated, touched, context);
    }
    await deleteDoc(doc(db, 'entries', entryId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function deleteEntriesRange(
  calendarId: string,
  dates: string[],
  user?: User,
  context?: CalendarEntryMutationContext
): Promise<void> {
  const uniqueDates = Array.from(new Set(dates));
  if (uniqueDates.length === 0) return;
  const path = 'entries';
  try {
    const deleteSet = new Set(uniqueDates);
    if (user && context) {
      const simulated = new Map<string, string[]>();
      const touched = new Set<string>();
      for (const e of context.calendarEntries) {
        if (e.calendarId !== calendarId) continue;
        if (deleteSet.has(e.date)) {
          e.standardIds.forEach((id) => touched.add(id));
          continue;
        }
        simulated.set(e.date, e.standardIds);
      }
      await syncAutoPlannedBaselines(user, calendarId, simulated, touched, context);
    }

    for (let i = 0; i < uniqueDates.length; i += 100) {
      const chunk = uniqueDates.slice(i, i + 100);
      const batch = writeBatch(db);
      for (const date of chunk) {
        const entryId = `${calendarId}__${date}`;
        batch.delete(doc(db, 'entries', entryId));
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function updateStandardType(
  user: User,
  standardId: string,
  type: StandardType
): Promise<void> {
  const path = `standards/${standardId}`;
  try {
    await updateDoc(doc(db, 'standards', standardId), {
      type,
      updatedBy: getStaffAttribution(user),
      updatedByUid: user.uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

function sanitizePlannedDays(plannedDays: number | null | undefined): number | null {
  if (typeof plannedDays === 'number' && Number.isFinite(plannedDays)) {
    return Math.min(
      Math.max(0, Math.round(plannedDays)),
      VALIDATION_LIMITS.STANDARD_PLANNED_DAYS_MAX
    );
  }
  return null;
}

export async function createStandard(
  user: User,
  calendarId: string,
  data: {
    code: string;
    description: string;
    gradeLevel: string;
    domain: string;
    type: StandardType;
    ngssModel: NgssModel;
    plannedDays?: number | null;
    pacingNote?: string;
  },
  schoolYear: string = SCHOOL_YEAR
): Promise<void> {
  const standardId = makeStandardDocId(calendarId);
  const path = `standards/${standardId}`;
  try {
    const cleanPlanned = sanitizePlannedDays(data.plannedDays);
    const cleanNote = (data.pacingNote || '')
      .trim()
      .slice(0, VALIDATION_LIMITS.STANDARD_PACING_NOTE_MAX);
    await setDoc(doc(db, 'standards', standardId), {
      calendarId,
      code: data.code.trim().slice(0, VALIDATION_LIMITS.STANDARD_CODE_MAX),
      description: data.description.trim().slice(0, VALIDATION_LIMITS.STANDARD_DESC_MAX),
      gradeLevel: data.gradeLevel.trim().slice(0, VALIDATION_LIMITS.STANDARD_GRADE_MAX) || '6-8',
      domain: data.domain.trim().slice(0, VALIDATION_LIMITS.STANDARD_DOMAIN_MAX) || 'General',
      type: data.type,
      ngssModel: data.ngssModel,
      plannedDays: cleanPlanned,
      pacingNote: cleanNote,
      schoolYear,
      updatedBy: getStaffAttribution(user),
      updatedByUid: user.uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateStandard(
  user: User,
  standardId: string,
  data: {
    code: string;
    description: string;
    gradeLevel: string;
    domain: string;
    type: StandardType;
    ngssModel: NgssModel;
    plannedDays?: number | null;
    pacingNote?: string;
  }
): Promise<void> {
  const path = `standards/${standardId}`;
  try {
    const cleanPlanned = sanitizePlannedDays(data.plannedDays);
    const cleanNote = (data.pacingNote || '')
      .trim()
      .slice(0, VALIDATION_LIMITS.STANDARD_PACING_NOTE_MAX);
    await updateDoc(doc(db, 'standards', standardId), {
      code: data.code.trim().slice(0, VALIDATION_LIMITS.STANDARD_CODE_MAX),
      description: data.description.trim().slice(0, VALIDATION_LIMITS.STANDARD_DESC_MAX),
      gradeLevel: data.gradeLevel.trim().slice(0, VALIDATION_LIMITS.STANDARD_GRADE_MAX) || '6-8',
      domain: data.domain.trim().slice(0, VALIDATION_LIMITS.STANDARD_DOMAIN_MAX) || 'General',
      type: data.type,
      ngssModel: data.ngssModel,
      plannedDays: cleanPlanned,
      pacingNote: cleanNote,
      updatedBy: getStaffAttribution(user),
      updatedByUid: user.uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateStandardPacingPlan(
  user: User,
  standardId: string,
  plannedDays: number | null,
  pacingNote?: string
): Promise<void> {
  const path = `standards/${standardId}`;
  try {
    const cleanPlanned = sanitizePlannedDays(plannedDays);
    const payload: Record<string, unknown> = {
      plannedDays: cleanPlanned,
      updatedBy: getStaffAttribution(user),
      updatedByUid: user.uid,
      updatedAt: serverTimestamp(),
    };
    if (pacingNote !== undefined) {
      payload.pacingNote = pacingNote
        .trim()
        .slice(0, VALIDATION_LIMITS.STANDARD_PACING_NOTE_MAX);
    }
    await updateDoc(doc(db, 'standards', standardId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function setBaselinePlannedDays(
  user: User,
  updates: Array<{
    standardId: string;
    plannedDays: number | null;
    pacingNote?: string;
  }>
): Promise<number> {
  if (updates.length === 0) return 0;
  const path = 'standards';
  const updatedBy = getStaffAttribution(user);
  try {
    for (let i = 0; i < updates.length; i += 100) {
      const chunk = updates.slice(i, i + 100);
      const batch = writeBatch(db);
      for (const item of chunk) {
        const cleanPlanned = sanitizePlannedDays(item.plannedDays);
        const payload: Record<string, unknown> = {
          plannedDays: cleanPlanned,
          updatedBy,
          updatedByUid: user.uid,
          updatedAt: serverTimestamp(),
        };
        if (item.pacingNote !== undefined) {
          payload.pacingNote = item.pacingNote
            .trim()
            .slice(0, VALIDATION_LIMITS.STANDARD_PACING_NOTE_MAX);
        }
        batch.update(doc(db, 'standards', item.standardId), payload);
      }
      await batch.commit();
    }
    return updates.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function resetStandardPacingAndEntries(
  user: User,
  calendarId: string,
  standardId: string,
  calendarEntries: EntryDoc[],
  options: {
    removeCalendarEntries: boolean;
    deleteSoloDayEntries: boolean;
  }
): Promise<void> {
  const path = `standards/${standardId}`;
  const updatedBy = getStaffAttribution(user);
  try {
    const matchingEntries = calendarEntries.filter(
      (e) => e.calendarId === calendarId && e.standardIds.includes(standardId)
    );

    if (options.removeCalendarEntries && matchingEntries.length > 0) {
      for (let i = 0; i < matchingEntries.length; i += 150) {
        const chunk = matchingEntries.slice(i, i + 150);
        const batch = writeBatch(db);
        for (const entry of chunk) {
          const entryId = entry.id || `${calendarId}__${entry.date}`;
          const entryRef = doc(db, 'entries', entryId);
          const remainingIds = entry.standardIds.filter((id) => id !== standardId);
          if (options.deleteSoloDayEntries && remainingIds.length === 0) {
            batch.delete(entryRef);
          } else {
            const updatePayload: Record<string, unknown> = {
              standardIds: remainingIds,
              updatedBy,
              updatedByUid: user.uid,
              updatedAt: serverTimestamp(),
            };
            if (Array.isArray(entry.johnsonStandardIds)) {
              updatePayload.johnsonStandardIds = entry.johnsonStandardIds.filter(
                (id) => id !== standardId
              );
            }
            if (Array.isArray(entry.sancenStandardIds)) {
              updatePayload.sancenStandardIds = entry.sancenStandardIds.filter(
                (id) => id !== standardId
              );
            }
            batch.update(entryRef, updatePayload);
          }
        }
        await batch.commit();
      }
    }

    const nextPlanned = options.removeCalendarEntries
      ? null
      : Math.min(matchingEntries.length, VALIDATION_LIMITS.STANDARD_PLANNED_DAYS_MAX);

    await updateDoc(doc(db, 'standards', standardId), {
      plannedDays: nextPlanned,
      pacingNote: '',
      updatedBy,
      updatedByUid: user.uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteStandard(standardId: string): Promise<void> {
  const path = `standards/${standardId}`;
  try {
    await deleteDoc(doc(db, 'standards', standardId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function clearCalendarStandards(standardIds: string[]): Promise<void> {
  const path = 'standards';
  try {
    for (let i = 0; i < standardIds.length; i += 150) {
      const chunk = standardIds.slice(i, i + 150);
      const batch = writeBatch(db);
      for (const id of chunk) {
        batch.delete(doc(db, 'standards', id));
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function bulkImportStandards(
  user: User,
  calendarId: string,
  rows: ParsedStandardImportRow[],
  mode: 'append' | 'replace' = 'append',
  existingStandardIdsForCalendar: string[] = [],
  schoolYear: string = SCHOOL_YEAR
): Promise<number> {
  const path = 'standards';
  try {
    if (mode === 'replace' && existingStandardIdsForCalendar.length > 0) {
      await clearCalendarStandards(existingStandardIdsForCalendar);
    }

    const updatedBy = getStaffAttribution(user);
    for (let i = 0; i < rows.length; i += 15) {
      const chunk = rows.slice(i, i + 15);
      const batch = writeBatch(db);
      chunk.forEach((row, idx) => {
        const prefix = calendarId.slice(0, 96);
        const stdId = `${prefix}__imp_${Date.now()}_${i + idx}`.slice(
          0,
          VALIDATION_LIMITS.ID_MAX
        );
        batch.set(doc(db, 'standards', stdId), {
          calendarId,
          code: row.code.slice(0, VALIDATION_LIMITS.STANDARD_CODE_MAX),
          description: row.description.slice(0, VALIDATION_LIMITS.STANDARD_DESC_MAX),
          gradeLevel: row.gradeLevel.slice(0, VALIDATION_LIMITS.STANDARD_GRADE_MAX),
          domain: row.domain.slice(0, VALIDATION_LIMITS.STANDARD_DOMAIN_MAX),
          type: row.type,
          ngssModel: row.ngssModel,
          ...(row.plannedDays !== undefined ? { plannedDays: row.plannedDays } : {}),
          ...(row.pacingNote
            ? {
                pacingNote: row.pacingNote
                  .trim()
                  .slice(0, VALIDATION_LIMITS.STANDARD_PACING_NOTE_MAX),
              }
            : {}),
          schoolYear,
          updatedBy,
          updatedByUid: user.uid,
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
    }
    return rows.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function createCustomCalendar(
  user: User,
  name: string,
  category: CalendarCategory,
  isScience: boolean,
  nextOrder: number,
  schoolYear: string = SCHOOL_YEAR,
  options?: { isCombo?: boolean; comboGrades?: string }
): Promise<string> {
  const slug = slugifyCalendarId(name);
  const courseKey = `${slug}-${Math.random().toString(36).slice(2, 6)}`.slice(0, 80);
  const calendarId =
    schoolYear === SCHOOL_YEAR
      ? courseKey
      : `${schoolYear}__${courseKey}`.slice(0, VALIDATION_LIMITS.ID_MAX);
  const cleanComboGrades = (options?.comboGrades || '')
    .trim()
    .slice(0, VALIDATION_LIMITS.CALENDAR_COMBO_GRADES_MAX);
  const path = `calendars/${calendarId}`;
  try {
    await setDoc(doc(db, 'calendars', calendarId), {
      id: calendarId,
      courseKey,
      name: name.trim().slice(0, VALIDATION_LIMITS.CALENDAR_NAME_MAX),
      category,
      isScience,
      ...(options?.isCombo
        ? {
            isCombo: true,
            ...(cleanComboGrades ? { comboGrades: cleanComboGrades } : {}),
          }
        : {}),
      order: Math.min(Math.max(0, Math.round(nextOrder)), 1000),
      schoolYear,
      createdByUid: user.uid,
      updatedBy: getStaffAttribution(user),
      updatedAt: serverTimestamp(),
    });
    return calendarId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateCalendarDetails(
  user: User,
  calendarId: string,
  data: {
    name: string;
    category: CalendarCategory;
    isScience: boolean;
    isCombo: boolean;
    comboGrades: string;
    teacher1Name?: string;
    teacher2Name?: string;
  }
): Promise<void> {
  const path = `calendars/${calendarId}`;
  const cleanName = data.name.trim().slice(0, VALIDATION_LIMITS.CALENDAR_NAME_MAX);
  if (!cleanName) {
    throw new Error('Course name cannot be empty.');
  }
  const cleanComboGrades = data.isCombo
    ? data.comboGrades
        .trim()
        .slice(0, VALIDATION_LIMITS.CALENDAR_COMBO_GRADES_MAX)
    : '';
  const payload: Record<string, unknown> = {
    name: cleanName,
    category: data.category,
    isScience: Boolean(data.isScience),
    isCombo: Boolean(data.isCombo),
    comboGrades: cleanComboGrades,
    updatedBy: getStaffAttribution(user),
    updatedAt: serverTimestamp(),
  };
  if (data.teacher1Name !== undefined) {
    payload.teacher1Name = data.teacher1Name
      .replace(/:/g, '')
      .trim()
      .replace(/\s+/g, ' ')
      .slice(0, VALIDATION_LIMITS.CALENDAR_TEACHER_NAME_MAX);
  }
  if (data.teacher2Name !== undefined) {
    payload.teacher2Name = data.teacher2Name
      .replace(/:/g, '')
      .trim()
      .replace(/\s+/g, ' ')
      .slice(0, VALIDATION_LIMITS.CALENDAR_TEACHER_NAME_MAX);
  }
  if (
    typeof payload.teacher1Name === 'string' &&
    typeof payload.teacher2Name === 'string' &&
    payload.teacher1Name &&
    payload.teacher2Name &&
    payload.teacher1Name.toLowerCase() === payload.teacher2Name.toLowerCase()
  ) {
    throw new Error('Please enter two different teacher names.');
  }
  try {
    await updateDoc(doc(db, 'calendars', calendarId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateCalendarTeachers(
  user: User,
  calendarId: string,
  data: {
    teacher1Name: string;
    teacher2Name: string;
  }
): Promise<void> {
  const path = `calendars/${calendarId}`;
  const clean1 = data.teacher1Name
    .replace(/:/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, VALIDATION_LIMITS.CALENDAR_TEACHER_NAME_MAX);
  const clean2 = data.teacher2Name
    .replace(/:/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, VALIDATION_LIMITS.CALENDAR_TEACHER_NAME_MAX);
  if (!clean1 || !clean2) {
    throw new Error('Both teacher names must be entered.');
  }
  if (clean1.toLowerCase() === clean2.toLowerCase()) {
    throw new Error('Please enter two different teacher names.');
  }
  try {
    await updateDoc(doc(db, 'calendars', calendarId), {
      teacher1Name: clean1,
      teacher2Name: clean2,
      updatedBy: getStaffAttribution(user),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCalendar(
  calendarId: string,
  schoolYear: string = SCHOOL_YEAR
): Promise<void> {
  const path = `calendars/${calendarId}`;
  try {
    // Clean up associated standards and entries in this school year (single-field query avoids composite index)
    const [stdSnap, entrySnap] = await Promise.all([
      getDocs(query(collection(db, 'standards'), where('schoolYear', '==', schoolYear))),
      getDocs(query(collection(db, 'entries'), where('schoolYear', '==', schoolYear))),
    ]);

    const refsToDelete = [
      ...stdSnap.docs.filter((d) => d.data().calendarId === calendarId).map((d) => d.ref),
      ...entrySnap.docs.filter((d) => d.data().calendarId === calendarId).map((d) => d.ref),
    ];

    for (let i = 0; i < refsToDelete.length; i += 150) {
      const chunk = refsToDelete.slice(i, i + 150);
      const batch = writeBatch(db);
      for (const ref of chunk) {
        batch.delete(ref);
      }
      await batch.commit();
    }

    await deleteDoc(doc(db, 'calendars', calendarId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

function mergeUniqueDayTagsForConsolidation(rawTags: string[]): string {
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const raw of rawTags) {
    if (!raw) continue;
    for (const part of raw.split(/\s*[+,]\s*/)) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const upper = trimmed.toUpperCase();
      if (!seen.has(upper)) {
        seen.add(upper);
        cleaned.push(trimmed);
      }
    }
  }
  return cleaned.join(' + ').slice(0, VALIDATION_LIMITS.ENTRY_DAY_TAG_MAX);
}

/**
 * Consolidates legacy separate `7th-grade-pe` and `8th-grade-pe` courses in a school year
 * into a single `7th-8th Grade PE` (`7-8-grade-pe`) combo course, preserving and deduplicating
 * all standards and any existing paced entries. Returns the consolidated calendarId if migration
 * ran, or null if no legacy PE courses were present.
 */
export async function consolidateLegacyPeComboCourses(
  user: User,
  schoolYear: string = SCHOOL_YEAR
): Promise<string | null> {
  const updatedBy = getStaffAttribution(user);

  const calSnap = await getDocs(
    query(collection(db, 'calendars'), where('schoolYear', '==', schoolYear))
  );
  const yearCalendars = calSnap.docs.map((d) => ({
    ...(d.data() as Omit<CalendarDoc, 'id'>),
    id: d.id,
  }));

  const legacyPeCals = yearCalendars.filter((c) => {
    const key = getCourseKey(c);
    return key === '7th-grade-pe' || key === '8th-grade-pe';
  });

  if (legacyPeCals.length === 0) {
    return null;
  }

  const targetCourseKey = '7-8-grade-pe';
  const defaultTargetId =
    schoolYear === SCHOOL_YEAR
      ? targetCourseKey
      : `${schoolYear}__${targetCourseKey}`.slice(0, VALIDATION_LIMITS.ID_MAX);

  const existingTargetCal = yearCalendars.find(
    (c) => c.id === defaultTargetId || getCourseKey(c) === targetCourseKey
  );
  const targetCalId = existingTargetCal?.id || defaultTargetId;
  const legacyCalIds = new Set(legacyPeCals.map((c) => c.id));
  const minLegacyOrder = legacyPeCals.reduce(
    (min, c) => (typeof c.order === 'number' ? Math.min(min, c.order) : min),
    19
  );

  // 1. Ensure consolidated target calendar exists before creating child standards/entries
  if (!existingTargetCal) {
    try {
      await setDoc(doc(db, 'calendars', targetCalId), {
        id: targetCalId,
        courseKey: targetCourseKey,
        name: '7th-8th Grade PE',
        category: 'PE',
        isScience: false,
        isCombo: true,
        comboGrades: '7-8',
        order: minLegacyOrder,
        schoolYear,
        createdByUid: user.uid,
        updatedBy,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `calendars/${targetCalId}`);
    }
  }

  // 2. Load standards & entries for this school year
  const [stdSnap, entrySnap] = await Promise.all([
    getDocs(query(collection(db, 'standards'), where('schoolYear', '==', schoolYear))),
    getDocs(query(collection(db, 'entries'), where('schoolYear', '==', schoolYear))),
  ]);

  const allStandards = stdSnap.docs.map((d) => ({
    ...(d.data() as Omit<StandardDoc, 'id'>),
    id: d.id,
  }));
  const targetExistingStandards = allStandards.filter((s) => s.calendarId === targetCalId);
  const legacyStandards = allStandards.filter((s) => legacyCalIds.has(s.calendarId));

  const targetStdIdByCode = new Map<string, string>();
  for (const std of targetExistingStandards) {
    targetStdIdByCode.set(std.code.trim().toLowerCase(), std.id);
  }

  const typeRank = (t: StandardType) =>
    t === 'essential' ? 0 : t === 'supporting' ? 1 : t === 'unassigned' ? 2 : 3;

  // Prefer higher-priority classification (essential > supporting > unassigned > prerequisite),
  // and 7th Grade PE before 8th Grade PE on ties
  const sortedLegacyStandards = [...legacyStandards].sort((a, b) => {
    const diff = typeRank(a.type) - typeRank(b.type);
    if (diff !== 0) return diff;
    return a.calendarId.localeCompare(b.calendarId) || a.code.localeCompare(b.code);
  });

  const oldStdIdToTargetStdId = new Map<string, string>();
  const standardsToCreate: Array<{ id: string; payload: Record<string, unknown> }> = [];
  const plannedDaysByCode = new Map<string, number>();

  for (const std of legacyStandards) {
    if (typeof std.plannedDays === 'number' && Number.isFinite(std.plannedDays)) {
      const codeKey = std.code.trim().toLowerCase();
      const prev = plannedDaysByCode.get(codeKey);
      plannedDaysByCode.set(
        codeKey,
        prev !== undefined ? Math.max(prev, std.plannedDays) : std.plannedDays
      );
    }
  }

  sortedLegacyStandards.forEach((std, idx) => {
    const codeKey = std.code.trim().toLowerCase();
    const existingTargetId = targetStdIdByCode.get(codeKey);
    if (existingTargetId) {
      oldStdIdToTargetStdId.set(std.id, existingTargetId);
      return;
    }

    const newStdId = `${targetCalId.slice(0, 90)}__pe_${Date.now()}_${idx}`.slice(
      0,
      VALIDATION_LIMITS.ID_MAX
    );
    targetStdIdByCode.set(codeKey, newStdId);
    oldStdIdToTargetStdId.set(std.id, newStdId);

    const plannedDays = plannedDaysByCode.get(codeKey);
    const cleanNote = (std.pacingNote || '')
      .trim()
      .slice(0, VALIDATION_LIMITS.STANDARD_PACING_NOTE_MAX);

    standardsToCreate.push({
      id: newStdId,
      payload: {
        calendarId: targetCalId,
        code: std.code.trim().slice(0, VALIDATION_LIMITS.STANDARD_CODE_MAX),
        description: std.description.trim().slice(0, VALIDATION_LIMITS.STANDARD_DESC_MAX),
        gradeLevel: std.gradeLevel.trim().slice(0, VALIDATION_LIMITS.STANDARD_GRADE_MAX) || '7-8',
        domain: std.domain.trim().slice(0, VALIDATION_LIMITS.STANDARD_DOMAIN_MAX) || 'General',
        type: std.type,
        ngssModel: std.ngssModel || 'none',
        ...(plannedDays !== undefined ? { plannedDays: sanitizePlannedDays(plannedDays) } : {}),
        ...(cleanNote ? { pacingNote: cleanNote } : {}),
        schoolYear,
        updatedBy,
        updatedByUid: user.uid,
        updatedAt: serverTimestamp(),
      },
    });
  });

  if (standardsToCreate.length > 0) {
    try {
      for (let i = 0; i < standardsToCreate.length; i += 15) {
        const chunk = standardsToCreate.slice(i, i + 15);
        const batch = writeBatch(db);
        for (const item of chunk) {
          batch.set(doc(db, 'standards', item.id), item.payload);
        }
        await batch.commit();
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'standards');
    }
  }

  // 3. Merge any paced entries from legacy PE calendars into targetCalId by date
  const allEntries = entrySnap.docs.map((d) => ({
    ...(d.data() as Omit<EntryDoc, 'id'>),
    id: d.id,
  }));
  const targetEntryByDate = new Map<string, EntryDoc>();
  for (const e of allEntries) {
    if (e.calendarId === targetCalId) {
      targetEntryByDate.set(e.date, e);
    }
  }
  const legacyEntries = allEntries
    .filter((e) => legacyCalIds.has(e.calendarId))
    .sort((a, b) => a.date.localeCompare(b.date) || a.calendarId.localeCompare(b.calendarId));

  const legacyEntriesByDate = new Map<string, EntryDoc[]>();
  for (const e of legacyEntries) {
    const bucket = legacyEntriesByDate.get(e.date) || [];
    bucket.push(e);
    legacyEntriesByDate.set(e.date, bucket);
  }

  const validTargetStdIds = new Set(targetStdIdByCode.values());
  const entryWrites: Array<{
    isUpdate: boolean;
    entryId: string;
    payload: Record<string, unknown>;
  }> = [];

  for (const [date, items] of legacyEntriesByDate.entries()) {
    const existingEntry = targetEntryByDate.get(date);
    const combinedSources = existingEntry ? [existingEntry, ...items] : items;

    const topicParts: string[] = [];
    const seenTopics = new Set<string>();
    const notesParts: string[] = [];
    const seenNotes = new Set<string>();
    const rawTags: string[] = [];
    const mappedStdIds: string[] = [];
    const seenStdIds = new Set<string>();

    for (const src of combinedSources) {
      const t = (src.topic || '').trim();
      if (t && !seenTopics.has(t.toLowerCase())) {
        seenTopics.add(t.toLowerCase());
        topicParts.push(t);
      }
      const n = (src.notes || '').trim();
      if (n && !seenNotes.has(n.toLowerCase())) {
        seenNotes.add(n.toLowerCase());
        notesParts.push(n);
      }
      if (src.dayTag) rawTags.push(src.dayTag);

      for (const sid of src.standardIds || []) {
        const mapped =
          src.calendarId === targetCalId
            ? validTargetStdIds.has(sid)
              ? sid
              : null
            : oldStdIdToTargetStdId.get(sid) || null;
        if (mapped && !seenStdIds.has(mapped)) {
          seenStdIds.add(mapped);
          mappedStdIds.push(mapped);
        }
      }
    }

    const mergedTopic = topicParts.join(' / ').slice(0, VALIDATION_LIMITS.ENTRY_TOPIC_MAX);
    const mergedNotes = notesParts.join('\n').slice(0, VALIDATION_LIMITS.ENTRY_NOTES_MAX);
    const mergedDayTag = mergeUniqueDayTagsForConsolidation(rawTags);
    const mergedStandardIds = mappedStdIds.slice(0, VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX);
    const entryId = `${targetCalId}__${date}`;

    if (existingEntry) {
      entryWrites.push({
        isUpdate: true,
        entryId,
        payload: {
          topic: mergedTopic,
          notes: mergedNotes,
          dayTag: mergedDayTag,
          standardIds: mergedStandardIds,
          updatedBy,
          updatedByUid: user.uid,
          updatedAt: serverTimestamp(),
        },
      });
    } else {
      entryWrites.push({
        isUpdate: false,
        entryId,
        payload: {
          calendarId: targetCalId,
          date,
          topic: mergedTopic,
          notes: mergedNotes,
          dayTag: mergedDayTag,
          standardIds: mergedStandardIds,
          schoolYear,
          updatedBy,
          updatedByUid: user.uid,
          updatedAt: serverTimestamp(),
        },
      });
    }
  }

  if (entryWrites.length > 0) {
    try {
      for (let i = 0; i < entryWrites.length; i += 15) {
        const chunk = entryWrites.slice(i, i + 15);
        const batch = writeBatch(db);
        for (const item of chunk) {
          const ref = doc(db, 'entries', item.entryId);
          if (item.isUpdate) {
            batch.update(ref, item.payload);
          } else {
            batch.set(ref, item.payload);
          }
        }
        await batch.commit();
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'entries');
    }
  }

  // 4. Delete old legacy PE standards, entries, and calendars
  const refsToDelete = [
    ...legacyStandards.map((s) => doc(db, 'standards', s.id)),
    ...legacyEntries.map((e) => doc(db, 'entries', e.id)),
    ...legacyPeCals.map((c) => doc(db, 'calendars', c.id)),
  ];

  try {
    for (let i = 0; i < refsToDelete.length; i += 150) {
      const chunk = refsToDelete.slice(i, i + 150);
      const batch = writeBatch(db);
      for (const ref of chunk) {
        batch.delete(ref);
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'calendars');
  }

  return targetCalId;
}

export async function deleteSchoolYear(schoolYear: string): Promise<void> {
  if (schoolYear === SCHOOL_YEAR) {
    throw new Error(`The baseline ${SCHOOL_YEAR} school year cannot be deleted.`);
  }
  const path = `schoolYears/${schoolYear}`;
  try {
    const [entrySnap, stdSnap, calSnap] = await Promise.all([
      getDocs(query(collection(db, 'entries'), where('schoolYear', '==', schoolYear))),
      getDocs(query(collection(db, 'standards'), where('schoolYear', '==', schoolYear))),
      getDocs(query(collection(db, 'calendars'), where('schoolYear', '==', schoolYear))),
    ]);

    const refsToDelete = [
      ...entrySnap.docs.map((d) => d.ref),
      ...stdSnap.docs.map((d) => d.ref),
      ...calSnap.docs.map((d) => d.ref),
    ];

    for (let i = 0; i < refsToDelete.length; i += 150) {
      const chunk = refsToDelete.slice(i, i + 150);
      const batch = writeBatch(db);
      for (const ref of chunk) {
        batch.delete(ref);
      }
      await batch.commit();
    }

    await deleteDoc(doc(db, 'schoolYears', schoolYear));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function grantAdminAccess(
  currentUser: User,
  targetEmail: string,
  matchedUid?: string
): Promise<void> {
  const cleanEmail = targetEmail.trim().toLowerCase().slice(0, 120);
  const domainSuffix = ALLOWED_DOMAIN ? `@${ALLOWED_DOMAIN.toLowerCase()}` : '';
  if (domainSuffix && !cleanEmail.endsWith(domainSuffix)) {
    throw new Error(`Admin email must end with ${domainSuffix}.`);
  }

  const emailPath = `adminEmails/${cleanEmail}`;
  try {
    await setDoc(doc(db, 'adminEmails', cleanEmail), {
      email: cleanEmail,
      grantedBy: getStaffAttribution(currentUser),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, emailPath);
  }

  if (matchedUid?.trim()) {
    const uid = matchedUid.trim();
    const uidPath = `admins/${uid}`;
    try {
      await setDoc(doc(db, 'admins', uid), {
        uid,
        email: cleanEmail,
        grantedBy: getStaffAttribution(currentUser),
        createdAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, uidPath);
    }
  }
}

export async function revokeAdminByUid(targetUid: string): Promise<void> {
  const path = `admins/${targetUid}`;
  try {
    await deleteDoc(doc(db, 'admins', targetUid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function revokeAdminByEmail(targetEmail: string): Promise<void> {
  const cleanEmail = targetEmail.trim().toLowerCase();
  const path = `adminEmails/${cleanEmail}`;
  try {
    await deleteDoc(doc(db, 'adminEmails', cleanEmail));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

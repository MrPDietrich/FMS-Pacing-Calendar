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
    order: number;
  }> = [];

  for (const srcCal of sourceBundle.calendars) {
    const courseKey = getCourseKey(srcCal);
    const newCalId = `${targetYear}__${courseKey}`.slice(0, VALIDATION_LIMITS.ID_MAX);
    calendarIdMap.set(srcCal.id, newCalId);
    if (!existingTargetCalIds.has(newCalId)) {
      newCalendarsPayload.push({
        id: newCalId,
        courseKey,
        name: srcCal.name.slice(0, VALIDATION_LIMITS.CALENDAR_NAME_MAX),
        category: srcCal.category,
        isScience: srcCal.isScience,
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

  for (let i = 0; i < standardsToCreate.length; i += 15) {
    const chunk = standardsToCreate.slice(i, i + 15);
    const batch = writeBatch(db);
    for (const item of chunk) {
      batch.set(doc(db, 'standards', item.newId), {
        calendarId: item.calendarId,
        sourceStandardId: item.sourceStandardId,
        code: item.std.code.slice(0, VALIDATION_LIMITS.STANDARD_CODE_MAX),
        description: item.std.description.slice(0, VALIDATION_LIMITS.STANDARD_DESC_MAX),
        gradeLevel: item.std.gradeLevel.slice(0, VALIDATION_LIMITS.STANDARD_GRADE_MAX),
        domain: item.std.domain.slice(0, VALIDATION_LIMITS.STANDARD_DOMAIN_MAX),
        type: item.std.type,
        ngssModel: item.std.ngssModel,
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

  // 4. Optionally copy pacing entries mapped onto instructional days
  let entriesCreated = 0;
  if (copyMode === 'copy-pacing') {
    const entriesBySourceCal = new Map<string, EntryDoc[]>();
    for (const entry of sourceBundle.entries) {
      const list = entriesBySourceCal.get(entry.calendarId) || [];
      list.push(entry);
      entriesBySourceCal.set(entry.calendarId, list);
    }

    const allPlannedWrites: Array<{ calendarId: string; date: string; topic: string; notes: string; dayTag: string; standardIds: string[] }> = [];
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
      }
    }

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
        schoolYear: targetSchoolYear,
        updatedBy,
        updatedByUid: user.uid,
        updatedAt: serverTimestamp(),
      });
    }
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'entries');
    }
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

export async function saveEntry(
  user: User,
  calendarId: string,
  date: string,
  topic: string,
  notes: string,
  dayTag: string,
  standardIds: string[],
  schoolYear: string = SCHOOL_YEAR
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
  schoolYear: string = SCHOOL_YEAR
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

    for (let i = 0; i < dates.length; i += 15) {
      const chunk = dates.slice(i, i + 15);
      const batch = writeBatch(db);
      for (const date of chunk) {
        const entryId = `${calendarId}__${date}`;
        batch.set(doc(db, 'entries', entryId), {
          calendarId,
          date,
          topic: cleanTopic,
          notes: cleanNotes,
          dayTag: cleanDayTag,
          standardIds: cleanIds,
          schoolYear,
          updatedBy,
          updatedByUid: user.uid,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteEntry(calendarId: string, date: string): Promise<void> {
  const entryId = `${calendarId}__${date}`;
  const path = `entries/${entryId}`;
  try {
    await deleteDoc(doc(db, 'entries', entryId));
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
  },
  schoolYear: string = SCHOOL_YEAR
): Promise<void> {
  const standardId = makeStandardDocId(calendarId);
  const path = `standards/${standardId}`;
  try {
    await setDoc(doc(db, 'standards', standardId), {
      calendarId,
      code: data.code.trim().slice(0, VALIDATION_LIMITS.STANDARD_CODE_MAX),
      description: data.description.trim().slice(0, VALIDATION_LIMITS.STANDARD_DESC_MAX),
      gradeLevel: data.gradeLevel.trim().slice(0, VALIDATION_LIMITS.STANDARD_GRADE_MAX) || '6-8',
      domain: data.domain.trim().slice(0, VALIDATION_LIMITS.STANDARD_DOMAIN_MAX) || 'General',
      type: data.type,
      ngssModel: data.ngssModel,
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
  }
): Promise<void> {
  const path = `standards/${standardId}`;
  try {
    await updateDoc(doc(db, 'standards', standardId), {
      code: data.code.trim().slice(0, VALIDATION_LIMITS.STANDARD_CODE_MAX),
      description: data.description.trim().slice(0, VALIDATION_LIMITS.STANDARD_DESC_MAX),
      gradeLevel: data.gradeLevel.trim().slice(0, VALIDATION_LIMITS.STANDARD_GRADE_MAX) || '6-8',
      domain: data.domain.trim().slice(0, VALIDATION_LIMITS.STANDARD_DOMAIN_MAX) || 'General',
      type: data.type,
      ngssModel: data.ngssModel,
      updatedBy: getStaffAttribution(user),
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
  schoolYear: string = SCHOOL_YEAR
): Promise<string> {
  const slug = slugifyCalendarId(name);
  const courseKey = `${slug}-${Math.random().toString(36).slice(2, 6)}`.slice(0, 80);
  const calendarId =
    schoolYear === SCHOOL_YEAR
      ? courseKey
      : `${schoolYear}__${courseKey}`.slice(0, VALIDATION_LIMITS.ID_MAX);
  const path = `calendars/${calendarId}`;
  try {
    await setDoc(doc(db, 'calendars', calendarId), {
      id: calendarId,
      courseKey,
      name: name.trim().slice(0, VALIDATION_LIMITS.CALENDAR_NAME_MAX),
      category,
      isScience,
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

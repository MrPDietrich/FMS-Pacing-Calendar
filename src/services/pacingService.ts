import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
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
  TEACHER_COLOR_KEYS,
  VALIDATION_LIMITS,
  type CalendarCategory,
  type CalendarDoc,
  type CourseTeacherDoc,
  type CourseUnitDoc,
  type EntryDoc,
  type LabEquipmentDoc,
  type LabRoomId,
  type LessonDockDayPayload,
  type LessonLink,
  type NgssModel,
  type SchoolEventDoc,
  type SchoolYearConfigDoc,
  type StandardDoc,
  type StandardType,
  type TeacherColorKey,
  type TeacherEntryDoc,
  type TeacherScope,
} from '../types/pacing';
import {
  buildDefaultSchoolYearConfig,
  buildInstructionalCopyPlan,
  entryHasAnyContent,
  getCourseKey,
  getDatesInRange,
  getSchoolYearDateBounds,
  hasLockableAssessmentTag,
  isEntryDateLocked,
  normalizeStandardCode,
  normalizeTeacherKey,
  parsePeTeacherTopics,
  resolvePeSharedTeachers,
  resolvePeTeacherStandardIds,
  resolveTeacherShortLabel,
  sanitizeLessonLinks,
  teacherEntryToEntryDoc,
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

export function sanitizeSchoolCalendarTags(rawTags?: string[]): string[] {
  if (!Array.isArray(rawTags)) return [];
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const raw of rawTags) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim().slice(0, VALIDATION_LIMITS.SCHOOL_EVENT_TAG_MAX);
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    cleaned.push(trimmed);
    if (cleaned.length >= VALIDATION_LIMITS.SCHOOL_CALENDAR_TAGS_MAX) break;
  }
  return cleaned;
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

    const payload: Record<string, unknown> = {
      schoolYear: config.schoolYear,
      label: config.label.trim().slice(0, 32),
      startMonth: config.startMonth,
      endMonth: config.endMonth,
      quarters: config.quarters,
      nonStudentDays: cleanNonStudentDays,
      updatedBy: getStaffAttribution(user),
      updatedByUid: user.uid,
      updatedAt: serverTimestamp(),
    };
    if (Array.isArray(config.schoolCalendarTags)) {
      payload.schoolCalendarTags = sanitizeSchoolCalendarTags(config.schoolCalendarTags);
    }

    await setDoc(doc(db, 'schoolYears', config.schoolYear), payload, { merge: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export const OWNER_SHARED_SENTINEL = '__shared__';
export const OWNER_UNASSIGNED_SENTINEL = '__unassigned__';

export function normalizeTeacherOwnerEmail(rawEmail?: string | null): string {
  const clean = (rawEmail || '').trim().toLowerCase().slice(0, 120);
  if (!clean) return OWNER_UNASSIGNED_SENTINEL;
  if (clean === OWNER_SHARED_SENTINEL || clean === OWNER_UNASSIGNED_SENTINEL) {
    return clean;
  }
  const atIdx = clean.indexOf('@');
  if (atIdx <= 0 || clean.indexOf('@', atIdx + 1) !== -1) {
    throw new Error('Please enter a valid district email address.');
  }
  const domain = clean.slice(atIdx + 1);
  if (ALLOWED_DOMAIN && domain !== ALLOWED_DOMAIN.toLowerCase()) {
    throw new Error(`Owner email must end with @${ALLOWED_DOMAIN}.`);
  }
  return clean;
}

export function sanitizeOwnerEmailForStorage(rawEmail?: string | null): string {
  const clean = (rawEmail || '').trim().toLowerCase().slice(0, 120);
  if (!clean) return OWNER_UNASSIGNED_SENTINEL;
  if (clean === OWNER_SHARED_SENTINEL || clean === OWNER_UNASSIGNED_SENTINEL) {
    return clean;
  }
  const atIdx = clean.indexOf('@');
  const domainSuffix = ALLOWED_DOMAIN ? ALLOWED_DOMAIN.toLowerCase() : '';
  if (
    atIdx > 0 &&
    clean.indexOf('@', atIdx + 1) === -1 &&
    (!domainSuffix || clean.slice(atIdx + 1) === domainSuffix)
  ) {
    return clean;
  }
  return OWNER_UNASSIGNED_SENTINEL;
}

async function resolveTeacherOwnerScopeEmail(
  teacherId?: string,
  explicitOwnerEmail?: string | null
): Promise<string> {
  if (!teacherId) return OWNER_SHARED_SENTINEL;
  if (explicitOwnerEmail && explicitOwnerEmail.trim()) {
    const sanitized = sanitizeOwnerEmailForStorage(explicitOwnerEmail);
    if (sanitized !== OWNER_UNASSIGNED_SENTINEL) return sanitized;
  }
  const snap = await getDoc(doc(db, 'courseTeachers', teacherId));
  if (snap.exists()) {
    const ct = snap.data() as CourseTeacherDoc;
    return sanitizeOwnerEmailForStorage(ct.ownerEmail);
  }
  return OWNER_UNASSIGNED_SENTINEL;
}

export interface YearBundle {
  config: SchoolYearConfigDoc;
  calendars: CalendarDoc[];
  standards: StandardDoc[];
  entries: EntryDoc[];
  courseTeachers: CourseTeacherDoc[];
  teacherEntries: TeacherEntryDoc[];
  courseUnits: CourseUnitDoc[];
}

export interface FetchYearBundleOptions {
  isAdmin?: boolean;
  userEmail?: string | null;
}

export async function fetchYearBundle(
  schoolYear: string,
  options?: FetchYearBundleOptions
): Promise<YearBundle> {
  try {
    const adminMode = Boolean(options?.isAdmin);
    const normalizedEmail = sanitizeOwnerEmailForStorage(options?.userEmail);
    const hasPersonalEmail =
      normalizedEmail !== OWNER_UNASSIGNED_SENTINEL &&
      normalizedEmail !== OWNER_SHARED_SENTINEL;

    const [yearSnap, calSnap, stdSnap, entrySnap, ctSnap, teSnap, unitSnap] = await Promise.all([
      getDoc(doc(db, 'schoolYears', schoolYear)),
      getDocs(query(collection(db, 'calendars'), where('schoolYear', '==', schoolYear))),
      getDocs(query(collection(db, 'standards'), where('schoolYear', '==', schoolYear))),
      getDocs(query(collection(db, 'entries'), where('schoolYear', '==', schoolYear))),
      adminMode
        ? getDocs(query(collection(db, 'courseTeachers'), where('schoolYear', '==', schoolYear)))
        : hasPersonalEmail
        ? getDocs(query(collection(db, 'courseTeachers'), where('ownerEmail', '==', normalizedEmail)))
        : Promise.resolve(null),
      adminMode
        ? getDocs(query(collection(db, 'teacherEntries'), where('schoolYear', '==', schoolYear)))
        : hasPersonalEmail
        ? getDocs(query(collection(db, 'teacherEntries'), where('ownerEmail', '==', normalizedEmail)))
        : Promise.resolve(null),
      adminMode
        ? getDocs(query(collection(db, 'courseUnits'), where('schoolYear', '==', schoolYear)))
        : hasPersonalEmail
        ? getDocs(
            query(
              collection(db, 'courseUnits'),
              where('ownerEmail', 'in', [OWNER_SHARED_SENTINEL, normalizedEmail])
            )
          )
        : getDocs(
            query(
              collection(db, 'courseUnits'),
              where('ownerEmail', '==', OWNER_SHARED_SENTINEL)
            )
          ),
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
      .map((d) => {
        const raw = d.data() as Omit<StandardDoc, 'id'>;
        return {
          ...raw,
          code: normalizeStandardCode(raw.code || ''),
          id: d.id,
        };
      })
      .sort((a, b) => a.code.localeCompare(b.code));

    const entries = entrySnap.docs.map((d) => ({
      ...(d.data() as Omit<EntryDoc, 'id'>),
      id: d.id,
    }));

    const courseTeachers = (ctSnap ? ctSnap.docs : [])
      .map((d) => ({ ...(d.data() as Omit<CourseTeacherDoc, 'id'>), id: d.id }))
      .filter((t) => t.schoolYear === schoolYear)
      .sort((a, b) => a.order - b.order || a.displayName.localeCompare(b.displayName));

    const teacherEntries = (teSnap ? teSnap.docs : [])
      .map((d) => ({ ...(d.data() as Omit<TeacherEntryDoc, 'id'>), id: d.id }))
      .filter((te) => te.schoolYear === schoolYear);

    const courseUnits = unitSnap.docs
      .map((d) => ({ ...(d.data() as Omit<CourseUnitDoc, 'id'>), id: d.id }))
      .filter((u) => u.schoolYear === schoolYear)
      .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.title.localeCompare(b.title));

    return { config, calendars, standards, entries, courseTeachers, teacherEntries, courseUnits };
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

  const sourceBundle = await fetchYearBundle(sourceSchoolYear, {
    isAdmin: true,
    userEmail: user.email,
  });
  const existingTargetSnap = await getDocs(
    query(collection(db, 'calendars'), where('schoolYear', '==', targetYear))
  );
  const existingTargetCalIds = new Set(existingTargetSnap.docs.map((d) => d.id));

  // 1. Save target schoolYearConfig (preserving School Calendar tags from source year if unset)
  const inheritedSchoolTags =
    targetConfig.schoolCalendarTags !== undefined
      ? targetConfig.schoolCalendarTags
      : sourceBundle.config?.schoolCalendarTags;
  await saveSchoolYearConfig(user, {
    ...targetConfig,
    ...(inheritedSchoolTags !== undefined ? { schoolCalendarTags: inheritedSchoolTags } : {}),
  });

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
    useTeacherSubCalendars?: boolean;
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
        ...(typeof srcCal.useTeacherSubCalendars === 'boolean'
          ? { useTeacherSubCalendars: srcCal.useTeacherSubCalendars }
          : {}),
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
        ...(typeof cal.useTeacherSubCalendars === 'boolean'
          ? { useTeacherSubCalendars: cal.useTeacherSubCalendars }
          : {}),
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

  // 4a. Prepare courseTeachers mapping BEFORE preparing copied teacherEntries so newly copied standards inherit plannedDays from both shared & teacher entries
  const existingTargetCtSnap = await getDocs(
    query(collection(db, 'courseTeachers'), where('schoolYear', '==', targetYear))
  );
  const existingCtByCalAndKey = new Map<string, string>();
  const targetTeacherOwnerById = new Map<string, string>();
  for (const d of existingTargetCtSnap.docs) {
    const data = d.data() as CourseTeacherDoc;
    existingCtByCalAndKey.set(`${data.calendarId}__${data.teacherKey}`, d.id);
    targetTeacherOwnerById.set(d.id, sanitizeOwnerEmailForStorage(data.ownerEmail));
  }

  const teacherIdMap = new Map<string, string>();
  const teachersToCreate: Array<{
    id: string;
    calendarId: string;
    teacherKey: string;
    displayName: string;
    shortLabel: string;
    colorKey: TeacherColorKey;
    order: number;
    ownerEmail: string;
  }> = [];

  for (const srcCt of sourceBundle.courseTeachers) {
    const targetCalId = calendarIdMap.get(srcCt.calendarId);
    if (!targetCalId) continue;
    const ownerEmail = sanitizeOwnerEmailForStorage(srcCt.ownerEmail);
    const existingCtId = existingCtByCalAndKey.get(`${targetCalId}__${srcCt.teacherKey}`);
    if (existingCtId) {
      teacherIdMap.set(srcCt.id, existingCtId);
      if (!targetTeacherOwnerById.has(existingCtId)) {
        targetTeacherOwnerById.set(existingCtId, ownerEmail);
      }
      continue;
    }
    const newCtId = makeCourseTeacherId();
    teacherIdMap.set(srcCt.id, newCtId);
    targetTeacherOwnerById.set(newCtId, ownerEmail);
    teachersToCreate.push({
      id: newCtId,
      calendarId: targetCalId,
      teacherKey: srcCt.teacherKey,
      displayName: srcCt.displayName,
      shortLabel: srcCt.shortLabel,
      colorKey: srcCt.colorKey,
      order: srcCt.order,
      ownerEmail,
    });
  }

  // 4b. Prepare copied pacing plans (shared entries + teacherEntries) so newly copied standards inherit exact unique-day plannedDays
  const allPlannedWrites: Array<{
    calendarId: string;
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
  }> = [];
  const teacherEntryWrites: Array<{
    calendarId: string;
    teacherId: string;
    ownerEmail: string;
    date: string;
    topic: string;
    notes: string;
    dayTag: string;
    links?: LessonLink[];
    standardIds: string[];
    labRoom?: LabRoomId;
    labEquipmentIds?: string[];
    dateLocked?: boolean;
  }> = [];
  const copiedDatesByNewStdId = new Map<string, Set<string>>();
  const recordCopiedStdDate = (stdId: string, date: string) => {
    let set = copiedDatesByNewStdId.get(stdId);
    if (!set) {
      set = new Set<string>();
      copiedDatesByNewStdId.set(stdId, set);
    }
    set.add(date);
  };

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
          recordCopiedStdDate(newStdId, p.date);
        }
      }
    }

    if (sourceBundle.teacherEntries.length > 0) {
      const tEntriesBySourceKey = new Map<string, EntryDoc[]>();
      for (const te of sourceBundle.teacherEntries) {
        const k = `${te.calendarId}__${te.teacherId}`;
        const list = tEntriesBySourceKey.get(k) || [];
        list.push(teacherEntryToEntryDoc(te));
        tEntriesBySourceKey.set(k, list);
      }

      for (const srcCt of sourceBundle.courseTeachers) {
        const targetCalId = calendarIdMap.get(srcCt.calendarId);
        const targetTeacherId = teacherIdMap.get(srcCt.id);
        if (!targetCalId || !targetTeacherId) continue;
        const srcEntries = tEntriesBySourceKey.get(`${srcCt.calendarId}__${srcCt.id}`) || [];
        if (srcEntries.length === 0) continue;
        const plan = buildInstructionalCopyPlan(
          srcEntries,
          sourceBundle.config,
          targetConfig,
          standardIdMap
        );
        const ownerEmail =
          targetTeacherOwnerById.get(targetTeacherId) ||
          sanitizeOwnerEmailForStorage(srcCt.ownerEmail);
        for (const p of plan) {
          teacherEntryWrites.push({
            calendarId: targetCalId,
            teacherId: targetTeacherId,
            ownerEmail,
            date: p.date,
            topic: p.topic,
            notes: p.notes,
            dayTag: p.dayTag,
            ...(p.links && p.links.length > 0 ? { links: p.links } : {}),
            standardIds: p.standardIds,
            labRoom: p.labRoom,
            labEquipmentIds: p.labEquipmentIds,
            dateLocked: p.dateLocked,
          });
          for (const newStdId of p.standardIds) {
            recordCopiedStdDate(newStdId, p.date);
          }
        }
      }
    }
  }

  for (let i = 0; i < standardsToCreate.length; i += 15) {
    const chunk = standardsToCreate.slice(i, i + 15);
    const batch = writeBatch(db);
    for (const item of chunk) {
      const copiedCount = copiedDatesByNewStdId.get(item.newId)?.size || 0;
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
        code: normalizeStandardCode(item.std.code).slice(
          0,
          VALIDATION_LIMITS.STANDARD_CODE_MAX
        ),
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

  // 4c. Write copied pacing entries mapped onto instructional days
  let entriesCreated = 0;
  if (copyMode === 'copy-pacing') {
    for (let i = 0; i < allPlannedWrites.length; i += 15) {
      const chunk = allPlannedWrites.slice(i, i + 15);
      const batch = writeBatch(db);
      for (const item of chunk) {
        const entryId = `${item.calendarId}__${item.date}`;
        const cleanLinks = sanitizeLessonLinks(item.links);
        batch.set(doc(db, 'entries', entryId), {
          calendarId: item.calendarId,
          date: item.date,
          topic: item.topic.slice(0, VALIDATION_LIMITS.ENTRY_TOPIC_MAX),
          notes: item.notes.slice(0, VALIDATION_LIMITS.ENTRY_NOTES_MAX),
          dayTag: item.dayTag.slice(0, VALIDATION_LIMITS.ENTRY_DAY_TAG_MAX),
          ...(cleanLinks.length > 0 ? { links: cleanLinks } : {}),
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
          ...buildLabFieldsPayload({
            labRoom: item.labRoom,
            labEquipmentIds: item.labEquipmentIds,
          }),
          ...(item.dateLocked && hasLockableAssessmentTag(item.dayTag)
            ? { dateLocked: true }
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

  // 5. Commit courseTeachers BEFORE teacherEntries so Firestore exists() rules pass
  for (let i = 0; i < teachersToCreate.length; i += 15) {
    const chunk = teachersToCreate.slice(i, i + 15);
    const batch = writeBatch(db);
    for (const ct of chunk) {
      batch.set(doc(db, 'courseTeachers', ct.id), {
        id: ct.id,
        calendarId: ct.calendarId,
        teacherKey: ct.teacherKey,
        displayName: ct.displayName.slice(0, VALIDATION_LIMITS.TEACHER_DISPLAY_NAME_MAX),
        shortLabel: ct.shortLabel.slice(0, VALIDATION_LIMITS.TEACHER_SHORT_LABEL_MAX),
        colorKey: ct.colorKey,
        order: Math.min(Math.max(0, Math.round(ct.order)), 100),
        ownerEmail: ct.ownerEmail,
        schoolYear: targetYear,
        createdByUid: user.uid,
        updatedBy,
        updatedByUid: user.uid,
        updatedAt: serverTimestamp(),
      });
    }
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'courseTeachers');
    }
  }

  // 6. Write copied teacherEntries when copyMode === 'copy-pacing'
  if (copyMode === 'copy-pacing' && teacherEntryWrites.length > 0) {
    for (let i = 0; i < teacherEntryWrites.length; i += 15) {
      const chunk = teacherEntryWrites.slice(i, i + 15);
      const batch = writeBatch(db);
      for (const item of chunk) {
        const tEntryId = `${item.calendarId}__${item.teacherId}__${item.date}`;
        if (tEntryId.length > VALIDATION_LIMITS.ID_MAX) continue;
        const cleanLinks = sanitizeLessonLinks(item.links);
        batch.set(doc(db, 'teacherEntries', tEntryId), {
          calendarId: item.calendarId,
          teacherId: item.teacherId,
          date: item.date,
          topic: item.topic.slice(0, VALIDATION_LIMITS.ENTRY_TOPIC_MAX),
          notes: item.notes.slice(0, VALIDATION_LIMITS.ENTRY_NOTES_MAX),
          dayTag: item.dayTag.slice(0, VALIDATION_LIMITS.ENTRY_DAY_TAG_MAX),
          ...(cleanLinks.length > 0 ? { links: cleanLinks } : {}),
          standardIds: item.standardIds.slice(0, VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX),
          ...buildLabFieldsPayload({
            labRoom: item.labRoom,
            labEquipmentIds: item.labEquipmentIds,
          }),
          ...(item.dateLocked && hasLockableAssessmentTag(item.dayTag)
            ? { dateLocked: true }
            : {}),
          ownerEmail: item.ownerEmail,
          schoolYear: targetYear,
          updatedBy,
          updatedByUid: user.uid,
          updatedAt: serverTimestamp(),
        });
      }
      try {
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, 'teacherEntries');
      }
      entriesCreated += chunk.length;
    }
  }

  // 7. Clone courseUnits mapped proportionally onto target instructional dates when copyMode === 'copy-pacing'
  if (copyMode === 'copy-pacing' && sourceBundle.courseUnits.length > 0) {
    const srcBounds = getSchoolYearDateBounds(sourceBundle.config);
    const tgtBounds = getSchoolYearDateBounds(targetConfig);
    const srcNonSet = new Set(sourceBundle.config.nonStudentDays.map((d) => d.date));
    const tgtNonSet = new Set(targetConfig.nonStudentDays.map((d) => d.date));
    const srcDays = getDatesInRange(
      srcBounds.minDate,
      srcBounds.maxDate,
      false,
      srcBounds.minDate,
      srcBounds.maxDate,
      srcNonSet
    );
    const tgtDays = getDatesInRange(
      targetConfig.quarters.q1.start || tgtBounds.minDate,
      tgtBounds.maxDate,
      false,
      tgtBounds.minDate,
      tgtBounds.maxDate,
      tgtNonSet
    );

    if (tgtDays.length > 0 && srcDays.length > 0) {
      const existingUnitSnap = await getDocs(
        query(collection(db, 'courseUnits'), where('schoolYear', '==', targetYear))
      );
      const existingUnitKeys = new Set<string>();
      for (const d of existingUnitSnap.docs) {
        const u = d.data() as CourseUnitDoc;
        existingUnitKeys.add(
          `${u.calendarId}__${u.teacherId || ''}__${u.title.trim().toLowerCase()}`
        );
      }

      const mapDateToTgt = (dStr: string) => {
        const found = srcDays.findIndex((d) => d >= dStr);
        const idx = found >= 0 ? found : srcDays.length - 1;
        return tgtDays[Math.min(idx, tgtDays.length - 1)];
      };

      const unitsToCreate: Array<{ id: string; data: Record<string, unknown> }> = [];
      for (const srcU of sourceBundle.courseUnits) {
        const targetCalId = calendarIdMap.get(srcU.calendarId);
        if (!targetCalId) continue;
        const mappedTeacherId = srcU.teacherId ? teacherIdMap.get(srcU.teacherId) : undefined;
        if (srcU.teacherId && !mappedTeacherId) continue;
        const cleanTitle = srcU.title.trim().slice(0, VALIDATION_LIMITS.UNIT_TITLE_MAX);
        if (!cleanTitle) continue;
        const dedupKey = `${targetCalId}__${mappedTeacherId || ''}__${cleanTitle.toLowerCase()}`;
        if (existingUnitKeys.has(dedupKey)) continue;
        existingUnitKeys.add(dedupKey);

        const newStart = mapDateToTgt(srcU.startDate);
        const rawEnd = mapDateToTgt(srcU.endDate);
        const newEnd = rawEnd >= newStart ? rawEnd : newStart;
        const unitId = makeCourseUnitId();
        const cleanNotes = (srcU.notes || '').trim().slice(0, VALIDATION_LIMITS.UNIT_NOTES_MAX);
        const unitOwnerEmail = mappedTeacherId
          ? targetTeacherOwnerById.get(mappedTeacherId) || OWNER_UNASSIGNED_SENTINEL
          : OWNER_SHARED_SENTINEL;

        unitsToCreate.push({
          id: unitId,
          data: {
            id: unitId,
            calendarId: targetCalId,
            ...(mappedTeacherId ? { teacherId: mappedTeacherId } : {}),
            ownerEmail: unitOwnerEmail,
            schoolYear: targetYear,
            title: cleanTitle,
            colorKey: TEACHER_COLOR_KEYS.includes(srcU.colorKey) ? srcU.colorKey : 'indigo',
            startDate: newStart,
            endDate: newEnd,
            ...(cleanNotes ? { notes: cleanNotes } : {}),
            createdByUid: user.uid,
            updatedBy,
            updatedByUid: user.uid,
            updatedAt: serverTimestamp(),
          },
        });
      }

      for (let i = 0; i < unitsToCreate.length; i += 15) {
        const chunk = unitsToCreate.slice(i, i + 15);
        const batch = writeBatch(db);
        for (const u of chunk) {
          batch.set(doc(db, 'courseUnits', u.id), u.data);
        }
        try {
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, 'courseUnits');
        }
      }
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
  isAdmin?: boolean;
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
    isAdmin = false,
    sourceCalendarId,
    sourceSchoolYear,
    targetCalendarId,
    targetSchoolYear,
    sourceConfig,
    targetConfig,
    targetStandards,
    overrideTargetStartDate,
  } = params;

  const sourceBundle = await fetchYearBundle(sourceSchoolYear, {
    isAdmin,
    userEmail: user.email,
  });
  const srcCalendar = sourceBundle.calendars.find((c) => c.id === sourceCalendarId);
  const srcStandards = sourceBundle.standards.filter((s) => s.calendarId === sourceCalendarId);
  const srcEntries = sourceBundle.entries.filter((e) => e.calendarId === sourceCalendarId);
  const srcCourseTeachers = sourceBundle.courseTeachers
    .filter((t) => t.calendarId === sourceCalendarId)
    .sort((a, b) => a.order - b.order || a.displayName.localeCompare(b.displayName));
  const srcTeacherEntries = sourceBundle.teacherEntries.filter(
    (te) => te.calendarId === sourceCalendarId
  );

  const targetBySourceId = new Map<string, string>();
  const targetByCode = new Map<string, string>();
  for (const tStd of targetStandards) {
    if (tStd.calendarId !== targetCalendarId) continue;
    if (tStd.sourceStandardId) {
      targetBySourceId.set(tStd.sourceStandardId, tStd.id);
    }
    targetByCode.set(normalizeStandardCode(tStd.code).toLowerCase(), tStd.id);
  }

  const standardIdMap = new Map<string, string>();
  for (const sStd of srcStandards) {
    const matched =
      targetBySourceId.get(sStd.id) ||
      targetByCode.get(normalizeStandardCode(sStd.code).toLowerCase());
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
  let totalCopiedCount = plan.length;
  try {
    for (let i = 0; i < plan.length; i += 15) {
      const chunk = plan.slice(i, i + 15);
      const batch = writeBatch(db);
      for (const item of chunk) {
        const entryId = `${targetCalendarId}__${item.date}`;
        const cleanLinks = sanitizeLessonLinks(item.links);
        batch.set(doc(db, 'entries', entryId), {
          calendarId: targetCalendarId,
          date: item.date,
          topic: item.topic.slice(0, VALIDATION_LIMITS.ENTRY_TOPIC_MAX),
          notes: item.notes.slice(0, VALIDATION_LIMITS.ENTRY_NOTES_MAX),
          dayTag: item.dayTag.slice(0, VALIDATION_LIMITS.ENTRY_DAY_TAG_MAX),
          ...(cleanLinks.length > 0 ? { links: cleanLinks } : {}),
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
          ...buildLabFieldsPayload({
            labRoom: item.labRoom,
            labEquipmentIds: item.labEquipmentIds,
          }),
          ...(item.dateLocked && hasLockableAssessmentTag(item.dayTag)
            ? { dateLocked: true }
            : {}),
          schoolYear: targetSchoolYear,
          updatedBy,
          updatedByUid: user.uid,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }

    const copiedDatesByTargetStdId = new Map<string, Set<string>>();
    const addCopiedStdDate = (stdId: string, date: string) => {
      let set = copiedDatesByTargetStdId.get(stdId);
      if (!set) {
        set = new Set<string>();
        copiedDatesByTargetStdId.set(stdId, set);
      }
      set.add(date);
    };

    for (const item of plan) {
      for (const id of item.standardIds) {
        addCopiedStdDate(id, item.date);
      }
    }

    // Also copy Teacher Sub-Calendars and teacherEntries if source course used them
    const teacherIdMap = new Map<string, string>();
    const targetTeacherOwnerById = new Map<string, string>();
    const normalizedUserEmail = sanitizeOwnerEmailForStorage(user.email);
    const hasPersonalUserEmail =
      normalizedUserEmail !== OWNER_UNASSIGNED_SENTINEL &&
      normalizedUserEmail !== OWNER_SHARED_SENTINEL;

    if (srcCourseTeachers.length > 0 && (isAdmin || hasPersonalUserEmail)) {
      if (isAdmin && srcCalendar?.useTeacherSubCalendars && srcTeacherEntries.length > 0) {
        await updateDoc(doc(db, 'calendars', targetCalendarId), {
          useTeacherSubCalendars: true,
          updatedBy,
          updatedAt: serverTimestamp(),
        });
      }

      const existingTargetCtSnap = isAdmin
        ? await getDocs(
            query(collection(db, 'courseTeachers'), where('schoolYear', '==', targetSchoolYear))
          )
        : await getDocs(
            query(collection(db, 'courseTeachers'), where('ownerEmail', '==', normalizedUserEmail))
          );

      const targetCtByKey = new Map<string, string>();
      for (const d of existingTargetCtSnap.docs) {
        const data = d.data() as CourseTeacherDoc;
        if (data.schoolYear === targetSchoolYear && data.calendarId === targetCalendarId) {
          targetCtByKey.set(data.teacherKey, d.id);
          targetTeacherOwnerById.set(d.id, sanitizeOwnerEmailForStorage(data.ownerEmail));
        }
      }

      const teachersToCreate: Array<{
        id: string;
        src: CourseTeacherDoc;
        ownerEmail: string;
      }> = [];

      for (const srcCt of srcCourseTeachers) {
        const ownerEmail = sanitizeOwnerEmailForStorage(srcCt.ownerEmail);
        const existingId = targetCtByKey.get(srcCt.teacherKey);
        if (existingId) {
          teacherIdMap.set(srcCt.id, existingId);
          if (!targetTeacherOwnerById.has(existingId)) {
            targetTeacherOwnerById.set(existingId, ownerEmail);
          }
        } else if (isAdmin) {
          const newId = makeCourseTeacherId();
          teacherIdMap.set(srcCt.id, newId);
          targetTeacherOwnerById.set(newId, ownerEmail);
          teachersToCreate.push({ id: newId, src: srcCt, ownerEmail });
        }
      }

      for (let i = 0; i < teachersToCreate.length; i += 15) {
        const chunk = teachersToCreate.slice(i, i + 15);
        const batch = writeBatch(db);
        for (const { id, src, ownerEmail } of chunk) {
          batch.set(doc(db, 'courseTeachers', id), {
            id,
            calendarId: targetCalendarId,
            teacherKey: src.teacherKey,
            displayName: src.displayName.slice(0, VALIDATION_LIMITS.TEACHER_DISPLAY_NAME_MAX),
            shortLabel: src.shortLabel.slice(0, VALIDATION_LIMITS.TEACHER_SHORT_LABEL_MAX),
            colorKey: TEACHER_COLOR_KEYS.includes(src.colorKey) ? src.colorKey : 'sky',
            order: Math.min(Math.max(0, Math.round(src.order)), 100),
            ownerEmail,
            schoolYear: targetSchoolYear,
            createdByUid: user.uid,
            updatedBy,
            updatedByUid: user.uid,
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
      }

      if (srcTeacherEntries.length > 0) {
        const teacherEntryWrites: Array<{
          teacherId: string;
          ownerEmail: string;
          item: ReturnType<typeof buildInstructionalCopyPlan>[number];
        }> = [];

        for (const srcCt of srcCourseTeachers) {
          const targetTeacherId = teacherIdMap.get(srcCt.id);
          if (!targetTeacherId) continue;
          const ownerEmail =
            targetTeacherOwnerById.get(targetTeacherId) ||
            sanitizeOwnerEmailForStorage(srcCt.ownerEmail);
          if (!isAdmin && ownerEmail !== normalizedUserEmail) continue;
          const srcList = srcTeacherEntries
            .filter((te) => te.teacherId === srcCt.id)
            .map(teacherEntryToEntryDoc);
          if (srcList.length === 0) continue;
          const tPlan = buildInstructionalCopyPlan(
            srcList,
            sourceConfig,
            targetConfig,
            standardIdMap,
            overrideTargetStartDate
          );
          for (const item of tPlan) {
            teacherEntryWrites.push({ teacherId: targetTeacherId, ownerEmail, item });
            for (const id of item.standardIds) {
              addCopiedStdDate(id, item.date);
            }
          }
        }

        for (let i = 0; i < teacherEntryWrites.length; i += 15) {
          const chunk = teacherEntryWrites.slice(i, i + 15);
          const batch = writeBatch(db);
          for (const { teacherId, ownerEmail, item } of chunk) {
            const tEntryId = `${targetCalendarId}__${teacherId}__${item.date}`;
            if (tEntryId.length > VALIDATION_LIMITS.ID_MAX) continue;
            const cleanLinks = sanitizeLessonLinks(item.links);
            batch.set(doc(db, 'teacherEntries', tEntryId), {
              calendarId: targetCalendarId,
              teacherId,
              date: item.date,
              topic: item.topic.slice(0, VALIDATION_LIMITS.ENTRY_TOPIC_MAX),
              notes: item.notes.slice(0, VALIDATION_LIMITS.ENTRY_NOTES_MAX),
              dayTag: item.dayTag.slice(0, VALIDATION_LIMITS.ENTRY_DAY_TAG_MAX),
              ...(cleanLinks.length > 0 ? { links: cleanLinks } : {}),
              standardIds: item.standardIds.slice(0, VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX),
              ...buildLabFieldsPayload({
                labRoom: item.labRoom,
                labEquipmentIds: item.labEquipmentIds,
              }),
              ...(item.dateLocked && hasLockableAssessmentTag(item.dayTag)
                ? { dateLocked: true }
                : {}),
              ownerEmail,
              schoolYear: targetSchoolYear,
              updatedBy,
              updatedByUid: user.uid,
              updatedAt: serverTimestamp(),
            });
          }
          await batch.commit();
          totalCopiedCount += chunk.length;
        }
      }
    }

    // Copy courseUnits from source year mapped proportionally onto target instructional dates
    const srcUnits = sourceBundle.courseUnits.filter((u) => u.calendarId === sourceCalendarId);
    if (srcUnits.length > 0) {
      const srcBounds = getSchoolYearDateBounds(sourceConfig);
      const tgtBounds = getSchoolYearDateBounds(targetConfig);
      const srcNonSet = new Set(sourceConfig.nonStudentDays.map((d) => d.date));
      const tgtNonSet = new Set(targetConfig.nonStudentDays.map((d) => d.date));
      const srcDays = getDatesInRange(srcBounds.minDate, srcBounds.maxDate, false, srcBounds.minDate, srcBounds.maxDate, srcNonSet);
      const tgtDays = getDatesInRange(
        overrideTargetStartDate || targetConfig.quarters.q1.start || tgtBounds.minDate,
        tgtBounds.maxDate,
        false,
        tgtBounds.minDate,
        tgtBounds.maxDate,
        tgtNonSet
      );
      if (tgtDays.length > 0 && srcDays.length > 0) {
        const mapDateToTgt = (dStr: string) => {
          const found = srcDays.findIndex((d) => d >= dStr);
          const idx = found >= 0 ? found : srcDays.length - 1;
          return tgtDays[Math.min(idx, tgtDays.length - 1)];
        };
        const unitsToWrite: Array<{ id: string; data: Record<string, unknown> }> = [];
        for (const srcU of srcUnits) {
          const mappedTeacherId = srcU.teacherId ? teacherIdMap.get(srcU.teacherId) : undefined;
          if (srcU.teacherId && !mappedTeacherId) continue;
          const unitOwnerEmail = mappedTeacherId
            ? targetTeacherOwnerById.get(mappedTeacherId) || OWNER_UNASSIGNED_SENTINEL
            : OWNER_SHARED_SENTINEL;
          if (!isAdmin && mappedTeacherId && unitOwnerEmail !== normalizedUserEmail) {
            continue;
          }
          const newStart = mapDateToTgt(srcU.startDate);
          const rawEnd = mapDateToTgt(srcU.endDate);
          const newEnd = rawEnd >= newStart ? rawEnd : newStart;
          const unitId = makeCourseUnitId();
          const cleanNotes = (srcU.notes || '').trim().slice(0, VALIDATION_LIMITS.UNIT_NOTES_MAX);
          unitsToWrite.push({
            id: unitId,
            data: {
              id: unitId,
              calendarId: targetCalendarId,
              ...(mappedTeacherId ? { teacherId: mappedTeacherId } : {}),
              ownerEmail: unitOwnerEmail,
              schoolYear: targetSchoolYear,
              title: srcU.title.trim().slice(0, VALIDATION_LIMITS.UNIT_TITLE_MAX),
              colorKey: TEACHER_COLOR_KEYS.includes(srcU.colorKey) ? srcU.colorKey : 'indigo',
              startDate: newStart,
              endDate: newEnd,
              ...(cleanNotes ? { notes: cleanNotes } : {}),
              createdByUid: user.uid,
              updatedBy,
              updatedByUid: user.uid,
              updatedAt: serverTimestamp(),
            },
          });
        }
        for (let i = 0; i < unitsToWrite.length; i += 15) {
          const chunk = unitsToWrite.slice(i, i + 15);
          const batch = writeBatch(db);
          for (const u of chunk) {
            batch.set(doc(db, 'courseUnits', u.id), u.data);
          }
          await batch.commit();
        }
      }
    }

    // Automatically initialize plannedDays on target standards that do not have a baseline yet
    const baselineUpdates: Array<{ standardId: string; plannedDays: number }> = [];
    for (const tStd of targetStandards) {
      if (tStd.calendarId !== targetCalendarId) continue;
      if (tStd.plannedDays === null || tStd.plannedDays === undefined) {
        const count = copiedDatesByTargetStdId.get(tStd.id)?.size || 0;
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

  return totalCopiedCount;
}

export async function exportFullBackupPayload(): Promise<Record<string, unknown>> {
  try {
    const [
      yearsSnap,
      calSnap,
      stdSnap,
      entrySnap,
      schoolEventSnap,
      labSnap,
      dockSnap,
      ctSnap,
      teSnap,
      unitSnap,
    ] = await Promise.all([
      getDocs(query(collection(db, 'schoolYears'), where('schoolYear', '>=', '2020'))),
      getDocs(query(collection(db, 'calendars'), where('schoolYear', '>=', '2020'))),
      getDocs(query(collection(db, 'standards'), where('schoolYear', '>=', '2020'))),
      getDocs(query(collection(db, 'entries'), where('schoolYear', '>=', '2020'))),
      getDocs(query(collection(db, 'schoolEvents'), where('schoolYear', '>=', '2020'))),
      getDocs(
        query(
          collection(db, 'labEquipment'),
          where('labRoom', 'in', ['6th-lab', '7-8-lab']),
          limit(200)
        )
      ),
      getDocs(query(collection(db, 'lessonDockItems'), where('schoolYear', '>=', '2020'))),
      getDocs(query(collection(db, 'courseTeachers'), where('schoolYear', '>=', '2020'))),
      getDocs(query(collection(db, 'teacherEntries'), where('schoolYear', '>=', '2020'))),
      getDocs(query(collection(db, 'courseUnits'), where('schoolYear', '>=', '2020'))),
    ]);

    return {
      exportedAt: new Date().toISOString(),
      app: 'Middle School Pacing Calendar & Essential Standards Tracker',
      schoolYears: yearsSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
      calendars: calSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
      standards: stdSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
      entries: entrySnap.docs.map((d) => ({ id: d.id, ...d.data() })),
      schoolEvents: schoolEventSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
      labEquipment: labSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
      lessonDockItems: dockSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
      courseTeachers: ctSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
      teacherEntries: teSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
      courseUnits: unitSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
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
  schoolEvents?: Array<Record<string, unknown>>;
  labEquipment?: Array<Record<string, unknown>>;
  lessonDockItems?: Array<Record<string, unknown>>;
  courseTeachers?: Array<Record<string, unknown>>;
  teacherEntries?: Array<Record<string, unknown>>;
  courseUnits?: Array<Record<string, unknown>>;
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
  const schoolEvents = Array.isArray(obj.schoolEvents)
    ? (obj.schoolEvents.filter((x) => x && typeof x === 'object') as Array<Record<string, unknown>>)
    : [];
  const labEquipment = Array.isArray(obj.labEquipment)
    ? (obj.labEquipment.filter((x) => x && typeof x === 'object') as Array<Record<string, unknown>>)
    : [];
  const lessonDockItems = Array.isArray(obj.lessonDockItems)
    ? (obj.lessonDockItems.filter((x) => x && typeof x === 'object') as Array<Record<string, unknown>>)
    : [];
  const courseTeachers = Array.isArray(obj.courseTeachers)
    ? (obj.courseTeachers.filter((x) => x && typeof x === 'object') as Array<Record<string, unknown>>)
    : [];
  const teacherEntries = Array.isArray(obj.teacherEntries)
    ? (obj.teacherEntries.filter((x) => x && typeof x === 'object') as Array<Record<string, unknown>>)
    : [];
  const courseUnits = Array.isArray(obj.courseUnits)
    ? (obj.courseUnits.filter((x) => x && typeof x === 'object') as Array<Record<string, unknown>>)
    : [];

  if (
    schoolYears.length === 0 &&
    calendars.length === 0 &&
    standards.length === 0 &&
    entries.length === 0 &&
    schoolEvents.length === 0 &&
    labEquipment.length === 0 &&
    lessonDockItems.length === 0 &&
    courseTeachers.length === 0 &&
    teacherEntries.length === 0 &&
    courseUnits.length === 0
  ) {
    throw new Error('Backup file does not contain any school years, calendars, standards, entries, school events, or lab equipment.');
  }

  return {
    exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : undefined,
    app: typeof obj.app === 'string' ? obj.app : undefined,
    schoolYears,
    calendars,
    standards,
    entries,
    schoolEvents,
    labEquipment,
    lessonDockItems,
    courseTeachers,
    teacherEntries,
    courseUnits,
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
  schoolEventsRestored: number;
  labEquipmentRestored: number;
  lessonDockItemsRestored: number;
  courseTeachersRestored: number;
  teacherEntriesRestored: number;
  courseUnitsRestored: number;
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

  const [
    existingYearsSnap,
    existingCalsSnap,
    existingStdsSnap,
    existingEntriesSnap,
    existingSchoolEventsSnap,
    existingLabSnap,
    existingDockSnap,
    existingCtSnap,
    existingTeSnap,
    existingUnitSnap,
  ] = await Promise.all([
    getDocs(query(collection(db, 'schoolYears'), where('schoolYear', '>=', '2020'))),
    getDocs(query(collection(db, 'calendars'), where('schoolYear', '>=', '2020'))),
    getDocs(query(collection(db, 'standards'), where('schoolYear', '>=', '2020'))),
    getDocs(query(collection(db, 'entries'), where('schoolYear', '>=', '2020'))),
    getDocs(query(collection(db, 'schoolEvents'), where('schoolYear', '>=', '2020'))),
    getDocs(
      query(
        collection(db, 'labEquipment'),
        where('labRoom', 'in', ['6th-lab', '7-8-lab']),
        limit(200)
      )
    ),
    getDocs(query(collection(db, 'lessonDockItems'), where('schoolYear', '>=', '2020'))),
    getDocs(query(collection(db, 'courseTeachers'), where('schoolYear', '>=', '2020'))),
    getDocs(query(collection(db, 'teacherEntries'), where('schoolYear', '>=', '2020'))),
    getDocs(query(collection(db, 'courseUnits'), where('schoolYear', '>=', '2020'))),
  ]);

  const existingYearIds = new Set(existingYearsSnap.docs.map((d) => d.id));
  const existingCalIds = new Set(existingCalsSnap.docs.map((d) => d.id));
  const existingStdIds = new Set(existingStdsSnap.docs.map((d) => d.id));
  const existingEntryIds = new Set(existingEntriesSnap.docs.map((d) => d.id));
  const existingSchoolEventIds = new Set(existingSchoolEventsSnap.docs.map((d) => d.id));
  const existingLabIds = new Set(existingLabSnap.docs.map((d) => d.id));
  const existingDockIds = new Set(existingDockSnap.docs.map((d) => d.id));
  const existingCtIds = new Set(existingCtSnap.docs.map((d) => d.id));
  const existingTeIds = new Set(existingTeSnap.docs.map((d) => d.id));
  const existingUnitIds = new Set(existingUnitSnap.docs.map((d) => d.id));

  let schoolYearsRestored = 0;
  let calendarsRestored = 0;
  let standardsRestored = 0;
  let entriesRestored = 0;
  let schoolEventsRestored = 0;
  let labEquipmentRestored = 0;
  let lessonDockItemsRestored = 0;
  let courseTeachersRestored = 0;
  let teacherEntriesRestored = 0;
  let courseUnitsRestored = 0;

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
      ...(Array.isArray(raw.schoolCalendarTags)
        ? { schoolCalendarTags: sanitizeSchoolCalendarTags(raw.schoolCalendarTags as string[]) }
        : {}),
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
    const hasUseSubCals = typeof raw.useTeacherSubCalendars === 'boolean';
    const useTeacherSubCalendars = hasUseSubCals
      ? Boolean(raw.useTeacherSubCalendars)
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
        ...(typeof useTeacherSubCalendars === 'boolean' ? { useTeacherSubCalendars } : {}),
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
          ...(typeof useTeacherSubCalendars === 'boolean' ? { useTeacherSubCalendars } : {}),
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

    const code = normalizeStandardCode(String(raw.code || '')).slice(
      0,
      VALIDATION_LIMITS.STANDARD_CODE_MAX
    );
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
    const verifiedDays = sanitizePlannedDays(
      typeof raw.verifiedDays === 'number' || raw.verifiedDays === null
        ? raw.verifiedDays
        : undefined
    );
    const verifiedBy =
      typeof raw.verifiedBy === 'string' && raw.verifiedBy.trim()
        ? raw.verifiedBy.trim().slice(0, VALIDATION_LIMITS.UPDATED_BY_MAX)
        : updatedBy;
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
          ...(verifiedDays !== null
            ? {
                verifiedDays,
                verifiedBy,
                verifiedByUid: user.uid,
                verifiedAt: serverTimestamp(),
              }
            : {}),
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
          ...(verifiedDays !== null
            ? {
                verifiedDays,
                verifiedBy,
                verifiedByUid: user.uid,
                verifiedAt: serverTimestamp(),
              }
            : {
                verifiedDays: null,
                verifiedBy: null,
                verifiedByUid: null,
                verifiedAt: null,
              }),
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
    const cleanLinks = sanitizeLessonLinks(
      Array.isArray(raw.links) ? (raw.links as LessonLink[]) : undefined
    );
    const labRoom: LabRoomId | undefined =
      raw.labRoom === '6th-lab' || raw.labRoom === '7-8-lab' ? raw.labRoom : undefined;
    const labEquipmentIds = sanitizeStdIdList(raw.labEquipmentIds);
    const dateLocked =
      raw.dateLocked === true && hasLockableAssessmentTag(dayTag);

    const labFields = buildLabFieldsPayload({ labRoom, labEquipmentIds });
    if (!existingEntryIds.has(entryId)) {
      entryCreates.push({
        id: entryId,
        data: {
          calendarId,
          date,
          topic,
          notes,
          dayTag,
          ...(cleanLinks.length > 0 ? { links: cleanLinks } : {}),
          standardIds,
          ...(johnsonStandardIds !== undefined ? { johnsonStandardIds } : {}),
          ...(sancenStandardIds !== undefined ? { sancenStandardIds } : {}),
          ...labFields,
          ...(dateLocked ? { dateLocked: true } : {}),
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
          links: cleanLinks,
          standardIds,
          ...(johnsonStandardIds !== undefined ? { johnsonStandardIds } : {}),
          ...(sancenStandardIds !== undefined ? { sancenStandardIds } : {}),
          labRoom: labFields.labRoom ?? deleteField(),
          labEquipmentIds: labFields.labEquipmentIds ?? deleteField(),
          dateLocked,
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

  // 5. Restore shared lab equipment (if present in backup)
  const labCreates: Array<{ id: string; data: Record<string, unknown> }> = [];
  const labUpdates: Array<{ id: string; data: Record<string, unknown> }> = [];
  for (const raw of payload.labEquipment || []) {
    const id = String(raw.id || '').trim();
    const labRoom: LabRoomId | null =
      raw.labRoom === '6th-lab' || raw.labRoom === '7-8-lab' ? raw.labRoom : null;
    const name = String(raw.name || '')
      .trim()
      .slice(0, VALIDATION_LIMITS.LAB_EQUIPMENT_NAME_MAX);
    if (!validIdRe.test(id) || !labRoom || !name) continue;
    const quantity = sanitizeLabEquipmentQuantity(
      typeof raw.quantity === 'number' || raw.quantity === null
        ? raw.quantity
        : undefined
    );
    const notes = String(raw.notes || '')
      .trim()
      .slice(0, VALIDATION_LIMITS.LAB_EQUIPMENT_NOTES_MAX);

    if (!existingLabIds.has(id)) {
      labCreates.push({
        id,
        data: {
          id,
          labRoom,
          name,
          quantity,
          notes,
          createdByUid: user.uid,
          updatedBy,
          updatedByUid: user.uid,
          updatedAt: serverTimestamp(),
        },
      });
      existingLabIds.add(id);
    } else if (mode === 'merge-overwrite') {
      labUpdates.push({
        id,
        data: {
          labRoom,
          name,
          quantity,
          notes,
          updatedBy,
          updatedByUid: user.uid,
          updatedAt: serverTimestamp(),
        },
      });
    }
  }

  try {
    for (let i = 0; i < labCreates.length; i += 15) {
      const batch = writeBatch(db);
      for (const item of labCreates.slice(i, i + 15)) {
        batch.set(doc(db, 'labEquipment', item.id), item.data);
      }
      await batch.commit();
      labEquipmentRestored += Math.min(15, labCreates.length - i);
    }
    for (let i = 0; i < labUpdates.length; i += 100) {
      const batch = writeBatch(db);
      for (const item of labUpdates.slice(i, i + 100)) {
        batch.update(doc(db, 'labEquipment', item.id), item.data);
      }
      await batch.commit();
      labEquipmentRestored += Math.min(100, labUpdates.length - i);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'labEquipment');
  }

  // Build teacherId -> ownerEmail map before restoring lessonDockItems, courseTeachers, teacherEntries, and courseUnits
  const ctOwnerById = new Map<string, string>();
  for (const d of existingCtSnap.docs) {
    const data = d.data() as CourseTeacherDoc;
    ctOwnerById.set(d.id, sanitizeOwnerEmailForStorage(data.ownerEmail));
  }
  for (const raw of payload.courseTeachers || []) {
    const id = String(raw.id || '').trim();
    if (!validIdRe.test(id)) continue;
    const exists = existingCtIds.has(id);
    if (!exists || mode === 'merge-overwrite') {
      const resolved =
        typeof raw.ownerEmail === 'string' && raw.ownerEmail.trim()
          ? sanitizeOwnerEmailForStorage(raw.ownerEmail)
          : ctOwnerById.get(id) || OWNER_UNASSIGNED_SENTINEL;
      ctOwnerById.set(id, resolved);
    }
  }

  // 6. Restore Lesson Dock items (if present in backup)
  const dockCreates: Array<{ id: string; data: Record<string, unknown> }> = [];
  const dockUpdates: Array<{ id: string; data: Record<string, unknown> }> = [];
  const sanitizeStdIdListForDock = (val: unknown) =>
    Array.isArray(val)
      ? Array.from(
          new Set(
            val.filter(
              (sid): sid is string => typeof sid === 'string' && validIdRe.test(sid)
            )
          )
        ).slice(0, VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX)
      : undefined;

  for (const raw of payload.lessonDockItems || []) {
    const id = String(raw.id || '').trim();
    const calendarId = String(raw.calendarId || '').trim();
    const sy = String(raw.schoolYear || '').trim();
    if (!validIdRe.test(id) || !existingCalIds.has(calendarId) || !validYearRe.test(sy)) {
      continue;
    }
    const title =
      String(raw.title || 'Docked Lesson')
        .trim()
        .slice(0, VALIDATION_LIMITS.LESSON_DOCK_TITLE_MAX) || 'Docked Lesson';
    const teacherScope: TeacherScope =
      raw.teacherScope === 'johnson' || raw.teacherScope === 'sancen'
        ? raw.teacherScope
        : 'all';
    const sourceStartDate =
      typeof raw.sourceStartDate === 'string' && validDateRe.test(raw.sourceStartDate)
        ? raw.sourceStartDate
        : undefined;
    const dockTeacherId =
      typeof raw.teacherId === 'string' && validIdRe.test(raw.teacherId.trim())
        ? raw.teacherId.trim()
        : undefined;
    const dockOwnerEmail = dockTeacherId
      ? ctOwnerById.get(dockTeacherId) ||
        sanitizeOwnerEmailForStorage(typeof raw.ownerEmail === 'string' ? raw.ownerEmail : undefined)
      : OWNER_SHARED_SENTINEL;
    const rawDays = Array.isArray(raw.days) ? raw.days : [];
    const cleanDays = rawDays
      .filter((d): d is Record<string, unknown> => Boolean(d && typeof d === 'object'))
      .slice(0, VALIDATION_LIMITS.LESSON_DOCK_DAYS_MAX)
      .map((d) =>
        sanitizeLessonDockDayPayload({
          topic: String(d.topic || ''),
          notes: String(d.notes || ''),
          dayTag: String(d.dayTag || ''),
          ...(Array.isArray(d.links)
            ? { links: sanitizeLessonLinks(d.links as LessonLink[]) }
            : {}),
          standardIds: sanitizeStdIdListForDock(d.standardIds) ?? [],
          ...(d.johnsonStandardIds !== undefined
            ? { johnsonStandardIds: sanitizeStdIdListForDock(d.johnsonStandardIds) ?? [] }
            : {}),
          ...(d.sancenStandardIds !== undefined
            ? { sancenStandardIds: sanitizeStdIdListForDock(d.sancenStandardIds) ?? [] }
            : {}),
          ...(d.labRoom === '6th-lab' || d.labRoom === '7-8-lab'
            ? { labRoom: d.labRoom }
            : {}),
          ...(d.labEquipmentIds !== undefined
            ? { labEquipmentIds: sanitizeStdIdListForDock(d.labEquipmentIds) ?? [] }
            : {}),
          ...(d.dateLocked === true ? { dateLocked: true } : {}),
        })
      );
    if (cleanDays.length === 0) continue;

    if (!existingDockIds.has(id)) {
      dockCreates.push({
        id,
        data: {
          id,
          calendarId,
          schoolYear: sy,
          title,
          teacherScope,
          ...(dockTeacherId ? { teacherId: dockTeacherId } : {}),
          ownerEmail: dockOwnerEmail,
          ...(sourceStartDate ? { sourceStartDate } : {}),
          days: cleanDays,
          createdByUid: user.uid,
          updatedBy,
          updatedByUid: user.uid,
          updatedAt: serverTimestamp(),
        },
      });
      existingDockIds.add(id);
    } else if (mode === 'merge-overwrite') {
      dockUpdates.push({
        id,
        data: {
          title,
          teacherScope,
          teacherId: dockTeacherId ?? deleteField(),
          ownerEmail: dockOwnerEmail,
          sourceStartDate: sourceStartDate ?? deleteField(),
          days: cleanDays,
          updatedBy,
          updatedByUid: user.uid,
          updatedAt: serverTimestamp(),
        },
      });
    }
  }

  try {
    for (let i = 0; i < dockCreates.length; i += 15) {
      const batch = writeBatch(db);
      for (const item of dockCreates.slice(i, i + 15)) {
        batch.set(doc(db, 'lessonDockItems', item.id), item.data);
      }
      await batch.commit();
      lessonDockItemsRestored += Math.min(15, dockCreates.length - i);
    }
    for (let i = 0; i < dockUpdates.length; i += 100) {
      const batch = writeBatch(db);
      for (const item of dockUpdates.slice(i, i + 100)) {
        batch.update(doc(db, 'lessonDockItems', item.id), item.data);
      }
      await batch.commit();
      lessonDockItemsRestored += Math.min(100, dockUpdates.length - i);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'lessonDockItems');
  }

  // 7. Restore courseTeachers (must commit BEFORE teacherEntries!)
  const ctCreates: Array<{ id: string; data: Record<string, unknown> }> = [];
  const ctUpdates: Array<{ id: string; data: Record<string, unknown> }> = [];
  for (const raw of payload.courseTeachers || []) {
    const id = String(raw.id || '').trim();
    const calendarId = String(raw.calendarId || '').trim();
    const sy = String(raw.schoolYear || '').trim();
    if (!validIdRe.test(id) || !existingCalIds.has(calendarId) || !validYearRe.test(sy)) {
      continue;
    }
    const displayName = String(raw.displayName || 'Teacher')
      .replace(/:/g, '')
      .trim()
      .slice(0, VALIDATION_LIMITS.TEACHER_DISPLAY_NAME_MAX);
    if (!displayName) continue;
    const rawKey = typeof raw.teacherKey === 'string' ? raw.teacherKey.trim().toLowerCase() : '';
    const teacherKey =
      rawKey && VALIDATION_LIMITS.TEACHER_KEY_PATTERN.test(rawKey)
        ? rawKey.slice(0, VALIDATION_LIMITS.TEACHER_KEY_MAX)
        : normalizeTeacherKey(displayName);
    const shortLabel = resolveTeacherShortLabel(
      displayName,
      typeof raw.shortLabel === 'string' ? raw.shortLabel : undefined
    ).slice(0, VALIDATION_LIMITS.TEACHER_SHORT_LABEL_MAX);
    const colorKey: TeacherColorKey = TEACHER_COLOR_KEYS.includes(raw.colorKey as TeacherColorKey)
      ? (raw.colorKey as TeacherColorKey)
      : 'sky';
    const order =
      typeof raw.order === 'number' && Number.isFinite(raw.order)
        ? Math.min(Math.max(0, Math.round(raw.order)), 100)
        : 0;
    const ctOwnerEmail = ctOwnerById.get(id) || OWNER_UNASSIGNED_SENTINEL;

    if (!existingCtIds.has(id)) {
      ctCreates.push({
        id,
        data: {
          id,
          calendarId,
          teacherKey,
          displayName,
          shortLabel,
          colorKey,
          order,
          ownerEmail: ctOwnerEmail,
          schoolYear: sy,
          createdByUid: user.uid,
          updatedBy,
          updatedByUid: user.uid,
          updatedAt: serverTimestamp(),
        },
      });
      existingCtIds.add(id);
    } else if (mode === 'merge-overwrite') {
      ctUpdates.push({
        id,
        data: {
          teacherKey,
          displayName,
          shortLabel,
          colorKey,
          order,
          ownerEmail: ctOwnerEmail,
          updatedBy,
          updatedByUid: user.uid,
          updatedAt: serverTimestamp(),
        },
      });
    }
  }

  try {
    for (let i = 0; i < ctCreates.length; i += 15) {
      const batch = writeBatch(db);
      for (const item of ctCreates.slice(i, i + 15)) {
        batch.set(doc(db, 'courseTeachers', item.id), item.data);
      }
      await batch.commit();
      courseTeachersRestored += Math.min(15, ctCreates.length - i);
    }
    for (let i = 0; i < ctUpdates.length; i += 100) {
      const batch = writeBatch(db);
      for (const item of ctUpdates.slice(i, i + 100)) {
        batch.update(doc(db, 'courseTeachers', item.id), item.data);
      }
      await batch.commit();
      courseTeachersRestored += Math.min(100, ctUpdates.length - i);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'courseTeachers');
  }

  // 8. Restore teacherEntries
  const teCreates: Array<{ id: string; data: Record<string, unknown> }> = [];
  const teUpdates: Array<{ id: string; data: Record<string, unknown> }> = [];
  for (const raw of payload.teacherEntries || []) {
    const calendarId = String(raw.calendarId || '').trim();
    const teacherId = String(raw.teacherId || '').trim();
    const date = String(raw.date || '').trim();
    const sy = String(raw.schoolYear || '').trim();
    if (
      !validIdRe.test(calendarId) ||
      !validIdRe.test(teacherId) ||
      !validDateRe.test(date) ||
      !validYearRe.test(sy)
    ) {
      continue;
    }
    if (!existingCalIds.has(calendarId) || !existingCtIds.has(teacherId)) continue;
    const tEntryId = `${calendarId}__${teacherId}__${date}`;
    if (!validIdRe.test(tEntryId)) continue;

    const topic = String(raw.topic || '')
      .trim()
      .slice(0, VALIDATION_LIMITS.ENTRY_TOPIC_MAX);
    const notes = String(raw.notes || '')
      .trim()
      .slice(0, VALIDATION_LIMITS.ENTRY_NOTES_MAX);
    const dayTag = String(raw.dayTag || '')
      .trim()
      .slice(0, VALIDATION_LIMITS.ENTRY_DAY_TAG_MAX);
    const standardIds = sanitizeStdIdListForDock(raw.standardIds) ?? [];
    const cleanLinks = sanitizeLessonLinks(
      Array.isArray(raw.links) ? (raw.links as LessonLink[]) : undefined
    );
    const labRoom: LabRoomId | undefined =
      raw.labRoom === '6th-lab' || raw.labRoom === '7-8-lab' ? raw.labRoom : undefined;
    const labEquipmentIds = sanitizeStdIdListForDock(raw.labEquipmentIds);
    const dateLocked =
      raw.dateLocked === true && hasLockableAssessmentTag(dayTag);
    const teOwnerEmail =
      ctOwnerById.get(teacherId) ||
      sanitizeOwnerEmailForStorage(typeof raw.ownerEmail === 'string' ? raw.ownerEmail : undefined);

    const teLabFields = buildLabFieldsPayload({ labRoom, labEquipmentIds });
    if (!existingTeIds.has(tEntryId)) {
      teCreates.push({
        id: tEntryId,
        data: {
          calendarId,
          teacherId,
          ownerEmail: teOwnerEmail,
          date,
          topic,
          notes,
          dayTag,
          ...(cleanLinks.length > 0 ? { links: cleanLinks } : {}),
          standardIds,
          ...teLabFields,
          ...(dateLocked ? { dateLocked: true } : {}),
          schoolYear: sy,
          updatedBy,
          updatedByUid: user.uid,
          updatedAt: serverTimestamp(),
        },
      });
      existingTeIds.add(tEntryId);
    } else if (mode === 'merge-overwrite') {
      teUpdates.push({
        id: tEntryId,
        data: {
          ownerEmail: teOwnerEmail,
          topic,
          notes,
          dayTag,
          links: cleanLinks,
          standardIds,
          labRoom: teLabFields.labRoom ?? deleteField(),
          labEquipmentIds: teLabFields.labEquipmentIds ?? deleteField(),
          dateLocked,
          updatedBy,
          updatedByUid: user.uid,
          updatedAt: serverTimestamp(),
        },
      });
    }
  }

  try {
    for (let i = 0; i < teCreates.length; i += 15) {
      const batch = writeBatch(db);
      for (const item of teCreates.slice(i, i + 15)) {
        batch.set(doc(db, 'teacherEntries', item.id), item.data);
      }
      await batch.commit();
      teacherEntriesRestored += Math.min(15, teCreates.length - i);
    }
    for (let i = 0; i < teUpdates.length; i += 100) {
      const batch = writeBatch(db);
      for (const item of teUpdates.slice(i, i + 100)) {
        batch.update(doc(db, 'teacherEntries', item.id), item.data);
      }
      await batch.commit();
      teacherEntriesRestored += Math.min(100, teUpdates.length - i);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'teacherEntries');
  }

  // 9. Restore courseUnits (if present in backup)
  const unitCreates: Array<{ id: string; data: Record<string, unknown> }> = [];
  const unitUpdates: Array<{ id: string; data: Record<string, unknown> }> = [];
  for (const raw of payload.courseUnits || []) {
    const id = String(raw.id || '').trim();
    const calendarId = String(raw.calendarId || '').trim();
    const sy = String(raw.schoolYear || '').trim();
    const startDate = String(raw.startDate || '').trim();
    const endDate = String(raw.endDate || '').trim();
    const title = String(raw.title || '')
      .trim()
      .slice(0, VALIDATION_LIMITS.UNIT_TITLE_MAX);
    if (
      !validIdRe.test(id) ||
      !existingCalIds.has(calendarId) ||
      !validYearRe.test(sy) ||
      !validDateRe.test(startDate) ||
      !validDateRe.test(endDate) ||
      endDate < startDate ||
      !title
    ) {
      continue;
    }
    const unitTeacherId =
      typeof raw.teacherId === 'string' &&
      validIdRe.test(raw.teacherId.trim()) &&
      existingCtIds.has(raw.teacherId.trim())
        ? raw.teacherId.trim()
        : undefined;
    const unitOwnerEmail = unitTeacherId
      ? ctOwnerById.get(unitTeacherId) ||
        sanitizeOwnerEmailForStorage(typeof raw.ownerEmail === 'string' ? raw.ownerEmail : undefined)
      : OWNER_SHARED_SENTINEL;
    const colorKey: TeacherColorKey = TEACHER_COLOR_KEYS.includes(raw.colorKey as TeacherColorKey)
      ? (raw.colorKey as TeacherColorKey)
      : 'indigo';
    const notes = String(raw.notes || '')
      .trim()
      .slice(0, VALIDATION_LIMITS.UNIT_NOTES_MAX);

    if (!existingUnitIds.has(id)) {
      unitCreates.push({
        id,
        data: {
          id,
          calendarId,
          ...(unitTeacherId ? { teacherId: unitTeacherId } : {}),
          ownerEmail: unitOwnerEmail,
          schoolYear: sy,
          title,
          colorKey,
          startDate,
          endDate,
          ...(notes ? { notes } : {}),
          createdByUid: user.uid,
          updatedBy,
          updatedByUid: user.uid,
          updatedAt: serverTimestamp(),
        },
      });
      existingUnitIds.add(id);
    } else if (mode === 'merge-overwrite') {
      unitUpdates.push({
        id,
        data: {
          ...(unitTeacherId ? { teacherId: unitTeacherId } : { teacherId: deleteField() }),
          ownerEmail: unitOwnerEmail,
          title,
          colorKey,
          startDate,
          endDate,
          notes,
          updatedBy,
          updatedByUid: user.uid,
          updatedAt: serverTimestamp(),
        },
      });
    }
  }

  try {
    for (let i = 0; i < unitCreates.length; i += 15) {
      const batch = writeBatch(db);
      for (const item of unitCreates.slice(i, i + 15)) {
        batch.set(doc(db, 'courseUnits', item.id), item.data);
      }
      await batch.commit();
      courseUnitsRestored += Math.min(15, unitCreates.length - i);
    }
    for (let i = 0; i < unitUpdates.length; i += 100) {
      const batch = writeBatch(db);
      for (const item of unitUpdates.slice(i, i + 100)) {
        batch.update(doc(db, 'courseUnits', item.id), item.data);
      }
      await batch.commit();
      courseUnitsRestored += Math.min(100, unitUpdates.length - i);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'courseUnits');
  }

  // 10. Restore School Calendar events (if present in backup)
  const schoolEventCreates: Array<{ id: string; data: Record<string, unknown> }> = [];
  const schoolEventUpdates: Array<{ id: string; data: Record<string, unknown> }> = [];
  for (const raw of payload.schoolEvents || []) {
    const id = String(raw.id || '').trim();
    const sy = String(raw.schoolYear || '').trim();
    if (!validIdRe.test(id) || !validYearRe.test(sy) || !existingYearIds.has(sy)) continue;

    const title = String(raw.title || '')
      .trim()
      .slice(0, VALIDATION_LIMITS.SCHOOL_EVENT_TITLE_MAX);
    if (!title) continue;
    const rawDates = Array.isArray(raw.dates) ? raw.dates : [];
    const cleanDates = Array.from(
      new Set(rawDates.filter((d): d is string => typeof d === 'string' && validDateRe.test(d)))
    )
      .sort()
      .slice(0, VALIDATION_LIMITS.SCHOOL_EVENT_DATES_MAX);
    if (cleanDates.length === 0) continue;

    const location =
      typeof raw.location === 'string'
        ? raw.location.trim().slice(0, VALIDATION_LIMITS.SCHOOL_EVENT_LOCATION_MAX)
        : '';
    const notes = String(raw.notes || '')
      .trim()
      .slice(0, VALIDATION_LIMITS.SCHOOL_EVENT_NOTES_MAX);
    const cleanTags = sanitizeSchoolCalendarTags(
      Array.isArray(raw.tags) ? (raw.tags as string[]) : []
    ).slice(0, VALIDATION_LIMITS.SCHOOL_EVENT_TAGS_MAX);
    const cleanColor = normalizeSchoolEventColor(raw.color);
    const cleanLinks = sanitizeLessonLinks(
      Array.isArray(raw.links) ? (raw.links as LessonLink[]) : undefined
    );
    const startDate = cleanDates[0];
    const endDate = cleanDates[cleanDates.length - 1];

    if (!existingSchoolEventIds.has(id)) {
      schoolEventCreates.push({
        id,
        data: {
          id,
          schoolYear: sy,
          title,
          ...(location ? { location } : {}),
          tags: cleanTags,
          ...(cleanColor ? { color: cleanColor } : {}),
          ...(cleanLinks.length > 0 ? { links: cleanLinks } : {}),
          notes,
          dates: cleanDates,
          startDate,
          endDate,
          createdByUid: user.uid,
          updatedBy,
          updatedByUid: user.uid,
          updatedAt: serverTimestamp(),
        },
      });
      existingSchoolEventIds.add(id);
    } else if (mode === 'merge-overwrite') {
      schoolEventUpdates.push({
        id,
        data: {
          title,
          location: location || deleteField(),
          tags: cleanTags,
          color: cleanColor || deleteField(),
          links: cleanLinks.length > 0 ? cleanLinks : deleteField(),
          notes,
          dates: cleanDates,
          startDate,
          endDate,
          updatedBy,
          updatedByUid: user.uid,
          updatedAt: serverTimestamp(),
        },
      });
    }
  }

  try {
    for (let i = 0; i < schoolEventCreates.length; i += 15) {
      const batch = writeBatch(db);
      for (const item of schoolEventCreates.slice(i, i + 15)) {
        batch.set(doc(db, 'schoolEvents', item.id), item.data);
      }
      await batch.commit();
      schoolEventsRestored += Math.min(15, schoolEventCreates.length - i);
    }
    for (let i = 0; i < schoolEventUpdates.length; i += 100) {
      const batch = writeBatch(db);
      for (const item of schoolEventUpdates.slice(i, i + 100)) {
        batch.update(doc(db, 'schoolEvents', item.id), item.data);
      }
      await batch.commit();
      schoolEventsRestored += Math.min(100, schoolEventUpdates.length - i);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'schoolEvents');
  }

  return {
    schoolYearsRestored,
    calendarsRestored,
    standardsRestored,
    entriesRestored,
    schoolEventsRestored,
    labEquipmentRestored,
    lessonDockItemsRestored,
    courseTeachersRestored,
    teacherEntriesRestored,
    courseUnitsRestored,
  };
}

export interface PacingAdjustmentDecision {
  mode: 'keep_plan' | 'adjust_plan';
  note?: string;
}

export interface CalendarEntryMutationContext {
  calendarEntries: EntryDoc[];
  calendarTeacherEntries?: TeacherEntryDoc[];
  calendarStandards: StandardDoc[];
  pacingDecisions?: Record<string, PacingAdjustmentDecision>;
  teacherOwnerEmail?: string;
}

async function syncAutoPlannedBaselines(
  user: User,
  calendarId: string,
  simulatedSharedByDate: Map<string, string[]> | null,
  simulatedTeacherByKey: Map<string, { date: string; standardIds: string[] }> | null,
  touchedStandardIds: Set<string>,
  context: CalendarEntryMutationContext
): Promise<void> {
  const oldDatesByStd = new Map<string, Set<string>>();
  const addOldDate = (stdId: string, date: string) => {
    let set = oldDatesByStd.get(stdId);
    if (!set) {
      set = new Set<string>();
      oldDatesByStd.set(stdId, set);
    }
    set.add(date);
  };
  for (const e of context.calendarEntries) {
    if (e.calendarId !== calendarId) continue;
    for (const stdId of e.standardIds) {
      addOldDate(stdId, e.date);
    }
  }
  for (const te of context.calendarTeacherEntries || []) {
    if (te.calendarId !== calendarId) continue;
    for (const stdId of te.standardIds) {
      addOldDate(stdId, te.date);
    }
  }

  const newDatesByStd = new Map<string, Set<string>>();
  const addNewDate = (stdId: string, date: string) => {
    let set = newDatesByStd.get(stdId);
    if (!set) {
      set = new Set<string>();
      newDatesByStd.set(stdId, set);
    }
    set.add(date);
  };
  if (simulatedSharedByDate !== null) {
    for (const [date, stdIds] of simulatedSharedByDate.entries()) {
      for (const stdId of stdIds) {
        addNewDate(stdId, date);
      }
    }
  } else {
    for (const e of context.calendarEntries) {
      if (e.calendarId !== calendarId) continue;
      for (const stdId of e.standardIds) {
        addNewDate(stdId, e.date);
      }
    }
  }
  if (simulatedTeacherByKey !== null) {
    for (const item of simulatedTeacherByKey.values()) {
      for (const stdId of item.standardIds) {
        addNewDate(stdId, item.date);
      }
    }
  } else {
    for (const te of context.calendarTeacherEntries || []) {
      if (te.calendarId !== calendarId) continue;
      for (const stdId of te.standardIds) {
        addNewDate(stdId, te.date);
      }
    }
  }

  const updates: Array<{
    standardId: string;
    plannedDays: number | null;
    pacingNote?: string;
  }> = [];

  for (const std of context.calendarStandards) {
    if (std.calendarId !== calendarId) continue;
    const oldC = oldDatesByStd.get(std.id)?.size || 0;
    const newC = newDatesByStd.get(std.id)?.size || 0;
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

export interface EntryLabSelection {
  labRoom?: LabRoomId;
  labEquipmentIds?: string[];
}

function buildLabFieldsPayload(lab?: EntryLabSelection): {
  labRoom?: LabRoomId;
  labEquipmentIds?: string[];
} {
  if (!lab) return {};
  const validRoom: LabRoomId | undefined =
    lab.labRoom === '6th-lab' || lab.labRoom === '7-8-lab'
      ? lab.labRoom
      : undefined;
  const cleanEqIds = Array.isArray(lab.labEquipmentIds)
    ? Array.from(
        new Set(
          lab.labEquipmentIds.filter(
            (id) =>
              typeof id === 'string' &&
              id.length >= 1 &&
              id.length <= VALIDATION_LIMITS.ID_MAX
          )
        )
      ).slice(0, VALIDATION_LIMITS.ENTRY_LAB_EQUIPMENT_IDS_MAX)
    : [];
  return {
    ...(validRoom ? { labRoom: validRoom } : {}),
    ...(cleanEqIds.length > 0 ? { labEquipmentIds: cleanEqIds } : {}),
  };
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
  context?: CalendarEntryMutationContext,
  lab?: EntryLabSelection,
  dateLocked?: boolean,
  links?: LessonLink[]
): Promise<void> {
  const entryId = `${calendarId}__${date}`;
  const path = `entries/${entryId}`;
  try {
    const cleanIds = Array.from(new Set(standardIds)).slice(
      0,
      VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX
    );
    const cleanDayTag = dayTag.trim().slice(0, VALIDATION_LIMITS.ENTRY_DAY_TAG_MAX);
    const cleanDateLocked = Boolean(dateLocked && hasLockableAssessmentTag(cleanDayTag));
    const cleanLinks = sanitizeLessonLinks(links);
    await setDoc(doc(db, 'entries', entryId), {
      calendarId,
      date,
      topic: topic.trim().slice(0, VALIDATION_LIMITS.ENTRY_TOPIC_MAX),
      notes: notes.trim().slice(0, VALIDATION_LIMITS.ENTRY_NOTES_MAX),
      dayTag: cleanDayTag,
      ...(cleanLinks.length > 0 ? { links: cleanLinks } : {}),
      standardIds: cleanIds,
      ...buildLabFieldsPayload(lab),
      dateLocked: cleanDateLocked,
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
      await syncAutoPlannedBaselines(user, calendarId, simulated, null, touched, context);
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
  clearDates: string[] = [],
  lab?: EntryLabSelection,
  dateLocked?: boolean,
  links?: LessonLink[]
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
    const cleanDateLocked = Boolean(dateLocked && hasLockableAssessmentTag(cleanDayTag));
    const cleanLinks = sanitizeLessonLinks(links);
    const labFields = buildLabFieldsPayload(lab);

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
            ...(cleanLinks.length > 0 ? { links: cleanLinks } : {}),
            standardIds: cleanIds,
            ...labFields,
            dateLocked: cleanDateLocked,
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
      await syncAutoPlannedBaselines(user, calendarId, simulated, null, touched, context);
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
      links?: LessonLink[];
      standardIds: string[];
      johnsonStandardIds?: string[];
      sancenStandardIds?: string[];
      labRoom?: LabRoomId;
      labEquipmentIds?: string[];
      dateLocked?: boolean;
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
          const cleanDayTag = op.dayTag.trim().slice(0, VALIDATION_LIMITS.ENTRY_DAY_TAG_MAX);
          const cleanDateLocked = Boolean(
            op.dateLocked && hasLockableAssessmentTag(cleanDayTag)
          );
          const cleanLinks = sanitizeLessonLinks(op.links);
          batch.set(entryRef, {
            calendarId,
            date: op.date,
            topic: op.topic.trim().slice(0, VALIDATION_LIMITS.ENTRY_TOPIC_MAX),
            notes: op.notes.trim().slice(0, VALIDATION_LIMITS.ENTRY_NOTES_MAX),
            dayTag: cleanDayTag,
            ...(cleanLinks.length > 0 ? { links: cleanLinks } : {}),
            standardIds: cleanIds,
            ...(cleanJIds !== undefined ? { johnsonStandardIds: cleanJIds } : {}),
            ...(cleanSIds !== undefined ? { sancenStandardIds: cleanSIds } : {}),
            ...buildLabFieldsPayload({
              labRoom: op.labRoom,
              labEquipmentIds: op.labEquipmentIds,
            }),
            dateLocked: cleanDateLocked,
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
      await syncAutoPlannedBaselines(user, calendarId, simulated, null, touched, context);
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
      await syncAutoPlannedBaselines(user, calendarId, simulated, null, touched, context);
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
      await syncAutoPlannedBaselines(user, calendarId, simulated, null, touched, context);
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
      code: normalizeStandardCode(data.code).slice(0, VALIDATION_LIMITS.STANDARD_CODE_MAX),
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
    const payload: Record<string, unknown> = {
      code: normalizeStandardCode(data.code).slice(0, VALIDATION_LIMITS.STANDARD_CODE_MAX),
      description: data.description.trim().slice(0, VALIDATION_LIMITS.STANDARD_DESC_MAX),
      gradeLevel: data.gradeLevel.trim().slice(0, VALIDATION_LIMITS.STANDARD_GRADE_MAX) || '6-8',
      domain: data.domain.trim().slice(0, VALIDATION_LIMITS.STANDARD_DOMAIN_MAX) || 'General',
      type: data.type,
      ngssModel: data.ngssModel,
      updatedBy: getStaffAttribution(user),
      updatedByUid: user.uid,
      updatedAt: serverTimestamp(),
    };
    if (data.plannedDays !== undefined) {
      payload.plannedDays = sanitizePlannedDays(data.plannedDays);
    }
    if (data.pacingNote !== undefined) {
      payload.pacingNote = data.pacingNote
        .trim()
        .slice(0, VALIDATION_LIMITS.STANDARD_PACING_NOTE_MAX);
    }
    await updateDoc(doc(db, 'standards', standardId), payload);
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

export async function verifyStandardActualDays(
  user: User,
  standardId: string,
  verifiedDays: number | null,
  options?: {
    plannedDays?: number | null;
    pacingNote?: string;
  }
): Promise<void> {
  const path = `standards/${standardId}`;
  const cleanVerified = sanitizePlannedDays(verifiedDays);
  const attribution = getStaffAttribution(user);
  const payload: Record<string, unknown> =
    cleanVerified !== null
      ? {
          verifiedDays: cleanVerified,
          verifiedBy: attribution,
          verifiedByUid: user.uid,
          verifiedAt: serverTimestamp(),
          updatedBy: attribution,
          updatedByUid: user.uid,
          updatedAt: serverTimestamp(),
        }
      : {
          verifiedDays: null,
          verifiedBy: null,
          verifiedByUid: null,
          verifiedAt: null,
          updatedBy: attribution,
          updatedByUid: user.uid,
          updatedAt: serverTimestamp(),
        };

  if (options && options.plannedDays !== undefined) {
    payload.plannedDays = sanitizePlannedDays(options.plannedDays);
  }
  if (options && options.pacingNote !== undefined) {
    payload.pacingNote = options.pacingNote
      .trim()
      .slice(0, VALIDATION_LIMITS.STANDARD_PACING_NOTE_MAX);
  }

  try {
    await updateDoc(doc(db, 'standards', standardId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function batchVerifyStandards(
  user: User,
  items: Array<{ standardId: string; verifiedDays: number }>
): Promise<number> {
  if (items.length === 0) return 0;
  const path = 'standards';
  const attribution = getStaffAttribution(user);
  try {
    for (let i = 0; i < items.length; i += 100) {
      const chunk = items.slice(i, i + 100);
      const batch = writeBatch(db);
      for (const item of chunk) {
        const cleanVerified = sanitizePlannedDays(item.verifiedDays) ?? 0;
        batch.update(doc(db, 'standards', item.standardId), {
          verifiedDays: cleanVerified,
          verifiedBy: attribution,
          verifiedByUid: user.uid,
          verifiedAt: serverTimestamp(),
          updatedBy: attribution,
          updatedByUid: user.uid,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
    return items.length;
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
  },
  calendarTeacherEntries: TeacherEntryDoc[] = [],
  teacherScope: string | null = null
): Promise<void> {
  const path = `standards/${standardId}`;
  const updatedBy = getStaffAttribution(user);
  try {
    const allMatchingShared = calendarEntries.filter(
      (e) => e.calendarId === calendarId && e.standardIds.includes(standardId)
    );
    const allMatchingTeacher = calendarTeacherEntries.filter(
      (te) => te.calendarId === calendarId && te.standardIds.includes(standardId)
    );

    const matchingSharedToEdit =
      teacherScope && teacherScope !== '__shared__' ? [] : allMatchingShared;
    const matchingTeacherToEdit =
      teacherScope === '__shared__'
        ? []
        : teacherScope
        ? allMatchingTeacher.filter((te) => te.teacherId === teacherScope)
        : allMatchingTeacher;

    if (options.removeCalendarEntries) {
      for (let i = 0; i < matchingSharedToEdit.length; i += 150) {
        const chunk = matchingSharedToEdit.slice(i, i + 150);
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

      for (let i = 0; i < matchingTeacherToEdit.length; i += 150) {
        const chunk = matchingTeacherToEdit.slice(i, i + 150);
        const batch = writeBatch(db);
        for (const tEntry of chunk) {
          const tEntryId = tEntry.id || `${calendarId}__${tEntry.teacherId}__${tEntry.date}`;
          const tEntryRef = doc(db, 'teacherEntries', tEntryId);
          const remainingIds = tEntry.standardIds.filter((id) => id !== standardId);
          if (options.deleteSoloDayEntries && remainingIds.length === 0) {
            batch.delete(tEntryRef);
          } else {
            batch.update(tEntryRef, {
              standardIds: remainingIds,
              updatedBy,
              updatedByUid: user.uid,
              updatedAt: serverTimestamp(),
            });
          }
        }
        await batch.commit();
      }
    }

    const editedSharedIds = new Set(matchingSharedToEdit.map((e) => e.id));
    const editedTeacherIds = new Set(matchingTeacherToEdit.map((te) => te.id));

    const computeRemainingUniqueDateCount = () => {
      const dates = new Set<string>();
      for (const e of allMatchingShared) {
        if (!options.removeCalendarEntries || !editedSharedIds.has(e.id)) {
          dates.add(e.date);
        }
      }
      for (const te of allMatchingTeacher) {
        if (!options.removeCalendarEntries || !editedTeacherIds.has(te.id)) {
          dates.add(te.date);
        }
      }
      return dates.size;
    };

    const remainingUniqueDays = computeRemainingUniqueDateCount();
    const scopedUniqueDays = new Set<string>([
      ...matchingSharedToEdit.map((e) => e.date),
      ...matchingTeacherToEdit.map((te) => te.date),
    ]).size;

    const nextPlanned = options.removeCalendarEntries
      ? remainingUniqueDays > 0
        ? Math.min(remainingUniqueDays, VALIDATION_LIMITS.STANDARD_PLANNED_DAYS_MAX)
        : null
      : Math.min(scopedUniqueDays, VALIDATION_LIMITS.STANDARD_PLANNED_DAYS_MAX);

    await updateDoc(doc(db, 'standards', standardId), {
      plannedDays: nextPlanned,
      verifiedDays: null,
      verifiedBy: null,
      verifiedByUid: null,
      verifiedAt: null,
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
          code: normalizeStandardCode(row.code).slice(0, VALIDATION_LIMITS.STANDARD_CODE_MAX),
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
  const slug = slugifyCalendarId(name).slice(0, 51).replace(/-+$/, '') || 'course';
  const courseKey = `${slug}-${Math.random().toString(36).slice(2, 6)}`.slice(0, 56);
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

export async function deleteCalendar(
  calendarId: string,
  schoolYear: string = SCHOOL_YEAR
): Promise<void> {
  const path = `calendars/${calendarId}`;
  try {
    // Clean up associated standards, entries, lesson dock items, courseTeachers, teacherEntries, and courseUnits
    const [stdSnap, entrySnap, dockSnap, ctSnap, teSnap, unitSnap] = await Promise.all([
      getDocs(query(collection(db, 'standards'), where('schoolYear', '==', schoolYear))),
      getDocs(query(collection(db, 'entries'), where('schoolYear', '==', schoolYear))),
      getDocs(query(collection(db, 'lessonDockItems'), where('schoolYear', '==', schoolYear))),
      getDocs(query(collection(db, 'courseTeachers'), where('schoolYear', '==', schoolYear))),
      getDocs(query(collection(db, 'teacherEntries'), where('schoolYear', '==', schoolYear))),
      getDocs(query(collection(db, 'courseUnits'), where('schoolYear', '==', schoolYear))),
    ]);

    const refsToDelete = [
      ...stdSnap.docs.filter((d) => d.data().calendarId === calendarId).map((d) => d.ref),
      ...entrySnap.docs.filter((d) => d.data().calendarId === calendarId).map((d) => d.ref),
      ...dockSnap.docs.filter((d) => d.data().calendarId === calendarId).map((d) => d.ref),
      ...ctSnap.docs.filter((d) => d.data().calendarId === calendarId).map((d) => d.ref),
      ...teSnap.docs.filter((d) => d.data().calendarId === calendarId).map((d) => d.ref),
      ...unitSnap.docs.filter((d) => d.data().calendarId === calendarId).map((d) => d.ref),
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
    targetStdIdByCode.set(normalizeStandardCode(std.code).toLowerCase(), std.id);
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
      const codeKey = normalizeStandardCode(std.code).toLowerCase();
      const prev = plannedDaysByCode.get(codeKey);
      plannedDaysByCode.set(
        codeKey,
        prev !== undefined ? Math.max(prev, std.plannedDays) : std.plannedDays
      );
    }
  }

  sortedLegacyStandards.forEach((std, idx) => {
    const codeKey = normalizeStandardCode(std.code).toLowerCase();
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
        code: normalizeStandardCode(std.code).slice(0, VALIDATION_LIMITS.STANDARD_CODE_MAX),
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
    const [entrySnap, stdSnap, calSnap, dockSnap, ctSnap, teSnap, unitSnap, schoolEventSnap] = await Promise.all([
      getDocs(query(collection(db, 'entries'), where('schoolYear', '==', schoolYear))),
      getDocs(query(collection(db, 'standards'), where('schoolYear', '==', schoolYear))),
      getDocs(query(collection(db, 'calendars'), where('schoolYear', '==', schoolYear))),
      getDocs(query(collection(db, 'lessonDockItems'), where('schoolYear', '==', schoolYear))),
      getDocs(query(collection(db, 'courseTeachers'), where('schoolYear', '==', schoolYear))),
      getDocs(query(collection(db, 'teacherEntries'), where('schoolYear', '==', schoolYear))),
      getDocs(query(collection(db, 'courseUnits'), where('schoolYear', '==', schoolYear))),
      getDocs(query(collection(db, 'schoolEvents'), where('schoolYear', '==', schoolYear))),
    ]);

    const refsToDelete = [
      ...schoolEventSnap.docs.map((d) => d.ref),
      ...teSnap.docs.map((d) => d.ref),
      ...unitSnap.docs.map((d) => d.ref),
      ...ctSnap.docs.map((d) => d.ref),
      ...entrySnap.docs.map((d) => d.ref),
      ...stdSnap.docs.map((d) => d.ref),
      ...calSnap.docs.map((d) => d.ref),
      ...dockSnap.docs.map((d) => d.ref),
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

export async function grantScienceTeacherAccess(
  currentUser: User,
  targetEmail: string
): Promise<void> {
  const cleanEmail = targetEmail.trim().toLowerCase().slice(0, 120);
  const domainSuffix = ALLOWED_DOMAIN ? `@${ALLOWED_DOMAIN.toLowerCase()}` : '';
  if (domainSuffix && !cleanEmail.endsWith(domainSuffix)) {
    throw new Error(`Science teacher email must end with ${domainSuffix}.`);
  }
  const emailPath = `scienceTeacherEmails/${cleanEmail}`;
  try {
    await setDoc(doc(db, 'scienceTeacherEmails', cleanEmail), {
      email: cleanEmail,
      grantedBy: getStaffAttribution(currentUser),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, emailPath);
  }
}

export async function revokeScienceTeacherByEmail(targetEmail: string): Promise<void> {
  const cleanEmail = targetEmail.trim().toLowerCase();
  const path = `scienceTeacherEmails/${cleanEmail}`;
  try {
    await deleteDoc(doc(db, 'scienceTeacherEmails', cleanEmail));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function grantSchoolCalendarEditorAccess(
  currentUser: User,
  targetEmail: string
): Promise<void> {
  const cleanEmail = targetEmail.trim().toLowerCase().slice(0, 120);
  const domainSuffix = ALLOWED_DOMAIN ? `@${ALLOWED_DOMAIN.toLowerCase()}` : '';
  if (domainSuffix && !cleanEmail.endsWith(domainSuffix)) {
    throw new Error(`School Calendar editor email must end with ${domainSuffix}.`);
  }
  const emailPath = `schoolCalendarEditors/${cleanEmail}`;
  try {
    await setDoc(doc(db, 'schoolCalendarEditors', cleanEmail), {
      email: cleanEmail,
      grantedBy: getStaffAttribution(currentUser),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, emailPath);
  }
}

export async function revokeSchoolCalendarEditorByEmail(targetEmail: string): Promise<void> {
  const cleanEmail = targetEmail.trim().toLowerCase();
  const path = `schoolCalendarEditors/${cleanEmail}`;
  try {
    await deleteDoc(doc(db, 'schoolCalendarEditors', cleanEmail));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// -----------------------------------------------------------------------------
// School Calendar Events & Event Tags CRUD
// -----------------------------------------------------------------------------

function makeSchoolEventId(): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `se_${Date.now()}_${rand}`.slice(0, VALIDATION_LIMITS.ID_MAX);
}

export async function updateSchoolCalendarTags(
  user: User,
  schoolYear: string,
  tags: string[]
): Promise<void> {
  const path = `schoolYears/${schoolYear}`;
  const cleanTags = sanitizeSchoolCalendarTags(tags);
  try {
    await updateDoc(doc(db, 'schoolYears', schoolYear), {
      schoolCalendarTags: cleanTags,
      updatedBy: getStaffAttribution(user),
      updatedByUid: user.uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export interface SchoolEventInput {
  schoolYear: string;
  title: string;
  location?: string;
  tags: string[];
  color?: string;
  links?: LessonLink[];
  notes: string;
  dates: string[];
}

function normalizeSchoolEventColor(raw?: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim().toLowerCase();
  return VALIDATION_LIMITS.SCHOOL_EVENT_COLOR_PATTERN.test(trimmed) ? trimmed : undefined;
}

function sanitizeSchoolEventPayload(input: SchoolEventInput) {
  const title = input.title.trim().slice(0, VALIDATION_LIMITS.SCHOOL_EVENT_TITLE_MAX);
  if (!title) {
    throw new Error('Event title is required.');
  }
  const cleanDates = Array.from(
    new Set(
      (input.dates || []).filter((d) => VALIDATION_LIMITS.DATE_PATTERN.test(d))
    )
  )
    .sort()
    .slice(0, VALIDATION_LIMITS.SCHOOL_EVENT_DATES_MAX);
  if (cleanDates.length === 0) {
    throw new Error('At least one valid date is required.');
  }
  const location = (input.location || '')
    .trim()
    .slice(0, VALIDATION_LIMITS.SCHOOL_EVENT_LOCATION_MAX);
  const notes = (input.notes || '').trim().slice(0, VALIDATION_LIMITS.SCHOOL_EVENT_NOTES_MAX);
  const tags = sanitizeSchoolCalendarTags(input.tags).slice(
    0,
    VALIDATION_LIMITS.SCHOOL_EVENT_TAGS_MAX
  );
  const color = normalizeSchoolEventColor(input.color);
  const links = sanitizeLessonLinks(input.links);

  return {
    title,
    location,
    tags,
    color,
    links,
    notes,
    dates: cleanDates,
    startDate: cleanDates[0],
    endDate: cleanDates[cleanDates.length - 1],
  };
}

export async function createSchoolEvent(
  user: User,
  input: SchoolEventInput
): Promise<string> {
  const id = makeSchoolEventId();
  const path = `schoolEvents/${id}`;
  const clean = sanitizeSchoolEventPayload(input);
  try {
    await setDoc(doc(db, 'schoolEvents', id), {
      id,
      schoolYear: input.schoolYear,
      title: clean.title,
      ...(clean.location ? { location: clean.location } : {}),
      tags: clean.tags,
      ...(clean.color ? { color: clean.color } : {}),
      ...(clean.links.length > 0 ? { links: clean.links } : {}),
      notes: clean.notes,
      dates: clean.dates,
      startDate: clean.startDate,
      endDate: clean.endDate,
      createdByUid: user.uid,
      updatedBy: getStaffAttribution(user),
      updatedByUid: user.uid,
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateSchoolEvent(
  user: User,
  eventId: string,
  input: Omit<SchoolEventInput, 'schoolYear'> & { schoolYear?: string }
): Promise<void> {
  const path = `schoolEvents/${eventId}`;
  const clean = sanitizeSchoolEventPayload({
    ...input,
    schoolYear: input.schoolYear || SCHOOL_YEAR,
  });
  try {
    await updateDoc(doc(db, 'schoolEvents', eventId), {
      title: clean.title,
      location: clean.location || deleteField(),
      tags: clean.tags,
      color: clean.color || deleteField(),
      links: clean.links.length > 0 ? clean.links : deleteField(),
      notes: clean.notes,
      dates: clean.dates,
      startDate: clean.startDate,
      endDate: clean.endDate,
      updatedBy: getStaffAttribution(user),
      updatedByUid: user.uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteSchoolEvent(eventId: string): Promise<void> {
  const path = `schoolEvents/${eventId}`;
  try {
    await deleteDoc(doc(db, 'schoolEvents', eventId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function fetchSchoolCalendarYearData(schoolYear: string): Promise<{
  yearConfig: SchoolYearConfigDoc | null;
  schoolEvents: SchoolEventDoc[];
}> {
  try {
    const [yearSnap, eventsSnap] = await Promise.all([
      getDoc(doc(db, 'schoolYears', schoolYear)),
      getDocs(query(collection(db, 'schoolEvents'), where('schoolYear', '==', schoolYear))),
    ]);

    const yearConfig = yearSnap.exists()
      ? (yearSnap.data() as SchoolYearConfigDoc)
      : null;
    const schoolEvents = eventsSnap.docs
      .map((d) => ({ ...(d.data() as Omit<SchoolEventDoc, 'id'>), id: d.id }))
      .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.title.localeCompare(b.title));

    return { yearConfig, schoolEvents };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `schoolEvents (${schoolYear})`);
  }
}

export async function fetchPreviousYearMatchingSchoolEvents(
  title: string,
  currentSchoolYear: string
): Promise<SchoolEventDoc[]> {
  const targetTitle = title.trim().toLowerCase();
  if (!targetTitle) return [];
  try {
    const snap = await getDocs(
      query(
        collection(db, 'schoolEvents'),
        where('schoolYear', '>=', '2020'),
        where('schoolYear', '<', currentSchoolYear)
      )
    );
    return snap.docs
      .map((d) => ({ ...(d.data() as Omit<SchoolEventDoc, 'id'>), id: d.id }))
      .filter((ev) => (ev.title || '').trim().toLowerCase() === targetTitle)
      .sort(
        (a, b) =>
          b.schoolYear.localeCompare(a.schoolYear) ||
          b.startDate.localeCompare(a.startDate)
      );
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.LIST,
      `schoolEvents (before ${currentSchoolYear})`
    );
  }
}

export async function bulkUpdateSchoolEventColor(
  user: User,
  eventIds: string[],
  color?: string
): Promise<number> {
  const uniqueIds = Array.from(new Set(eventIds.filter(Boolean)));
  if (uniqueIds.length === 0) return 0;

  const cleanColor = normalizeSchoolEventColor(color);
  const updatedBy = getStaffAttribution(user);

  try {
    for (let i = 0; i < uniqueIds.length; i += 100) {
      const batch = writeBatch(db);
      for (const id of uniqueIds.slice(i, i + 100)) {
        batch.update(doc(db, 'schoolEvents', id), {
          color: cleanColor || deleteField(),
          updatedBy,
          updatedByUid: user.uid,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
    return uniqueIds.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'schoolEvents');
  }
}

export async function batchUpdateSchoolEventDates(
  user: User,
  updates: Array<{ eventId: string; dates: string[] }>
): Promise<void> {
  const sanitized = updates
    .map((u) => {
      const cleanDates = Array.from(
        new Set(
          (u.dates || []).filter((d) => VALIDATION_LIMITS.DATE_PATTERN.test(d))
        )
      )
        .sort()
        .slice(0, VALIDATION_LIMITS.SCHOOL_EVENT_DATES_MAX);
      return {
        eventId: u.eventId,
        dates: cleanDates,
      };
    })
    .filter((u) => u.eventId && u.dates.length > 0);

  if (sanitized.length === 0) return;

  const updatedBy = getStaffAttribution(user);

  try {
    for (let i = 0; i < sanitized.length; i += 100) {
      const batch = writeBatch(db);
      for (const item of sanitized.slice(i, i + 100)) {
        batch.update(doc(db, 'schoolEvents', item.eventId), {
          dates: item.dates,
          startDate: item.dates[0],
          endDate: item.dates[item.dates.length - 1],
          updatedBy,
          updatedByUid: user.uid,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'schoolEvents');
  }
}

// -----------------------------------------------------------------------------
// Shared Science Lab Equipment CRUD (6th Grade Lab & 7th/8th Grade Lab)
// -----------------------------------------------------------------------------

function makeLabEquipmentId(labRoom: LabRoomId): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `eq_${labRoom}_${Date.now()}_${rand}`.slice(0, VALIDATION_LIMITS.ID_MAX);
}

function sanitizeLabEquipmentQuantity(
  quantity: number | null | undefined
): number | null {
  if (typeof quantity === 'number' && Number.isFinite(quantity) && quantity >= 1) {
    return Math.min(Math.round(quantity), VALIDATION_LIMITS.LAB_EQUIPMENT_QTY_MAX);
  }
  return null;
}

const STARTER_LAB_EQUIPMENT: Record<
  LabRoomId,
  Array<{ name: string; quantity?: number; notes: string }>
> = {
  '6th-lab': [
    { name: 'Compound Microscopes', quantity: 16, notes: '10x/40x shared classroom set' },
    { name: 'Digital Thermometers', quantity: 18, notes: 'Thermal energy & weather labs' },
    { name: 'Triple Beam Balances', quantity: 10, notes: 'Mass & density investigations' },
    { name: 'Graduated Cylinders (100 mL)', quantity: 24, notes: 'Volume displacement' },
    { name: 'Hot Plates', quantity: 8, notes: 'Heating & phase-change stations' },
    { name: 'Safety Goggles', quantity: 36, notes: 'Shared sanitization cabinet' },
  ],
  '7-8-lab': [
    { name: 'Compound Microscopes', quantity: 18, notes: 'Cell & mitosis investigations' },
    { name: 'Electronic Scales (0.1 g)', quantity: 14, notes: 'Chemical reaction conservation' },
    { name: 'Hot Plates', quantity: 10, notes: 'Chemistry & physical science stations' },
    { name: 'Spring Scales & Force Meters', quantity: 20, notes: 'Newton laws & motion labs' },
    { name: 'pH Meters / Conductivity Probes', quantity: 12, notes: 'Acids, bases & solutions' },
    { name: 'Safety Goggles', quantity: 36, notes: 'UV sanitization cabinet' },
  ],
};

export async function createLabEquipmentItem(
  user: User,
  data: {
    labRoom: LabRoomId;
    name: string;
    quantity?: number | null;
    notes?: string;
  }
): Promise<string> {
  const cleanName = data.name
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, VALIDATION_LIMITS.LAB_EQUIPMENT_NAME_MAX);
  if (!cleanName) {
    throw new Error('Equipment name cannot be empty.');
  }
  const itemId = makeLabEquipmentId(data.labRoom);
  const path = `labEquipment/${itemId}`;
  const cleanQty = sanitizeLabEquipmentQuantity(data.quantity);
  const cleanNotes = (data.notes || '')
    .trim()
    .slice(0, VALIDATION_LIMITS.LAB_EQUIPMENT_NOTES_MAX);
  try {
    await setDoc(doc(db, 'labEquipment', itemId), {
      id: itemId,
      labRoom: data.labRoom,
      name: cleanName,
      quantity: cleanQty,
      notes: cleanNotes,
      createdByUid: user.uid,
      updatedBy: getStaffAttribution(user),
      updatedByUid: user.uid,
      updatedAt: serverTimestamp(),
    });
    return itemId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateLabEquipmentItem(
  user: User,
  itemId: string,
  data: {
    labRoom: LabRoomId;
    name: string;
    quantity?: number | null;
    notes?: string;
  }
): Promise<void> {
  const cleanName = data.name
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, VALIDATION_LIMITS.LAB_EQUIPMENT_NAME_MAX);
  if (!cleanName) {
    throw new Error('Equipment name cannot be empty.');
  }
  const path = `labEquipment/${itemId}`;
  const cleanQty = sanitizeLabEquipmentQuantity(data.quantity);
  const cleanNotes = (data.notes || '')
    .trim()
    .slice(0, VALIDATION_LIMITS.LAB_EQUIPMENT_NOTES_MAX);
  try {
    await updateDoc(doc(db, 'labEquipment', itemId), {
      labRoom: data.labRoom,
      name: cleanName,
      quantity: cleanQty,
      notes: cleanNotes,
      updatedBy: getStaffAttribution(user),
      updatedByUid: user.uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteLabEquipmentItem(itemId: string): Promise<void> {
  const path = `labEquipment/${itemId}`;
  try {
    await deleteDoc(doc(db, 'labEquipment', itemId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function seedStarterLabEquipmentItems(
  user: User,
  labRoom: LabRoomId,
  existingItems: LabEquipmentDoc[]
): Promise<number> {
  const existingNames = new Set(
    existingItems
      .filter((i) => i.labRoom === labRoom)
      .map((i) => i.name.trim().toLowerCase())
  );
  const candidates = STARTER_LAB_EQUIPMENT[labRoom].filter(
    (item) => !existingNames.has(item.name.trim().toLowerCase())
  );
  if (candidates.length === 0) return 0;

  const updatedBy = getStaffAttribution(user);
  const batch = writeBatch(db);
  candidates.forEach((item, idx) => {
    const itemId = makeLabEquipmentId(labRoom).replace(
      /_[a-z0-9]+$/,
      `_${idx}_${Math.random().toString(36).slice(2, 5)}`
    ).slice(0, VALIDATION_LIMITS.ID_MAX);
    batch.set(doc(db, 'labEquipment', itemId), {
      id: itemId,
      labRoom,
      name: item.name.slice(0, VALIDATION_LIMITS.LAB_EQUIPMENT_NAME_MAX),
      quantity: sanitizeLabEquipmentQuantity(item.quantity),
      notes: item.notes.slice(0, VALIDATION_LIMITS.LAB_EQUIPMENT_NOTES_MAX),
      createdByUid: user.uid,
      updatedBy,
      updatedByUid: user.uid,
      updatedAt: serverTimestamp(),
    });
  });

  try {
    await batch.commit();
    return candidates.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, 'labEquipment');
  }
}

// -----------------------------------------------------------------------------
// Arrange Mode & Lesson Dock Persistence
// -----------------------------------------------------------------------------

function sanitizeLessonDockDayPayload(day: LessonDockDayPayload): LessonDockDayPayload {
  const cleanIds = Array.from(new Set(day.standardIds || [])).slice(
    0,
    VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX
  );
  const cleanJIds = Array.isArray(day.johnsonStandardIds)
    ? Array.from(new Set(day.johnsonStandardIds)).slice(
        0,
        VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX
      )
    : undefined;
  const cleanSIds = Array.isArray(day.sancenStandardIds)
    ? Array.from(new Set(day.sancenStandardIds)).slice(
        0,
        VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX
      )
    : undefined;
  const cleanDayTag = (day.dayTag || '')
    .trim()
    .slice(0, VALIDATION_LIMITS.ENTRY_DAY_TAG_MAX);
  const cleanLinks = sanitizeLessonLinks(day.links);
  const labFields = buildLabFieldsPayload({
    labRoom: day.labRoom,
    labEquipmentIds: day.labEquipmentIds,
  });

  return {
    topic: (day.topic || '').trim().slice(0, VALIDATION_LIMITS.ENTRY_TOPIC_MAX),
    notes: (day.notes || '').trim().slice(0, VALIDATION_LIMITS.ENTRY_NOTES_MAX),
    dayTag: cleanDayTag,
    ...(cleanLinks.length > 0 ? { links: cleanLinks } : {}),
    standardIds: cleanIds,
    ...(cleanJIds !== undefined ? { johnsonStandardIds: cleanJIds } : {}),
    ...(cleanSIds !== undefined ? { sancenStandardIds: cleanSIds } : {}),
    ...(labFields.labRoom ? { labRoom: labFields.labRoom } : {}),
    ...(labFields.labEquipmentIds ? { labEquipmentIds: labFields.labEquipmentIds } : {}),
    ...(day.dateLocked && hasLockableAssessmentTag(cleanDayTag) ? { dateLocked: true } : {}),
  };
}

export interface LessonDockCreateInput {
  id: string;
  calendarId: string;
  schoolYear: string;
  title: string;
  teacherScope: TeacherScope;
  teacherId?: string;
  ownerEmail?: string;
  sourceStartDate?: string;
  days: LessonDockDayPayload[];
}

export async function createLessonDockItem(
  user: User,
  input: LessonDockCreateInput
): Promise<void> {
  const path = `lessonDockItems/${input.id}`;
  const cleanTitle =
    input.title.trim().slice(0, VALIDATION_LIMITS.LESSON_DOCK_TITLE_MAX) || 'Docked Lesson';
  const cleanDays = input.days
    .slice(0, VALIDATION_LIMITS.LESSON_DOCK_DAYS_MAX)
    .map(sanitizeLessonDockDayPayload);
  if (cleanDays.length === 0) return;

  try {
    const resolvedOwnerEmail = input.teacherId
      ? await resolveTeacherOwnerScopeEmail(input.teacherId, input.ownerEmail)
      : OWNER_SHARED_SENTINEL;
    await setDoc(doc(db, 'lessonDockItems', input.id), {
      id: input.id,
      calendarId: input.calendarId,
      schoolYear: input.schoolYear,
      title: cleanTitle,
      teacherScope: input.teacherScope,
      ...(input.teacherId ? { teacherId: input.teacherId } : {}),
      ownerEmail: resolvedOwnerEmail,
      ...(input.sourceStartDate ? { sourceStartDate: input.sourceStartDate } : {}),
      days: cleanDays,
      createdByUid: user.uid,
      updatedBy: getStaffAttribution(user),
      updatedByUid: user.uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteLessonDockItem(itemId: string): Promise<void> {
  const path = `lessonDockItems/${itemId}`;
  try {
    await deleteDoc(doc(db, 'lessonDockItems', itemId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

/**
 * Executes a complete Arrange Mode plan (entry moves + Lesson Dock creations/removals)
 * without triggering standards pacing-variance confirmation prompts.
 */
export async function executeArrangeOperations(params: {
  user: User;
  calendarId: string;
  schoolYear: string;
  teacherId?: string;
  teacherOwnerEmail?: string;
  entryOps: BatchEntryOperation[];
  dockCreates: LessonDockCreateInput[];
  dockDeletes: string[];
}): Promise<void> {
  const { user, calendarId, schoolYear, teacherId, teacherOwnerEmail, entryOps, dockCreates, dockDeletes } = params;
  const updatedBy = getStaffAttribution(user);

  if (entryOps.length > 0) {
    if (teacherId) {
      await applyBatchTeacherEntryOperations(
        user,
        calendarId,
        teacherId,
        entryOps,
        schoolYear,
        undefined,
        teacherOwnerEmail
      );
    } else {
      await applyBatchEntryOperations(user, calendarId, entryOps, schoolYear);
    }
  }

  const resolvedOwnerCache = new Map<string, string>();
  for (let i = 0; i < dockCreates.length; i += 15) {
    const chunk = dockCreates.slice(i, i + 15);
    const batch = writeBatch(db);
    for (const item of chunk) {
      const cleanDays = item.days
        .slice(0, VALIDATION_LIMITS.LESSON_DOCK_DAYS_MAX)
        .map(sanitizeLessonDockDayPayload);
      if (cleanDays.length === 0) continue;
      let resolvedOwner = OWNER_SHARED_SENTINEL;
      if (item.teacherId) {
        const cached = resolvedOwnerCache.get(item.teacherId);
        if (cached) {
          resolvedOwner = cached;
        } else {
          resolvedOwner = await resolveTeacherOwnerScopeEmail(
            item.teacherId,
            item.ownerEmail ?? teacherOwnerEmail
          );
          resolvedOwnerCache.set(item.teacherId, resolvedOwner);
        }
      }
      batch.set(doc(db, 'lessonDockItems', item.id), {
        id: item.id,
        calendarId: item.calendarId,
        schoolYear: item.schoolYear,
        title:
          item.title.trim().slice(0, VALIDATION_LIMITS.LESSON_DOCK_TITLE_MAX) ||
          'Docked Lesson',
        teacherScope: item.teacherScope,
        ...(item.teacherId ? { teacherId: item.teacherId } : {}),
        ownerEmail: resolvedOwner,
        ...(item.sourceStartDate ? { sourceStartDate: item.sourceStartDate } : {}),
        days: cleanDays,
        createdByUid: user.uid,
        updatedBy,
        updatedByUid: user.uid,
        updatedAt: serverTimestamp(),
      });
    }
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'lessonDockItems');
    }
  }

  for (let i = 0; i < dockDeletes.length; i += 100) {
    const chunk = dockDeletes.slice(i, i + 100);
    const batch = writeBatch(db);
    for (const id of chunk) {
      batch.delete(doc(db, 'lessonDockItems', id));
    }
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, 'lessonDockItems');
    }
  }
}

// -----------------------------------------------------------------------------
// Course Teacher Sub-Calendars & Teacher Entries CRUD
// -----------------------------------------------------------------------------

function makeCourseTeacherId(): string {
  const rand = Math.random().toString(36).slice(2, 7);
  return `t_${Date.now().toString(36)}_${rand}`.slice(0, 32);
}

export async function toggleCourseTeacherSubCalendars(
  user: User,
  calendarId: string,
  enabled: boolean
): Promise<void> {
  const path = `calendars/${calendarId}`;
  try {
    await updateDoc(doc(db, 'calendars', calendarId), {
      useTeacherSubCalendars: enabled,
      updatedBy: getStaffAttribution(user),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

async function syncOwnerEmailForTeacherChildren(
  user: User,
  teacherDocId: string,
  nextOwnerEmail: string,
  schoolYear: string
): Promise<void> {
  const updatedBy = getStaffAttribution(user);
  const [teSnap, unitSnap, dockSnap] = await Promise.all([
    getDocs(query(collection(db, 'teacherEntries'), where('schoolYear', '==', schoolYear))),
    getDocs(query(collection(db, 'courseUnits'), where('schoolYear', '==', schoolYear))),
    getDocs(query(collection(db, 'lessonDockItems'), where('schoolYear', '==', schoolYear))),
  ]);

  const updates: Array<{ ref: ReturnType<typeof doc>; payload: Record<string, unknown> }> = [];
  const meta = {
    ownerEmail: nextOwnerEmail,
    updatedBy,
    updatedByUid: user.uid,
    updatedAt: serverTimestamp(),
  };

  for (const d of teSnap.docs) {
    const data = d.data() as TeacherEntryDoc;
    if (data.teacherId === teacherDocId && data.ownerEmail !== nextOwnerEmail) {
      updates.push({ ref: d.ref, payload: meta });
    }
  }
  for (const d of unitSnap.docs) {
    const data = d.data() as CourseUnitDoc;
    if (data.teacherId === teacherDocId && data.ownerEmail !== nextOwnerEmail) {
      updates.push({ ref: d.ref, payload: meta });
    }
  }
  for (const d of dockSnap.docs) {
    const data = d.data() as { teacherId?: string; ownerEmail?: string };
    if (data.teacherId === teacherDocId && data.ownerEmail !== nextOwnerEmail) {
      updates.push({ ref: d.ref, payload: meta });
    }
  }

  for (let i = 0; i < updates.length; i += 100) {
    const batch = writeBatch(db);
    for (const item of updates.slice(i, i + 100)) {
      batch.update(item.ref, item.payload);
    }
    await batch.commit();
  }
}

export async function createCourseTeacher(
  user: User,
  data: {
    calendarId: string;
    schoolYear: string;
    displayName: string;
    shortLabel?: string;
    teacherKey?: string;
    colorKey: TeacherColorKey;
    order: number;
    ownerEmail?: string;
  }
): Promise<string> {
  const cleanName = data.displayName
    .replace(/:/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, VALIDATION_LIMITS.TEACHER_DISPLAY_NAME_MAX);
  if (!cleanName) {
    throw new Error('Teacher name cannot be empty.');
  }
  const cleanKey =
    data.teacherKey && VALIDATION_LIMITS.TEACHER_KEY_PATTERN.test(data.teacherKey.trim())
      ? data.teacherKey.trim().slice(0, VALIDATION_LIMITS.TEACHER_KEY_MAX)
      : normalizeTeacherKey(cleanName);
  const cleanShort = resolveTeacherShortLabel(cleanName, data.shortLabel).slice(
    0,
    VALIDATION_LIMITS.TEACHER_SHORT_LABEL_MAX
  );
  const cleanOwnerEmail = normalizeTeacherOwnerEmail(data.ownerEmail);
  const teacherId = makeCourseTeacherId();
  const path = `courseTeachers/${teacherId}`;
  try {
    await setDoc(doc(db, 'courseTeachers', teacherId), {
      id: teacherId,
      calendarId: data.calendarId,
      teacherKey: cleanKey,
      displayName: cleanName,
      shortLabel: cleanShort,
      colorKey: TEACHER_COLOR_KEYS.includes(data.colorKey) ? data.colorKey : 'sky',
      order: Math.min(Math.max(0, Math.round(data.order)), 100),
      ownerEmail: cleanOwnerEmail,
      schoolYear: data.schoolYear,
      createdByUid: user.uid,
      updatedBy: getStaffAttribution(user),
      updatedByUid: user.uid,
      updatedAt: serverTimestamp(),
    });
    return teacherId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateCourseTeacher(
  user: User,
  teacherDocId: string,
  data: {
    displayName: string;
    shortLabel?: string;
    teacherKey?: string;
    colorKey: TeacherColorKey;
    order: number;
    ownerEmail?: string;
    schoolYear?: string;
  }
): Promise<void> {
  const cleanName = data.displayName
    .replace(/:/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, VALIDATION_LIMITS.TEACHER_DISPLAY_NAME_MAX);
  if (!cleanName) {
    throw new Error('Teacher name cannot be empty.');
  }
  const cleanKey =
    data.teacherKey && VALIDATION_LIMITS.TEACHER_KEY_PATTERN.test(data.teacherKey.trim())
      ? data.teacherKey.trim().slice(0, VALIDATION_LIMITS.TEACHER_KEY_MAX)
      : normalizeTeacherKey(cleanName);
  const cleanShort = resolveTeacherShortLabel(cleanName, data.shortLabel).slice(
    0,
    VALIDATION_LIMITS.TEACHER_SHORT_LABEL_MAX
  );
  const path = `courseTeachers/${teacherDocId}`;
  try {
    const teacherRef = doc(db, 'courseTeachers', teacherDocId);
    const existingSnap = await getDoc(teacherRef);
    const existingData = existingSnap.exists()
      ? (existingSnap.data() as CourseTeacherDoc)
      : null;
    const nextOwnerEmail =
      data.ownerEmail !== undefined
        ? normalizeTeacherOwnerEmail(data.ownerEmail)
        : sanitizeOwnerEmailForStorage(existingData?.ownerEmail);

    await updateDoc(teacherRef, {
      teacherKey: cleanKey,
      displayName: cleanName,
      shortLabel: cleanShort,
      colorKey: TEACHER_COLOR_KEYS.includes(data.colorKey) ? data.colorKey : 'sky',
      order: Math.min(Math.max(0, Math.round(data.order)), 100),
      ownerEmail: nextOwnerEmail,
      updatedBy: getStaffAttribution(user),
      updatedByUid: user.uid,
      updatedAt: serverTimestamp(),
    });

    const targetYear = data.schoolYear || existingData?.schoolYear;
    if (targetYear && existingData?.ownerEmail !== nextOwnerEmail) {
      await syncOwnerEmailForTeacherChildren(user, teacherDocId, nextOwnerEmail, targetYear);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCourseTeacher(
  teacherDocId: string,
  schoolYear: string = SCHOOL_YEAR
): Promise<void> {
  const path = `courseTeachers/${teacherDocId}`;
  try {
    const [teSnap, dockSnap, unitSnap] = await Promise.all([
      getDocs(query(collection(db, 'teacherEntries'), where('schoolYear', '==', schoolYear))),
      getDocs(query(collection(db, 'lessonDockItems'), where('schoolYear', '==', schoolYear))),
      getDocs(query(collection(db, 'courseUnits'), where('schoolYear', '==', schoolYear))),
    ]);

    const refsToDelete = [
      ...teSnap.docs.filter((d) => d.data().teacherId === teacherDocId).map((d) => d.ref),
      ...dockSnap.docs.filter((d) => d.data().teacherId === teacherDocId).map((d) => d.ref),
      ...unitSnap.docs.filter((d) => d.data().teacherId === teacherDocId).map((d) => d.ref),
    ];

    for (let i = 0; i < refsToDelete.length; i += 150) {
      const chunk = refsToDelete.slice(i, i + 150);
      const batch = writeBatch(db);
      for (const ref of chunk) {
        batch.delete(ref);
      }
      await batch.commit();
    }

    await deleteDoc(doc(db, 'courseTeachers', teacherDocId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveTeacherEntry(
  user: User,
  calendarId: string,
  teacherId: string,
  date: string,
  topic: string,
  notes: string,
  dayTag: string,
  standardIds: string[],
  schoolYear: string = SCHOOL_YEAR,
  lab?: EntryLabSelection,
  dateLocked?: boolean,
  links?: LessonLink[],
  context?: CalendarEntryMutationContext,
  ownerEmail?: string
): Promise<void> {
  const entryId = `${calendarId}__${teacherId}__${date}`;
  const path = `teacherEntries/${entryId}`;
  try {
    const cleanIds = Array.from(new Set(standardIds)).slice(
      0,
      VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX
    );
    const cleanDayTag = dayTag.trim().slice(0, VALIDATION_LIMITS.ENTRY_DAY_TAG_MAX);
    const cleanDateLocked = Boolean(dateLocked && hasLockableAssessmentTag(cleanDayTag));
    const cleanLinks = sanitizeLessonLinks(links);
    const resolvedOwnerEmail = await resolveTeacherOwnerScopeEmail(
      teacherId,
      ownerEmail ?? context?.teacherOwnerEmail
    );
    await setDoc(doc(db, 'teacherEntries', entryId), {
      calendarId,
      teacherId,
      ownerEmail: resolvedOwnerEmail,
      date,
      topic: topic.trim().slice(0, VALIDATION_LIMITS.ENTRY_TOPIC_MAX),
      notes: notes.trim().slice(0, VALIDATION_LIMITS.ENTRY_NOTES_MAX),
      dayTag: cleanDayTag,
      ...(cleanLinks.length > 0 ? { links: cleanLinks } : {}),
      standardIds: cleanIds,
      ...buildLabFieldsPayload(lab),
      dateLocked: cleanDateLocked,
      schoolYear,
      updatedBy: getStaffAttribution(user),
      updatedByUid: user.uid,
      updatedAt: serverTimestamp(),
    });

    if (context) {
      const simulated = new Map<string, { date: string; standardIds: string[] }>();
      let prevIdsForDate: string[] = [];
      for (const te of context.calendarTeacherEntries || []) {
        if (te.calendarId !== calendarId) continue;
        const k = `${te.teacherId}__${te.date}`;
        simulated.set(k, { date: te.date, standardIds: te.standardIds });
        if (te.teacherId === teacherId && te.date === date) {
          prevIdsForDate = te.standardIds;
        }
      }
      simulated.set(`${teacherId}__${date}`, { date, standardIds: cleanIds });
      const touched = new Set<string>([...prevIdsForDate, ...cleanIds]);
      await syncAutoPlannedBaselines(user, calendarId, null, simulated, touched, context);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function applyTeacherEntryToDateRange(
  user: User,
  calendarId: string,
  teacherId: string,
  dates: string[],
  topic: string,
  notes: string,
  dayTag: string,
  standardIds: string[],
  schoolYear: string = SCHOOL_YEAR,
  clearDates: string[] = [],
  lab?: EntryLabSelection,
  dateLocked?: boolean,
  links?: LessonLink[],
  context?: CalendarEntryMutationContext,
  ownerEmail?: string
): Promise<void> {
  const path = 'teacherEntries';
  try {
    const cleanIds = Array.from(new Set(standardIds)).slice(
      0,
      VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX
    );
    const updatedBy = getStaffAttribution(user);
    const cleanTopic = topic.trim().slice(0, VALIDATION_LIMITS.ENTRY_TOPIC_MAX);
    const cleanNotes = notes.trim().slice(0, VALIDATION_LIMITS.ENTRY_NOTES_MAX);
    const cleanDayTag = dayTag.trim().slice(0, VALIDATION_LIMITS.ENTRY_DAY_TAG_MAX);
    const cleanDateLocked = Boolean(dateLocked && hasLockableAssessmentTag(cleanDayTag));
    const cleanLinks = sanitizeLessonLinks(links);
    const labFields = buildLabFieldsPayload(lab);
    const resolvedOwnerEmail =
      dates.length > 0
        ? await resolveTeacherOwnerScopeEmail(
            teacherId,
            ownerEmail ?? context?.teacherOwnerEmail
          )
        : OWNER_UNASSIGNED_SENTINEL;

    const dateSet = new Set(dates);
    const datesToDelete = Array.from(new Set(clearDates)).filter((d) => !dateSet.has(d));
    const deleteSet = new Set(datesToDelete);

    const ops: Array<{ kind: 'set' | 'delete'; date: string }> = [
      ...dates.map((date) => ({ kind: 'set' as const, date })),
      ...datesToDelete.map((date) => ({ kind: 'delete' as const, date })),
    ];

    for (let i = 0; i < ops.length; i += 15) {
      const chunk = ops.slice(i, i + 15);
      const batch = writeBatch(db);
      for (const op of chunk) {
        const entryId = `${calendarId}__${teacherId}__${op.date}`;
        const entryRef = doc(db, 'teacherEntries', entryId);
        if (op.kind === 'set') {
          batch.set(entryRef, {
            calendarId,
            teacherId,
            ownerEmail: resolvedOwnerEmail,
            date: op.date,
            topic: cleanTopic,
            notes: cleanNotes,
            dayTag: cleanDayTag,
            ...(cleanLinks.length > 0 ? { links: cleanLinks } : {}),
            standardIds: cleanIds,
            ...labFields,
            dateLocked: cleanDateLocked,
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
      const simulated = new Map<string, { date: string; standardIds: string[] }>();
      const touched = new Set<string>(cleanIds);
      for (const te of context.calendarTeacherEntries || []) {
        if (te.calendarId !== calendarId) continue;
        if (te.teacherId === teacherId && deleteSet.has(te.date)) {
          te.standardIds.forEach((id) => touched.add(id));
          continue;
        }
        simulated.set(`${te.teacherId}__${te.date}`, {
          date: te.date,
          standardIds: te.standardIds,
        });
        if (te.teacherId === teacherId && dateSet.has(te.date)) {
          te.standardIds.forEach((id) => touched.add(id));
        }
      }
      for (const d of dates) {
        simulated.set(`${teacherId}__${d}`, { date: d, standardIds: cleanIds });
      }
      await syncAutoPlannedBaselines(user, calendarId, null, simulated, touched, context);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function applyBatchTeacherEntryOperations(
  user: User,
  calendarId: string,
  teacherId: string,
  operations: BatchEntryOperation[],
  schoolYear: string = SCHOOL_YEAR,
  context?: CalendarEntryMutationContext,
  ownerEmail?: string
): Promise<void> {
  if (operations.length === 0) return;
  const path = 'teacherEntries';
  try {
    const updatedBy = getStaffAttribution(user);
    const dedupedByDate = new Map<string, BatchEntryOperation>();
    for (const op of operations) {
      dedupedByDate.set(op.date, op);
    }
    const finalOps = Array.from(dedupedByDate.values());
    const hasSetOp = finalOps.some((op) => op.kind === 'set');
    const resolvedOwnerEmail = hasSetOp
      ? await resolveTeacherOwnerScopeEmail(
          teacherId,
          ownerEmail ?? context?.teacherOwnerEmail
        )
      : OWNER_UNASSIGNED_SENTINEL;

    for (let i = 0; i < finalOps.length; i += 15) {
      const chunk = finalOps.slice(i, i + 15);
      const batch = writeBatch(db);
      for (const op of chunk) {
        const entryId = `${calendarId}__${teacherId}__${op.date}`;
        const entryRef = doc(db, 'teacherEntries', entryId);
        if (op.kind === 'set') {
          const cleanIds = Array.from(new Set(op.standardIds)).slice(
            0,
            VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX
          );
          const cleanDayTag = op.dayTag.trim().slice(0, VALIDATION_LIMITS.ENTRY_DAY_TAG_MAX);
          const cleanDateLocked = Boolean(
            op.dateLocked && hasLockableAssessmentTag(cleanDayTag)
          );
          const cleanLinks = sanitizeLessonLinks(op.links);
          batch.set(entryRef, {
            calendarId,
            teacherId,
            ownerEmail: resolvedOwnerEmail,
            date: op.date,
            topic: op.topic.trim().slice(0, VALIDATION_LIMITS.ENTRY_TOPIC_MAX),
            notes: op.notes.trim().slice(0, VALIDATION_LIMITS.ENTRY_NOTES_MAX),
            dayTag: cleanDayTag,
            ...(cleanLinks.length > 0 ? { links: cleanLinks } : {}),
            standardIds: cleanIds,
            ...buildLabFieldsPayload({
              labRoom: op.labRoom,
              labEquipmentIds: op.labEquipmentIds,
            }),
            dateLocked: cleanDateLocked,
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
      const simulated = new Map<string, { date: string; standardIds: string[] }>();
      const touched = new Set<string>();
      for (const te of context.calendarTeacherEntries || []) {
        if (te.calendarId !== calendarId) continue;
        simulated.set(`${te.teacherId}__${te.date}`, {
          date: te.date,
          standardIds: te.standardIds,
        });
      }
      for (const op of finalOps) {
        const key = `${teacherId}__${op.date}`;
        const prevIds = simulated.get(key)?.standardIds || [];
        prevIds.forEach((id) => touched.add(id));
        if (op.kind === 'delete') {
          simulated.delete(key);
        } else {
          const cleanIds = Array.from(new Set(op.standardIds)).slice(
            0,
            VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX
          );
          cleanIds.forEach((id) => touched.add(id));
          simulated.set(key, { date: op.date, standardIds: cleanIds });
        }
      }
      await syncAutoPlannedBaselines(user, calendarId, null, simulated, touched, context);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteTeacherEntry(
  calendarId: string,
  teacherId: string,
  date: string,
  user?: User,
  context?: CalendarEntryMutationContext
): Promise<void> {
  const entryId = `${calendarId}__${teacherId}__${date}`;
  const path = `teacherEntries/${entryId}`;
  try {
    if (user && context) {
      const simulated = new Map<string, { date: string; standardIds: string[] }>();
      const touched = new Set<string>();
      for (const te of context.calendarTeacherEntries || []) {
        if (te.calendarId !== calendarId) continue;
        if (te.teacherId === teacherId && te.date === date) {
          te.standardIds.forEach((id) => touched.add(id));
          continue;
        }
        simulated.set(`${te.teacherId}__${te.date}`, {
          date: te.date,
          standardIds: te.standardIds,
        });
      }
      await syncAutoPlannedBaselines(user, calendarId, null, simulated, touched, context);
    }
    await deleteDoc(doc(db, 'teacherEntries', entryId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function deleteTeacherEntriesRange(
  calendarId: string,
  teacherId: string,
  dates: string[],
  user?: User,
  context?: CalendarEntryMutationContext
): Promise<void> {
  const uniqueDates = Array.from(new Set(dates));
  if (uniqueDates.length === 0) return;
  const path = 'teacherEntries';
  try {
    const deleteSet = new Set(uniqueDates);
    if (user && context) {
      const simulated = new Map<string, { date: string; standardIds: string[] }>();
      const touched = new Set<string>();
      for (const te of context.calendarTeacherEntries || []) {
        if (te.calendarId !== calendarId) continue;
        if (te.teacherId === teacherId && deleteSet.has(te.date)) {
          te.standardIds.forEach((id) => touched.add(id));
          continue;
        }
        simulated.set(`${te.teacherId}__${te.date}`, {
          date: te.date,
          standardIds: te.standardIds,
        });
      }
      await syncAutoPlannedBaselines(user, calendarId, null, simulated, touched, context);
    }

    for (let i = 0; i < uniqueDates.length; i += 100) {
      const chunk = uniqueDates.slice(i, i + 100);
      const batch = writeBatch(db);
      for (const date of chunk) {
        const entryId = `${calendarId}__${teacherId}__${date}`;
        batch.delete(doc(db, 'teacherEntries', entryId));
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export type EntryLayerTarget =
  | { kind: 'shared' }
  | { kind: 'teacher'; teacherId: string; ownerEmail?: string };

export interface MoveCalendarEntryDayPayload {
  date: string;
  topic: string;
  notes: string;
  dayTag: string;
  links?: LessonLink[];
  standardIds: string[];
  lab?: EntryLabSelection;
  dateLocked?: boolean;
}

export async function moveCalendarEntriesBetweenLayers(params: {
  user: User;
  calendarId: string;
  schoolYear: string;
  source: EntryLayerTarget;
  destination: EntryLayerTarget;
  days: MoveCalendarEntryDayPayload[];
  context?: CalendarEntryMutationContext;
}): Promise<void> {
  const { user, calendarId, schoolYear, source, destination, days, context } = params;
  if (days.length === 0) return;
  if (source.kind === 'shared' && destination.kind === 'shared') return;
  if (
    source.kind === 'teacher' &&
    destination.kind === 'teacher' &&
    source.teacherId === destination.teacherId
  ) {
    return;
  }

  const dedupedByDate = new Map<string, MoveCalendarEntryDayPayload>();
  for (const day of days) {
    if (day.date) {
      dedupedByDate.set(day.date, day);
    }
  }
  const finalDays = Array.from(dedupedByDate.values());
  if (finalDays.length === 0) return;

  const path = destination.kind === 'shared' ? 'entries' : 'teacherEntries';
  try {
    const updatedBy = getStaffAttribution(user);
    const destOwnerEmail =
      destination.kind === 'teacher'
        ? await resolveTeacherOwnerScopeEmail(
            destination.teacherId,
            destination.ownerEmail
          )
        : null;

    for (let i = 0; i < finalDays.length; i += 8) {
      const chunk = finalDays.slice(i, i + 8);
      const batch = writeBatch(db);
      for (const day of chunk) {
        const cleanIds = Array.from(new Set(day.standardIds)).slice(
          0,
          VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX
        );
        const cleanDayTag = day.dayTag
          .trim()
          .slice(0, VALIDATION_LIMITS.ENTRY_DAY_TAG_MAX);
        const cleanDateLocked = Boolean(
          day.dateLocked && hasLockableAssessmentTag(cleanDayTag)
        );
        const cleanLinks = sanitizeLessonLinks(day.links);
        const labFields = buildLabFieldsPayload(day.lab);

        const destId =
          destination.kind === 'shared'
            ? `${calendarId}__${day.date}`
            : `${calendarId}__${destination.teacherId}__${day.date}`;
        const srcId =
          source.kind === 'shared'
            ? `${calendarId}__${day.date}`
            : `${calendarId}__${source.teacherId}__${day.date}`;

        if (
          destId.length > VALIDATION_LIMITS.ID_MAX ||
          srcId.length > VALIDATION_LIMITS.ID_MAX
        ) {
          throw new Error('Unable to move event: document ID exceeds 128 characters.');
        }

        if (destination.kind === 'shared') {
          batch.set(doc(db, 'entries', destId), {
            calendarId,
            date: day.date,
            topic: day.topic.trim().slice(0, VALIDATION_LIMITS.ENTRY_TOPIC_MAX),
            notes: day.notes.trim().slice(0, VALIDATION_LIMITS.ENTRY_NOTES_MAX),
            dayTag: cleanDayTag,
            ...(cleanLinks.length > 0 ? { links: cleanLinks } : {}),
            standardIds: cleanIds,
            ...labFields,
            dateLocked: cleanDateLocked,
            schoolYear,
            updatedBy,
            updatedByUid: user.uid,
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.set(doc(db, 'teacherEntries', destId), {
            calendarId,
            teacherId: destination.teacherId,
            ownerEmail: destOwnerEmail,
            date: day.date,
            topic: day.topic.trim().slice(0, VALIDATION_LIMITS.ENTRY_TOPIC_MAX),
            notes: day.notes.trim().slice(0, VALIDATION_LIMITS.ENTRY_NOTES_MAX),
            dayTag: cleanDayTag,
            ...(cleanLinks.length > 0 ? { links: cleanLinks } : {}),
            standardIds: cleanIds,
            ...labFields,
            dateLocked: cleanDateLocked,
            schoolYear,
            updatedBy,
            updatedByUid: user.uid,
            updatedAt: serverTimestamp(),
          });
        }

        if (source.kind === 'shared') {
          batch.delete(doc(db, 'entries', srcId));
        } else {
          batch.delete(doc(db, 'teacherEntries', srcId));
        }
      }
      await batch.commit();
    }

    if (context) {
      const simulatedShared = new Map<string, string[]>();
      for (const e of context.calendarEntries) {
        if (e.calendarId !== calendarId) continue;
        simulatedShared.set(e.date, e.standardIds);
      }

      const simulatedTeacher = new Map<
        string,
        { date: string; standardIds: string[] }
      >();
      for (const te of context.calendarTeacherEntries || []) {
        if (te.calendarId !== calendarId) continue;
        simulatedTeacher.set(`${te.teacherId}__${te.date}`, {
          date: te.date,
          standardIds: te.standardIds,
        });
      }

      const touched = new Set<string>();
      for (const day of finalDays) {
        const cleanIds = Array.from(new Set(day.standardIds)).slice(
          0,
          VALIDATION_LIMITS.ENTRY_STANDARD_IDS_MAX
        );
        cleanIds.forEach((id) => touched.add(id));

        if (source.kind === 'shared') {
          const prevIds = simulatedShared.get(day.date) || [];
          prevIds.forEach((id) => touched.add(id));
          simulatedShared.delete(day.date);
        } else {
          const srcKey = `${source.teacherId}__${day.date}`;
          const prevIds = simulatedTeacher.get(srcKey)?.standardIds || [];
          prevIds.forEach((id) => touched.add(id));
          simulatedTeacher.delete(srcKey);
        }

        if (destination.kind === 'shared') {
          const prevDestIds = simulatedShared.get(day.date) || [];
          prevDestIds.forEach((id) => touched.add(id));
          simulatedShared.set(day.date, cleanIds);
        } else {
          const destKey = `${destination.teacherId}__${day.date}`;
          const prevDestIds = simulatedTeacher.get(destKey)?.standardIds || [];
          prevDestIds.forEach((id) => touched.add(id));
          simulatedTeacher.set(destKey, { date: day.date, standardIds: cleanIds });
        }
      }

      await syncAutoPlannedBaselines(
        user,
        calendarId,
        simulatedShared,
        simulatedTeacher,
        touched,
        context
      );
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// -----------------------------------------------------------------------------
// Course Unit Containers CRUD
// -----------------------------------------------------------------------------

function makeCourseUnitId(): string {
  const rand = Math.random().toString(36).slice(2, 7);
  return `unit_${Date.now().toString(36)}_${rand}`.slice(0, VALIDATION_LIMITS.ID_MAX);
}

export async function createCourseUnit(
  user: User,
  data: {
    calendarId: string;
    teacherId?: string;
    ownerEmail?: string;
    schoolYear: string;
    title: string;
    colorKey: TeacherColorKey;
    startDate: string;
    endDate: string;
    notes?: string;
  }
): Promise<string> {
  const cleanTitle = data.title
    .trim()
    .slice(0, VALIDATION_LIMITS.UNIT_TITLE_MAX);
  if (!cleanTitle) {
    throw new Error('Unit title cannot be empty.');
  }
  const cleanEnd = data.endDate >= data.startDate ? data.endDate : data.startDate;
  const unitId = makeCourseUnitId();
  const path = `courseUnits/${unitId}`;
  const cleanNotes = (data.notes || '').trim().slice(0, VALIDATION_LIMITS.UNIT_NOTES_MAX);
  try {
    const resolvedOwnerEmail = data.teacherId
      ? await resolveTeacherOwnerScopeEmail(data.teacherId, data.ownerEmail)
      : OWNER_SHARED_SENTINEL;
    await setDoc(doc(db, 'courseUnits', unitId), {
      id: unitId,
      calendarId: data.calendarId,
      ...(data.teacherId ? { teacherId: data.teacherId } : {}),
      ownerEmail: resolvedOwnerEmail,
      schoolYear: data.schoolYear,
      title: cleanTitle,
      colorKey: TEACHER_COLOR_KEYS.includes(data.colorKey) ? data.colorKey : 'indigo',
      startDate: data.startDate,
      endDate: cleanEnd,
      ...(cleanNotes ? { notes: cleanNotes } : {}),
      createdByUid: user.uid,
      updatedBy: getStaffAttribution(user),
      updatedByUid: user.uid,
      updatedAt: serverTimestamp(),
    });
    return unitId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateCourseUnit(
  user: User,
  unitId: string,
  data: {
    teacherId?: string;
    ownerEmail?: string;
    title: string;
    colorKey: TeacherColorKey;
    startDate: string;
    endDate: string;
    notes?: string;
  }
): Promise<void> {
  const cleanTitle = data.title
    .trim()
    .slice(0, VALIDATION_LIMITS.UNIT_TITLE_MAX);
  if (!cleanTitle) {
    throw new Error('Unit title cannot be empty.');
  }
  const cleanEnd = data.endDate >= data.startDate ? data.endDate : data.startDate;
  const path = `courseUnits/${unitId}`;
  const cleanNotes = (data.notes || '').trim().slice(0, VALIDATION_LIMITS.UNIT_NOTES_MAX);
  try {
    const resolvedOwnerEmail = data.teacherId
      ? await resolveTeacherOwnerScopeEmail(data.teacherId, data.ownerEmail)
      : OWNER_SHARED_SENTINEL;
    await updateDoc(doc(db, 'courseUnits', unitId), {
      teacherId: data.teacherId ? data.teacherId : deleteField(),
      ownerEmail: resolvedOwnerEmail,
      title: cleanTitle,
      colorKey: TEACHER_COLOR_KEYS.includes(data.colorKey) ? data.colorKey : 'indigo',
      startDate: data.startDate,
      endDate: cleanEnd,
      notes: cleanNotes,
      updatedBy: getStaffAttribution(user),
      updatedByUid: user.uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCourseUnit(unitId: string): Promise<void> {
  const path = `courseUnits/${unitId}`;
  try {
    await deleteDoc(doc(db, 'courseUnits', unitId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// -----------------------------------------------------------------------------
// Copy Colleague Lesson Block (Between Teacher Sub-Calendars)
// -----------------------------------------------------------------------------

export async function copyColleagueLessonBlock(params: {
  user: User;
  calendarId: string;
  schoolYear: string;
  sourceDays: Array<{
    date: string;
    topic: string;
    notes: string;
    dayTag?: string;
    links?: LessonLink[];
    standardIds: string[];
    labRoom?: LabRoomId;
    labEquipmentIds?: string[];
    dateLocked?: boolean;
  }>;
  targetTeacherId: string;
  targetOwnerEmail?: string;
  targetStartDate: string;
  yearConfig: SchoolYearConfigDoc;
  existingTargetEntries: TeacherEntryDoc[];
  overwriteExisting?: boolean;
  context?: CalendarEntryMutationContext;
}): Promise<{ copiedCount: number; startDate: string; endDate: string }> {
  const {
    user,
    calendarId,
    schoolYear,
    sourceDays,
    targetTeacherId,
    targetOwnerEmail,
    targetStartDate,
    yearConfig,
    existingTargetEntries,
    overwriteExisting = true,
    context,
  } = params;

  if (sourceDays.length === 0) {
    return { copiedCount: 0, startDate: targetStartDate, endDate: targetStartDate };
  }

  const bounds = getSchoolYearDateBounds(yearConfig);
  const nonStudentSet = new Set(yearConfig.nonStudentDays.map((d) => d.date));
  const instDays = getDatesInRange(
    targetStartDate,
    bounds.maxDate,
    false,
    bounds.minDate,
    bounds.maxDate,
    nonStudentSet
  );

  const existingByDate = new Map(
    existingTargetEntries
      .filter((te) => te.calendarId === calendarId && te.teacherId === targetTeacherId)
      .map((te) => [te.date, te])
  );

  const ops: BatchEntryOperation[] = [];
  let slotCursor = 0;

  for (const srcDay of sourceDays) {
    while (slotCursor < instDays.length) {
      const candidate = instDays[slotCursor];
      const existing = existingByDate.get(candidate);
      const isLocked = isEntryDateLocked(existing);
      const hasExistingContent = Boolean(
        existing && entryHasAnyContent(teacherEntryToEntryDoc(existing))
      );
      if (isLocked || (!overwriteExisting && hasExistingContent)) {
        slotCursor++;
        continue;
      }
      break;
    }

    if (slotCursor >= instDays.length) break;
    const destDate = instDays[slotCursor];
    slotCursor++;

    const cleanLinks = sanitizeLessonLinks(srcDay.links);
    ops.push({
      kind: 'set',
      date: destDate,
      topic: srcDay.topic || '',
      notes: srcDay.notes || '',
      dayTag: srcDay.dayTag || '',
      ...(cleanLinks.length > 0 ? { links: cleanLinks } : {}),
      standardIds: [...(srcDay.standardIds || [])],
      ...(srcDay.labRoom ? { labRoom: srcDay.labRoom } : {}),
      ...(Array.isArray(srcDay.labEquipmentIds) && srcDay.labEquipmentIds.length > 0
        ? { labEquipmentIds: [...srcDay.labEquipmentIds] }
        : {}),
      ...(srcDay.dateLocked && hasLockableAssessmentTag(srcDay.dayTag)
        ? { dateLocked: true }
        : {}),
    });
  }

  if (ops.length > 0) {
    await applyBatchTeacherEntryOperations(
      user,
      calendarId,
      targetTeacherId,
      ops,
      schoolYear,
      context,
      targetOwnerEmail
    );
  }

  const datesWritten = ops.map((o) => o.date);
  return {
    copiedCount: ops.length,
    startDate: datesWritten[0] || targetStartDate,
    endDate: datesWritten[datesWritten.length - 1] || targetStartDate,
  };
}

// -----------------------------------------------------------------------------
// Auto-Migrate Legacy 7-8 PE Colon / Dual Entries -> Teacher Sub-Calendars
// -----------------------------------------------------------------------------

export async function migrateLegacyPeComboEntriesToSubCalendars(
  user: User,
  schoolYear: string = SCHOOL_YEAR
): Promise<boolean> {
  const calSnap = await getDocs(
    query(collection(db, 'calendars'), where('schoolYear', '==', schoolYear))
  );
  const yearCalendars = calSnap.docs.map((d) => ({
    ...(d.data() as Omit<CalendarDoc, 'id'>),
    id: d.id,
  }));

  const peCal = yearCalendars.find((c) => getCourseKey(c) === '7-8-grade-pe');
  if (!peCal) return false;

  const [ctSnap, entrySnap] = await Promise.all([
    getDocs(query(collection(db, 'courseTeachers'), where('schoolYear', '==', schoolYear))),
    getDocs(query(collection(db, 'entries'), where('schoolYear', '==', schoolYear))),
  ]);

  const existingTeachers = ctSnap.docs
    .map((d) => ({ ...(d.data() as Omit<CourseTeacherDoc, 'id'>), id: d.id }))
    .filter((t) => t.calendarId === peCal.id)
    .sort((a, b) => a.order - b.order);

  const peEntries = entrySnap.docs
    .map((d) => ({ ...(d.data() as Omit<EntryDoc, 'id'>), id: d.id }))
    .filter((e) => e.calendarId === peCal.id);

  const peNames = resolvePeSharedTeachers(peCal);
  const legacyDualEntries = peEntries.filter((e) => {
    const hasJ = Array.isArray(e.johnsonStandardIds) && e.johnsonStandardIds.length > 0;
    const hasS = Array.isArray(e.sancenStandardIds) && e.sancenStandardIds.length > 0;
    const parsed = parsePeTeacherTopics(e.topic, peNames);
    return hasJ || hasS || parsed.hasTeacherEntries;
  });

  if (legacyDualEntries.length === 0 && (peCal.useTeacherSubCalendars || existingTeachers.length > 0)) {
    return false;
  }

  // Only auto-create / convert if either useTeacherSubCalendars is unset or legacy dual entries exist
  if (legacyDualEntries.length === 0 && !peCal.teacher1Name && !peCal.teacher2Name) {
    return false;
  }

  const updatedBy = getStaffAttribution(user);

  let teacher1Id = existingTeachers[0]?.id;
  let teacher2Id = existingTeachers[1]?.id;

  if (!teacher1Id) {
    teacher1Id = await createCourseTeacher(user, {
      calendarId: peCal.id,
      schoolYear,
      displayName: peNames.teacher1Name,
      shortLabel: peNames.teacher1Short,
      colorKey: 'sky',
      order: 0,
      ownerEmail: OWNER_UNASSIGNED_SENTINEL,
    });
  }
  if (!teacher2Id) {
    teacher2Id = await createCourseTeacher(user, {
      calendarId: peCal.id,
      schoolYear,
      displayName: peNames.teacher2Name,
      shortLabel: peNames.teacher2Short,
      colorKey: 'emerald',
      order: 1,
      ownerEmail: OWNER_UNASSIGNED_SENTINEL,
    });
  }

  if (!peCal.useTeacherSubCalendars) {
    await updateDoc(doc(db, 'calendars', peCal.id), {
      useTeacherSubCalendars: true,
      updatedBy,
      updatedAt: serverTimestamp(),
    });
  }

  if (legacyDualEntries.length > 0) {
    const t1Ops: BatchEntryOperation[] = [];
    const t2Ops: BatchEntryOperation[] = [];
    const sharedOps: BatchEntryOperation[] = [];

    for (const e of legacyDualEntries) {
      const parsed = parsePeTeacherTopics(e.topic, peNames);
      const splitIds = resolvePeTeacherStandardIds(e, peNames);
      const cleanLinks = sanitizeLessonLinks(e.links);

      if (parsed.johnson.trim() || splitIds.johnsonIds.length > 0) {
        t1Ops.push({
          kind: 'set',
          date: e.date,
          topic: parsed.johnson.trim(),
          notes: e.notes || '',
          dayTag: e.dayTag || '',
          ...(cleanLinks.length > 0 ? { links: cleanLinks } : {}),
          standardIds: splitIds.johnsonIds,
          dateLocked: Boolean(e.dateLocked && hasLockableAssessmentTag(e.dayTag)),
        });
      }

      if (parsed.sancen.trim() || splitIds.sancenIds.length > 0) {
        t2Ops.push({
          kind: 'set',
          date: e.date,
          topic: parsed.sancen.trim(),
          notes: e.notes || '',
          dayTag: e.dayTag || '',
          ...(cleanLinks.length > 0 ? { links: cleanLinks } : {}),
          standardIds: splitIds.sancenIds,
          dateLocked: Boolean(e.dateLocked && hasLockableAssessmentTag(e.dayTag)),
        });
      }

      const hasRemainingShared = Boolean(
        parsed.other.trim() || splitIds.unassignedSharedIds.length > 0
      );
      if (hasRemainingShared) {
        sharedOps.push({
          kind: 'set',
          date: e.date,
          topic: parsed.other.trim(),
          notes: e.notes || '',
          dayTag: e.dayTag || '',
          ...(cleanLinks.length > 0 ? { links: cleanLinks } : {}),
          standardIds: splitIds.unassignedSharedIds,
          dateLocked: Boolean(e.dateLocked && hasLockableAssessmentTag(e.dayTag)),
        });
      } else {
        sharedOps.push({
          kind: 'delete',
          date: e.date,
        });
      }
    }

    if (t1Ops.length > 0) {
      await applyBatchTeacherEntryOperations(
        user,
        peCal.id,
        teacher1Id,
        t1Ops,
        schoolYear,
        undefined,
        existingTeachers[0]?.ownerEmail
      );
    }
    if (t2Ops.length > 0) {
      await applyBatchTeacherEntryOperations(
        user,
        peCal.id,
        teacher2Id,
        t2Ops,
        schoolYear,
        undefined,
        existingTeachers[1]?.ownerEmail
      );
    }
    if (sharedOps.length > 0) {
      await applyBatchEntryOperations(user, peCal.id, sharedOps, schoolYear);
    }
  }

  return true;
}

export async function backfillSubCalendarOwnership(
  user: User,
  schoolYear: string = SCHOOL_YEAR
): Promise<number> {
  const updatedBy = getStaffAttribution(user);
  const [ctSnap, teSnap, unitSnap, dockSnap] = await Promise.all([
    getDocs(query(collection(db, 'courseTeachers'), where('schoolYear', '==', schoolYear))),
    getDocs(query(collection(db, 'teacherEntries'), where('schoolYear', '==', schoolYear))),
    getDocs(query(collection(db, 'courseUnits'), where('schoolYear', '==', schoolYear))),
    getDocs(query(collection(db, 'lessonDockItems'), where('schoolYear', '==', schoolYear))),
  ]);

  const ctOwnerById = new Map<string, string>();
  const ctUpdates: Array<{ ref: ReturnType<typeof doc>; payload: Record<string, unknown> }> = [];

  for (const d of ctSnap.docs) {
    const data = d.data() as CourseTeacherDoc;
    const expectedOwner = sanitizeOwnerEmailForStorage(data.ownerEmail);
    ctOwnerById.set(d.id, expectedOwner);
    if (data.ownerEmail !== expectedOwner) {
      ctUpdates.push({
        ref: d.ref,
        payload: {
          ownerEmail: expectedOwner,
          updatedBy,
          updatedByUid: user.uid,
          updatedAt: serverTimestamp(),
        },
      });
    }
  }

  let updatedCount = 0;
  for (let i = 0; i < ctUpdates.length; i += 100) {
    const batch = writeBatch(db);
    const chunk = ctUpdates.slice(i, i + 100);
    for (const item of chunk) {
      batch.update(item.ref, item.payload);
    }
    await batch.commit();
    updatedCount += chunk.length;
  }

  const childUpdates: Array<{ ref: ReturnType<typeof doc>; payload: Record<string, unknown> }> = [];
  for (const d of teSnap.docs) {
    const data = d.data() as TeacherEntryDoc;
    const expectedOwner = ctOwnerById.get(data.teacherId) || OWNER_UNASSIGNED_SENTINEL;
    if (data.ownerEmail !== expectedOwner) {
      childUpdates.push({
        ref: d.ref,
        payload: {
          ownerEmail: expectedOwner,
          updatedBy,
          updatedByUid: user.uid,
          updatedAt: serverTimestamp(),
        },
      });
    }
  }
  for (const d of unitSnap.docs) {
    const data = d.data() as CourseUnitDoc;
    const expectedOwner = data.teacherId
      ? ctOwnerById.get(data.teacherId) || OWNER_UNASSIGNED_SENTINEL
      : OWNER_SHARED_SENTINEL;
    if (data.ownerEmail !== expectedOwner) {
      childUpdates.push({
        ref: d.ref,
        payload: {
          ownerEmail: expectedOwner,
          updatedBy,
          updatedByUid: user.uid,
          updatedAt: serverTimestamp(),
        },
      });
    }
  }
  for (const d of dockSnap.docs) {
    const data = d.data() as { teacherId?: string; ownerEmail?: string };
    const expectedOwner = data.teacherId
      ? ctOwnerById.get(data.teacherId) || OWNER_UNASSIGNED_SENTINEL
      : OWNER_SHARED_SENTINEL;
    if (data.ownerEmail !== expectedOwner) {
      childUpdates.push({
        ref: d.ref,
        payload: {
          ownerEmail: expectedOwner,
          updatedBy,
          updatedByUid: user.uid,
          updatedAt: serverTimestamp(),
        },
      });
    }
  }

  for (let i = 0; i < childUpdates.length; i += 100) {
    const batch = writeBatch(db);
    const chunk = childUpdates.slice(i, i + 100);
    for (const item of chunk) {
      batch.update(item.ref, item.payload);
    }
    await batch.commit();
    updatedCount += chunk.length;
  }

  return updatedCount;
}

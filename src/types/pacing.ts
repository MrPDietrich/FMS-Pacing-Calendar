import type { Timestamp } from 'firebase/firestore';

export type CalendarCategory =
  | '6th Grade Core'
  | '7th Grade Core'
  | '8th Grade Core'
  | 'VAPA'
  | 'PE'
  | 'SDC';

export const CALENDAR_CATEGORIES: CalendarCategory[] = [
  '6th Grade Core',
  '7th Grade Core',
  '8th Grade Core',
  'VAPA',
  'PE',
  'SDC',
];

export type StandardType = 'essential' | 'supporting' | 'prerequisite' | 'unassigned';

export type NgssModel = 'integrated' | 'discipline-specific' | 'both' | 'none';

export type NgssFilter = 'integrated' | 'discipline-specific' | 'all';

export type ViewTab =
  | 'home'
  | 'teacher'
  | 'calendar'
  | 'school'
  | 'triage'
  | 'overview'
  | 'coverage'
  | 'compare'
  | 'settings';

export type SyncState = 'idle' | 'saving' | 'saved' | 'error';

export type NonStudentDayType = 'pd' | 'holiday' | 'break';

export interface NonStudentDay {
  date: string; // YYYY-MM-DD
  type: NonStudentDayType;
  label: string;
}

export interface QuarterRange {
  start: string; // YYYY-MM-DD
  end: string; // YYYY-MM-DD
}

export interface SchoolYearQuarters {
  q1: QuarterRange;
  q2: QuarterRange;
  q3: QuarterRange;
  q4: QuarterRange;
}

export interface SchoolYearConfigDoc {
  schoolYear: string; // e.g. '2026-2027'
  label: string; // e.g. '2026–2027'
  startMonth: string; // e.g. '2026-08'
  endMonth: string; // e.g. '2027-06'
  quarters: SchoolYearQuarters;
  nonStudentDays: NonStudentDay[];
  schoolCalendarTags?: string[];
  updatedBy: string;
  updatedByUid: string;
  updatedAt?: Timestamp | null;
}

export const DEFAULT_SCHOOL_CALENDAR_TAGS: string[] = [
  'PBIS Rally',
  'Honor Roll Assembly',
  'Spirit Day',
  'Parent Conferences',
  'i-Ready Inform',
  'ELA SBAC',
  'Math SBAC',
  'CAST',
  'ELPAC',
];

export interface SchoolEventDoc {
  id: string;
  schoolYear: string;
  title: string;
  location?: string;
  tags: string[];
  color?: string; // Optional custom hex highlight color (#RRGGBB)
  links?: LessonLink[];
  notes: string;
  dates: string[]; // Sorted unique YYYY-MM-DD dates this event spans
  startDate: string; // First YYYY-MM-DD in dates
  endDate: string; // Last YYYY-MM-DD in dates
  createdByUid: string;
  updatedBy: string;
  updatedByUid: string;
  updatedAt?: Timestamp | null;
}

export interface CalendarDoc {
  id: string;
  courseKey?: string;
  name: string;
  category: CalendarCategory;
  isScience: boolean;
  isCombo?: boolean;
  comboGrades?: string;
  teacher1Name?: string;
  teacher2Name?: string;
  useTeacherSubCalendars?: boolean;
  order: number;
  schoolYear: string;
  createdByUid: string;
  updatedBy: string;
  updatedAt?: Timestamp | null;
}

export type TeacherColorKey =
  | 'sky'
  | 'emerald'
  | 'violet'
  | 'amber'
  | 'rose'
  | 'teal'
  | 'indigo'
  | 'orange';

export const TEACHER_COLOR_KEYS: TeacherColorKey[] = [
  'sky',
  'emerald',
  'violet',
  'amber',
  'rose',
  'teal',
  'indigo',
  'orange',
];

export interface CourseTeacherDoc {
  id: string;
  calendarId: string;
  teacherKey: string;
  displayName: string;
  shortLabel: string;
  colorKey: TeacherColorKey;
  order: number;
  ownerEmail?: string;
  schoolYear: string;
  createdByUid: string;
  updatedBy: string;
  updatedByUid: string;
  updatedAt?: Timestamp | null;
}

export interface StandardDoc {
  id: string;
  calendarId: string;
  sourceStandardId?: string;
  code: string;
  description: string;
  gradeLevel: string;
  domain: string;
  type: StandardType;
  ngssModel: NgssModel;
  plannedDays?: number | null;
  verifiedDays?: number | null;
  verifiedBy?: string | null;
  verifiedByUid?: string | null;
  verifiedAt?: Timestamp | null;
  pacingNote?: string;
  schoolYear: string;
  updatedBy: string;
  updatedByUid: string;
  updatedAt?: Timestamp | null;
}

export type LabRoomId = '6th-lab' | '7-8-lab';

export interface LabEquipmentDoc {
  id: string;
  labRoom: LabRoomId;
  name: string;
  quantity?: number | null;
  notes: string;
  createdByUid: string;
  updatedBy: string;
  updatedByUid: string;
  updatedAt?: Timestamp | null;
}

export interface LessonLink {
  label: string;
  url: string;
}

export interface EntryDoc {
  id: string;
  calendarId: string;
  date: string; // YYYY-MM-DD
  topic: string;
  notes: string;
  dayTag?: string;
  links?: LessonLink[];
  standardIds: string[];
  johnsonStandardIds?: string[];
  sancenStandardIds?: string[];
  labRoom?: LabRoomId;
  labEquipmentIds?: string[];
  dateLocked?: boolean;
  schoolYear: string;
  updatedBy: string;
  updatedByUid: string;
  updatedAt?: Timestamp | null;
}

export interface TeacherEntryDoc {
  id: string;
  calendarId: string;
  teacherId: string;
  date: string; // YYYY-MM-DD
  topic: string;
  notes: string;
  dayTag?: string;
  links?: LessonLink[];
  standardIds: string[];
  labRoom?: LabRoomId;
  labEquipmentIds?: string[];
  dateLocked?: boolean;
  ownerEmail?: string;
  schoolYear: string;
  updatedBy: string;
  updatedByUid: string;
  updatedAt?: Timestamp | null;
}

export interface CourseUnitDoc {
  id: string;
  calendarId: string;
  teacherId?: string;
  ownerEmail?: string;
  schoolYear: string;
  title: string;
  colorKey: TeacherColorKey;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  notes?: string;
  createdByUid: string;
  updatedBy: string;
  updatedByUid: string;
  updatedAt?: Timestamp | null;
}

export type TeacherScope = 'all' | 'johnson' | 'sancen';

export interface LessonDockDayPayload {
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

export interface LessonDockItemDoc {
  id: string;
  calendarId: string;
  schoolYear: string;
  title: string;
  teacherScope: TeacherScope;
  teacherId?: string;
  ownerEmail?: string;
  sourceStartDate?: string;
  days: LessonDockDayPayload[];
  createdByUid: string;
  updatedBy: string;
  updatedByUid: string;
  updatedAt?: Timestamp | null;
}

export interface AdminDoc {
  uid: string;
  email: string;
  grantedBy: string;
  createdAt?: Timestamp | null;
}

export interface AdminEmailDoc {
  email: string;
  grantedBy: string;
  createdAt?: Timestamp | null;
}

export interface ScienceTeacherEmailDoc {
  email: string;
  grantedBy: string;
  createdAt?: Timestamp | null;
}

export interface SchoolCalendarEditorEmailDoc {
  email: string;
  grantedBy: string;
  createdAt?: Timestamp | null;
}

export interface StaffProfileDoc {
  uid: string;
  email: string;
  displayName: string;
  lastSeenAt?: Timestamp | null;
}

export const VALIDATION_LIMITS = {
  ID_MAX: 128,
  ID_PATTERN: /^[a-zA-Z0-9_-]+$/,
  SCHOOL_YEAR_PATTERN: /^20[2-4][0-9]-20[2-4][0-9]$/,
  MONTH_PATTERN: /^20[2-4][0-9]-(0[1-9]|1[0-2])$/,
  CALENDAR_NAME_MAX: 80,
  CALENDAR_COMBO_GRADES_MAX: 16,
  CALENDAR_TEACHER_NAME_MAX: 60,
  TEACHER_KEY_MAX: 64,
  TEACHER_KEY_PATTERN: /^[a-z0-9_-]+$/,
  TEACHER_DISPLAY_NAME_MAX: 60,
  TEACHER_SHORT_LABEL_MAX: 16,
  STANDARD_CODE_MAX: 40,
  STANDARD_DESC_MAX: 1500,
  STANDARD_GRADE_MAX: 16,
  STANDARD_DOMAIN_MAX: 120,
  STANDARD_PLANNED_DAYS_MAX: 365,
  STANDARD_PACING_NOTE_MAX: 500,
  ENTRY_TOPIC_MAX: 160,
  ENTRY_NOTES_MAX: 2000,
  ENTRY_DAY_TAG_MAX: 32,
  ENTRY_LINKS_MAX: 8,
  LINK_LABEL_MAX: 60,
  LINK_URL_MAX: 500,
  ENTRY_STANDARD_IDS_MAX: 30,
  ENTRY_LAB_EQUIPMENT_IDS_MAX: 30,
  UNIT_TITLE_MAX: 100,
  UNIT_NOTES_MAX: 400,
  LAB_EQUIPMENT_NAME_MAX: 80,
  LAB_EQUIPMENT_NOTES_MAX: 240,
  LAB_EQUIPMENT_QTY_MAX: 999,
  LESSON_DOCK_TITLE_MAX: 160,
  LESSON_DOCK_DAYS_MAX: 60,
  NON_STUDENT_LABEL_MAX: 80,
  NON_STUDENT_DAYS_MAX: 120,
  SCHOOL_EVENT_TITLE_MAX: 160,
  SCHOOL_EVENT_LOCATION_MAX: 120,
  SCHOOL_EVENT_NOTES_MAX: 2000,
  SCHOOL_EVENT_TAGS_MAX: 12,
  SCHOOL_EVENT_TAG_MAX: 40,
  SCHOOL_EVENT_COLOR_PATTERN: /^#[0-9a-fA-F]{6}$/,
  SCHOOL_EVENT_DATES_MAX: 370,
  SCHOOL_CALENDAR_TAGS_MAX: 40,
  UPDATED_BY_MAX: 120,
  DATE_PATTERN: /^20[2-4][0-9]-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/,
} as const;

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
  | 'calendar'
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
  order: number;
  schoolYear: string;
  createdByUid: string;
  updatedBy: string;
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
  pacingNote?: string;
  schoolYear: string;
  updatedBy: string;
  updatedByUid: string;
  updatedAt?: Timestamp | null;
}

export interface EntryDoc {
  id: string;
  calendarId: string;
  date: string; // YYYY-MM-DD
  topic: string;
  notes: string;
  dayTag?: string;
  standardIds: string[];
  johnsonStandardIds?: string[];
  sancenStandardIds?: string[];
  schoolYear: string;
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
  STANDARD_CODE_MAX: 40,
  STANDARD_DESC_MAX: 1500,
  STANDARD_GRADE_MAX: 16,
  STANDARD_DOMAIN_MAX: 120,
  STANDARD_PLANNED_DAYS_MAX: 365,
  STANDARD_PACING_NOTE_MAX: 500,
  ENTRY_TOPIC_MAX: 160,
  ENTRY_NOTES_MAX: 2000,
  ENTRY_DAY_TAG_MAX: 32,
  ENTRY_STANDARD_IDS_MAX: 30,
  NON_STUDENT_LABEL_MAX: 80,
  NON_STUDENT_DAYS_MAX: 120,
  UPDATED_BY_MAX: 120,
  DATE_PATTERN: /^20[2-4][0-9]-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/,
} as const;

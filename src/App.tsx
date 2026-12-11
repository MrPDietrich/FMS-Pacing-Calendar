import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AuthGate } from './components/AuthGate';
import { CalendarView } from './components/CalendarView';
import { ComparisonView } from './components/ComparisonView';
import { type CopyColleagueSourceDay } from './components/CopyColleagueBlockModal';
import { CourseTeachersModal } from './components/CourseTeachersModal';
import { CoverageSummaryView } from './components/CoverageSummaryView';
import { DayEditorDrawer } from './components/DayEditorDrawer';
import { ErrorBoundary } from './components/ErrorBoundary';
import { GlobalSearchModal } from './components/GlobalSearchModal';
import { HeaderBar } from './components/HeaderBar';
import { LandingDirectoryView } from './components/LandingDirectoryView';
import { SchoolCalendarView } from './components/SchoolCalendarView';
import { SettingsView } from './components/SettingsView';
import { StandardsTriageView } from './components/StandardsTriageView';
import { TeacherWorkspaceView } from './components/TeacherWorkspaceView';
import { YearOverviewView } from './components/YearOverviewView';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  isEmailAllowedForDomain,
  SCHOOL_YEAR,
} from './config/authConfig';
import {
  auth,
  clearCachedSheetsAccessToken,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from './lib/firebase';
import {
  applyEntryToDateRange,
  applyTeacherEntryToDateRange,
  backfillSubCalendarOwnership,
  batchUpdateSchoolEventDates,
  batchVerifyStandards,
  bulkImportStandards,
  bulkUpdateSchoolEventColor,
  clearCalendarStandards,
  consolidateLegacyPeComboCourses,
  copyColleagueLessonBlock,
  copyCoursePacingFromPriorYear,
  createCourseTeacher,
  createCourseUnit,
  createCustomCalendar,
  createLabEquipmentItem,
  createNewSchoolYear,
  createSchoolEvent,
  createStandard,
  deleteCalendar,
  deleteCourseTeacher,
  deleteCourseUnit,
  deleteEntriesRange,
  deleteEntry,
  deleteLabEquipmentItem,
  deleteLessonDockItem,
  deleteSchoolEvent,
  deleteSchoolYear,
  deleteStandard,
  deleteTeacherEntriesRange,
  deleteTeacherEntry,
  executeArrangeOperations,
  exportFullBackupPayload,
  fetchPreviousYearMatchingSchoolEvents,
  fetchYearBundle,
  grantAdminAccess,
  grantSchoolCalendarEditorAccess,
  grantScienceTeacherAccess,
  importFullBackupPayload,
  migrateLegacyPeComboEntriesToSubCalendars,
  moveCalendarEntriesBetweenLayers,
  OWNER_SHARED_SENTINEL,
  OWNER_UNASSIGNED_SENTINEL,
  resetStandardPacingAndEntries,
  revokeAdminByEmail,
  revokeAdminByUid,
  revokeSchoolCalendarEditorByEmail,
  revokeScienceTeacherByEmail,
  sanitizeOwnerEmailForStorage,
  saveEntry,
  saveSchoolYearConfig,
  saveTeacherEntry,
  seedInitialDataIfNeeded,
  seedStarterLabEquipmentItems,
  toggleCourseTeacherSubCalendars,
  updateCalendarDetails,
  updateCourseTeacher,
  updateCourseUnit,
  updateLabEquipmentItem,
  updateSchoolCalendarTags,
  updateSchoolEvent,
  updateStandard,
  updateStandardPacingPlan,
  updateStandardType,
  upsertStaffProfile,
  verifyStandardActualDays,
  type BatchEntryOperation,
  type EntryLabSelection,
  type LessonDockCreateInput,
  type SchoolEventInput,
} from './services/pacingService';
import type {
  AdminDoc,
  AdminEmailDoc,
  CalendarCategory,
  CalendarDoc,
  CourseTeacherDoc,
  CourseUnitDoc,
  EntryDoc,
  LabEquipmentDoc,
  LabRoomId,
  LessonDockItemDoc,
  LessonLink,
  NgssFilter,
  SchoolCalendarEditorEmailDoc,
  SchoolEventDoc,
  SchoolYearConfigDoc,
  ScienceTeacherEmailDoc,
  StaffProfileDoc,
  StandardDoc,
  SyncState,
  TeacherColorKey,
  TeacherEntryDoc,
  ViewTab,
} from './types/pacing';
import {
  buildDefaultSchoolYearConfig,
  buildSchoolYearMonths,
  getCourseKey,
  getDefaultMonthKey,
  getTodayIso,
  normalizeStandardCode,
} from './utils/calendarUtils';
import type { SchoolEventDateUpdate } from './utils/schoolArrangeUtils';

function PacingWorkspace() {
  const [authLoading, setAuthLoading] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [domainBlockedEmail, setDomainBlockedEmail] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [isScienceTeacher, setIsScienceTeacher] = useState(false);
  const [isSchoolCalendarEditor, setIsSchoolCalendarEditor] = useState(false);

  const [dataLoading, setDataLoading] = useState(false);
  const [fatalError, setFatalError] = useState<Error | null>(null);

  const [activeSchoolYear, setActiveSchoolYear] = useState<string>(SCHOOL_YEAR);
  const [schoolYearsDocs, setSchoolYearsDocs] = useState<SchoolYearConfigDoc[]>([]);
  const [calendars, setCalendars] = useState<CalendarDoc[]>([]);
  const [standards, setStandards] = useState<StandardDoc[]>([]);
  const [entries, setEntries] = useState<EntryDoc[]>([]);
  const [admins, setAdmins] = useState<AdminDoc[]>([]);
  const [adminEmails, setAdminEmails] = useState<AdminEmailDoc[]>([]);
  const [scienceTeacherEmails, setScienceTeacherEmails] = useState<ScienceTeacherEmailDoc[]>([]);
  const [schoolCalendarEditorEmails, setSchoolCalendarEditorEmails] = useState<
    SchoolCalendarEditorEmailDoc[]
  >([]);
  const [staffProfiles, setStaffProfiles] = useState<StaffProfileDoc[]>([]);
  const [labEquipment, setLabEquipment] = useState<LabEquipmentDoc[]>([]);
  const [lessonDockItems, setLessonDockItems] = useState<LessonDockItemDoc[]>([]);
  const [courseTeachers, setCourseTeachers] = useState<CourseTeacherDoc[]>([]);
  const [teacherEntries, setTeacherEntries] = useState<TeacherEntryDoc[]>([]);
  const [courseUnits, setCourseUnits] = useState<CourseUnitDoc[]>([]);
  const [schoolEvents, setSchoolEvents] = useState<SchoolEventDoc[]>([]);

  const [selectedCalendarId, setSelectedCalendarId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ViewTab>('home');
  const [comparisonInitialMode, setComparisonInitialMode] = useState<'compare' | 'heatmap'>('compare');
  const [monthKey, setMonthKey] = useState<string>(() => getDefaultMonthKey());
  const [showWeekends, setShowWeekends] = useState<boolean>(false);
  const [ngssFilter, setNgssFilter] = useState<NgssFilter>('integrated');
  const [viewTeacherIdByCal, setViewTeacherIdByCal] = useState<Record<string, string | null>>({});
  const [teacherModalCalendarId, setTeacherModalCalendarId] = useState<string | null>(null);
  const [editorTarget, setEditorTarget] = useState<{
    calendarId: string;
    dateStr: string;
    initialTeacherId?: string | 'shared';
  } | null>(null);
  const [schoolJumpTarget, setSchoolJumpTarget] = useState<{
    dateStr: string;
    eventId?: string;
  } | null>(null);
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  const [syncState, setSyncState] = useState<SyncState>('idle');

  const syncTimerRef = useRef<number | null>(null);
  const authSeqRef = useRef<number>(0);
  const preferredCourseKeyRef = useRef<string | null>(null);
  const peConsolidatedYearsRef = useRef<Set<string>>(new Set());
  const peConsolidationInFlightRef = useRef<Set<string>>(new Set());
  const peSubCalMigratedYearsRef = useRef<Set<string>>(new Set());
  const peSubCalMigrationInFlightRef = useRef<Set<string>>(new Set());
  const ownershipBackfilledYearsRef = useRef<Set<string>>(new Set());
  const ownershipBackfillInFlightRef = useRef<Set<string>>(new Set());
  const selectedCalendarIdRef = useRef<string | null>(selectedCalendarId);
  const activeSchoolYearRef = useRef<string>(activeSchoolYear);
  const currentUserUidRef = useRef<string | null>(user?.uid || null);

  selectedCalendarIdRef.current = selectedCalendarId;
  activeSchoolYearRef.current = activeSchoolYear;
  currentUserUidRef.current = user?.uid || null;

  if (fatalError) {
    throw fatalError;
  }

  const markSaved = useCallback(() => {
    setSyncState('saved');
    if (syncTimerRef.current) {
      window.clearTimeout(syncTimerRef.current);
    }
    syncTimerRef.current = window.setTimeout(() => {
      setSyncState('idle');
    }, 2500);
  }, []);

  const runWithSync = useCallback(
    async <T,>(
      fn: () => Promise<T>,
      options?: { inlineErrorHandling?: boolean }
    ): Promise<T> => {
      setSyncState('saving');
      try {
        const result = await fn();
        markSaved();
        return result;
      } catch (err) {
        setSyncState('error');
        if (!options?.inlineErrorHandling) {
          setFatalError(err instanceof Error ? err : new Error(String(err)));
        }
        throw err;
      }
    },
    [markSaved]
  );

  useEffect(() => {
    if (!user) {
      setGlobalSearchOpen(false);
      return;
    }
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setGlobalSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [user]);

  // Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      const seq = ++authSeqRef.current;
      setAuthError(null);
      if (!nextUser) {
        clearCachedSheetsAccessToken();
        setUser(null);
        setDomainBlockedEmail(null);
        setIsAdmin(false);
        setIsScienceTeacher(false);
        setIsSchoolCalendarEditor(false);
        setSelectedCalendarId(null);
        preferredCourseKeyRef.current = null;
        setActiveTab('home');
        setAuthLoading(false);
        return;
      }

      if (!nextUser.emailVerified || !isEmailAllowedForDomain(nextUser.email)) {
        clearCachedSheetsAccessToken();
        setUser(null);
        setDomainBlockedEmail(nextUser.email || 'Unknown account');
        setIsAdmin(false);
        setIsScienceTeacher(false);
        setIsSchoolCalendarEditor(false);
        setAuthLoading(false);
        return;
      }

      setDomainBlockedEmail(null);
      void upsertStaffProfile(nextUser);

      // Determine admin role via bootstrap email, /admins/{uid}, or /adminEmails/{email}
      // before setting user so real-time listeners start with the right query scope.
      const lowerEmail = nextUser.email?.toLowerCase() || '';
      const isBootstrap = lowerEmail === BOOTSTRAP_ADMIN_EMAIL.toLowerCase();
      let granted = isBootstrap;
      if (!granted) {
        try {
          const adminSnap = await getDoc(doc(db, 'admins', nextUser.uid));
          if (adminSnap.exists()) granted = true;
        } catch {
          // Ignore individual read issue
        }
        if (!granted && lowerEmail) {
          try {
            const adminEmailSnap = await getDoc(doc(db, 'adminEmails', lowerEmail));
            if (adminEmailSnap.exists()) granted = true;
          } catch {
            // Ignore individual read issue
          }
        }
      }

      if (authSeqRef.current !== seq) return;
      setIsAdmin(granted);
      setUser(nextUser);
      setAuthLoading(false);
    });

    return () => unsub();
  }, []);

  // Seed default 2026-2027 once & listen to schoolYears + admin/science role directory
  useEffect(() => {
    if (!user) {
      setSchoolYearsDocs([]);
      setAdmins([]);
      setAdminEmails([]);
      setScienceTeacherEmails([]);
      setSchoolCalendarEditorEmails([]);
      setStaffProfiles([]);
      setLabEquipment([]);
      setIsScienceTeacher(false);
      setIsSchoolCalendarEditor(false);
      return;
    }

    let cancelled = false;
    setDataLoading(true);

    void seedInitialDataIfNeeded(user)
      .then(() => {
        if (!cancelled) {
          setDataLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setFatalError(err instanceof Error ? err : new Error(String(err)));
        }
      });

    const yearsQuery = query(
      collection(db, 'schoolYears'),
      where('schoolYear', '>=', '2020')
    );
    const unsubYears = onSnapshot(
      yearsQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as SchoolYearConfigDoc)
          .sort((a, b) => a.schoolYear.localeCompare(b.schoolYear));
        setSchoolYearsDocs(list);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, 'schoolYears');
        } catch (wrapped) {
          setFatalError(wrapped as Error);
        }
      }
    );

    const lowerEmail = user.email?.trim().toLowerCase() || '';
    let unsubOwnScienceRole: (() => void) | undefined;
    let unsubOwnSchoolEditorRole: (() => void) | undefined;
    if (lowerEmail) {
      unsubOwnScienceRole = onSnapshot(
        doc(db, 'scienceTeacherEmails', lowerEmail),
        (snap) => {
          setIsScienceTeacher(snap.exists());
        },
        () => {
          setIsScienceTeacher(false);
        }
      );
      unsubOwnSchoolEditorRole = onSnapshot(
        doc(db, 'schoolCalendarEditors', lowerEmail),
        (snap) => {
          setIsSchoolCalendarEditor(snap.exists());
        },
        () => {
          setIsSchoolCalendarEditor(false);
        }
      );
    } else {
      setIsScienceTeacher(false);
      setIsSchoolCalendarEditor(false);
    }

    let unsubAdmins: (() => void) | undefined;
    let unsubAdminEmails: (() => void) | undefined;
    let unsubScienceTeachers: (() => void) | undefined;
    let unsubSchoolCalendarEditors: (() => void) | undefined;
    let unsubStaffProfiles: (() => void) | undefined;

    if (isAdmin) {
      unsubAdmins = onSnapshot(
        collection(db, 'admins'),
        (snap) => {
          setAdmins(snap.docs.map((d) => d.data() as AdminDoc));
        },
        () => {
          // Non-fatal if admins list is restricted
        }
      );

      unsubAdminEmails = onSnapshot(
        collection(db, 'adminEmails'),
        (snap) => {
          setAdminEmails(snap.docs.map((d) => d.data() as AdminEmailDoc));
        },
        () => {
          // Non-fatal if adminEmails list is restricted
        }
      );

      unsubScienceTeachers = onSnapshot(
        collection(db, 'scienceTeacherEmails'),
        (snap) => {
          const list = snap.docs
            .map((d) => d.data() as ScienceTeacherEmailDoc)
            .sort((a, b) => a.email.localeCompare(b.email));
          setScienceTeacherEmails(list);
        },
        () => {
          // Non-fatal if scienceTeacherEmails list is restricted
        }
      );

      unsubSchoolCalendarEditors = onSnapshot(
        collection(db, 'schoolCalendarEditors'),
        (snap) => {
          const list = snap.docs
            .map((d) => d.data() as SchoolCalendarEditorEmailDoc)
            .sort((a, b) => a.email.localeCompare(b.email));
          setSchoolCalendarEditorEmails(list);
        },
        () => {
          // Non-fatal if schoolCalendarEditors list is restricted
        }
      );

      unsubStaffProfiles = onSnapshot(
        collection(db, 'staffProfiles'),
        (snap) => {
          setStaffProfiles(snap.docs.map((d) => d.data() as StaffProfileDoc));
        },
        () => {
          // Non-fatal if staffProfiles list is restricted
        }
      );
    } else {
      setScienceTeacherEmails([]);
      setSchoolCalendarEditorEmails([]);
    }

    const labQuery = query(
      collection(db, 'labEquipment'),
      where('labRoom', 'in', ['6th-lab', '7-8-lab']),
      limit(200)
    );
    const unsubLabEquipment = onSnapshot(
      labQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => ({
            ...(d.data() as Omit<LabEquipmentDoc, 'id'>),
            id: d.id,
          }))
          .sort((a, b) => a.name.localeCompare(b.name));
        setLabEquipment(list);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, 'labEquipment');
        } catch (wrapped) {
          setFatalError(wrapped as Error);
        }
      }
    );

    return () => {
      cancelled = true;
      unsubYears();
      unsubLabEquipment();
      if (unsubOwnScienceRole) unsubOwnScienceRole();
      if (unsubOwnSchoolEditorRole) unsubOwnSchoolEditorRole();
      if (unsubAdmins) unsubAdmins();
      if (unsubAdminEmails) unsubAdminEmails();
      if (unsubScienceTeachers) unsubScienceTeachers();
      if (unsubSchoolCalendarEditors) unsubSchoolCalendarEditors();
      if (unsubStaffProfiles) unsubStaffProfiles();
    };
  }, [user, isAdmin]);

  // Real-time listeners scoped to activeSchoolYear
  useEffect(() => {
    if (!user) {
      setCalendars([]);
      setStandards([]);
      setEntries([]);
      setLessonDockItems([]);
      setCourseTeachers([]);
      setTeacherEntries([]);
      setCourseUnits([]);
      setSchoolEvents([]);
      return;
    }

    const calQuery = query(
      collection(db, 'calendars'),
      where('schoolYear', '==', activeSchoolYear)
    );
    const unsubCalendars = onSnapshot(
      calQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ ...(d.data() as Omit<CalendarDoc, 'id'>), id: d.id }))
          .sort((a, b) => a.order - b.order);
        setCalendars(list);
        setSelectedCalendarId((prev) => {
          if (prev && list.some((c) => c.id === prev)) return prev;
          if (preferredCourseKeyRef.current) {
            const matched = list.find(
              (c) => getCourseKey(c) === preferredCourseKeyRef.current
            );
            if (matched) return matched.id;
          }
          return null;
        });
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, 'calendars');
        } catch (wrapped) {
          setFatalError(wrapped as Error);
        }
      }
    );

    const stdQuery = query(
      collection(db, 'standards'),
      where('schoolYear', '==', activeSchoolYear)
    );
    const unsubStandards = onSnapshot(
      stdQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => {
            const raw = d.data() as Omit<StandardDoc, 'id'>;
            return {
              ...raw,
              code: normalizeStandardCode(raw.code || ''),
              id: d.id,
            };
          })
          .sort((a, b) => a.code.localeCompare(b.code));
        setStandards(list);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, 'standards');
        } catch (wrapped) {
          setFatalError(wrapped as Error);
        }
      }
    );

    const entryQuery = query(
      collection(db, 'entries'),
      where('schoolYear', '==', activeSchoolYear)
    );
    const unsubEntries = onSnapshot(
      entryQuery,
      (snap) => {
        const list = snap.docs.map((d) => ({
          ...(d.data() as Omit<EntryDoc, 'id'>),
          id: d.id,
        }));
        setEntries(list);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, 'entries');
        } catch (wrapped) {
          setFatalError(wrapped as Error);
        }
      }
    );

    const normalizedUserEmail = sanitizeOwnerEmailForStorage(user.email);
    const hasPersonalOwnerEmail =
      normalizedUserEmail !== OWNER_UNASSIGNED_SENTINEL &&
      normalizedUserEmail !== OWNER_SHARED_SENTINEL;

    const dockQuery = isAdmin
      ? query(
          collection(db, 'lessonDockItems'),
          where('schoolYear', '==', activeSchoolYear),
          limit(200)
        )
      : hasPersonalOwnerEmail
      ? query(
          collection(db, 'lessonDockItems'),
          where('ownerEmail', 'in', [OWNER_SHARED_SENTINEL, normalizedUserEmail]),
          limit(200)
        )
      : query(
          collection(db, 'lessonDockItems'),
          where('ownerEmail', '==', OWNER_SHARED_SENTINEL),
          limit(200)
        );
    const unsubDock = onSnapshot(
      dockQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => ({
            ...(d.data() as Omit<LessonDockItemDoc, 'id'>),
            id: d.id,
          }))
          .filter((item) => item.schoolYear === activeSchoolYear);
        setLessonDockItems(list);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, 'lessonDockItems');
        } catch (wrapped) {
          setFatalError(wrapped as Error);
        }
      }
    );

    let unsubCourseTeachers: (() => void) | undefined;
    if (isAdmin || hasPersonalOwnerEmail) {
      const courseTeachersQuery = isAdmin
        ? query(
            collection(db, 'courseTeachers'),
            where('schoolYear', '==', activeSchoolYear)
          )
        : query(
            collection(db, 'courseTeachers'),
            where('ownerEmail', '==', normalizedUserEmail)
          );
      unsubCourseTeachers = onSnapshot(
        courseTeachersQuery,
        (snap) => {
          const list = snap.docs
            .map((d) => ({ ...(d.data() as Omit<CourseTeacherDoc, 'id'>), id: d.id }))
            .filter((t) => t.schoolYear === activeSchoolYear)
            .sort((a, b) => a.order - b.order || a.displayName.localeCompare(b.displayName));
          setCourseTeachers(list);
        },
        (error) => {
          try {
            handleFirestoreError(error, OperationType.LIST, 'courseTeachers');
          } catch (wrapped) {
            setFatalError(wrapped as Error);
          }
        }
      );
    } else {
      setCourseTeachers([]);
    }

    let unsubTeacherEntries: (() => void) | undefined;
    if (isAdmin || hasPersonalOwnerEmail) {
      const teacherEntriesQuery = isAdmin
        ? query(
            collection(db, 'teacherEntries'),
            where('schoolYear', '==', activeSchoolYear)
          )
        : query(
            collection(db, 'teacherEntries'),
            where('ownerEmail', '==', normalizedUserEmail)
          );
      unsubTeacherEntries = onSnapshot(
        teacherEntriesQuery,
        (snap) => {
          const list = snap.docs
            .map((d) => ({
              ...(d.data() as Omit<TeacherEntryDoc, 'id'>),
              id: d.id,
            }))
            .filter((te) => te.schoolYear === activeSchoolYear);
          setTeacherEntries(list);
        },
        (error) => {
          try {
            handleFirestoreError(error, OperationType.LIST, 'teacherEntries');
          } catch (wrapped) {
            setFatalError(wrapped as Error);
          }
        }
      );
    } else {
      setTeacherEntries([]);
    }

    const courseUnitsQuery = isAdmin
      ? query(
          collection(db, 'courseUnits'),
          where('schoolYear', '==', activeSchoolYear)
        )
      : hasPersonalOwnerEmail
      ? query(
          collection(db, 'courseUnits'),
          where('ownerEmail', 'in', [OWNER_SHARED_SENTINEL, normalizedUserEmail])
        )
      : query(
          collection(db, 'courseUnits'),
          where('ownerEmail', '==', OWNER_SHARED_SENTINEL)
        );
    const unsubCourseUnits = onSnapshot(
      courseUnitsQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ ...(d.data() as Omit<CourseUnitDoc, 'id'>), id: d.id }))
          .filter((u) => u.schoolYear === activeSchoolYear)
          .sort(
            (a, b) => a.startDate.localeCompare(b.startDate) || a.title.localeCompare(b.title)
          );
        setCourseUnits(list);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, 'courseUnits');
        } catch (wrapped) {
          setFatalError(wrapped as Error);
        }
      }
    );

    const schoolEventsQuery = query(
      collection(db, 'schoolEvents'),
      where('schoolYear', '==', activeSchoolYear)
    );
    const unsubSchoolEvents = onSnapshot(
      schoolEventsQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ ...(d.data() as Omit<SchoolEventDoc, 'id'>), id: d.id }))
          .sort(
            (a, b) =>
              a.startDate.localeCompare(b.startDate) || a.title.localeCompare(b.title)
          );
        setSchoolEvents(list);
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.LIST, 'schoolEvents');
        } catch (wrapped) {
          setFatalError(wrapped as Error);
        }
      }
    );

    return () => {
      unsubCalendars();
      unsubStandards();
      unsubEntries();
      unsubDock();
      if (unsubCourseTeachers) unsubCourseTeachers();
      if (unsubTeacherEntries) unsubTeacherEntries();
      unsubCourseUnits();
      unsubSchoolEvents();
    };
  }, [user, isAdmin, activeSchoolYear]);

  // One-time admin consolidation of legacy separate 7th/8th PE courses into 7th-8th Grade PE
  useEffect(() => {
    if (!user || !isAdmin || calendars.length === 0) return;
    const legacyPe = calendars.filter((c) => {
      const key = getCourseKey(c);
      return key === '7th-grade-pe' || key === '8th-grade-pe';
    });
    if (legacyPe.length === 0) return;
    const targetYear = activeSchoolYear;
    if (
      peConsolidatedYearsRef.current.has(targetYear) ||
      peConsolidationInFlightRef.current.has(targetYear)
    ) {
      return;
    }

    peConsolidationInFlightRef.current.add(targetYear);
    const targetUid = user.uid;
    const legacyPeIds = new Set(legacyPe.map((c) => c.id));

    void consolidateLegacyPeComboCourses(user, targetYear)
      .then((targetCalId) => {
        peConsolidatedYearsRef.current.add(targetYear);
        if (
          !targetCalId ||
          currentUserUidRef.current !== targetUid ||
          activeSchoolYearRef.current !== targetYear
        ) {
          return;
        }
        const currentSelectedId = selectedCalendarIdRef.current;
        const selectedWasLegacyPe =
          (currentSelectedId && legacyPeIds.has(currentSelectedId)) ||
          preferredCourseKeyRef.current === '7th-grade-pe' ||
          preferredCourseKeyRef.current === '8th-grade-pe';

        if (selectedWasLegacyPe) {
          preferredCourseKeyRef.current = '7-8-grade-pe';
          setSelectedCalendarId(targetCalId);
        }
      })
      .catch((err) => {
        console.error('Unable to consolidate legacy PE courses:', err);
      })
      .finally(() => {
        peConsolidationInFlightRef.current.delete(targetYear);
      });
  }, [user, isAdmin, calendars, activeSchoolYear]);

  // Auto-migrate legacy 7th-8th PE dual/colon entries into universal Teacher Sub-Calendars once per year session (Admin only)
  useEffect(() => {
    if (!user || !isAdmin || calendars.length === 0) return;
    const peCal = calendars.find((c) => getCourseKey(c) === '7-8-grade-pe');
    if (!peCal) return;
    const targetYear = activeSchoolYear;
    if (
      peSubCalMigratedYearsRef.current.has(targetYear) ||
      peSubCalMigrationInFlightRef.current.has(targetYear)
    ) {
      return;
    }
    peSubCalMigrationInFlightRef.current.add(targetYear);
    void migrateLegacyPeComboEntriesToSubCalendars(user, targetYear)
      .then(() => {
        peSubCalMigratedYearsRef.current.add(targetYear);
      })
      .catch((err) => {
        console.error('Unable to migrate PE sub-calendars:', err);
      })
      .finally(() => {
        peSubCalMigrationInFlightRef.current.delete(targetYear);
      });
  }, [user, isAdmin, calendars, activeSchoolYear]);

  // One-time admin backfill of ownerEmail across sub-calendars, units, and dock items per school year
  useEffect(() => {
    if (!user || !isAdmin || calendars.length === 0) return;
    const targetYear = activeSchoolYear;
    if (
      ownershipBackfilledYearsRef.current.has(targetYear) ||
      ownershipBackfillInFlightRef.current.has(targetYear)
    ) {
      return;
    }
    ownershipBackfillInFlightRef.current.add(targetYear);
    void backfillSubCalendarOwnership(user, targetYear)
      .then(() => {
        ownershipBackfilledYearsRef.current.add(targetYear);
      })
      .catch((err) => {
        console.error('Unable to backfill sub-calendar ownership:', err);
      })
      .finally(() => {
        ownershipBackfillInFlightRef.current.delete(targetYear);
      });
  }, [user, isAdmin, calendars, activeSchoolYear]);

  const availableSchoolYears = useMemo(() => {
    const set = new Set<string>([SCHOOL_YEAR]);
    for (const y of schoolYearsDocs) {
      set.add(y.schoolYear);
    }
    return Array.from(set).sort();
  }, [schoolYearsDocs]);

  const activeYearConfig: SchoolYearConfigDoc = useMemo(() => {
    const found = schoolYearsDocs.find((y) => y.schoolYear === activeSchoolYear);
    if (found) return found;
    return {
      ...buildDefaultSchoolYearConfig(activeSchoolYear),
      updatedBy: 'System',
      updatedByUid: 'system',
    };
  }, [schoolYearsDocs, activeSchoolYear]);

  // Keep monthKey inside active school year's configured months
  useEffect(() => {
    const months = buildSchoolYearMonths(
      activeYearConfig.startMonth,
      activeYearConfig.endMonth
    );
    if (!months.some((m) => m.key === monthKey)) {
      setMonthKey(getDefaultMonthKey(months));
    }
  }, [activeYearConfig.startMonth, activeYearConfig.endMonth, monthKey]);

  const handleSignIn = async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-in cancelled or failed.';
      setAuthError(msg);
    }
  };

  const handleSignOut = async () => {
    clearCachedSheetsAccessToken();
    await signOut(auth);
  };

  const handleSelectCourse = useCallback(
    (id: string | null, targetTab?: ViewTab) => {
      setSelectedCalendarId(id);
      if (id) {
        const matched = calendars.find((c) => c.id === id);
        preferredCourseKeyRef.current = matched ? getCourseKey(matched) : null;
      } else {
        preferredCourseKeyRef.current = null;
      }
      setEditorTarget(null);
      if (targetTab) {
        setActiveTab(targetTab);
      } else if (id === null) {
        setActiveTab('home');
      }
    },
    [calendars]
  );

  const handleChangeSchoolYear = useCallback(
    (nextYear: string) => {
      if (nextYear === activeSchoolYear) return;
      const currentCal = selectedCalendarId
        ? calendars.find((c) => c.id === selectedCalendarId)
        : undefined;
      preferredCourseKeyRef.current = currentCal ? getCourseKey(currentCal) : null;
      setEditorTarget(null);
      setSchoolJumpTarget(null);
      setTeacherModalCalendarId(null);
      setViewTeacherIdByCal({});
      setActiveSchoolYear(nextYear);
    },
    [activeSchoolYear, selectedCalendarId, calendars]
  );

  const selectedCalendar = useMemo(
    () =>
      selectedCalendarId
        ? calendars.find((c) => c.id === selectedCalendarId)
        : undefined,
    [calendars, selectedCalendarId]
  );

  const editingCalendar = useMemo(
    () =>
      editorTarget
        ? calendars.find((c) => c.id === editorTarget.calendarId)
        : undefined,
    [calendars, editorTarget]
  );

  const teacherModalCalendar = useMemo(
    () =>
      teacherModalCalendarId
        ? calendars.find((c) => c.id === teacherModalCalendarId)
        : undefined,
    [calendars, teacherModalCalendarId]
  );

  const activeEditingEntry = useMemo(() => {
    if (!editorTarget || !editingCalendar) return undefined;
    return entries.find(
      (e) => e.calendarId === editingCalendar.id && e.date === editorTarget.dateStr
    );
  }, [entries, editorTarget, editingCalendar]);

  const handleCopyCoursePacing = useCallback(
    async (sourceSchoolYear: string, targetStartDate: string): Promise<number> => {
      if (!user || !selectedCalendar) return 0;
      return runWithSync(
        async () => {
          const sourceBundle = await fetchYearBundle(sourceSchoolYear, {
            isAdmin,
            userEmail: user.email,
          });
          const courseKey = getCourseKey(selectedCalendar);
          const srcCal = sourceBundle.calendars.find((c) => getCourseKey(c) === courseKey);
          if (!srcCal) return 0;
          return copyCoursePacingFromPriorYear({
            user,
            sourceCalendarId: srcCal.id,
            sourceSchoolYear,
            targetCalendarId: selectedCalendar.id,
            targetSchoolYear: activeSchoolYear,
            sourceConfig: sourceBundle.config,
            targetConfig: activeYearConfig,
            targetStandards: standards,
            overrideTargetStartDate: targetStartDate,
            isAdmin,
          });
        },
        { inlineErrorHandling: true }
      );
    },
    [user, isAdmin, selectedCalendar, activeSchoolYear, activeYearConfig, standards, runWithSync]
  );

  const handleDownloadBackup = useCallback(async () => {
    if (!isAdmin) return;
    const payload = await exportFullBackupPayload();
    const json = JSON.stringify(payload, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const stamp = getTodayIso();
    link.href = url;
    link.download = `gonzales-pacing-backup-${stamp}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }, [isAdmin]);

  const canEditLabEquipment = isAdmin || isScienceTeacher;
  const canEditSchoolCalendar = isAdmin || isSchoolCalendarEditor;

  const courseTeacherOwnerById = useMemo(() => {
    const map = new Map<string, string>();
    for (const ct of courseTeachers) {
      map.set(ct.id, sanitizeOwnerEmailForStorage(ct.ownerEmail));
    }
    return map;
  }, [courseTeachers]);

  const handleCopyColleagueBlock = useCallback(
    (params: {
      calendarId: string;
      sourceDays: CopyColleagueSourceDay[];
      targetTeacherId: string;
      targetStartDate: string;
      overwriteExisting: boolean;
    }) => {
      if (!user || !isAdmin) {
        return Promise.resolve({
          copiedCount: 0,
          startDate: params.targetStartDate,
          endDate: params.targetStartDate,
        });
      }
      return runWithSync(
        () =>
          copyColleagueLessonBlock({
            user,
            calendarId: params.calendarId,
            schoolYear: activeSchoolYear,
            sourceDays: params.sourceDays,
            targetTeacherId: params.targetTeacherId,
            targetOwnerEmail: courseTeacherOwnerById.get(params.targetTeacherId),
            targetStartDate: params.targetStartDate,
            yearConfig: activeYearConfig,
            existingTargetEntries: teacherEntries,
            overwriteExisting: params.overwriteExisting,
            context: {
              calendarEntries: entries.filter(
                (e) => e.calendarId === params.calendarId
              ),
              calendarTeacherEntries: teacherEntries.filter(
                (te) => te.calendarId === params.calendarId
              ),
              calendarStandards: standards.filter(
                (s) => s.calendarId === params.calendarId
              ),
              teacherOwnerEmail: courseTeacherOwnerById.get(params.targetTeacherId),
            },
          }),
        { inlineErrorHandling: true }
      );
    },
    [
      user,
      isAdmin,
      activeSchoolYear,
      activeYearConfig,
      entries,
      standards,
      teacherEntries,
      courseTeacherOwnerById,
      runWithSync,
    ]
  );

  const handleCreateCourseUnit = useCallback(
    (data: {
      calendarId: string;
      teacherId?: string;
      title: string;
      colorKey: TeacherColorKey;
      startDate: string;
      endDate: string;
      notes?: string;
    }) => {
      if (!user) return Promise.resolve('');
      const ownerEmail = data.teacherId
        ? courseTeacherOwnerById.get(data.teacherId)
        : OWNER_SHARED_SENTINEL;
      return runWithSync(
        () =>
          createCourseUnit(user, {
            ...data,
            ownerEmail,
            schoolYear: activeSchoolYear,
          }),
        { inlineErrorHandling: true }
      );
    },
    [user, activeSchoolYear, courseTeacherOwnerById, runWithSync]
  );

  const handleUpdateCourseUnit = useCallback(
    (
      unitId: string,
      data: {
        teacherId?: string;
        title: string;
        colorKey: TeacherColorKey;
        startDate: string;
        endDate: string;
        notes?: string;
      }
    ) => {
      if (!user) return Promise.resolve();
      const ownerEmail = data.teacherId
        ? courseTeacherOwnerById.get(data.teacherId)
        : OWNER_SHARED_SENTINEL;
      return runWithSync(
        () =>
          updateCourseUnit(user, unitId, {
            ...data,
            ownerEmail,
          }),
        {
          inlineErrorHandling: true,
        }
      );
    },
    [user, courseTeacherOwnerById, runWithSync]
  );

  const handleDeleteCourseUnit = useCallback(
    (unitId: string) =>
      runWithSync(() => deleteCourseUnit(unitId), {
        inlineErrorHandling: true,
      }),
    [runWithSync]
  );

  if (authLoading || !user || domainBlockedEmail) {
    return (
      <AuthGate
        loading={authLoading}
        domainBlockedEmail={domainBlockedEmail}
        authError={authError}
        onSignIn={handleSignIn}
        onSignOut={handleSignOut}
      />
    );
  }

  const effectiveTab: ViewTab =
    activeTab === 'settings'
      ? 'settings'
      : activeTab === 'compare'
      ? 'compare'
      : activeTab === 'school'
      ? 'school'
      : activeTab === 'teacher'
      ? 'teacher'
      : activeTab === 'home' || !selectedCalendar
      ? 'home'
      : activeTab;

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <HeaderBar
        user={user}
        activeSchoolYear={activeSchoolYear}
        availableSchoolYears={availableSchoolYears}
        onChangeSchoolYear={handleChangeSchoolYear}
        calendars={calendars}
        selectedCalendarId={selectedCalendarId}
        onSelectCalendar={handleSelectCourse}
        activeTab={effectiveTab}
        onSelectTab={(tab) => {
          setEditorTarget(null);
          if (tab === 'compare') {
            setComparisonInitialMode('compare');
          }
          setActiveTab(tab);
        }}
        onOpenGlobalSearch={() => setGlobalSearchOpen(true)}
        onSignOut={handleSignOut}
      />

      <main className="flex-1 max-w-[1600px] w-full mx-auto px-4 sm:px-6 py-5">
        {dataLoading && calendars.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="h-6 w-64 bg-slate-200 rounded animate-pulse" />
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {Array.from({ length: 6 }).map((_, i) => (
                <div
                  key={i}
                  className="h-52 bg-slate-100 rounded-lg animate-pulse"
                />
              ))}
            </div>
          </div>
        ) : effectiveTab === 'home' ? (
          <LandingDirectoryView
            yearConfig={activeYearConfig}
            calendars={calendars}
            standards={standards}
            entries={entries}
            courseTeachers={courseTeachers}
            teacherEntries={teacherEntries}
            labEquipment={labEquipment}
            onSelectCourse={(calId, targetTab = 'calendar') =>
              handleSelectCourse(calId, targetTab)
            }
            onJumpToCourseDate={(calId, dateStr, targetTeacherId) => {
              handleSelectCourse(calId, 'calendar');
              setMonthKey(dateStr.slice(0, 7));
              if (targetTeacherId === 'shared') {
                setViewTeacherIdByCal((prev) => ({
                  ...prev,
                  [calId]: '__shared__',
                }));
              } else if (targetTeacherId) {
                setViewTeacherIdByCal((prev) => ({
                  ...prev,
                  [calId]: targetTeacherId,
                }));
              }
              setEditorTarget({
                calendarId: calId,
                dateStr,
                initialTeacherId: targetTeacherId,
              });
            }}
            onOpenCompare={() => {
              setComparisonInitialMode('compare');
              setActiveTab('compare');
            }}
            onOpenHeatMap={() => {
              setComparisonInitialMode('heatmap');
              setActiveTab('compare');
            }}
          />
        ) : effectiveTab === 'school' ? (
          <SchoolCalendarView
            user={user}
            canEdit={canEditSchoolCalendar}
            yearConfig={activeYearConfig}
            availableSchoolYears={availableSchoolYears}
            schoolEvents={schoolEvents}
            monthKey={monthKey}
            onChangeMonth={setMonthKey}
            showWeekends={showWeekends}
            onToggleWeekends={() => setShowWeekends((prev) => !prev)}
            syncState={syncState}
            requestedJumpTarget={schoolJumpTarget}
            onConsumeJumpTarget={() => setSchoolJumpTarget(null)}
            onCreateEvent={(input: Omit<SchoolEventInput, 'schoolYear'>) =>
              runWithSync(
                () =>
                  createSchoolEvent(user, {
                    ...input,
                    schoolYear: activeSchoolYear,
                  }),
                { inlineErrorHandling: true }
              )
            }
            onUpdateEvent={(
              eventId: string,
              input: Omit<SchoolEventInput, 'schoolYear'>
            ) =>
              runWithSync(
                () =>
                  updateSchoolEvent(user, eventId, {
                    ...input,
                    schoolYear: activeSchoolYear,
                  }),
                { inlineErrorHandling: true }
              )
            }
            onDeleteEvent={(eventId: string) =>
              runWithSync(() => deleteSchoolEvent(eventId), {
                inlineErrorHandling: true,
              })
            }
            onUpdateTags={(nextTags: string[]) =>
              runWithSync(
                () => updateSchoolCalendarTags(user, activeSchoolYear, nextTags),
                { inlineErrorHandling: true }
              )
            }
            onBulkUpdateEventColor={(eventIds: string[], color?: string) =>
              runWithSync(
                () => bulkUpdateSchoolEventColor(user, eventIds, color),
                { inlineErrorHandling: true }
              )
            }
            onFetchPreviousYearMatchingEvents={(title: string) =>
              fetchPreviousYearMatchingSchoolEvents(title, activeSchoolYear)
            }
            onBatchUpdateEventDates={(updates: SchoolEventDateUpdate[]) =>
              runWithSync(
                () => batchUpdateSchoolEventDates(user, updates),
                { inlineErrorHandling: true }
              )
            }
          />
        ) : effectiveTab === 'teacher' ? (
          <TeacherWorkspaceView
            user={user}
            isAdmin={isAdmin}
            yearConfig={activeYearConfig}
            calendars={calendars}
            courseTeachers={courseTeachers}
            entries={entries}
            teacherEntries={teacherEntries}
            standards={standards}
            labEquipment={labEquipment}
            courseUnits={courseUnits}
            monthKey={monthKey}
            onChangeMonth={setMonthKey}
            showWeekends={showWeekends}
            onToggleWeekends={() => setShowWeekends((prev) => !prev)}
            ngssFilter={ngssFilter}
            onChangeNgssFilter={setNgssFilter}
            syncState={syncState}
            onOpenDayEditor={(calendarId, dateStr, targetTeacherId) =>
              setEditorTarget({
                calendarId,
                dateStr,
                initialTeacherId: targetTeacherId,
              })
            }
            onSelectCourseCalendar={(calendarId) =>
              handleSelectCourse(calendarId, 'calendar')
            }
            onOpenCourseTeachersModal={
              isAdmin ? (calendarId) => setTeacherModalCalendarId(calendarId) : undefined
            }
            onCopyColleagueBlock={isAdmin ? handleCopyColleagueBlock : undefined}
            onCreateCourseUnit={handleCreateCourseUnit}
            onUpdateCourseUnit={handleUpdateCourseUnit}
            onDeleteCourseUnit={handleDeleteCourseUnit}
            schoolEvents={schoolEvents}
            onOpenSchoolCalendar={() => {
              setEditorTarget(null);
              setActiveTab('school');
            }}
          />
        ) : effectiveTab === 'calendar' ? (
          <CalendarView
            user={user}
            isAdmin={isAdmin}
            canEditLabEquipment={canEditLabEquipment}
            calendar={selectedCalendar}
            calendars={calendars}
            yearConfig={activeYearConfig}
            availableSchoolYears={availableSchoolYears}
            entries={entries}
            courseTeachers={courseTeachers}
            teacherEntries={teacherEntries}
            courseUnits={courseUnits}
            viewTeacherId={
              selectedCalendar
                ? viewTeacherIdByCal[selectedCalendar.id] ?? null
                : null
            }
            onChangeViewTeacherId={(nextTeacherId) => {
              if (!selectedCalendar) return;
              setViewTeacherIdByCal((prev) => ({
                ...prev,
                [selectedCalendar.id]: nextTeacherId,
              }));
            }}
            onOpenCourseTeachersModal={
              isAdmin ? (calendarId) => setTeacherModalCalendarId(calendarId) : undefined
            }
            standards={standards}
            labEquipment={labEquipment}
            lessonDockItems={lessonDockItems}
            monthKey={monthKey}
            onChangeMonth={setMonthKey}
            showWeekends={showWeekends}
            onToggleWeekends={() => setShowWeekends((prev) => !prev)}
            ngssFilter={ngssFilter}
            onChangeNgssFilter={setNgssFilter}
            syncState={syncState}
            onSelectDate={(dateStr, targetTeacherId) => {
              if (!selectedCalendar) return;
              setEditorTarget({
                calendarId: selectedCalendar.id,
                dateStr,
                initialTeacherId: targetTeacherId,
              });
            }}
            onCopyCoursePacing={handleCopyCoursePacing}
            onCopyColleagueBlock={isAdmin ? handleCopyColleagueBlock : undefined}
            onCreateCourseUnit={handleCreateCourseUnit}
            onUpdateCourseUnit={handleUpdateCourseUnit}
            onDeleteCourseUnit={handleDeleteCourseUnit}
            onCreateLabEquipment={(data) =>
              runWithSync(() => createLabEquipmentItem(user, data), {
                inlineErrorHandling: true,
              })
            }
            onUpdateLabEquipment={(itemId, data) =>
              runWithSync(() => updateLabEquipmentItem(user, itemId, data), {
                inlineErrorHandling: true,
              })
            }
            onDeleteLabEquipment={(itemId) =>
              runWithSync(() => deleteLabEquipmentItem(itemId), {
                inlineErrorHandling: true,
              })
            }
            onSeedStarterLabEquipment={(labRoom: LabRoomId) =>
              runWithSync(
                () => seedStarterLabEquipmentItems(user, labRoom, labEquipment),
                { inlineErrorHandling: true }
              )
            }
            onExecuteArrangeOperations={(plan: {
              teacherId?: string;
              entryOps: BatchEntryOperation[];
              dockCreates: LessonDockCreateInput[];
              dockDeletes: string[];
            }) =>
              selectedCalendar
                ? runWithSync(
                    () =>
                      executeArrangeOperations({
                        user,
                        calendarId: selectedCalendar.id,
                        schoolYear: activeSchoolYear,
                        teacherOwnerEmail: plan.teacherId
                          ? courseTeacherOwnerById.get(plan.teacherId)
                          : undefined,
                        ...plan,
                        dockCreates: plan.dockCreates.map((item) => ({
                          ...item,
                          ownerEmail: item.teacherId
                            ? courseTeacherOwnerById.get(item.teacherId)
                            : OWNER_SHARED_SENTINEL,
                        })),
                      }),
                    { inlineErrorHandling: true }
                  )
                : Promise.resolve()
            }
            onDeleteLessonDockItem={(itemId: string) =>
              runWithSync(() => deleteLessonDockItem(itemId), {
                inlineErrorHandling: true,
              })
            }
            schoolEvents={schoolEvents}
            onOpenSchoolCalendar={() => {
              setEditorTarget(null);
              setActiveTab('school');
            }}
          />
        ) : effectiveTab === 'triage' ? (
          <StandardsTriageView
            calendar={selectedCalendar}
            calendars={calendars}
            standards={standards}
            entries={entries}
            courseTeachers={courseTeachers}
            teacherEntries={teacherEntries}
            ngssFilter={ngssFilter}
            onChangeNgssFilter={setNgssFilter}
            syncState={syncState}
            onQuickClassify={(standardId, nextType) =>
              runWithSync(() => updateStandardType(user, standardId, nextType), {
                inlineErrorHandling: true,
              })
            }
            onCreateStandard={(calendarId, data) =>
              runWithSync(
                () => createStandard(user, calendarId, data, activeSchoolYear),
                { inlineErrorHandling: true }
              )
            }
            onUpdateStandard={(standardId, data) =>
              runWithSync(() => updateStandard(user, standardId, data), {
                inlineErrorHandling: true,
              })
            }
            onUpdatePacingPlan={(standardId, plannedDays, pacingNote) =>
              runWithSync(
                () =>
                  updateStandardPacingPlan(user, standardId, plannedDays, pacingNote),
                { inlineErrorHandling: true }
              )
            }
            onDeleteStandard={(standardId) =>
              runWithSync(() => deleteStandard(standardId), {
                inlineErrorHandling: true,
              })
            }
            onClearAllStandards={(standardIds) =>
              runWithSync(() => clearCalendarStandards(standardIds), {
                inlineErrorHandling: true,
              })
            }
            onBulkImport={(calendarId, rows, mode) => {
              const existingIds = standards
                .filter((s) => s.calendarId === calendarId)
                .map((s) => s.id);
              return runWithSync(
                () =>
                  bulkImportStandards(
                    user,
                    calendarId,
                    rows,
                    mode,
                    existingIds,
                    activeSchoolYear
                  ).then(() => undefined),
                { inlineErrorHandling: true }
              );
            }}
          />
        ) : effectiveTab === 'overview' ? (
          <YearOverviewView
            isAdmin={isAdmin}
            calendar={selectedCalendar}
            yearConfig={activeYearConfig}
            standards={standards}
            entries={entries}
            courseTeachers={courseTeachers}
            teacherEntries={teacherEntries}
            courseUnits={courseUnits}
            viewTeacherId={
              selectedCalendar
                ? viewTeacherIdByCal[selectedCalendar.id] ?? null
                : null
            }
            onChangeViewTeacherId={(nextTeacherId) => {
              if (!selectedCalendar) return;
              setViewTeacherIdByCal((prev) => ({
                ...prev,
                [selectedCalendar.id]: nextTeacherId,
              }));
            }}
            ngssFilter={ngssFilter}
            onChangeNgssFilter={setNgssFilter}
            onJumpToDate={(dateStr, targetTeacherId) => {
              const targetMonth = dateStr.slice(0, 7);
              setMonthKey(targetMonth);
              setActiveTab('calendar');
              if (selectedCalendar) {
                if (targetTeacherId === 'shared') {
                  setViewTeacherIdByCal((prev) => ({
                    ...prev,
                    [selectedCalendar.id]: '__shared__',
                  }));
                } else if (targetTeacherId) {
                  setViewTeacherIdByCal((prev) => ({
                    ...prev,
                    [selectedCalendar.id]: targetTeacherId,
                  }));
                }
                const activeTeacher = viewTeacherIdByCal[selectedCalendar.id];
                const resolvedInitialTeacher =
                  targetTeacherId ??
                  (activeTeacher && activeTeacher !== '__shared__'
                    ? activeTeacher
                    : activeTeacher === '__shared__'
                    ? 'shared'
                    : undefined);
                setEditorTarget({
                  calendarId: selectedCalendar.id,
                  dateStr,
                  initialTeacherId: resolvedInitialTeacher,
                });
              }
            }}
            onOpenDistrictSettings={() => setActiveTab('settings')}
            onUpdatePacingPlan={(standardId, plannedDays, pacingNote) =>
              runWithSync(
                () =>
                  updateStandardPacingPlan(user, standardId, plannedDays, pacingNote),
                { inlineErrorHandling: true }
              )
            }
            onVerifyStandardActualDays={(standardId, verifiedDays, options) =>
              runWithSync(
                () =>
                  verifyStandardActualDays(user, standardId, verifiedDays, options),
                { inlineErrorHandling: true }
              )
            }
            onBatchVerifyStandards={(items) =>
              runWithSync(() => batchVerifyStandards(user, items), {
                inlineErrorHandling: true,
              })
            }
            onResetStandardRecord={(standardId, options) =>
              selectedCalendar
                ? runWithSync(
                    () =>
                      resetStandardPacingAndEntries(
                        user,
                        selectedCalendar.id,
                        standardId,
                        entries,
                        {
                          removeCalendarEntries: options.removeCalendarEntries,
                          deleteSoloDayEntries: options.deleteSoloDayEntries,
                        },
                        teacherEntries,
                        options.teacherScope ?? null
                      ),
                    { inlineErrorHandling: true }
                  )
                : Promise.resolve()
            }
          />
        ) : effectiveTab === 'coverage' ? (
          <CoverageSummaryView
            isAdmin={isAdmin}
            calendar={selectedCalendar}
            yearConfig={activeYearConfig}
            standards={standards}
            entries={entries}
            courseTeachers={courseTeachers}
            teacherEntries={teacherEntries}
            viewTeacherId={
              selectedCalendar
                ? viewTeacherIdByCal[selectedCalendar.id] ?? null
                : null
            }
            onChangeViewTeacherId={(nextTeacherId) => {
              if (!selectedCalendar) return;
              setViewTeacherIdByCal((prev) => ({
                ...prev,
                [selectedCalendar.id]: nextTeacherId,
              }));
            }}
            ngssFilter={ngssFilter}
            onChangeNgssFilter={setNgssFilter}
            onJumpToDate={(dateStr, targetTeacherId) => {
              const targetMonth = dateStr.slice(0, 7);
              setMonthKey(targetMonth);
              setActiveTab('calendar');
              if (selectedCalendar) {
                if (targetTeacherId === 'shared') {
                  setViewTeacherIdByCal((prev) => ({
                    ...prev,
                    [selectedCalendar.id]: '__shared__',
                  }));
                } else if (targetTeacherId) {
                  setViewTeacherIdByCal((prev) => ({
                    ...prev,
                    [selectedCalendar.id]: targetTeacherId,
                  }));
                }
                const activeTeacher = viewTeacherIdByCal[selectedCalendar.id];
                const resolvedInitialTeacher =
                  targetTeacherId ??
                  (activeTeacher && activeTeacher !== '__shared__'
                    ? activeTeacher
                    : activeTeacher === '__shared__'
                    ? 'shared'
                    : undefined);
                setEditorTarget({
                  calendarId: selectedCalendar.id,
                  dateStr,
                  initialTeacherId: resolvedInitialTeacher,
                });
              }
            }}
          />
        ) : effectiveTab === 'compare' ? (
          <ComparisonView
            isAdmin={isAdmin}
            userEmail={user.email}
            availableSchoolYears={availableSchoolYears}
            defaultYearA={activeSchoolYear}
            defaultCalendarIdA={selectedCalendarId}
            yearConfig={activeYearConfig}
            calendars={calendars}
            entries={entries}
            courseTeachers={courseTeachers}
            teacherEntries={teacherEntries}
            initialMode={comparisonInitialMode}
            onJumpToCalendarDate={(calId, targetMonthKey, dateStr, targetTeacherId) => {
              handleSelectCourse(calId, 'calendar');
              setMonthKey(targetMonthKey);
              if (targetTeacherId) {
                setViewTeacherIdByCal((prev) => ({
                  ...prev,
                  [calId]:
                    targetTeacherId === 'shared' ? '__shared__' : targetTeacherId,
                }));
              }
              if (dateStr) {
                setEditorTarget({
                  calendarId: calId,
                  dateStr,
                  initialTeacherId: targetTeacherId,
                });
              }
            }}
            onOpenNewYearSettings={() => setActiveTab('settings')}
          />
        ) : (
          <SettingsView
            user={user}
            isAdmin={isAdmin}
            canEditLabEquipment={canEditLabEquipment}
            activeSchoolYear={activeSchoolYear}
            availableSchoolYears={availableSchoolYears}
            yearConfig={activeYearConfig}
            calendars={calendars}
            standards={standards}
            entries={entries}
            courseTeachers={courseTeachers}
            teacherEntries={teacherEntries}
            labEquipment={labEquipment}
            admins={admins}
            adminEmails={adminEmails}
            scienceTeacherEmails={scienceTeacherEmails}
            schoolCalendarEditorEmails={schoolCalendarEditorEmails}
            staffProfiles={staffProfiles}
            onChangeSchoolYear={handleChangeSchoolYear}
            onSaveYearConfig={(cfg) =>
              runWithSync(() => saveSchoolYearConfig(user, cfg), {
                inlineErrorHandling: true,
              })
            }
            onCreateNewSchoolYear={async (params) => {
              const res = await runWithSync(
                () =>
                  createNewSchoolYear({
                    user,
                    ...params,
                  }),
                { inlineErrorHandling: true }
              );
              setActiveSchoolYear(params.targetConfig.schoolYear);
              return res;
            }}
            onDeleteSchoolYear={async (targetYear) => {
              await runWithSync(() => deleteSchoolYear(targetYear), {
                inlineErrorHandling: true,
              });
              if (activeSchoolYear === targetYear) {
                preferredCourseKeyRef.current = null;
                setSelectedCalendarId(null);
                setActiveSchoolYear(SCHOOL_YEAR);
              }
            }}
            onCreateCalendar={async (
              name: string,
              cat: CalendarCategory,
              sci: boolean,
              isCombo?: boolean,
              comboGrades?: string
            ) => {
              const nextOrder =
                calendars.reduce((max, c) => Math.max(max, c.order), 0) + 1;
              const newId = await runWithSync(
                () =>
                  createCustomCalendar(
                    user,
                    name,
                    cat,
                    sci,
                    nextOrder,
                    activeSchoolYear,
                    { isCombo, comboGrades }
                  ),
                { inlineErrorHandling: true }
              );
              setSelectedCalendarId(newId);
            }}
            onUpdateCalendar={(calendarId, data) =>
              runWithSync(() => updateCalendarDetails(user, calendarId, data), {
                inlineErrorHandling: true,
              })
            }
            onDeleteCalendar={async (id) => {
              await runWithSync(() => deleteCalendar(id, activeSchoolYear), {
                inlineErrorHandling: true,
              });
              if (selectedCalendarId === id) {
                preferredCourseKeyRef.current = null;
                setSelectedCalendarId(null);
              }
            }}
            onOpenCourseTeachersModal={
              isAdmin ? (calendarId) => setTeacherModalCalendarId(calendarId) : undefined
            }
            onGrantAdmin={(email, matchedUid) =>
              runWithSync(() => grantAdminAccess(user, email, matchedUid), {
                inlineErrorHandling: true,
              })
            }
            onRevokeAdminUid={(uid) =>
              runWithSync(() => revokeAdminByUid(uid), {
                inlineErrorHandling: true,
              })
            }
            onRevokeAdminEmail={(email) =>
              runWithSync(() => revokeAdminByEmail(email), {
                inlineErrorHandling: true,
              })
            }
            onGrantScienceTeacher={(email) =>
              runWithSync(() => grantScienceTeacherAccess(user, email), {
                inlineErrorHandling: true,
              })
            }
            onRevokeScienceTeacher={(email) =>
              runWithSync(() => revokeScienceTeacherByEmail(email), {
                inlineErrorHandling: true,
              })
            }
            onGrantSchoolCalendarEditor={(email) =>
              runWithSync(() => grantSchoolCalendarEditorAccess(user, email), {
                inlineErrorHandling: true,
              })
            }
            onRevokeSchoolCalendarEditor={(email) =>
              runWithSync(() => revokeSchoolCalendarEditorByEmail(email), {
                inlineErrorHandling: true,
              })
            }
            onDownloadBackup={handleDownloadBackup}
            onImportBackup={(payload, mode) =>
              runWithSync(() => importFullBackupPayload(user, payload, mode), {
                inlineErrorHandling: true,
              })
            }
            onCreateLabEquipment={(data) =>
              runWithSync(() => createLabEquipmentItem(user, data), {
                inlineErrorHandling: true,
              })
            }
            onUpdateLabEquipment={(itemId, data) =>
              runWithSync(() => updateLabEquipmentItem(user, itemId, data), {
                inlineErrorHandling: true,
              })
            }
            onDeleteLabEquipment={(itemId) =>
              runWithSync(() => deleteLabEquipmentItem(itemId), {
                inlineErrorHandling: true,
              })
            }
            onSeedStarterLabEquipment={(labRoom: LabRoomId) =>
              runWithSync(
                () => seedStarterLabEquipmentItems(user, labRoom, labEquipment),
                { inlineErrorHandling: true }
              )
            }
          />
        )}
      </main>

      <DayEditorDrawer
        dateStr={editorTarget ? editorTarget.dateStr : null}
        calendar={editingCalendar}
        calendars={calendars}
        yearConfig={activeYearConfig}
        entry={activeEditingEntry}
        entries={entries}
        courseTeachers={courseTeachers}
        teacherEntries={teacherEntries}
        initialTargetTeacherId={editorTarget?.initialTeacherId}
        standards={standards}
        labEquipment={labEquipment}
        canEditLabEquipment={canEditLabEquipment}
        ngssFilter={ngssFilter}
        onClose={() => setEditorTarget(null)}
        onCreateLabEquipment={(data) =>
          runWithSync(() => createLabEquipmentItem(user, data), {
            inlineErrorHandling: true,
          })
        }
        onUpdateLabEquipment={(itemId, data) =>
          runWithSync(() => updateLabEquipmentItem(user, itemId, data), {
            inlineErrorHandling: true,
          })
        }
        onDeleteLabEquipment={(itemId) =>
          runWithSync(() => deleteLabEquipmentItem(itemId), {
            inlineErrorHandling: true,
          })
        }
        onSeedStarterLabEquipment={(labRoom: LabRoomId) =>
          runWithSync(
            () => seedStarterLabEquipmentItems(user, labRoom, labEquipment),
            { inlineErrorHandling: true }
          )
        }
        onSaveSingleDay={(
          date,
          topic,
          notes,
          dayTag,
          standardIds,
          lab?: EntryLabSelection,
          dateLocked?: boolean,
          links?: LessonLink[]
        ) =>
          editingCalendar
            ? runWithSync(
                () =>
                  saveEntry(
                    user,
                    editingCalendar.id,
                    date,
                    topic,
                    notes,
                    dayTag,
                    standardIds,
                    activeSchoolYear,
                    {
                      calendarEntries: entries.filter(
                        (e) => e.calendarId === editingCalendar.id
                      ),
                      calendarTeacherEntries: teacherEntries.filter(
                        (te) => te.calendarId === editingCalendar.id
                      ),
                      calendarStandards: standards.filter(
                        (s) => s.calendarId === editingCalendar.id
                      ),
                    },
                    lab,
                    dateLocked,
                    links
                  ),
                { inlineErrorHandling: true }
              )
            : Promise.resolve()
        }
        onApplyRange={(
          dates,
          topic,
          notes,
          dayTag,
          standardIds,
          clearDates,
          lab?: EntryLabSelection,
          dateLocked?: boolean,
          links?: LessonLink[]
        ) =>
          editingCalendar
            ? runWithSync(
                () =>
                  applyEntryToDateRange(
                    user,
                    editingCalendar.id,
                    dates,
                    topic,
                    notes,
                    dayTag,
                    standardIds,
                    activeSchoolYear,
                    {
                      calendarEntries: entries.filter(
                        (e) => e.calendarId === editingCalendar.id
                      ),
                      calendarTeacherEntries: teacherEntries.filter(
                        (te) => te.calendarId === editingCalendar.id
                      ),
                      calendarStandards: standards.filter(
                        (s) => s.calendarId === editingCalendar.id
                      ),
                    },
                    clearDates,
                    lab,
                    dateLocked,
                    links
                  ),
                { inlineErrorHandling: true }
              )
            : Promise.resolve()
        }
        onDeleteDay={(date) =>
          editingCalendar
            ? runWithSync(
                () =>
                  deleteEntry(editingCalendar.id, date, user, {
                    calendarEntries: entries.filter(
                      (e) => e.calendarId === editingCalendar.id
                    ),
                    calendarTeacherEntries: teacherEntries.filter(
                      (te) => te.calendarId === editingCalendar.id
                    ),
                    calendarStandards: standards.filter(
                      (s) => s.calendarId === editingCalendar.id
                    ),
                  }),
                { inlineErrorHandling: true }
              )
            : Promise.resolve()
        }
        onDeleteSeries={(dates) =>
          editingCalendar
            ? runWithSync(
                () =>
                  deleteEntriesRange(editingCalendar.id, dates, user, {
                    calendarEntries: entries.filter(
                      (e) => e.calendarId === editingCalendar.id
                    ),
                    calendarTeacherEntries: teacherEntries.filter(
                      (te) => te.calendarId === editingCalendar.id
                    ),
                    calendarStandards: standards.filter(
                      (s) => s.calendarId === editingCalendar.id
                    ),
                  }),
                { inlineErrorHandling: true }
              )
            : Promise.resolve()
        }
        onSaveTeacherSingleDay={(
          teacherId,
          date,
          topic,
          notes,
          dayTag,
          standardIds,
          lab?: EntryLabSelection,
          dateLocked?: boolean,
          links?: LessonLink[]
        ) =>
          editingCalendar
            ? runWithSync(
                () =>
                  saveTeacherEntry(
                    user,
                    editingCalendar.id,
                    teacherId,
                    date,
                    topic,
                    notes,
                    dayTag,
                    standardIds,
                    activeSchoolYear,
                    lab,
                    dateLocked,
                    links,
                    {
                      calendarEntries: entries.filter(
                        (e) => e.calendarId === editingCalendar.id
                      ),
                      calendarTeacherEntries: teacherEntries.filter(
                        (te) => te.calendarId === editingCalendar.id
                      ),
                      calendarStandards: standards.filter(
                        (s) => s.calendarId === editingCalendar.id
                      ),
                      teacherOwnerEmail: courseTeacherOwnerById.get(teacherId),
                    },
                    courseTeacherOwnerById.get(teacherId)
                  ),
                { inlineErrorHandling: true }
              )
            : Promise.resolve()
        }
        onApplyTeacherRange={(
          teacherId,
          dates,
          topic,
          notes,
          dayTag,
          standardIds,
          clearDates,
          lab?: EntryLabSelection,
          dateLocked?: boolean,
          links?: LessonLink[]
        ) =>
          editingCalendar
            ? runWithSync(
                () =>
                  applyTeacherEntryToDateRange(
                    user,
                    editingCalendar.id,
                    teacherId,
                    dates,
                    topic,
                    notes,
                    dayTag,
                    standardIds,
                    activeSchoolYear,
                    clearDates,
                    lab,
                    dateLocked,
                    links,
                    {
                      calendarEntries: entries.filter(
                        (e) => e.calendarId === editingCalendar.id
                      ),
                      calendarTeacherEntries: teacherEntries.filter(
                        (te) => te.calendarId === editingCalendar.id
                      ),
                      calendarStandards: standards.filter(
                        (s) => s.calendarId === editingCalendar.id
                      ),
                      teacherOwnerEmail: courseTeacherOwnerById.get(teacherId),
                    },
                    courseTeacherOwnerById.get(teacherId)
                  ),
                { inlineErrorHandling: true }
              )
            : Promise.resolve()
        }
        onDeleteTeacherDay={(teacherId, date) =>
          editingCalendar
            ? runWithSync(
                () =>
                  deleteTeacherEntry(editingCalendar.id, teacherId, date, user, {
                    calendarEntries: entries.filter(
                      (e) => e.calendarId === editingCalendar.id
                    ),
                    calendarTeacherEntries: teacherEntries.filter(
                      (te) => te.calendarId === editingCalendar.id
                    ),
                    calendarStandards: standards.filter(
                      (s) => s.calendarId === editingCalendar.id
                    ),
                  }),
                { inlineErrorHandling: true }
              )
            : Promise.resolve()
        }
        onDeleteTeacherSeries={(teacherId, dates) =>
          editingCalendar
            ? runWithSync(
                () =>
                  deleteTeacherEntriesRange(
                    editingCalendar.id,
                    teacherId,
                    dates,
                    user,
                    {
                      calendarEntries: entries.filter(
                        (e) => e.calendarId === editingCalendar.id
                      ),
                      calendarTeacherEntries: teacherEntries.filter(
                        (te) => te.calendarId === editingCalendar.id
                      ),
                      calendarStandards: standards.filter(
                        (s) => s.calendarId === editingCalendar.id
                      ),
                    }
                  ),
                { inlineErrorHandling: true }
              )
            : Promise.resolve()
        }
        onMoveEntryLayer={({ source, destination, days }) =>
          editingCalendar
            ? runWithSync(
                () =>
                  moveCalendarEntriesBetweenLayers({
                    user,
                    calendarId: editingCalendar.id,
                    schoolYear: activeSchoolYear,
                    source:
                      source === 'shared'
                        ? { kind: 'shared' }
                        : {
                            kind: 'teacher',
                            teacherId: source,
                            ownerEmail: courseTeacherOwnerById.get(source),
                          },
                    destination:
                      destination === 'shared'
                        ? { kind: 'shared' }
                        : {
                            kind: 'teacher',
                            teacherId: destination,
                            ownerEmail: courseTeacherOwnerById.get(destination),
                          },
                    days,
                    context: {
                      calendarEntries: entries.filter(
                        (e) => e.calendarId === editingCalendar.id
                      ),
                      calendarTeacherEntries: teacherEntries.filter(
                        (te) => te.calendarId === editingCalendar.id
                      ),
                      calendarStandards: standards.filter(
                        (s) => s.calendarId === editingCalendar.id
                      ),
                    },
                  }),
                { inlineErrorHandling: true }
              )
            : Promise.resolve()
        }
      />

      <CourseTeachersModal
        open={Boolean(isAdmin && teacherModalCalendar)}
        isAdmin={isAdmin}
        calendar={teacherModalCalendar}
        yearConfig={activeYearConfig}
        courseTeachers={courseTeachers}
        teacherEntries={teacherEntries}
        lessonDockItems={lessonDockItems}
        staffProfiles={staffProfiles}
        onClose={() => setTeacherModalCalendarId(null)}
        onToggleSubCalendars={(enabled) =>
          teacherModalCalendar
            ? runWithSync(
                () =>
                  toggleCourseTeacherSubCalendars(
                    user,
                    teacherModalCalendar.id,
                    enabled
                  ),
                { inlineErrorHandling: true }
              )
            : Promise.resolve()
        }
        onCreateCourseTeacher={(data) =>
          runWithSync(() => createCourseTeacher(user, data), {
            inlineErrorHandling: true,
          })
        }
        onUpdateCourseTeacher={(teacherDocId, data) =>
          runWithSync(
            () =>
              updateCourseTeacher(user, teacherDocId, {
                ...data,
                schoolYear: activeSchoolYear,
              }),
            {
              inlineErrorHandling: true,
            }
          )
        }
        onDeleteCourseTeacher={(teacherDocId) =>
          runWithSync(
            () => deleteCourseTeacher(teacherDocId, activeSchoolYear),
            { inlineErrorHandling: true }
          )
        }
      />

      <GlobalSearchModal
        open={globalSearchOpen}
        onClose={() => setGlobalSearchOpen(false)}
        yearConfig={activeYearConfig}
        calendars={calendars}
        standards={standards}
        entries={entries}
        courseTeachers={courseTeachers}
        teacherEntries={teacherEntries}
        schoolEvents={schoolEvents}
        onSelectCourseTab={(calId, tab) => {
          setEditorTarget(null);
          handleSelectCourse(calId, tab);
        }}
        onJumpToDay={(calId, dateStr, targetTeacherId) => {
          handleSelectCourse(calId, 'calendar');
          setMonthKey(dateStr.slice(0, 7));
          if (targetTeacherId && targetTeacherId !== 'shared') {
            setViewTeacherIdByCal((prev) => ({
              ...prev,
              [calId]: targetTeacherId,
            }));
          } else if (targetTeacherId === 'shared') {
            setViewTeacherIdByCal((prev) => ({
              ...prev,
              [calId]: '__shared__',
            }));
          }
          setEditorTarget({
            calendarId: calId,
            dateStr,
            initialTeacherId: targetTeacherId,
          });
        }}
        onJumpToSchoolEvent={(dateStr, eventId) => {
          setEditorTarget(null);
          setActiveTab('school');
          setMonthKey(dateStr.slice(0, 7));
          setSchoolJumpTarget({ dateStr, eventId });
        }}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <PacingWorkspace />
    </ErrorBoundary>
  );
}

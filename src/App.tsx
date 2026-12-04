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
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AuthGate } from './components/AuthGate';
import { CalendarView } from './components/CalendarView';
import { ComparisonView } from './components/ComparisonView';
import { CoverageSummaryView } from './components/CoverageSummaryView';
import { DayEditorDrawer } from './components/DayEditorDrawer';
import { ErrorBoundary } from './components/ErrorBoundary';
import { HeaderBar } from './components/HeaderBar';
import { LandingDirectoryView } from './components/LandingDirectoryView';
import { SettingsView } from './components/SettingsView';
import { StandardsTriageView } from './components/StandardsTriageView';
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
  applyBatchEntryOperations,
  applyEntryToDateRange,
  bulkImportStandards,
  clearCalendarStandards,
  consolidateLegacyPeComboCourses,
  copyCoursePacingFromPriorYear,
  createCustomCalendar,
  createNewSchoolYear,
  createStandard,
  deleteCalendar,
  deleteEntriesRange,
  deleteEntry,
  deleteSchoolYear,
  deleteStandard,
  exportFullBackupPayload,
  fetchYearBundle,
  grantAdminAccess,
  importFullBackupPayload,
  resetStandardPacingAndEntries,
  revokeAdminByEmail,
  revokeAdminByUid,
  saveEntry,
  saveSchoolYearConfig,
  seedInitialDataIfNeeded,
  updateCalendarDetails,
  updateCalendarTeachers,
  updateStandard,
  updateStandardPacingPlan,
  updateStandardType,
  upsertStaffProfile,
  type BatchEntryOperation,
  type PacingAdjustmentDecision,
} from './services/pacingService';
import type {
  AdminDoc,
  AdminEmailDoc,
  CalendarCategory,
  CalendarDoc,
  EntryDoc,
  NgssFilter,
  SchoolYearConfigDoc,
  StaffProfileDoc,
  StandardDoc,
  SyncState,
  ViewTab,
} from './types/pacing';
import {
  buildDefaultSchoolYearConfig,
  buildSchoolYearMonths,
  getCourseKey,
  getDefaultMonthKey,
} from './utils/calendarUtils';

function PacingWorkspace() {
  const [authLoading, setAuthLoading] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [domainBlockedEmail, setDomainBlockedEmail] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);

  const [dataLoading, setDataLoading] = useState(false);
  const [fatalError, setFatalError] = useState<Error | null>(null);

  const [activeSchoolYear, setActiveSchoolYear] = useState<string>(SCHOOL_YEAR);
  const [schoolYearsDocs, setSchoolYearsDocs] = useState<SchoolYearConfigDoc[]>([]);
  const [calendars, setCalendars] = useState<CalendarDoc[]>([]);
  const [standards, setStandards] = useState<StandardDoc[]>([]);
  const [entries, setEntries] = useState<EntryDoc[]>([]);
  const [admins, setAdmins] = useState<AdminDoc[]>([]);
  const [adminEmails, setAdminEmails] = useState<AdminEmailDoc[]>([]);
  const [staffProfiles, setStaffProfiles] = useState<StaffProfileDoc[]>([]);

  const [selectedCalendarId, setSelectedCalendarId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ViewTab>('home');
  const [monthKey, setMonthKey] = useState<string>(() => getDefaultMonthKey());
  const [showWeekends, setShowWeekends] = useState<boolean>(false);
  const [ngssFilter, setNgssFilter] = useState<NgssFilter>('integrated');
  const [editingDateStr, setEditingDateStr] = useState<string | null>(null);
  const [syncState, setSyncState] = useState<SyncState>('idle');

  const syncTimerRef = useRef<number | null>(null);
  const preferredCourseKeyRef = useRef<string | null>(null);
  const peConsolidatedYearsRef = useRef<Set<string>>(new Set());
  const peConsolidationInFlightRef = useRef<Set<string>>(new Set());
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

  // Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setAuthError(null);
      if (!nextUser) {
        clearCachedSheetsAccessToken();
        setUser(null);
        setDomainBlockedEmail(null);
        setIsAdmin(false);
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
        setAuthLoading(false);
        return;
      }

      setDomainBlockedEmail(null);
      setUser(nextUser);
      void upsertStaffProfile(nextUser);

      // Determine admin role via bootstrap email, /admins/{uid}, or /adminEmails/{email}
      const lowerEmail = nextUser.email?.toLowerCase() || '';
      const isBootstrap = lowerEmail === BOOTSTRAP_ADMIN_EMAIL.toLowerCase();
      if (isBootstrap) {
        setIsAdmin(true);
      } else {
        let granted = false;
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
        setIsAdmin(granted);
      }

      setAuthLoading(false);
    });

    return () => unsub();
  }, []);

  // Seed default 2026-2027 once & listen to schoolYears + admin directory
  useEffect(() => {
    if (!user) {
      setSchoolYearsDocs([]);
      setAdmins([]);
      setAdminEmails([]);
      setStaffProfiles([]);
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

    let unsubAdmins: (() => void) | undefined;
    let unsubAdminEmails: (() => void) | undefined;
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

      unsubStaffProfiles = onSnapshot(
        collection(db, 'staffProfiles'),
        (snap) => {
          setStaffProfiles(snap.docs.map((d) => d.data() as StaffProfileDoc));
        },
        () => {
          // Non-fatal if staffProfiles list is restricted
        }
      );
    }

    return () => {
      cancelled = true;
      unsubYears();
      if (unsubAdmins) unsubAdmins();
      if (unsubAdminEmails) unsubAdminEmails();
      if (unsubStaffProfiles) unsubStaffProfiles();
    };
  }, [user, isAdmin]);

  // Real-time listeners scoped to activeSchoolYear
  useEffect(() => {
    if (!user) {
      setCalendars([]);
      setStandards([]);
      setEntries([]);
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
          .map((d) => ({ ...(d.data() as Omit<StandardDoc, 'id'>), id: d.id }))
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

    return () => {
      unsubCalendars();
      unsubStandards();
      unsubEntries();
    };
  }, [user, activeSchoolYear]);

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
      setEditingDateStr(null);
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
      setEditingDateStr(null);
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

  const activeEditingEntry = useMemo(() => {
    if (!editingDateStr || !selectedCalendar) return undefined;
    return entries.find(
      (e) => e.calendarId === selectedCalendar.id && e.date === editingDateStr
    );
  }, [entries, editingDateStr, selectedCalendar]);

  const handleCopyCoursePacing = useCallback(
    async (sourceSchoolYear: string, targetStartDate: string): Promise<number> => {
      if (!user || !selectedCalendar) return 0;
      return runWithSync(async () => {
        const sourceBundle = await fetchYearBundle(sourceSchoolYear);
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
        });
      });
    },
    [user, selectedCalendar, activeSchoolYear, activeYearConfig, standards, runWithSync]
  );

  const handleDownloadBackup = useCallback(async () => {
    const payload = await exportFullBackupPayload();
    const json = JSON.stringify(payload, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const stamp = new Date().toISOString().slice(0, 10);
    link.href = url;
    link.download = `gonzales-pacing-backup-${stamp}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }, []);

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
          setEditingDateStr(null);
          setActiveTab(tab);
        }}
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
            onSelectCourse={(calId, targetTab = 'calendar') =>
              handleSelectCourse(calId, targetTab)
            }
            onJumpToCourseDate={(calId, dateStr) => {
              handleSelectCourse(calId, 'calendar');
              setMonthKey(dateStr.slice(0, 7));
              setEditingDateStr(dateStr);
            }}
            onOpenSettings={() => setActiveTab('settings')}
            onOpenCompare={() => setActiveTab('compare')}
          />
        ) : effectiveTab === 'calendar' ? (
          <CalendarView
            user={user}
            calendar={selectedCalendar}
            yearConfig={activeYearConfig}
            availableSchoolYears={availableSchoolYears}
            entries={entries}
            standards={standards}
            monthKey={monthKey}
            onChangeMonth={setMonthKey}
            showWeekends={showWeekends}
            onToggleWeekends={() => setShowWeekends((prev) => !prev)}
            ngssFilter={ngssFilter}
            onChangeNgssFilter={setNgssFilter}
            syncState={syncState}
            onSelectDate={setEditingDateStr}
            onCopyCoursePacing={handleCopyCoursePacing}
            onUpdateCalendarTeachers={(teachers) =>
              selectedCalendar
                ? runWithSync(
                    () => updateCalendarTeachers(user, selectedCalendar.id, teachers),
                    { inlineErrorHandling: true }
                  )
                : Promise.resolve()
            }
          />
        ) : effectiveTab === 'triage' ? (
          <StandardsTriageView
            calendar={selectedCalendar}
            calendars={calendars}
            standards={standards}
            entries={entries}
            ngssFilter={ngssFilter}
            onChangeNgssFilter={setNgssFilter}
            syncState={syncState}
            onQuickClassify={(standardId, nextType) =>
              runWithSync(() => updateStandardType(user, standardId, nextType))
            }
            onCreateStandard={(calendarId, data) =>
              runWithSync(() =>
                createStandard(user, calendarId, data, activeSchoolYear)
              )
            }
            onUpdateStandard={(standardId, data) =>
              runWithSync(() => updateStandard(user, standardId, data))
            }
            onUpdatePacingPlan={(standardId, plannedDays, pacingNote) =>
              runWithSync(() =>
                updateStandardPacingPlan(user, standardId, plannedDays, pacingNote)
              )
            }
            onDeleteStandard={(standardId) =>
              runWithSync(() => deleteStandard(standardId))
            }
            onClearAllStandards={(standardIds) =>
              runWithSync(() => clearCalendarStandards(standardIds))
            }
            onBulkImport={(calendarId, rows, mode) => {
              const existingIds = standards
                .filter((s) => s.calendarId === calendarId)
                .map((s) => s.id);
              return runWithSync(() =>
                bulkImportStandards(
                  user,
                  calendarId,
                  rows,
                  mode,
                  existingIds,
                  activeSchoolYear
                ).then(() => undefined)
              );
            }}
          />
        ) : effectiveTab === 'overview' ? (
          <YearOverviewView
            calendar={selectedCalendar}
            yearConfig={activeYearConfig}
            standards={standards}
            entries={entries}
            ngssFilter={ngssFilter}
            onChangeNgssFilter={setNgssFilter}
            onJumpToDate={(dateStr) => {
              const targetMonth = dateStr.slice(0, 7);
              setMonthKey(targetMonth);
              setActiveTab('calendar');
              setEditingDateStr(dateStr);
            }}
            onOpenDistrictSettings={() => setActiveTab('settings')}
            onUpdatePacingPlan={(standardId, plannedDays, pacingNote) =>
              runWithSync(() =>
                updateStandardPacingPlan(user, standardId, plannedDays, pacingNote)
              )
            }
            onResetStandardRecord={(standardId, options) =>
              selectedCalendar
                ? runWithSync(() =>
                    resetStandardPacingAndEntries(
                      user,
                      selectedCalendar.id,
                      standardId,
                      entries,
                      options
                    )
                  )
                : Promise.resolve()
            }
          />
        ) : effectiveTab === 'coverage' ? (
          <CoverageSummaryView
            calendar={selectedCalendar}
            yearConfig={activeYearConfig}
            standards={standards}
            entries={entries}
            ngssFilter={ngssFilter}
            onChangeNgssFilter={setNgssFilter}
            onJumpToDate={(dateStr) => {
              const targetMonth = dateStr.slice(0, 7);
              setMonthKey(targetMonth);
              setActiveTab('calendar');
              setEditingDateStr(dateStr);
            }}
          />
        ) : effectiveTab === 'compare' ? (
          <ComparisonView
            availableSchoolYears={availableSchoolYears}
            defaultYearA={activeSchoolYear}
            defaultCalendarIdA={selectedCalendarId}
            onOpenNewYearSettings={() => setActiveTab('settings')}
          />
        ) : (
          <SettingsView
            user={user}
            isAdmin={isAdmin}
            activeSchoolYear={activeSchoolYear}
            availableSchoolYears={availableSchoolYears}
            yearConfig={activeYearConfig}
            calendars={calendars}
            standards={standards}
            entries={entries}
            admins={admins}
            adminEmails={adminEmails}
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
            onDownloadBackup={handleDownloadBackup}
            onImportBackup={(payload, mode) =>
              runWithSync(() => importFullBackupPayload(user, payload, mode), {
                inlineErrorHandling: true,
              })
            }
          />
        )}
      </main>

      <DayEditorDrawer
        dateStr={editingDateStr}
        calendar={selectedCalendar}
        yearConfig={activeYearConfig}
        entry={activeEditingEntry}
        entries={entries}
        standards={standards}
        ngssFilter={ngssFilter}
        onClose={() => setEditingDateStr(null)}
        onUpdateCalendarTeachers={(teachers) =>
          selectedCalendar
            ? runWithSync(
                () => updateCalendarTeachers(user, selectedCalendar.id, teachers),
                { inlineErrorHandling: true }
              )
            : Promise.resolve()
        }
        onSaveSingleDay={(date, topic, notes, dayTag, standardIds, pacingDecisions) =>
          selectedCalendar
            ? runWithSync(() =>
                saveEntry(
                  user,
                  selectedCalendar.id,
                  date,
                  topic,
                  notes,
                  dayTag,
                  standardIds,
                  activeSchoolYear,
                  {
                    calendarEntries: entries.filter(
                      (e) => e.calendarId === selectedCalendar.id
                    ),
                    calendarStandards: standards.filter(
                      (s) => s.calendarId === selectedCalendar.id
                    ),
                    pacingDecisions,
                  }
                )
              )
            : Promise.resolve()
        }
        onApplyRange={(
          dates,
          topic,
          notes,
          dayTag,
          standardIds,
          pacingDecisions,
          clearDates
        ) =>
          selectedCalendar
            ? runWithSync(() =>
                applyEntryToDateRange(
                  user,
                  selectedCalendar.id,
                  dates,
                  topic,
                  notes,
                  dayTag,
                  standardIds,
                  activeSchoolYear,
                  {
                    calendarEntries: entries.filter(
                      (e) => e.calendarId === selectedCalendar.id
                    ),
                    calendarStandards: standards.filter(
                      (s) => s.calendarId === selectedCalendar.id
                    ),
                    pacingDecisions,
                  },
                  clearDates
                )
              )
            : Promise.resolve()
        }
        onApplyBatchOps={(ops: BatchEntryOperation[], pacingDecisions) =>
          selectedCalendar
            ? runWithSync(() =>
                applyBatchEntryOperations(
                  user,
                  selectedCalendar.id,
                  ops,
                  activeSchoolYear,
                  {
                    calendarEntries: entries.filter(
                      (e) => e.calendarId === selectedCalendar.id
                    ),
                    calendarStandards: standards.filter(
                      (s) => s.calendarId === selectedCalendar.id
                    ),
                    pacingDecisions,
                  }
                )
              )
            : Promise.resolve()
        }
        onDeleteDay={(date, pacingDecisions) =>
          selectedCalendar
            ? runWithSync(() =>
                deleteEntry(selectedCalendar.id, date, user, {
                  calendarEntries: entries.filter(
                    (e) => e.calendarId === selectedCalendar.id
                  ),
                  calendarStandards: standards.filter(
                    (s) => s.calendarId === selectedCalendar.id
                  ),
                  pacingDecisions,
                })
              )
            : Promise.resolve()
        }
        onDeleteSeries={(dates, pacingDecisions) =>
          selectedCalendar
            ? runWithSync(() =>
                deleteEntriesRange(selectedCalendar.id, dates, user, {
                  calendarEntries: entries.filter(
                    (e) => e.calendarId === selectedCalendar.id
                  ),
                  calendarStandards: standards.filter(
                    (s) => s.calendarId === selectedCalendar.id
                  ),
                  pacingDecisions,
                })
              )
            : Promise.resolve()
        }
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

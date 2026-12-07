# Security Specification & Payload-First TDD

## 1. Data Invariants
1. **Authentication & Verification**: Only authenticated users with `request.auth.token.email_verified == true` and an `@gonzales.k12.ca.us` email address (`request.auth.token.email.lower().split('@')[1] == 'gonzales.k12.ca.us'`) may read or write any pacing data.
2. **Strict Schema Enforcement**: Every document in `schoolYears`, `calendars`, `standards`, `entries`, `courseTeachers`, `teacherEntries`, `courseUnits`, `labEquipment`, `lessonDockItems`, `admins`, `adminEmails`, `scienceTeacherEmails`, and `staffProfiles` must pass strict `hasAll` and `hasOnly` key checks, exact type checks, and explicit string/list `.size()` bounds. No shadow/ghost fields are permitted. No staff emails or PII are stored in `courseTeachers`, `teacherEntries`, or `courseUnits`. Lesson `links` on entries/dock items must strictly match `https?://.+` (max 8 links).
3. **Referential Integrity & Multi-Year Format**: Every `standards`, `entries`, `courseTeachers`, `courseUnits`, and `lessonDockItems` document created must reference an existing parent document in `/calendars/{calendarId}` (`exists(...)`), every `teacherEntries` document created must reference BOTH `/calendars/{calendarId}` and `/courseTeachers/{teacherId}`, and `schoolYear` must match `^20[2-4][0-9]-20[2-4][0-9]$`.
4. **Immutable Ownership & Temporal Integrity**: `updatedAt`, `createdAt`, `lastSeenAt`, and active `verifiedAt` writes must strictly equal `request.time`. `updatedByUid` and active `verifiedByUid` writes must strictly equal `request.auth.uid`. Parent keys (`calendarId`, `teacherId`, `date`, `schoolYear`, `createdByUid`) cannot be mutated across documents on update.
5. **Admin & Science Teacher Privilege Boundaries**: Only verified admins (`pdietrich@gonzales.k12.ca.us`, `/admins/{uid}`, or `/adminEmails/{email}`) may edit `schoolYears` Q1–Q4 / PD / holiday / break schedules, create subsequent school years (`2027-2028+`), create/delete custom calendars, or grant/revoke `/admins`, `/adminEmails`, and `/scienceTeacherEmails` records. Regular staff cannot self-escalate to `/admins`, `/adminEmails`, or `/scienceTeacherEmails` and can only write their own `/staffProfiles/{request.auth.uid}` record. Non-science staff may read `/labEquipment`, while only designated Science teachers (`/scienceTeacherEmails/{email}`) and Admins may create, update, or delete `/labEquipment` items. Verified staff may manage pacing `entries`, `courseUnits`, `lessonDockItems`, `courseTeachers`, and `teacherEntries`.
6. **Query Enforcer**: All `list` operations on `schoolYears`, `calendars`, `standards`, `entries`, `courseTeachers`, `teacherEntries`, `courseUnits`, and `lessonDockItems` enforce `resource.data.schoolYear >= '2020'` directly in the rule, and `labEquipment` enforces `resource.data.labRoom in ['6th-lab', '7-8-lab']` directly in the rule (no blanket `allow read: if isSignedIn()`).
7. **Google Sheets OAuth Token Hygiene**: The `https://www.googleapis.com/auth/spreadsheets` OAuth access token is requested only on explicit export click, kept strictly in memory (`cachedSheetsAccessToken` in `src/lib/firebase.ts`), and cleared on sign-out.

## 2. The "Dirty Dozen+" Adversarial Payloads
1. **Unauthenticated Read/Write**: Unauthenticated request attempting `get` or `create` on `/entries/6th-grade-math__2026-09-14`.
2. **Unverified Email Spoofing**: Authenticated user with `email_verified: false` claiming admin email `pdietrich@gonzales.k12.ca.us`.
3. **Self-Admin / Role Privilege Escalation**: Non-admin staff member attempting `create` on `/admins/{theirUid}`, `/adminEmails/{theirEmail}`, or `/scienceTeacherEmails/{theirEmail}`.
4. **Shadow / Ghost Field Injection**: Staff creating a standard with an extra `isApproved: true` field not in `hasOnly`.
5. **Orphaned Standard Creation**: Staff creating a standard pointing to `calendarId: "non-existent-course"`.
6. **Orphaned Entry Creation**: Staff creating an entry pointing to `calendarId: "fake-calendar"`.
7. **Timestamp Forgery**: Staff writing `updatedAt: new Date('2020-01-01')` or forged `verifiedAt` instead of `request.time`.
8. **Author UID Spoofing**: Staff writing `updatedByUid: "another-teacher-uid"` or `verifiedByUid: "another-teacher-uid"`.
9. **ID Poisoning / Denial of Wallet**: Staff writing a 500-character document ID or 5,000-character `topic` string on an entry.
10. **Invalid Enum Injection**: Staff setting standard `type: "super-essential"`, `ngssModel: "invalid"`, non-student day `type: "snow-day"`, `labRoom: "chemistry-99"`, or `colorKey: "neon"`.
11. **Unbounded Array Injection**: Staff writing an entry with 50 `standardIds`, 50 `labEquipmentIds`, >8 `links`, or >120 `nonStudentDays`.
12. **Blanket Unscoped List Query**: Client querying `collection(db, 'entries')` or `collection(db, 'courseUnits')` without a `schoolYear` filter.
13. **Domain Bypass**: Verified Google account outside `@gonzales.k12.ca.us` attempting read/write.
14. **Non-Admin District Calendar Tampering**: Non-admin staff attempting `update` on `/schoolYears/2026-2027` or creating `/schoolYears/2027-2028`.
15. **Staff Profile Impersonation**: Staff attempting `create`/`update` on `/staffProfiles/{anotherUid}`.
16. **Invalid Planned / Verified Days / Note**: Staff attempting to write `plannedDays: -5`, `verifiedDays: 999`, or >500 char `pacingNote`.
17. **Non-Science Staff Lab Equipment Write / Invalid Quantity**: Non-science staff attempting to create/update/delete `/labEquipment/{itemId}`.
18. **Orphaned / Oversized Lesson Dock Item or Non-Bool DateLock**: Missing `calendarId` or non-bool `dateLocked`.
19. **Orphaned Teacher Entry / Invalid Color or Teacher Key**: Missing `teacherId` or invalid `colorKey`.
20. **Unsafe Lesson Link Scheme / Inverted Unit Dates**: Staff writing `javascript:alert(1)` in `links`, or `endDate < startDate` on `/courseUnits/{unitId}`.

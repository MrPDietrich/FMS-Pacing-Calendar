# Security Specification & Payload-First TDD

## 1. Data Invariants
1. **Authentication & Verification**: Only authenticated users with `request.auth.token.email_verified == true` and an `@gonzales.k12.ca.us` email address (`request.auth.token.email.lower().split('@')[1] == 'gonzales.k12.ca.us'`) may read or write any pacing data.
2. **Strict Schema Enforcement**: Every document in `schoolYears`, `calendars`, `standards`, `entries`, `admins`, `adminEmails`, and `staffProfiles` must pass strict `hasAll` and `hasOnly` key checks, exact type checks, and explicit string/list `.size()` bounds. No shadow/ghost fields are permitted.
3. **Referential Integrity & Multi-Year Format**: Every `standards` and `entries` document created must reference an existing parent document in `/calendars/{calendarId}` (`exists(...)`), and `schoolYear` must match `^20[2-4][0-9]-20[2-4][0-9]$`.
4. **Immutable Ownership & Temporal Integrity**: `updatedAt`, `createdAt`, and `lastSeenAt` must strictly equal `request.time`. `updatedByUid` must strictly equal `request.auth.uid`. Parent keys (`calendarId`, `date`, `schoolYear`, `createdByUid`) cannot be mutated across documents on update.
5. **Admin Privilege Boundaries**: Only verified admins (`pdietrich@gonzales.k12.ca.us`, `/admins/{uid}`, or `/adminEmails/{email}`) may edit `schoolYears` Q1–Q4 / PD / holiday / break schedules, create subsequent school years (`2027-2028+`), create/delete custom calendars, or grant/revoke admin records. Regular staff cannot self-escalate to `/admins/{uid}` or `/adminEmails/{email}` and can only write their own `/staffProfiles/{request.auth.uid}` record.
6. **Query Enforcer**: All `list` operations on `schoolYears`, `calendars`, `standards`, and `entries` enforce `resource.data.schoolYear >= '2020'` directly in the rule (no blanket `allow read: if isSignedIn()`).
7. **Google Sheets OAuth Token Hygiene**: The `https://www.googleapis.com/auth/spreadsheets` OAuth access token is requested only on explicit export click, kept strictly in memory (`cachedSheetsAccessToken` in `src/lib/firebase.ts`), and cleared on sign-out.

## 2. The "Dirty Dozen+" Adversarial Payloads
1. **Unauthenticated Read/Write**: Unauthenticated request attempting `get` or `create` on `/entries/6th-grade-math__2026-09-14`.
2. **Unverified Email Spoofing**: Authenticated user with `email_verified: false` claiming admin email `pdietrich@gonzales.k12.ca.us`.
3. **Self-Admin Privilege Escalation**: Non-admin staff member attempting `create` on `/admins/{theirUid}` or `/adminEmails/{theirEmail}` to grant themselves admin rights.
4. **Shadow / Ghost Field Injection**: Staff creating a standard with an extra `isApproved: true` field not in `hasOnly`.
5. **Orphaned Standard Creation**: Staff creating a standard pointing to `calendarId: "non-existent-course"`.
6. **Orphaned Entry Creation**: Staff creating an entry pointing to `calendarId: "fake-calendar"`.
7. **Timestamp Forgery**: Staff writing `updatedAt: new Date('2020-01-01')` instead of `request.time`.
8. **Author UID Spoofing**: Staff writing `updatedByUid: "another-teacher-uid"` instead of `request.auth.uid`.
9. **ID Poisoning / Denial of Wallet**: Staff writing a 500-character document ID or 5,000-character `topic` string on an entry.
10. **Invalid Enum Injection**: Staff setting standard `type: "super-essential"`, `ngssModel: "invalid"`, or non-student day `type: "snow-day"`.
11. **Unbounded Array Injection**: Staff writing an entry with 50 `standardIds` (exceeding max 30) or >120 `nonStudentDays` on `/schoolYears/{year}`.
12. **Blanket Unscoped List Query**: Client querying `collection(db, 'entries')` without a `schoolYear` filter (`>= '2020'` or `== activeSchoolYear`).
13. **Domain Bypass**: Verified Google account outside `@gonzales.k12.ca.us` (e.g., `@gmail.com`) attempting read/write.
14. **Non-Admin District Calendar Tampering**: Non-admin staff attempting `update` on `/schoolYears/2026-2027` to alter Quarter dates or Holidays/PD days, or creating `/schoolYears/2027-2028`.
15. **Staff Profile Impersonation**: Staff attempting `create`/`update` on `/staffProfiles/{anotherUid}` or spoofing another staff member's email.
16. **Invalid Planned Days / Oversized Pacing Note**: Staff attempting to write `plannedDays: -5`, `plannedDays: 999`, or a 1,000-character `pacingNote` on `/standards/{standardId}`.

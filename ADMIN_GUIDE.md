# Administrator User Guide — Pacing Calendar & Essential Standards Tracker

This guide covers administrator-only tools for setting up school years, grading periods, holidays/PD days, courses, staff admin permissions, and data backups.

---

## 1. Admin Access & Sign-In
- Sign in with your **`@gonzales.k12.ca.us`** Google account.
- **Bootstrap Admin:** `pdietrich@gonzales.k12.ca.us` has permanent primary admin access.
- All verified `@gonzales.k12.ca.us` teachers can edit daily pacing entries and standards; **only Admins** can change district dates, create/delete school years, add/delete course calendars, manage admins, or restore full backups.

---

## 2. Adding or Removing Administrators (**Settings → Administrators**)
You do **not** need a teacher's Firebase UID to make them an admin:
1. Open **Settings** and scroll to **Administrators**.
2. Either:
   - Choose a colleague who has already signed in at least once from the **Choose a signed-in staff member...** dropdown, **or**
   - Type their **`@gonzales.k12.ca.us`** email address directly.
3. Click **Grant Admin Access**.
4. To remove admin privileges later, click **Revoke** next to their email (the primary admin and your own current account cannot be revoked accidentally).

---

## 3. Setting District Grading Periods & PD / Holiday Dates
1. Go to **Settings**.
2. Confirm the **Active School Year** selected at the top is the year you want to edit.
3. Under **District Grading Periods & Non-Student Days**:
   - Set **First Calendar Month** and **Last Calendar Month** (e.g., `2026-08` to `2027-06`).
   - Enter the start and end dates for **Q1 (Sem 1)**, **Q2 (Sem 1)**, **Q3 (Sem 2)**, and **Q4 (Sem 2)**.
   - Click **Save Quarter & Month Dates**. *(This immediately updates Quarter badges, Year Overview, Coverage, and Compare Years for all staff.)*
4. Under **PD Days, Holidays & No-School Breaks**:
   - Pick a **Start Date** (and optional **End Date (Range)** for multi-day breaks like Thanksgiving, Winter Break, or Spring Break).
   - Select **Holiday**, **No School / Break**, or **PD Day (Non-Student)**.
   - Enter a short **Label** (e.g., `Spring Break` or `District PD Day`) and click **+ Add Dates**.
   - Multi-day range tools and year-to-year pacing copies automatically skip all dates listed here.
   - Click the trash icon next to any date to remove it.

---

## 4. Creating a New School Year & Rolling Over Pacing
1. Go to **Settings → School Years & Rollover**.
2. Click **+ Create New School Year**.
3. Choose the **Target School Year** (e.g., `2027-2028`) and **Copy Courses & Standards From** (e.g., `2026-2027`).
4. Pick a setup mode:
   - **Clean Slate:** Copies all course calendars and all classified standards (`Essential`, `Supporting`, `Prerequisite`, `NGSS`), leaving all calendar days blank for fresh planning.
   - **Copy Previous Year's Pacing:** Copies courses, standards, **and** shifts each day's pacing plan onto valid student school days in the new year (preserving duration and skipping weekends/holidays/breaks). Teachers can adjust dates anytime afterward.
5. Adjust the new year's default **Q1–Q4** dates right in the wizard (or edit them later in Settings) and click **Create School Year**.

---

## 5. Adding or Deleting Course Calendars & School Years
### Adding a Course
1. In **Settings → + Add Course Calendar**, enter the **Course / Calendar Name** (e.g., `7th Grade ELD`).
2. Choose its **Department Category** (`6th Grade Core`, `7th Grade Core`, `8th Grade Core`, `VAPA`, `PE`, or `SDC`).
3. Check **CA NGSS Science** if it is a Science course.
4. Click **Add Calendar**.

### Deleting a Course or School Year (Safeguarded)
1. Click **Delete** next to a course in **Settings**, or click **Delete School Year** next to a non-baseline year in the **School Years** section *(the `2026–2027` baseline year is protected from deletion)*.
2. Review the warning showing how many standards and paced calendar days will be erased.
3. Physically type **`Yes`** in the confirmation box and click **Permanently Delete**.

---

## 6. Data Safety, Backups & Restoring Data
- **Future Website / UI Updates Are Non-Destructive:** All school years, courses, standards, and teacher calendar entries are stored in Cloud Firestore (`ai-studio-9e621d2f-d272-488e-9630-86babc9f7d29`). Updating UI components, fixing bugs, or pushing updates to GitHub does **not** overwrite or delete existing data (keep `firebase-applet-config.json` intact).
- **Download Full Backup:** Go to **Settings → Full Data Backup & Restore** and click **Download Full JSON Backup** to save a complete multi-year `.json` snapshot to Google Drive or your computer.
- **Import / Restore Backup (Admin Only):**
  1. Click **Import / Restore JSON Backup** and choose a saved `.json` backup file.
  2. Review the file summary (number of school years, courses, standards, and paced days).
  3. Pick a restore mode:
     - **Restore missing items only (Recommended):** Adds back anything missing without touching or overwriting newer teacher edits.
     - **Restore & overwrite matching records:** Reverts matching courses, standards, and calendar entries back to the exact state in the backup file.
  4. Click **Restore Backup**.

---

## 7. Quick Pre-Launch Checklist (GitHub Pages)
- In **Firebase Console** (`gen-lang-client-0797135611`) → **Authentication → Settings → Authorized domains**, verify your GitHub Pages host (e.g., `<your-username>.github.io`) is listed so Google sign-in works on the live site.
- Before sharing broadly, review `firestore.rules` in the repository to verify all rules match your district's access requirements.

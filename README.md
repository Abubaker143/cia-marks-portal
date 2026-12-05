# Erode Arts and Science College — CIA Marks

A React marks-entry dashboard with an Express API and PostgreSQL storage for B.Sc. Computer Science (three years) and MCA (two years).

The portal opens in a read-only student view with year/class, semester, and subject selection. Staff login enables mark entry; correction login is required after a semester has been finalized.

## What it does

- Organizes classes by programme, year, semester, course, and student.
- Lists the B.Sc. and MCA subjects from the supplied 2025–2026 syllabus images, including Self Learning courses.
- Stores Assignment 1 and 2 (each entered out of 5), CIA 1/2/3 (each entered out of 25), Model Exam Theory (entered out of 75), and Attendance marks.
- Averages Assignment 1 and 2 for an assignment score out of 5, converts the average of the best two CIA marks to /5, and converts Model Exam Theory from /75 to /10; Attendance contributes /5 for a course total out of 25.
- Shows per-student semester totals across regular courses, excluding Self Learning.
- Keeps a Self Learning course mark sheet available while excluding its marks from the overall total.
- Saves individual subjects as drafts, then locks every subject in the selected semester when staff chooses Final Save Semester.
- Allows a finalized semester to be corrected only with the separate correction account; saving a correction re-locks the semester and logs out.
- Stores students at the programme/year level so the same cohort appears in both of its semesters.
- Imports a class roster by pasting tab-separated attendance-portal rows; the first two columns (student name and register number) are used, and attendance-status columns are ignored. Duplicate register numbers are reported instead of silently skipped.
- Exports the selected course mark sheet to CSV.

## Requirements

- Node.js 18 or later
- PostgreSQL

## Setup

1. Create a PostgreSQL database named `cia_marks`.
2. Apply the schema from the repository root:

   ```powershell
   psql -d cia_marks -f backend\schema.sql
   ```

   Re-running this schema also upgrades the earlier semester-specific student table to a year-level roster.

3. Copy `backend\.env.example` to `backend\.env` and set `DATABASE_URL`, staff credentials, and separate correction credentials. Keep this file private.
4. Seed the syllabus subjects:

   ```powershell
   psql -d cia_marks -f backend\seed-courses.sql
   ```

   The seed is safe to rerun; it updates the syllabus titles and mark scheme without deleting recorded marks.

5. Install and start the API:

   ```powershell
   cd backend
   npm install
   npm run dev
   ```

6. In another terminal, install and start the React app:

   ```powershell
   cd frontend
   npm install
   npm run dev
   ```

Open the Vite URL shown in the frontend terminal. Vite proxies `/api` requests to `http://localhost:3000`.

For production, build the frontend with `npm run build` in `frontend`, then set `$env:NODE_ENV="production"` and run `npm start` in `backend`.

The student view does not require a password and shows the selected class roster and marks to anyone who can reach the portal. Do not expose it on the public internet; use a trusted college network. Staff and correction sessions expire after eight hours. Keep `backend\.env` private.

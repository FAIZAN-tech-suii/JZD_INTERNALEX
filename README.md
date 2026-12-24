# JZD InternalEx — Operations, Task Management & Time Tracking (2.0)

Responsive internal management and daily stand-up dashboard for JZD Technologies, built on Cloudflare Workers and D1 database.

## What's New in 2.0
- **Live Task Timers**:
  - **Start / Play**: Automatically starts recording time on a task.
  - **Pause**: Pauses time recording when stepping away (e.g. break, meeting); preserves accumulated time.
  - **Resume / Play**: Continues time recording where you left off.
  - **Stop**: Completes the task, finalizes duration, and calculates exact hours worked for both employee and admin visibility.
  - **Concurrent Task Tracking**: Employees can track work on multiple tasks/projects with independent timers.
  - **Active Timer Sticky Banner**: Displays real-time ticking digital stopwatch (`HH:MM:SS`) with 1-click Pause/Stop buttons.
- **Enhanced Task Fields**:
  - **Task Name / Title**
  - **Project Name** & **Sub Project** (module/component within the project)
  - **Category**: New Feature, Bug Fix, Enhancement, Update, Maintenance
  - **Sub Category**: Development, Monitor, Testing, Deploy, UI/UX Design, Research
  - **Problem Intensity (Priority)**: Low, Medium, High, Critical (with distinct color badges)
  - **Status**: Not Started, In Progress, Paused, Completed, Blocked
  - **Automated Timestamps**: Task Start Time (`started_at`) and End Time (`completed_at`) recorded automatically
  - **Internal Assigning**: Assign tasks to team members or self
  - **Remarks / Comments**: Full progress comments and notes
  - **Attachments**: Link to PR, documentation, or design files
- **Open Task & Project Creation**:
  - Both Administrators and all Employees/Interns can create new tasks and projects.
- **Employee Attendance & Shift Tracking**:
  - Records **Login Time**, **Logout Time**, and **Total Online Session Duration** for each employee.
  - Quick **Pause Shift (Break)** and **Resume Shift** controls in the header/profile.
  - Admin view compares total online shift time with recorded task hours for every employee and date.
- **Excel Extract (Data Download)**:
  - **Tasks Work Log Extract**: 1-click download of all tasks with sub-project, intensity, start/stop times, duration, hours, remarks, and admin notes (`.csv` with UTF-8 BOM for native Excel formatting).
  - **Attendance Extract**: Admin download of employee login/logout times and session durations.
- **Proper Dashboard Alignment & UI Polish**:
  - Cohesive design system matching JZD Technologies executive branding (Dark Navy, Rich Gold, Soft Emerald, Amber, Crimson).
  - Modern card grids, real-time filters, responsive mobile drawers, and task detail modals.

## Existing Database Configuration
This package is configured for D1 database `jzd-internalex-db` (`0e139e4f-97c1-4f34-b89e-59a8d2bd4ba1`).

## Deploy / Update Steps
1. In PowerShell:
   ```powershell
   cd C:\JZD_InternalEx
   npx wrangler login
   npx wrangler d1 migrations apply jzd-internalex-db --remote
   npx wrangler secret put ADMIN_PASSWORD
   ```
   *(Note: Auto-migration is also embedded in `worker.js`, so table structures and columns will be safely ensured automatically on deployment).*
2. Deploy:
   ```powershell
   npx wrangler deploy
   ```
3. Visit your worker URL (e.g., `https://jzd-internalex.mfa16faizan.workers.dev/api/setup-status`) to verify deployment.
4. Sign in with username `admin` and your configured password.

## Security & Architecture Notes
- PBKDF2 password hashing (100,000 iterations with cryptographically random salts).
- Secure, HttpOnly, SameSite session cookies.
- Server-side access control for tickets, attendance, and administrative management.

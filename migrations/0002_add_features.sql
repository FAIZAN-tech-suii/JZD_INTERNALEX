-- JZD InternalEx - Migration 0002: Sub-projects, Sub-categories, Intensity, Timer, Attendance & Excel extract support
PRAGMA foreign_keys = OFF;

CREATE TABLE IF NOT EXISTS tickets_v2 (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  details TEXT NOT NULL,
  ticket_type TEXT NOT NULL DEFAULT 'Enhancement',
  category TEXT NOT NULL DEFAULT 'Enhancement',
  sub_project TEXT DEFAULT '',
  sub_category TEXT DEFAULT 'Development',
  priority TEXT DEFAULT 'Medium',
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  project_name TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id),
  employee_name TEXT NOT NULL,
  assigned_to TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Not Started',
  work_date TEXT NOT NULL,
  hours REAL DEFAULT 0,
  started_at TEXT DEFAULT '',
  completed_at TEXT DEFAULT '',
  timer_state TEXT DEFAULT 'idle',
  timer_last_started INTEGER DEFAULT 0,
  accumulated_seconds INTEGER DEFAULT 0,
  remarks TEXT DEFAULT '',
  attachment_url TEXT DEFAULT '',
  admin_note TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO tickets_v2 (
  id, title, details, ticket_type, category, project_id, project_name,
  user_id, employee_name, assigned_to, status, work_date, hours,
  admin_note, created_at, updated_at
)
SELECT
  id, title, details, ticket_type, ticket_type, project_id, project_name,
  user_id, employee_name, employee_name, status, work_date, hours,
  admin_note, created_at, updated_at
FROM tickets;

DROP TABLE tickets;
ALTER TABLE tickets_v2 RENAME TO tickets;

CREATE INDEX IF NOT EXISTS idx_tickets_user_date ON tickets(user_id, work_date DESC);
CREATE INDEX IF NOT EXISTS idx_tickets_project ON tickets(project_id);

CREATE TABLE IF NOT EXISTS attendance_logs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  employee_name TEXT NOT NULL,
  username TEXT NOT NULL,
  login_time TEXT NOT NULL,
  logout_time TEXT,
  total_seconds INTEGER DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'Active',
  log_date TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_attendance_user_date ON attendance_logs(user_id, log_date DESC);
CREATE INDEX IF NOT EXISTS idx_attendance_date ON attendance_logs(log_date DESC);

PRAGMA foreign_keys = ON;


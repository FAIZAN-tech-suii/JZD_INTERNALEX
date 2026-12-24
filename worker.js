const SESSION_SECONDS = 604800, COOKIE = 'jzd_internalex_session';
const json = (d, s = 200, h = {}) => new Response(JSON.stringify(d), {
  status: s,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...h }
});
const fail = (m, s = 400) => json({ error: m }, s);
const uid = () => crypto.randomUUID();
const enc = new TextEncoder();
const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function sha(t) {
  return b64(await crypto.subtle.digest('SHA-256', enc.encode(t)));
}

async function hashPass(p, salt = b64(crypto.getRandomValues(new Uint8Array(16)))) {
  const k = await crypto.subtle.importKey('raw', enc.encode(p), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: enc.encode(salt), iterations: 100000, hash: 'SHA-256' }, k, 256);
  return salt + '.' + b64(bits);
}

async function verify(p, h) {
  const [s, v] = String(h || '').split('.');
  return !!s && !!v && (await hashPass(p, s)).split('.')[1] === v;
}

function rawCookie(r) {
  const m = (r.headers.get('Cookie') || '').match(new RegExp('(?:^|;\\s*)' + COOKIE + '=([^;]+)'));
  return m ? decodeURIComponent(m[1]) : '';
}

function cookie(v, age = SESSION_SECONDS) {
  return `${COOKIE}=${encodeURIComponent(v)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`;
}

let schemaReady = false;

async function ensureSchema(env) {
  if (schemaReady) return;
  try {
    // 1. Ensure base tables exist (safe on fresh DB)
    await env.DB.batch([
      env.DB.prepare(`
        CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY,
          username TEXT NOT NULL UNIQUE,
          full_name TEXT NOT NULL,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL DEFAULT 'employee',
          active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        )
      `),
      env.DB.prepare(`
        CREATE TABLE IF NOT EXISTS sessions (
          token_hash TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          expires_at INTEGER NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        )
      `),
      env.DB.prepare(`
        CREATE TABLE IF NOT EXISTS projects (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL UNIQUE,
          description TEXT DEFAULT '',
          status TEXT NOT NULL DEFAULT 'Active',
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        )
      `),
      env.DB.prepare(`
        CREATE TABLE IF NOT EXISTS tickets (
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
        )
      `),
      env.DB.prepare(`
        CREATE TABLE IF NOT EXISTS attendance_logs (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          employee_name TEXT NOT NULL,
          username TEXT NOT NULL,
          login_time TEXT NOT NULL,
          logout_time TEXT,
          total_seconds INTEGER DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'Active',
          log_date TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        )
      `),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_attendance_user_date ON attendance_logs(user_id, log_date DESC)'),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_attendance_date ON attendance_logs(log_date DESC)')
    ]);

    // 2. Inspect tickets table columns and add any missing columns
    const tableInfo = await env.DB.prepare('PRAGMA table_info(tickets)').all();
    const cols = new Set((tableInfo?.results || []).map(r => r.name));

    const newColumns = [
      ['category', "TEXT DEFAULT ''"],
      ['sub_project', "TEXT DEFAULT ''"],
      ['sub_category', "TEXT DEFAULT 'Development'"],
      ['priority', "TEXT DEFAULT 'Medium'"],
      ['assigned_to', "TEXT DEFAULT ''"],
      ['started_at', "TEXT DEFAULT ''"],
      ['completed_at', "TEXT DEFAULT ''"],
      ['timer_state', "TEXT DEFAULT 'idle'"],
      ['timer_last_started', 'INTEGER DEFAULT 0'],
      ['accumulated_seconds', 'INTEGER DEFAULT 0'],
      ['remarks', "TEXT DEFAULT ''"],
      ['attachment_url', "TEXT DEFAULT ''"]
    ];

    for (const [col, def] of newColumns) {
      if (!cols.has(col)) {
        try {
          await env.DB.prepare(`ALTER TABLE tickets ADD COLUMN ${col} ${def}`).run();
        } catch (e) {
          // Column may already exist from a concurrent request
        }
      }
    }

    // 3. Remove legacy 0001_init.sql CHECK constraints on ticket_type/status if still present
    const ddlRow = await env.DB.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='tickets'").first();
    if (ddlRow?.sql && /CHECK\s*\(/i.test(ddlRow.sql)) {
      await env.DB.batch([
        env.DB.prepare('DROP TABLE IF EXISTS tickets_v2'),
        env.DB.prepare(`
          CREATE TABLE tickets_v2 (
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
          )
        `),
        env.DB.prepare(`
          INSERT INTO tickets_v2 (
            id, title, details, ticket_type, category, sub_project, sub_category, priority,
            project_id, project_name, user_id, employee_name, assigned_to, status, work_date, hours,
            started_at, completed_at, timer_state, timer_last_started, accumulated_seconds,
            remarks, attachment_url, admin_note, created_at, updated_at
          )
          SELECT
            id,
            title,
            COALESCE(details, ''),
            COALESCE(NULLIF(ticket_type, ''), 'Enhancement'),
            CASE
              WHEN category IS NULL OR category = '' OR (category = 'Enhancement' AND ticket_type IN ('Bug Fix', 'Update'))
              THEN COALESCE(NULLIF(ticket_type, ''), 'Enhancement')
              ELSE category
            END,
            COALESCE(sub_project, ''),
            COALESCE(NULLIF(sub_category, ''), 'Development'),
            COALESCE(NULLIF(priority, ''), 'Medium'),
            project_id,
            project_name,
            user_id,
            employee_name,
            CASE WHEN assigned_to IS NULL OR assigned_to = '' THEN employee_name ELSE assigned_to END,
            COALESCE(NULLIF(status, ''), 'Not Started'),
            work_date,
            COALESCE(hours, 0),
            COALESCE(started_at, ''),
            COALESCE(completed_at, ''),
            COALESCE(NULLIF(timer_state, ''), 'idle'),
            COALESCE(timer_last_started, 0),
            COALESCE(accumulated_seconds, 0),
            COALESCE(remarks, ''),
            COALESCE(attachment_url, ''),
            COALESCE(admin_note, ''),
            created_at,
            updated_at
          FROM tickets
        `),
        env.DB.prepare('DROP TABLE tickets'),
        env.DB.prepare('ALTER TABLE tickets_v2 RENAME TO tickets'),
        env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_tickets_user_date ON tickets(user_id, work_date DESC)'),
        env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_tickets_project ON tickets(project_id)')
      ]);
    }

    schemaReady = true;
  } catch (err) {
    console.error('ensureSchema error:', err);
    throw err;
  }
}

async function bootstrap(env) {
  await ensureSchema(env);
  if (!env.ADMIN_PASSWORD || env.ADMIN_PASSWORD.length < 10) return;
  const username = (env.ADMIN_USER || 'admin').trim();
  const found = await env.DB.prepare('SELECT id FROM users WHERE username=?').bind(username).first();
  if (!found) {
    await env.DB.prepare("INSERT INTO users(id,username,full_name,password_hash,role) VALUES(?,?,?,?,'admin')")
      .bind(uid(), username, 'JZD Administrator', await hashPass(env.ADMIN_PASSWORD))
      .run();
  }
}

async function me(r, env) {
  const raw = rawCookie(r);
  if (!raw) return null;
  const h = await sha(raw);
  const u = await env.DB.prepare(
    'SELECT u.id,u.username,u.full_name,u.role,u.active,s.expires_at FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?'
  ).bind(h).first();
  if (!u || !u.active || u.expires_at < Math.floor(Date.now() / 1000)) {
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(h).run();
    return null;
  }
  return u;
}

async function auth(r, e, admin = false) {
  const u = await me(r, e);
  if (!u) return { error: fail('Please sign in.', 401) };
  if (admin && u.role !== 'admin') return { error: fail('Administrator access required.', 403) };
  return { u };
}

const safe = u => ({ id: u.id, username: u.username, name: u.full_name, role: u.role });

function formatDuration(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) return `${hrs}h ${mins}m ${secs}s`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

function csvEscape(v) {
  const s = String(v ?? '').replace(/"/g, '""');
  return `"${s}"`;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);

    try {
      if (!env.DB) return fail('D1 database binding DB is missing.', 500);
      await bootstrap(env);
      const p = url.pathname;
      const method = request.method;

      // Public API endpoints
      if (p === '/api/health') return json({ ok: true, app: 'JZD InternalEx' });

      if (p === '/api/setup-status') {
        const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM users').first();
        return json({
          adminConfigured: !!env.ADMIN_PASSWORD,
          users: count?.n || 0,
          adminUser: env.ADMIN_USER || 'admin'
        });
      }

      // Login
      if (p === '/api/login' && method === 'POST') {
        const b = await request.json().catch(() => null);
        if (!b || typeof b.username !== 'string' || typeof b.password !== 'string') {
          return fail('Enter username and password.');
        }
        const u = await env.DB.prepare('SELECT * FROM users WHERE LOWER(username)=? AND active=1')
          .bind(b.username.trim().toLowerCase())
          .first();
        if (!u || !(await verify(b.password, u.password_hash))) {
          return fail('Incorrect username or password.', 401);
        }

        const token = b64(crypto.getRandomValues(new Uint8Array(32)));
        await env.DB.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)')
          .bind(await sha(token), u.id, Math.floor(Date.now() / 1000) + SESSION_SECONDS)
          .run();

        // Record attendance log on login
        const nowIso = new Date().toISOString();
        const todayDate = nowIso.slice(0, 10);
        try {
          await env.DB.prepare(`
            INSERT INTO attendance_logs(id, user_id, employee_name, username, login_time, logout_time, total_seconds, status, log_date)
            VALUES(?,?,?,?,?,NULL,0,'Active',?)
          `).bind(uid(), u.id, u.full_name, u.username, nowIso, todayDate).run();
        } catch (e) {
          console.error('Attendance login log error:', e);
        }

        return json({ user: safe(u) }, 200, { 'set-cookie': cookie(token) });
      }

      // Logout
      if (p === '/api/logout' && method === 'POST') {
        const u = await me(request, env);
        if (u) {
          const nowIso = new Date().toISOString();
          try {
            // Find most recent active attendance log for today
            const activeLog = await env.DB.prepare(`
              SELECT id, login_time FROM attendance_logs 
              WHERE user_id=? AND logout_time IS NULL 
              ORDER BY created_at DESC LIMIT 1
            `).bind(u.id).first();

            if (activeLog) {
              const loginSecs = Math.floor(new Date(activeLog.login_time).getTime() / 1000);
              const nowSecs = Math.floor(Date.now() / 1000);
              const duration = Math.max(0, nowSecs - loginSecs);
              await env.DB.prepare(`
                UPDATE attendance_logs 
                SET logout_time=?, status='Logged Out', total_seconds=? 
                WHERE id=?
              `).bind(nowIso, duration, activeLog.id).run();
            }
          } catch (e) {
            console.error('Attendance logout update error:', e);
          }
        }

        const raw = rawCookie(request);
        if (raw) {
          await env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(await sha(raw)).run();
        }
        return json({ ok: true }, 200, { 'set-cookie': cookie('', 0) });
      }

      // Current user details & active attendance
      if (p === '/api/me') {
        const u = await me(request, env);
        if (!u) return fail('Not signed in.', 401);

        // Get today's attendance log
        const todayDate = new Date().toISOString().slice(0, 10);
        const attendance = await env.DB.prepare(`
          SELECT * FROM attendance_logs 
          WHERE user_id=? AND log_date=? 
          ORDER BY created_at DESC LIMIT 1
        `).bind(u.id, todayDate).first();

        // Check if user has any running or paused timer task (prefer running)
        const activeTimer = await env.DB.prepare(`
          SELECT id, title, project_name, sub_project, status, timer_state, timer_last_started, accumulated_seconds, hours 
          FROM tickets 
          WHERE user_id=? AND timer_state IN ('running', 'paused') 
          ORDER BY CASE WHEN timer_state='running' THEN 0 ELSE 1 END, updated_at DESC LIMIT 1
        `).bind(u.id).first();

        return json({
          user: safe(u),
          attendance: attendance || null,
          activeTimer: activeTimer || null
        });
      }

      // All remaining routes require authentication
      const a = await auth(request, env);
      if (a.error) return a.error;
      const u = a.u;
      const isAdmin = u.role === 'admin';

      // Attendance status toggle (Pause / Resume day)
      if (p === '/api/attendance/toggle' && method === 'POST') {
        const b = await request.json().catch(() => ({}));
        const newStatus = b.status === 'Paused' ? 'Paused' : 'Active';
        const todayDate = new Date().toISOString().slice(0, 10);
        const activeLog = await env.DB.prepare(`
          SELECT id FROM attendance_logs 
          WHERE user_id=? AND log_date=? AND (status='Active' OR status='Paused')
          ORDER BY created_at DESC LIMIT 1
        `).bind(u.id, todayDate).first();

        if (activeLog) {
          await env.DB.prepare('UPDATE attendance_logs SET status=? WHERE id=?').bind(newStatus, activeLog.id).run();
        }
        return json({ ok: true, status: newStatus });
      }

      // Attendance heartbeat (keeps session duration updated)
      if (p === '/api/attendance/heartbeat' && method === 'POST') {
        const todayDate = new Date().toISOString().slice(0, 10);
        const nowIso = new Date().toISOString();
        const activeLog = await env.DB.prepare(`
          SELECT id, login_time FROM attendance_logs 
          WHERE user_id=? AND log_date=? AND logout_time IS NULL 
          ORDER BY created_at DESC LIMIT 1
        `).bind(u.id, todayDate).first();

        if (activeLog) {
          const loginSecs = Math.floor(new Date(activeLog.login_time).getTime() / 1000);
          const duration = Math.max(0, Math.floor(Date.now() / 1000) - loginSecs);
          await env.DB.prepare(`UPDATE attendance_logs SET total_seconds=? WHERE id=?`).bind(duration, activeLog.id).run();
        }
        return json({ ok: true });
      }

      // Attendance history list
      if (p === '/api/attendance' && method === 'GET') {
        const q = url.searchParams;
        let sql = 'SELECT a.* FROM attendance_logs a WHERE 1=1';
        const args = [];

        if (!isAdmin) {
          sql += ' AND a.user_id=?';
          args.push(u.id);
        } else if (q.get('employee')) {
          sql += ' AND a.user_id=?';
          args.push(q.get('employee'));
        }

        if (q.get('date')) {
          sql += ' AND a.log_date=?';
          args.push(q.get('date'));
        }
        if (q.get('from')) {
          sql += ' AND a.log_date>=?';
          args.push(q.get('from'));
        }
        if (q.get('to')) {
          sql += ' AND a.log_date<=?';
          args.push(q.get('to'));
        }

        sql += ' ORDER BY a.log_date DESC, a.created_at DESC LIMIT 300';
        const res = await env.DB.prepare(sql).bind(...args).all();
        const logs = res.results || [];

        // Augment attendance logs with task work hours recorded on that date
        const userDateTotals = {};
        for (const log of logs) {
          const key = `${log.user_id}_${log.log_date}`;
          if (userDateTotals[key] === undefined) {
            const taskSum = await env.DB.prepare(`
              SELECT SUM(accumulated_seconds) as total_secs, SUM(hours) as total_hrs 
              FROM tickets WHERE user_id=? AND work_date=?
            `).bind(log.user_id, log.log_date).first();
            userDateTotals[key] = {
              taskSecs: taskSum?.total_secs || 0,
              taskHours: Number(taskSum?.total_hrs || 0).toFixed(2)
            };
          }
          log.taskWorkSeconds = userDateTotals[key].taskSecs;
          log.taskWorkHours = userDateTotals[key].taskHours;
          log.formattedSession = formatDuration(log.total_seconds);
          log.formattedTaskWork = formatDuration(log.taskWorkSeconds);
        }

        return json({ results: logs });
      }

      // Dashboard
      if (p === '/api/dashboard') {
        const todayDate = new Date().toISOString().slice(0, 10);
        let stats, teamCount = 0, activeNowCount = 0;

        if (isAdmin) {
          stats = await env.DB.prepare(`
            SELECT 
              COUNT(*) AS total,
              SUM(work_date=?) AS today,
              SUM(status='Completed') AS completed,
              SUM(status='In Progress') AS in_progress,
              SUM(status='Paused') AS paused,
              SUM(status!='Completed') AS open,
              SUM(priority='Critical') AS critical,
              SUM(priority='High') AS high,
              SUM(hours) AS total_hours
            FROM tickets
          `).bind(todayDate).first();

          const team = await env.DB.prepare("SELECT COUNT(*) count FROM users WHERE role='employee' AND active=1").first();
          teamCount = team?.count || 0;

          const activeUsers = await env.DB.prepare(`
            SELECT COUNT(DISTINCT user_id) count FROM attendance_logs 
            WHERE log_date=? AND logout_time IS NULL
          `).bind(todayDate).first();
          activeNowCount = activeUsers?.count || 0;
        } else {
          stats = await env.DB.prepare(`
            SELECT 
              COUNT(*) AS total,
              SUM(work_date=?) AS today,
              SUM(status='Completed') AS completed,
              SUM(status='In Progress') AS in_progress,
              SUM(status='Paused') AS paused,
              SUM(status!='Completed') AS open,
              SUM(priority='Critical') AS critical,
              SUM(priority='High') AS high,
              SUM(hours) AS total_hours
            FROM tickets WHERE user_id=?
          `).bind(todayDate, u.id).first();
        }

        const recentSql = isAdmin
          ? 'SELECT * FROM tickets ORDER BY work_date DESC, created_at DESC LIMIT 8'
          : 'SELECT * FROM tickets WHERE user_id=? ORDER BY work_date DESC, created_at DESC LIMIT 8';
        const recentRows = isAdmin
          ? await env.DB.prepare(recentSql).all()
          : await env.DB.prepare(recentSql).bind(u.id).all();

        // Calculate live elapsed seconds for any running task in recent
        const nowSecs = Math.floor(Date.now() / 1000);
        const augmentedRecent = (recentRows.results || []).map(t => {
          let currentSecs = t.accumulated_seconds || 0;
          if (t.timer_state === 'running' && t.timer_last_started > 0) {
            currentSecs += Math.max(0, nowSecs - t.timer_last_started);
          }
          return {
            ...t,
            live_seconds: currentSecs,
            formatted_time: formatDuration(currentSecs)
          };
        });

        // User's active timer task
        const activeTimer = await env.DB.prepare(`
          SELECT * FROM tickets 
          WHERE user_id=? AND timer_state IN ('running', 'paused') 
          ORDER BY updated_at DESC LIMIT 1
        `).bind(u.id).first();

        if (activeTimer && activeTimer.timer_state === 'running' && activeTimer.timer_last_started > 0) {
          activeTimer.live_seconds = (activeTimer.accumulated_seconds || 0) + Math.max(0, nowSecs - activeTimer.timer_last_started);
        } else if (activeTimer) {
          activeTimer.live_seconds = activeTimer.accumulated_seconds || 0;
        }

        return json({
          stats: stats || {},
          team: teamCount,
          activeNow: activeNowCount,
          recent: augmentedRecent,
          activeTimer: activeTimer || null
        });
      }

      // Projects: GET (all users)
      if (p === '/api/projects' && method === 'GET') {
        const res = await env.DB.prepare('SELECT * FROM projects ORDER BY name').all();
        return json(res);
      }

      // Projects: POST (NOW OPEN TO ALL USERS: ADMIN AND EMPLOYEES)
      if (p === '/api/projects' && method === 'POST') {
        const b = await request.json().catch(() => ({}));
        const name = String(b.name || '').trim();
        if (!name) return fail('Project name is required.');
        try {
          await env.DB.prepare('INSERT INTO projects(id,name,description,status) VALUES(?,?,?,?)')
            .bind(uid(), name, String(b.description || '').slice(0, 500), 'Active')
            .run();
        } catch {
          return fail('Project already exists.');
        }
        return json({ ok: true }, 201);
      }

      // Projects: DELETE (Admin only)
      if (p.startsWith('/api/projects/') && method === 'DELETE') {
        if (!isAdmin) return fail('Administrator access required.', 403);
        const projectId = p.split('/').pop();
        await env.DB.prepare('DELETE FROM projects WHERE id=?').bind(projectId).run();
        return json({ ok: true });
      }

      // Tickets: GET (with filters, search, live elapsed time calculation)
      if (p === '/api/tickets' && method === 'GET') {
        const q = url.searchParams;
        let sql = 'SELECT t.* FROM tickets t WHERE 1=1';
        const args = [];

        if (!isAdmin) {
          sql += ' AND (t.user_id=? OR t.assigned_to=? OR t.assigned_to=?)';
          args.push(u.id, u.full_name, u.username);
        }

        const filterMappings = [
          ['id', 't.id'],
          ['status', 't.status'],
          ['project', 't.project_name'],
          ['sub_project', 't.sub_project'],
          ['category', 't.category'],
          ['sub_category', 't.sub_category'],
          ['priority', 't.priority'],
          ['employee', 't.user_id'],
          ['from', 't.work_date>='],
          ['to', 't.work_date<=']
        ];

        for (const [key, col] of filterMappings) {
          const v = q.get(key);
          if (v && (isAdmin || key !== 'employee')) {
            if (key === 'from') {
              sql += ' AND t.work_date>=?';
              args.push(v);
            } else if (key === 'to') {
              sql += ' AND t.work_date<=?';
              args.push(v);
            } else {
              sql += ` AND ${col}=?`;
              args.push(v);
            }
          }
        }

        const search = (q.get('search') || '').trim().toLowerCase();
        if (search) {
          sql += ` AND (
            LOWER(t.title) LIKE ? OR 
            LOWER(t.project_name) LIKE ? OR 
            LOWER(t.sub_project) LIKE ? OR 
            LOWER(t.employee_name) LIKE ? OR 
            LOWER(t.details) LIKE ? OR 
            LOWER(t.remarks) LIKE ?
          )`;
          const pattern = `%${search}%`;
          args.push(pattern, pattern, pattern, pattern, pattern, pattern);
        }

        sql += ' ORDER BY t.work_date DESC, t.created_at DESC LIMIT 500';
        const res = await env.DB.prepare(sql).bind(...args).all();
        const nowSecs = Math.floor(Date.now() / 1000);

        // Compute live elapsed time for each ticket
        const results = (res.results || []).map(t => {
          let currentSecs = t.accumulated_seconds || 0;
          if (t.timer_state === 'running' && t.timer_last_started > 0) {
            currentSecs += Math.max(0, nowSecs - t.timer_last_started);
          }
          return {
            ...t,
            live_seconds: currentSecs,
            formatted_time: formatDuration(currentSecs)
          };
        });

        return json({ results });
      }

      // Tickets: POST (Add task - open to Admin and all Employees)
      if (p === '/api/tickets' && method === 'POST') {
        const b = await request.json().catch(() => ({}));
        const title = String(b.title || '').trim();
        const details = String(b.details || '').trim();
        const projectName = String(b.project_name || '').trim();
        const subProject = String(b.sub_project || '').trim();
        const category = String(b.category || b.type || 'Enhancement').trim();
        const subCategory = String(b.sub_category || 'Development').trim();
        const priority = String(b.priority || 'Medium').trim();
        const assignedTo = String(b.assigned_to || u.full_name).trim();
        const dateRaw = String(b.work_date || '').trim();
        const date = /^\d{4}-\d{2}-\d{2}$/.test(dateRaw) ? dateRaw : new Date().toISOString().slice(0, 10);
        const remarks = String(b.remarks || '').trim();
        const attachmentUrl = String(b.attachment_url || '').trim();
        const autoStart = Boolean(b.auto_start);
        const initialStatus = autoStart ? 'In Progress' : String(b.status || 'Not Started').trim();

        if (!title || !projectName) {
          return fail('Task title and project name are required.');
        }

        const pr = await env.DB.prepare("SELECT id, name FROM projects WHERE name=? AND status='Active'").bind(projectName).first();
        if (!pr) return fail('Choose an active project.');

        const ticketId = uid();
        const nowSecs = Math.floor(Date.now() / 1000);
        const timerState = autoStart ? 'running' : 'idle';
        const timerLastStarted = autoStart ? nowSecs : 0;
        const startedAt = autoStart ? new Date().toISOString() : '';
        const initialHours = Math.max(0, Math.min(24, Number(b.hours) || 0));
        const accumulatedSecs = initialHours > 0 ? Math.round(initialHours * 3600) : 0;

        await env.DB.prepare(`
          INSERT INTO tickets (
            id, title, details, ticket_type, category, sub_project, sub_category, priority,
            project_id, project_name, user_id, employee_name, assigned_to, status, work_date, hours,
            started_at, completed_at, timer_state, timer_last_started, accumulated_seconds, remarks, attachment_url
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?)
        `).bind(
          ticketId, title, details, category, category, subProject, subCategory, priority,
          pr.id, pr.name, u.id, u.full_name, assignedTo, initialStatus, date, initialHours,
          startedAt, timerState, timerLastStarted, accumulatedSecs, remarks, attachmentUrl
        ).run();

        return json({ ok: true, id: ticketId }, 201);
      }

      // Ticket Timer Controls (Play, Pause, Stop)
      if (p.match(/^\/api\/tickets\/([^/]+)\/timer$/) && method === 'POST') {
        const ticketId = p.split('/')[3];
        const b = await request.json().catch(() => ({}));
        const action = b.action; // 'play' | 'pause' | 'stop'

        if (!['play', 'pause', 'stop'].includes(action)) {
          return fail("Invalid timer action. Expected 'play', 'pause', or 'stop'.");
        }

        const ticket = await env.DB.prepare('SELECT * FROM tickets WHERE id=?').bind(ticketId).first();
        if (!ticket) return fail('Task not found.', 404);
        if (!isAdmin && ticket.user_id !== u.id && ticket.assigned_to !== u.full_name && ticket.assigned_to !== u.username) {
          return fail('You do not have permission to manage timer for this task.', 403);
        }

        const nowSecs = Math.floor(Date.now() / 1000);
        const nowIso = new Date().toISOString();
        let newTimerState = ticket.timer_state;
        let newTimerLastStarted = ticket.timer_last_started || 0;
        let newAccumulatedSecs = ticket.accumulated_seconds || 0;
        let newStatus = ticket.status;
        let newStartedAt = ticket.started_at || '';
        let newCompletedAt = ticket.completed_at || '';

        if (action === 'play') {
          // If already running, nothing to change
          if (ticket.timer_state !== 'running') {
            newTimerState = 'running';
            newTimerLastStarted = nowSecs;
            newStatus = 'In Progress';
            if (!newStartedAt) newStartedAt = nowIso;
          }
        } else if (action === 'pause') {
          if (ticket.timer_state === 'running' && ticket.timer_last_started > 0) {
            const elapsed = Math.max(0, nowSecs - ticket.timer_last_started);
            newAccumulatedSecs += elapsed;
          }
          newTimerState = 'paused';
          newTimerLastStarted = 0;
          newStatus = 'Paused';
        } else if (action === 'stop') {
          if (ticket.timer_state === 'running' && ticket.timer_last_started > 0) {
            const elapsed = Math.max(0, nowSecs - ticket.timer_last_started);
            newAccumulatedSecs += elapsed;
          }
          newTimerState = 'stopped';
          newTimerLastStarted = 0;
          newCompletedAt = nowIso;
          newStatus = 'Completed';
        }

        const calculatedHours = Number((newAccumulatedSecs / 3600).toFixed(2));

        await env.DB.prepare(`
          UPDATE tickets SET
            timer_state = ?,
            timer_last_started = ?,
            accumulated_seconds = ?,
            hours = ?,
            status = ?,
            started_at = ?,
            completed_at = ?,
            updated_at = datetime('now')
          WHERE id = ?
        `).bind(
          newTimerState,
          newTimerLastStarted,
          newAccumulatedSecs,
          calculatedHours,
          newStatus,
          newStartedAt,
          newCompletedAt,
          ticketId
        ).run();

        return json({
          ok: true,
          ticket: {
            id: ticketId,
            timer_state: newTimerState,
            status: newStatus,
            accumulated_seconds: newAccumulatedSecs,
            hours: calculatedHours,
            formatted_time: formatDuration(newAccumulatedSecs),
            started_at: newStartedAt,
            completed_at: newCompletedAt
          }
        });
      }

      // Ticket Update (PATCH)
      if (p.startsWith('/api/tickets/') && method === 'PATCH') {
        const ticketId = p.split('/').pop();
        const ticket = await env.DB.prepare('SELECT * FROM tickets WHERE id=?').bind(ticketId).first();
        if (!ticket) return fail('Task not found.', 404);
        if (!isAdmin && ticket.user_id !== u.id && ticket.assigned_to !== u.full_name && ticket.assigned_to !== u.username) {
          return fail('You do not have permission to edit this task.', 403);
        }

        const b = await request.json().catch(() => ({}));
        const newStatus = b.status !== undefined ? String(b.status).trim() : ticket.status;
        const newPriority = b.priority !== undefined ? String(b.priority).trim() : ticket.priority;
        const newCategory = b.category !== undefined ? String(b.category).trim() : (ticket.category || ticket.ticket_type);
        const newSubCategory = b.sub_category !== undefined ? String(b.sub_category).trim() : ticket.sub_category;
        const newSubProject = b.sub_project !== undefined ? String(b.sub_project).trim() : ticket.sub_project;
        const newRemarks = b.remarks !== undefined ? String(b.remarks).trim() : ticket.remarks;
        const newDetails = b.details !== undefined ? String(b.details).trim() : ticket.details;
        const newAdminNote = isAdmin && b.admin_note !== undefined ? String(b.admin_note).slice(0, 1000) : ticket.admin_note;
        let newHours = b.hours !== undefined ? Number(b.hours) : ticket.hours;
        let newAccumulatedSecs = ticket.accumulated_seconds;

        if (b.hours !== undefined && !isNaN(newHours)) {
          newAccumulatedSecs = Math.round(newHours * 3600);
        }

        let completedAt = ticket.completed_at;
        if (newStatus === 'Completed' && !completedAt) {
          completedAt = new Date().toISOString();
        }

        await env.DB.prepare(`
          UPDATE tickets SET
            status = ?,
            priority = ?,
            category = ?,
            ticket_type = ?,
            sub_category = ?,
            sub_project = ?,
            remarks = ?,
            details = ?,
            admin_note = ?,
            hours = ?,
            accumulated_seconds = ?,
            completed_at = ?,
            updated_at = datetime('now')
          WHERE id = ?
        `).bind(
          newStatus,
          newPriority,
          newCategory,
          newCategory,
          newSubCategory,
          newSubProject,
          newRemarks,
          newDetails,
          newAdminNote,
          newHours,
          newAccumulatedSecs,
          completedAt,
          ticketId
        ).run();

        return json({ ok: true });
      }

      // Ticket Delete (DELETE)
      if (p.startsWith('/api/tickets/') && method === 'DELETE') {
        const ticketId = p.split('/').pop();
        const ticket = await env.DB.prepare('SELECT * FROM tickets WHERE id=?').bind(ticketId).first();
        if (!ticket) return fail('Task not found.', 404);
        if (!isAdmin && ticket.user_id !== u.id) {
          return fail('You do not have permission to delete this task.', 403);
        }
        await env.DB.prepare('DELETE FROM tickets WHERE id=?').bind(ticketId).run();
        return json({ ok: true });
      }

      // Export Tickets to Excel/CSV (UTF-8 with BOM for Excel compatibility)
      if (p === '/api/export/tickets' && method === 'GET') {
        const q = url.searchParams;
        let sql = 'SELECT * FROM tickets WHERE 1=1';
        const args = [];

        if (!isAdmin) {
          sql += ' AND (user_id=? OR assigned_to=? OR assigned_to=?)';
          args.push(u.id, u.full_name, u.username);
        } else if (q.get('employee')) {
          sql += ' AND user_id=?';
          args.push(q.get('employee'));
        }

        for (const [key, col] of [
          ['project', 'project_name'],
          ['sub_project', 'sub_project'],
          ['category', 'category'],
          ['sub_category', 'sub_category'],
          ['priority', 'priority'],
          ['status', 'status']
        ]) {
          const v = q.get(key);
          if (v) {
            sql += ` AND ${col}=?`;
            args.push(v);
          }
        }
        if (q.get('from')) {
          sql += ' AND work_date>=?';
          args.push(q.get('from'));
        }
        if (q.get('to')) {
          sql += ' AND work_date<=?';
          args.push(q.get('to'));
        }
        const search = (q.get('search') || '').trim().toLowerCase();
        if (search) {
          sql += ` AND (
            LOWER(title) LIKE ? OR 
            LOWER(project_name) LIKE ? OR 
            LOWER(sub_project) LIKE ? OR 
            LOWER(employee_name) LIKE ? OR 
            LOWER(details) LIKE ? OR 
            LOWER(remarks) LIKE ?
          )`;
          const pattern = `%${search}%`;
          args.push(pattern, pattern, pattern, pattern, pattern, pattern);
        }

        sql += ' ORDER BY work_date DESC, created_at DESC';
        const rows = (await env.DB.prepare(sql).bind(...args).all())?.results || [];

        const headers = [
          'Task ID',
          'Task Name / Title',
          'Project',
          'Sub Project',
          'Category',
          'Sub Category',
          'Problem Intensity',
          'Status',
          'Employee Name',
          'Assigned To',
          'Work Date',
          'Started At',
          'Completed At',
          'Total Seconds',
          'Hours Spent',
          'Formatted Time',
          'Task Details',
          'Remarks / Comments',
          'Admin Notes',
          'Created At'
        ];

        const csvRows = [headers.map(csvEscape).join(',')];
        const nowSecs = Math.floor(Date.now() / 1000);

        for (const r of rows) {
          let secs = r.accumulated_seconds || 0;
          if (r.timer_state === 'running' && r.timer_last_started > 0) {
            secs += Math.max(0, nowSecs - r.timer_last_started);
          }
          const rowData = [
            r.id,
            r.title,
            r.project_name,
            r.sub_project || '',
            r.category || r.ticket_type,
            r.sub_category || 'Development',
            r.priority || 'Medium',
            r.status,
            r.employee_name,
            r.assigned_to || r.employee_name,
            r.work_date,
            r.started_at || '',
            r.completed_at || '',
            secs,
            (secs / 3600).toFixed(2),
            formatDuration(secs),
            r.details || '',
            r.remarks || '',
            r.admin_note || '',
            r.created_at
          ];
          csvRows.push(rowData.map(csvEscape).join(','));
        }

        const csvContent = '\uFEFF' + csvRows.join('\r\n');
        return new Response(csvContent, {
          status: 200,
          headers: {
            'content-type': 'text/csv; charset=utf-8',
            'content-disposition': `attachment; filename="JZD_Work_Extract_${new Date().toISOString().slice(0, 10)}.csv"`
          }
        });
      }

      // Export Attendance to Excel/CSV (Admin only)
      if (p === '/api/export/attendance' && method === 'GET') {
        if (!isAdmin) return fail('Administrator access required.', 403);
        const q = url.searchParams;
        let sql = 'SELECT * FROM attendance_logs WHERE 1=1';
        const args = [];

        if (q.get('employee')) {
          sql += ' AND user_id=?';
          args.push(q.get('employee'));
        }
        if (q.get('from')) {
          sql += ' AND log_date>=?';
          args.push(q.get('from'));
        }
        if (q.get('to')) {
          sql += ' AND log_date<=?';
          args.push(q.get('to'));
        }

        sql += ' ORDER BY log_date DESC, created_at DESC';
        const logs = (await env.DB.prepare(sql).bind(...args).all())?.results || [];

        const headers = [
          'Log ID',
          'Employee Name',
          'Username',
          'Date',
          'Login Time',
          'Logout Time',
          'Total Duration (Seconds)',
          'Total Duration (Formatted)',
          'Total Task Hours',
          'Status'
        ];

        const csvRows = [headers.map(csvEscape).join(',')];
        for (const log of logs) {
          const taskSum = await env.DB.prepare(`
            SELECT SUM(accumulated_seconds) as total_secs FROM tickets WHERE user_id=? AND work_date=?
          `).bind(log.user_id, log.log_date).first();

          const taskSecs = taskSum?.total_secs || 0;
          const rowData = [
            log.id,
            log.employee_name,
            log.username,
            log.log_date,
            log.login_time,
            log.logout_time || 'Active / Still Logged In',
            log.total_seconds || 0,
            formatDuration(log.total_seconds),
            (taskSecs / 3600).toFixed(2),
            log.status
          ];
          csvRows.push(rowData.map(csvEscape).join(','));
        }

        const csvContent = '\uFEFF' + csvRows.join('\r\n');
        return new Response(csvContent, {
          status: 200,
          headers: {
            'content-type': 'text/csv; charset=utf-8',
            'content-disposition': `attachment; filename="JZD_Attendance_Extract_${new Date().toISOString().slice(0, 10)}.csv"`
          }
        });
      }

      // User Management (Admin only)
      if (p === '/api/users' && method === 'GET') {
        if (!isAdmin) return fail('Administrator access required.', 403);
        return json(await env.DB.prepare('SELECT id,username,full_name,role,active,created_at FROM users ORDER BY role,full_name').all());
      }

      if (p === '/api/users' && method === 'POST') {
        if (!isAdmin) return fail('Administrator access required.', 403);
        const b = await request.json().catch(() => ({}));
        const username = String(b.username || '').trim().toLowerCase();
        const name = String(b.name || '').trim();
        const password = b.password;
        if (!/^[a-zA-Z0-9._@-]{3,80}$/.test(username) || !name || typeof password !== 'string' || password.length < 10) {
          return fail('Enter a valid username or email, full name, and password of at least 10 characters.');
        }
        try {
          await env.DB.prepare("INSERT INTO users(id,username,full_name,password_hash,role) VALUES(?,?,?,?,'employee')")
            .bind(uid(), username, name, await hashPass(password))
            .run();
        } catch {
          return fail('That username already exists.');
        }
        return json({ ok: true }, 201);
      }

      if (p.startsWith('/api/users/') && method === 'PATCH') {
        if (!isAdmin) return fail('Administrator access required.', 403);
        const id = p.split('/').pop();
        const b = await request.json().catch(() => ({}));
        if (id === u.id && b.active === false) return fail('Cannot deactivate your own account.');
        const active = b.active ? 1 : 0;
        await env.DB.prepare("UPDATE users SET active=? WHERE id=? AND role='employee'").bind(active, id).run();
        if (!active) await env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(id).run();
        return json({ ok: true });
      }

      return fail('Endpoint not found.', 404);
    } catch (e) {
      console.error('InternalEx API error:', e?.stack || e);
      return json({ error: 'Internal server error: ' + (e?.message || 'Check Worker logs for details.') }, 500);
    }
  }
};

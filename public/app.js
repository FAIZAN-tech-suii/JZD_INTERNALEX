/**
 * JZD InternalEx - Advanced Operations & Time Tracking Dashboard
 * Features:
 * - Real-time task timer (Start / Play, Pause, Stop) with live ticking stopwatch
 * - Multi-project time tracking per task
 * - Sub-project & Sub-category fields
 * - Problem intensity levels: Low, Medium, High, Critical
 * - Open creation of tasks and projects for both Admin and Employees
 * - Employee Attendance Tracking (Login time, Logout time, Shift duration, Daily task work)
 * - Excel / CSV extract for Tasks and Attendance
 * - Interactive Remarks & Comments
 */

const $ = s => document.querySelector(s);
const $$ = s => document.querySelectorAll(s);

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

const today = () => new Date().toISOString().slice(0, 10);

const fmtDate = d => {
  if (!d) return '—';
  try {
    const dt = new Date(d.includes('T') ? d : d + 'T12:00:00');
    return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  } catch {
    return d;
  }
};

const fmtTime = iso => {
  if (!iso) return '—';
  try {
    const dt = new Date(iso);
    return dt.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
  } catch {
    return iso;
  }
};

const formatSecs = totalSeconds => {
  const s = Math.max(0, Math.floor(totalSeconds || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) return `${hrs}h ${mins}m ${secs}s`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
};

const formatDigitalClock = totalSeconds => {
  const s = Math.max(0, Math.floor(totalSeconds || 0));
  const hrs = String(Math.floor(s / 3600)).padStart(2, '0');
  const mins = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const secs = String(s % 60).padStart(2, '0');
  return `${hrs}:${mins}:${secs}`;
};

const initials = s => String(s || '?').split(/\s+/).slice(0, 2).map(x => x[0]).join('').toUpperCase();

// App State
let me = null;
let projects = [];
let users = [];
let taskCache = [];
let attendanceCache = [];
let page = 'dashboard';
let activeUserTimer = null;
let timerInterval = null;
let heartbeatInterval = null;

// Categories & Sub-categories (matching PPT slide & specifications)
const CATEGORIES = ['New Feature', 'Bug Fix', 'Enhancement', 'Update', 'Maintenance'];
const SUB_CATEGORIES = ['Development', 'Monitor', 'Testing', 'Deploy', 'UI/UX Design', 'Research'];
const PRIORITIES = ['Low', 'Medium', 'High', 'Critical'];
const STATUSES = ['Not Started', 'In Progress', 'Paused', 'Completed', 'Blocked'];

function toast(m, err = false) {
  let t = $('#toast');
  if (!t) return;
  t.textContent = m;
  t.className = 'show' + (err ? ' error' : '');
  clearTimeout(window._toast);
  window._toast = setTimeout(() => t.className = '', 3600);
}

async function api(path, opts = {}) {
  let r = await fetch('/api' + path, {
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    ...opts
  });
  let d = {};
  try { d = await r.json(); } catch {}
  if (!r.ok) throw new Error(d.error || 'Request failed');
  return d;
}

// Global real-time clock ticking for running timers
function startTimerLoop() {
  if (timerInterval) clearInterval(timerInterval);
  timerInterval = setInterval(() => {
    const nowSecs = Math.floor(Date.now() / 1000);

    // Update sticky banner clock if active
    if (activeUserTimer && activeUserTimer.timer_state === 'running' && activeUserTimer.timer_last_started > 0) {
      const elapsed = (activeUserTimer.accumulated_seconds || 0) + Math.max(0, nowSecs - activeUserTimer.timer_last_started);
      const clockEl = $('#topTimerClock');
      if (clockEl) clockEl.textContent = formatDigitalClock(elapsed);
    }

    // Update in-table / in-card live timer clocks
    document.querySelectorAll('[data-timer-id]').forEach(el => {
      const state = el.dataset.timerState;
      const started = Number(el.dataset.timerStarted || 0);
      const accum = Number(el.dataset.timerAccum || 0);
      if (state === 'running' && started > 0) {
        const total = accum + Math.max(0, nowSecs - started);
        el.textContent = formatDigitalClock(total);
      }
    });
  }, 1000);
}

// Attendance Heartbeat (every 2 minutes)
function startHeartbeatLoop() {
  if (heartbeatInterval) clearInterval(heartbeatInterval);
  heartbeatInterval = setInterval(async () => {
    try {
      await api('/attendance/heartbeat', { method: 'POST', body: '{}' });
    } catch {}
  }, 120000);
}

// Badges generators
function intensityPill(p) {
  const pr = String(p || 'Medium');
  const cls = pr === 'Critical' ? 'pill-intensity-critical' :
              pr === 'High' ? 'pill-intensity-high' :
              pr === 'Low' ? 'pill-intensity-low' : 'pill-intensity-medium';
  return `<span class="pill ${cls}">● ${esc(pr)}</span>`;
}

function statusPill(s) {
  const st = String(s || 'Not Started');
  const cls = st === 'Completed' ? 'pill-status-completed' :
              st === 'In Progress' ? 'pill-status-inprogress' :
              st === 'Paused' ? 'pill-status-paused' :
              st === 'Blocked' ? 'pill-status-blocked' : 'pill-status-notstarted';
  return `<span class="pill ${cls}">${esc(st)}</span>`;
}

function categoryPill(c) {
  const cat = String(c || 'Enhancement');
  const cls = cat.includes('Bug') ? 'pill-cat-bug' :
              cat.includes('New') ? 'pill-cat-new' :
              cat.includes('Update') ? 'pill-cat-update' :
              cat.includes('Maint') ? 'pill-cat-maint' : 'pill-cat-enhance';
  return `<span class="pill ${cls}">${esc(cat)}</span>`;
}

// Authentication View
function loginView() {
  if (timerInterval) clearInterval(timerInterval);
  if (heartbeatInterval) clearInterval(heartbeatInterval);

  $('#app').innerHTML = `
    <main class="login-shell">
      <section class="login-art">
        <div class="brand">
          JZD <b>InternalEx</b>
          <span class="brand-badge">2.0</span>
        </div>
        <div class="art-copy">
          <div class="eyebrow">INTERNAL OPERATIONS · TIME TRACKING · WORK MANAGEMENT</div>
          <h1>Good work deserves<br>great visibility.</h1>
          <p>Real-time task time tracking, project management, and attendance logs for the team moving JZD Technologies forward.</p>
        </div>
        <div class="art-foot">© ${new Date().getFullYear()} JZD Technologies · Internal Operations System</div>
      </section>

      <section class="login-side">
        <form class="login-card" id="loginForm">
          <div class="eyebrow">SECURE ACCESS</div>
          <h2>Sign in to workspace</h2>
          <p class="sub">Use your JZD username or email credentials.</p>

          <div class="field">
            <label>LOGIN ID / USERNAME *</label>
            <input name="username" autocomplete="username" required placeholder="e.g. employee@jzdtechnologies.com or username">
          </div>

          <div class="field">
            <label>PASSWORD *</label>
            <input name="password" type="password" autocomplete="current-password" required placeholder="Enter password">
          </div>

          <button class="btn btn-primary btn-block btn-lg" style="margin-top:10px">Sign in to InternalEx →</button>
          <div class="field-hint" style="text-align:center;margin-top:20px">
            Admin can sign in with configured credentials. Employee accounts are created in Management.
          </div>
        </form>
      </section>
    </main>
  `;

  $('#loginForm').onsubmit = async e => {
    e.preventDefault();
    let b = Object.fromEntries(new FormData(e.currentTarget));
    try {
      const res = await api('/login', { method: 'POST', body: JSON.stringify(b) });
      me = res.user;
      page = 'dashboard';
      toast(`Welcome back, ${me.name}!`);
      await load();
    } catch (err) {
      toast(err.message, true);
    }
  };
}

// Navigation items
const nav = [
  ['dashboard', '⌂', 'Dashboard'],
  ['tickets', '▤', 'Task List'],
  ['projects', '◈', 'Projects'],
  ['attendance', '⏱', 'Work & Time Logs'],
  ['management', '♙', 'Management']
];

async function load() {
  const [prRes, meRes] = await Promise.all([
    api('/projects'),
    api('/me')
  ]);
  projects = prRes.results || [];
  activeUserTimer = meRes.activeTimer || null;

  startTimerLoop();
  startHeartbeatLoop();
  shell(meRes.attendance);
  await go(page);
}

// App Shell
function shell(attendance) {
  const isPaused = attendance?.status === 'Paused';
  const loginTimeDisplay = attendance?.login_time ? fmtTime(attendance.login_time) : 'Active';

  $('#app').innerHTML = `
    <div class="layout">
      <div class="mobile-backdrop" id="backdrop"></div>
      
      <aside class="sidebar" id="sidebar">
        <div class="brand">
          JZD <b>InternalEx</b>
          <span class="brand-badge">2.0</span>
        </div>

        <div class="nav-label">WORKSPACE</div>
        <nav class="nav">
          ${nav.filter(x => x[0] !== 'management' || me.role === 'admin').map(x => `
            <button data-page="${x[0]}" class="${page === x[0] ? 'active' : ''}">
              <span>${x[1]}</span>${x[2]}
            </button>
          `).join('')}
        </nav>

        <div class="side-bottom">
          <div class="nav-label">ATTENDANCE CONTROLS</div>
          <div style="padding:0 10px 14px">
            <button class="btn btn-sm ${isPaused ? 'btn-success' : 'btn-light'} btn-block" id="sideAttendanceToggle">
              ${isPaused ? '▶ Resume Shift' : '⏸ Pause Shift / Break'}
            </button>
          </div>

          <div class="nav-label">SESSION</div>
          <nav class="nav">
            <button id="logout">↪ &nbsp;Sign out</button>
          </nav>

          <div class="profile">
            <div class="avatar">${esc(initials(me.name))}</div>
            <div>
              <strong>${esc(me.name)}</strong>
              <small>${me.role === 'admin' ? 'Administrator' : 'Team Member'}</small>
            </div>
          </div>
        </div>
      </aside>

      <main class="main">
        <header class="topbar">
          <div style="display:flex;align-items:center">
            <button class="mobile-menu" id="mobileMenu">☰</button>
            <div class="top-title" id="topTitle">Dashboard</div>
          </div>

          <div class="top-right">
            <div class="session-status-badge">
              <span class="session-dot ${isPaused ? 'paused' : ''}"></span>
              <span>${isPaused ? 'Shift Paused' : `Logged in at ${loginTimeDisplay}`}</span>
            </div>

            <button class="btn btn-sm ${isPaused ? 'btn-success' : 'btn-light'}" id="topAttendanceToggle">
              ${isPaused ? '▶ Resume' : '⏸ Break'}
            </button>

            <div class="top-date">
              ${new Date().toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}
            </div>
          </div>
        </header>

        <!-- Top Active Task Timer Banner -->
        <div id="topTimerBannerContainer"></div>

        <div class="content" id="content"></div>
      </main>
    </div>
  `;

  // Attach navigation events
  $$('[data-page]').forEach(b => b.onclick = () => go(b.dataset.page));

  $('#logout').onclick = async () => {
    try {
      await api('/logout', { method: 'POST', body: '{}' });
    } catch {}
    me = null;
    loginView();
  };

  const toggleAttendance = async () => {
    try {
      const nextStatus = isPaused ? 'Active' : 'Paused';
      await api('/attendance/toggle', { method: 'POST', body: JSON.stringify({ status: nextStatus }) });
      toast(nextStatus === 'Paused' ? 'Break started. Shift paused.' : 'Shift resumed!');
      await load();
    } catch (e) {
      toast(e.message, true);
    }
  };

  $('#sideAttendanceToggle').onclick = toggleAttendance;
  $('#topAttendanceToggle').onclick = toggleAttendance;

  $('#mobileMenu').onclick = () => {
    $('#sidebar').classList.toggle('open');
    $('#backdrop').classList.toggle('show');
  };
  $('#backdrop').onclick = () => {
    $('#sidebar').classList.remove('open');
    $('#backdrop').classList.remove('show');
  };

  renderTopTimerBanner();
}

function renderTopTimerBanner() {
  const container = $('#topTimerBannerContainer');
  if (!container) return;

  if (!activeUserTimer || !['running', 'paused'].includes(activeUserTimer.timer_state)) {
    container.innerHTML = '';
    return;
  }

  const isRunning = activeUserTimer.timer_state === 'running';
  const nowSecs = Math.floor(Date.now() / 1000);
  let currentSecs = activeUserTimer.accumulated_seconds || 0;
  if (isRunning && activeUserTimer.timer_last_started > 0) {
    currentSecs += Math.max(0, nowSecs - activeUserTimer.timer_last_started);
  }

  container.innerHTML = `
    <div class="top-timer-banner">
      <div class="top-timer-left">
        <div class="timer-pulse-icon" style="${isRunning ? '' : 'background:var(--amber);box-shadow:none;animation:none'}"></div>
        <div class="top-timer-clock" id="topTimerClock">${formatDigitalClock(currentSecs)}</div>
        <div class="top-timer-info">
          <div class="top-timer-title">⏱ Working on: ${esc(activeUserTimer.title)}</div>
          <div class="top-timer-sub">
            ${esc(activeUserTimer.project_name)}${activeUserTimer.sub_project ? ' · ' + esc(activeUserTimer.sub_project) : ''} · 
            <strong>${isRunning ? 'RUNNING' : 'PAUSED'}</strong>
          </div>
        </div>
      </div>
      <div class="top-timer-actions">
        ${isRunning
          ? `<button class="btn btn-sm btn-timer-pause" onclick="handleTimerAction('${activeUserTimer.id}', 'pause')">⏸ Pause Task</button>`
          : `<button class="btn btn-sm btn-timer-play" onclick="handleTimerAction('${activeUserTimer.id}', 'play')">▶ Resume Task</button>`
        }
        <button class="btn btn-sm btn-timer-stop" onclick="handleTimerAction('${activeUserTimer.id}', 'stop')">⏹ Stop & Finish</button>
      </div>
    </div>
  `;
}

// Page router
async function go(p) {
  page = p;
  $$('[data-page]').forEach(b => b.classList.toggle('active', b.dataset.page === p));
  $('#sidebar')?.classList.remove('open');
  $('#backdrop')?.classList.remove('show');

  const titles = {
    dashboard: 'Dashboard',
    tickets: 'Task Management',
    projects: 'Projects Directory',
    attendance: 'Work & Attendance Logs',
    management: 'Team Management'
  };
  $('#topTitle').textContent = titles[p] || 'Dashboard';

  if (p === 'dashboard') return renderDashboard();
  if (p === 'tickets') return renderTicketsPage();
  if (p === 'projects') return renderProjectsPage();
  if (p === 'attendance') return renderAttendancePage();
  if (p === 'management') return renderManagementPage();
}

// -------------------------------------------------------------
// TIMER ACTION HANDLER (Play, Pause, Stop)
// -------------------------------------------------------------
window.handleTimerAction = async (ticketId, action) => {
  try {
    const res = await api(`/tickets/${ticketId}/timer`, {
      method: 'POST',
      body: JSON.stringify({ action })
    });

    if (action === 'play') {
      toast('Timer started! Time recording is active.');
    } else if (action === 'pause') {
      toast(`Timer paused. Accumulated time: ${res.ticket.formatted_time}`);
    } else if (action === 'stop') {
      toast(`Task completed! Total time worked: ${res.ticket.formatted_time} (${res.ticket.hours}h)`);
    }

    // Refresh active timer state
    const meRes = await api('/me');
    activeUserTimer = meRes.activeTimer;
    renderTopTimerBanner();

    // Reload current page view
    if (page === 'dashboard') renderDashboard();
    else if (page === 'tickets') fetchTickets();
  } catch (err) {
    toast(err.message, true);
  }
};

// -------------------------------------------------------------
// DASHBOARD VIEW
// -------------------------------------------------------------
async function renderDashboard() {
  const d = await api('/dashboard');
  const admin = me.role === 'admin';
  const stats = d.stats || {};
  const totalHrs = Number(stats.total_hours || 0).toFixed(1);

  $('#content').innerHTML = `
    <div class="welcome">
      <div>
        <div class="eyebrow">${admin ? 'EXECUTIVE OVERVIEW' : 'PERSONAL WORKSPACE'}</div>
        <h1>${admin ? `Welcome back, ${esc(me.name.split(' ')[0])} 👋` : `Hello ${esc(me.name.split(' ')[0])}, ready to track your day?`}</h1>
        <p>${admin ? 'Real-time overview of tasks, team time tracking, and productivity.' : 'Track your active project tasks with one-click timers and clear visibility.'}</p>
      </div>
      <div class="welcome-actions">
        <button class="btn btn-primary" onclick="openNewTaskModal()">＋ New Task</button>
        <button class="btn btn-light" onclick="openNewProjectModal()">＋ New Project</button>
        <button class="btn btn-excel" onclick="window.location.href='/api/export/tickets'">⬇ Excel extract</button>
      </div>
    </div>

    <!-- Stats Grid -->
    <div class="stats">
      <div class="stat stat-gold">
        <div class="stat-top">
          <span>${admin ? 'All Tasks' : 'My Tasks'}</span>
          <span class="stat-icon gold">▤</span>
        </div>
        <div class="stat-num">${stats.total || 0}</div>
        <div class="stat-foot">Total tasks logged</div>
      </div>

      <div class="stat stat-blue">
        <div class="stat-top">
          <span>In Progress</span>
          <span class="stat-icon blue">▶</span>
        </div>
        <div class="stat-num">${stats.in_progress || 0}</div>
        <div class="stat-foot">${stats.paused || 0} currently paused</div>
      </div>

      <div class="stat stat-green">
        <div class="stat-top">
          <span>Completed</span>
          <span class="stat-icon green">✓</span>
        </div>
        <div class="stat-num">${stats.completed || 0}</div>
        <div class="stat-foot">Finished and verified</div>
      </div>

      <div class="stat stat-amber">
        <div class="stat-top">
          <span>Hours Worked</span>
          <span class="stat-icon amber">⏱</span>
        </div>
        <div class="stat-num">${totalHrs}h</div>
        <div class="stat-foot">Total recorded task time</div>
      </div>

      <div class="stat ${admin ? 'stat-blue' : 'stat-red'}">
        <div class="stat-top">
          <span>${admin ? 'Team Online' : 'Critical / High'}</span>
          <span class="stat-icon ${admin ? 'blue' : 'red'}">${admin ? '👥' : '⚠'}</span>
        </div>
        <div class="stat-num">${admin ? `${d.activeNow} / ${d.team}` : ((Number(stats.critical || 0) + Number(stats.high || 0)))}</div>
        <div class="stat-foot">${admin ? 'Employees currently active' : 'High priority issues'}</div>
      </div>
    </div>

    <!-- Main Section Grid -->
    <div class="section-grid">
      <section class="panel">
        <div class="panel-head">
          <div>
            <h3>Recent Task Activities</h3>
            <p>${admin ? 'Latest submissions across all team members' : 'Your recently updated tasks and timer states'}</p>
          </div>
          <div class="panel-actions">
            <button class="btn btn-sm btn-excel" onclick="window.location.href='/api/export/tickets'">⬇ Excel extract</button>
            <button class="btn btn-sm btn-light" onclick="go('tickets')">View all →</button>
          </div>
        </div>

        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Task / Sub Project</th>
                <th>Category</th>
                <th>Intensity</th>
                <th>Status</th>
                <th>Time Worked</th>
                <th>Timer Action</th>
              </tr>
            </thead>
            <tbody>
              ${renderTaskRows(d.recent || [], admin)}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <div class="quick-card">
          <div class="eyebrow">QUICK ACTIONS</div>
          <h3>Work Smart. Track accurately.</h3>
          <p>Start a task timer when you begin. Pause anytime you step away. Total hours automatically record when stopped.</p>
          <div style="display:flex;gap:10px;flex-wrap:wrap">
            <button class="btn btn-primary" onclick="openNewTaskModal()">＋ Create Task</button>
            <button class="btn btn-light" onclick="openNewProjectModal()">＋ Add Project</button>
          </div>
        </div>

        <div class="panel">
          <div class="panel-head">
            <div>
              <h3>How Time Tracking Works</h3>
              <p>Simple standup flow for the team</p>
            </div>
          </div>
          <div class="activity-list">
            <div class="activity">
              <span class="activity-dot"></span>
              <div>
                <strong>1. Start or Play Task</strong>
                <p>Click Play on any task. The timer begins recording your work seconds automatically.</p>
              </div>
            </div>
            <div class="activity">
              <span class="activity-dot"></span>
              <div>
                <strong>2. Pause when away</strong>
                <p>Going for tea, lunch, or a meeting? Click Pause. Time is preserved and resumes when you hit Play.</p>
              </div>
            </div>
            <div class="activity">
              <span class="activity-dot"></span>
              <div>
                <strong>3. Stop when done</strong>
                <p>Click Stop. Total hours and exact duration are saved and displayed to you and admin.</p>
              </div>
            </div>
            <div class="activity">
              <span class="activity-dot"></span>
              <div>
                <strong>4. Excel Extract</strong>
                <p>Download clean, structured Excel/CSV reports of all work logs anytime with one click.</p>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  `;
}

// -------------------------------------------------------------
// TASK ROWS TABLE GENERATOR
// -------------------------------------------------------------
function renderTaskRows(list, isAdmin) {
  if (!list.length) {
    return `<tr><td colspan="6" class="table-empty">No tasks found. Click "＋ New Task" to get started.</td></tr>`;
  }

  const nowSecs = Math.floor(Date.now() / 1000);

  return list.map(t => {
    const isRunning = t.timer_state === 'running';
    const isPaused = t.timer_state === 'paused';
    let currentSecs = t.accumulated_seconds || 0;
    if (isRunning && t.timer_last_started > 0) {
      currentSecs += Math.max(0, nowSecs - t.timer_last_started);
    }

    const clockDisplay = formatDigitalClock(currentSecs);
    const hoursDisplay = Number(t.hours || (currentSecs / 3600)).toFixed(2) + 'h';

    return `
      <tr>
        <td>
          <div class="ticket-title" title="${esc(t.title)}">${esc(t.title)}</div>
          <div class="ticket-sub">
            <strong>${esc(t.project_name)}</strong>
            ${t.sub_project ? `<span class="tag-subcat">Sub: ${esc(t.sub_project)}</span>` : ''}
            <span>· ${esc(t.employee_name)}</span>
            ${t.assigned_to && t.assigned_to !== t.employee_name ? `<span>· Assigned: ${esc(t.assigned_to)}</span>` : ''}
          </div>
        </td>

        <td>
          <div>${categoryPill(t.category || t.ticket_type)}</div>
          <div style="margin-top:4px"><span class="tag-subcat">${esc(t.sub_category || 'Development')}</span></div>
        </td>

        <td>${intensityPill(t.priority)}</td>

        <td>${statusPill(t.status)}</td>

        <td>
          <div class="time-tag ${isRunning ? 'active' : ''}">
            <span data-timer-id="${t.id}" data-timer-state="${t.timer_state}" data-timer-started="${t.timer_last_started || 0}" data-timer-accum="${t.accumulated_seconds || 0}">
              ${clockDisplay}
            </span>
            <small style="color:var(--muted)">(${hoursDisplay})</small>
          </div>
          ${t.completed_at ? `<div style="font-size:10px;color:var(--green-text);margin-top:3px">✓ Stopped</div>` : ''}
        </td>

        <td>
          <div style="display:flex;align-items:center;gap:6px">
            ${isRunning
              ? `<button class="btn btn-sm btn-timer-pause" title="Pause Task" onclick="handleTimerAction('${t.id}', 'pause')">⏸ Pause</button>
                 <button class="btn btn-sm btn-timer-stop" title="Stop Task" onclick="handleTimerAction('${t.id}', 'stop')">⏹ Stop</button>`
              : isPaused
              ? `<button class="btn btn-sm btn-timer-play" title="Resume Task" onclick="handleTimerAction('${t.id}', 'play')">▶ Resume</button>
                 <button class="btn btn-sm btn-timer-stop" title="Stop Task" onclick="handleTimerAction('${t.id}', 'stop')">⏹ Stop</button>`
              : t.status === 'Completed'
              ? `<button class="btn btn-sm btn-light" title="Resume Completed Task" onclick="handleTimerAction('${t.id}', 'play')">↺ Reopen</button>`
              : `<button class="btn btn-sm btn-timer-play" title="Start Task" onclick="handleTimerAction('${t.id}', 'play')">▶ Start</button>`
            }
            <button class="btn btn-sm btn-light" onclick="openTaskDetailModal('${t.id}')">View</button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

// -------------------------------------------------------------
// TASK LIST PAGE
// -------------------------------------------------------------
async function renderTicketsPage() {
  const p = await api('/projects');
  projects = p.results || [];

  if (me.role === 'admin') {
    const uRes = await api('/users');
    users = (uRes.results || []).filter(u => u.role === 'employee');
  }

  $('#content').innerHTML = `
    <div class="page-title" style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:16px">
      <div>
        <h1>Task Management & Time Tracking</h1>
        <p>${me.role === 'admin' ? 'Review team activity, problem intensity, and live task timers.' : 'Create tasks, track work with Play/Pause/Stop timers, and view total time recorded.'}</p>
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap">
        <button class="btn btn-primary" onclick="openNewTaskModal()">＋ New Task</button>
        <button class="btn btn-light" onclick="openNewProjectModal()">＋ New Project</button>
        <button class="btn btn-excel" id="exportTasksBtn">⬇ Excel extract</button>
      </div>
    </div>

    <!-- Filter Bar -->
    <section class="panel">
      <div class="panel-head">
        <div>
          <h3>Filter Tasks & Projects</h3>
          <p>Filter by problem intensity, sub-project, sub-category, or dates</p>
        </div>
        <button class="btn btn-sm btn-light" id="refreshTickets">↻ Refresh</button>
      </div>

      <div class="filterbar">
        <div class="filter filter-search">
          <input id="searchFilter" placeholder="Search task title, details, remarks, project...">
        </div>

        <div class="filter">
          <select id="projectFilter">
            <option value="">All Projects</option>
            ${projects.map(x => `<option value="${esc(x.name)}">${esc(x.name)}</option>`).join('')}
          </select>
        </div>

        <div class="filter">
          <input id="subProjectFilter" placeholder="Sub-project...">
        </div>

        <div class="filter">
          <select id="categoryFilter">
            <option value="">All Categories</option>
            ${CATEGORIES.map(c => `<option>${c}</option>`).join('')}
          </select>
        </div>

        <div class="filter">
          <select id="subCategoryFilter">
            <option value="">All Sub-categories</option>
            ${SUB_CATEGORIES.map(sc => `<option>${sc}</option>`).join('')}
          </select>
        </div>

        <div class="filter">
          <select id="priorityFilter">
            <option value="">All Intensity Levels</option>
            ${PRIORITIES.map(pr => `<option>${pr}</option>`).join('')}
          </select>
        </div>

        <div class="filter">
          <select id="statusFilter">
            <option value="">All Statuses</option>
            ${STATUSES.map(s => `<option>${s}</option>`).join('')}
          </select>
        </div>

        ${me.role === 'admin' ? `
          <div class="filter">
            <select id="employeeFilter">
              <option value="">All Employees</option>
              ${users.map(u => `<option value="${u.id}">${esc(u.full_name)}</option>`).join('')}
            </select>
          </div>
        ` : ''}

        <div class="filter">
          <input id="fromDateFilter" type="date" aria-label="From Date">
        </div>

        <div class="filter">
          <input id="toDateFilter" type="date" aria-label="To Date">
        </div>
      </div>

      <!-- Tasks Table -->
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Task Name & Sub Project</th>
              <th>Category & Sub-cat</th>
              <th>Intensity</th>
              <th>Status</th>
              <th>Time Worked</th>
              <th>Timer Action</th>
            </tr>
          </thead>
          <tbody id="ticketRowsContainer">
            <tr><td colspan="6" class="table-empty">Loading tasks...</td></tr>
          </tbody>
        </table>
      </div>
    </section>
  `;

  // Filter events
  ['searchFilter', 'projectFilter', 'subProjectFilter', 'categoryFilter', 'subCategoryFilter', 'priorityFilter', 'statusFilter', 'employeeFilter', 'fromDateFilter', 'toDateFilter'].forEach(id => {
    $('#' + id)?.addEventListener('input', fetchTickets);
    $('#' + id)?.addEventListener('change', fetchTickets);
  });

  $('#refreshTickets').onclick = fetchTickets;
  $('#exportTasksBtn').onclick = exportFilteredTasks;

  await fetchTickets();
}

async function fetchTickets() {
  const q = new URLSearchParams();
  const mappings = [
    ['status', 'statusFilter'],
    ['project', 'projectFilter'],
    ['sub_project', 'subProjectFilter'],
    ['category', 'categoryFilter'],
    ['sub_category', 'subCategoryFilter'],
    ['priority', 'priorityFilter'],
    ['employee', 'employeeFilter'],
    ['from', 'fromDateFilter'],
    ['to', 'toDateFilter'],
    ['search', 'searchFilter']
  ];

  mappings.forEach(([param, id]) => {
    const val = $('#' + id)?.value;
    if (val) q.set(param, val);
  });

  try {
    const res = await api('/tickets?' + q.toString());
    taskCache = res.results || [];
    renderFilteredTickets();
  } catch (err) {
    toast(err.message, true);
  }
}

function renderFilteredTickets() {
  const container = $('#ticketRowsContainer');
  if (!container) return;
  container.innerHTML = renderTaskRows(taskCache, me.role === 'admin');
}

function exportFilteredTasks() {
  const q = new URLSearchParams();
  const mappings = [
    ['status', 'statusFilter'],
    ['project', 'projectFilter'],
    ['sub_project', 'subProjectFilter'],
    ['category', 'categoryFilter'],
    ['sub_category', 'subCategoryFilter'],
    ['priority', 'priorityFilter'],
    ['employee', 'employeeFilter'],
    ['from', 'fromDateFilter'],
    ['to', 'toDateFilter'],
    ['search', 'searchFilter']
  ];
  mappings.forEach(([param, id]) => {
    const val = $('#' + id)?.value;
    if (val) q.set(param, val);
  });
  window.location.href = '/api/export/tickets?' + q.toString();
}

// -------------------------------------------------------------
// NEW TASK MODAL (Accessible by Admin and all Users)
// -------------------------------------------------------------
window.openNewTaskModal = () => {
  const modal = document.createElement('div');
  modal.className = 'modal-backdrop';
  modal.id = 'taskModal';

  modal.innerHTML = `
    <div class="modal">
      <div class="modal-head">
        <div>
          <h3>Create New Task</h3>
          <p style="margin:4px 0 0;font-size:12px;color:var(--muted)">All employees and admins can add tasks with multi-project & timer support.</p>
        </div>
        <button class="modal-close" onclick="$('#taskModal').remove()">✕</button>
      </div>

      <form id="newTaskForm">
        <div class="field">
          <label>TASK NAME / TITLE *</label>
          <input name="title" required maxlength="200" placeholder="e.g. Implement OAuth login and session persistence">
        </div>

        <div class="form-grid">
          <div class="field">
            <label>PROJECT *</label>
            <div style="display:flex;gap:8px">
              <select name="project_name" required id="modalProjectSelect" style="flex:1">
                <option value="">Select active project</option>
                ${projects.filter(p => p.status === 'Active').map(p => `<option value="${esc(p.name)}">${esc(p.name)}</option>`).join('')}
              </select>
              <button type="button" class="btn btn-light" onclick="openNewProjectModal()" title="Add new project">＋</button>
            </div>
          </div>

          <div class="field">
            <label>SUB PROJECT</label>
            <input name="sub_project" placeholder="e.g. Frontend, Auth API, Billing, Mobile">
            <div class="field-hint">Specify the module or component within the project</div>
          </div>
        </div>

        <div class="form-grid-3">
          <div class="field">
            <label>CATEGORY *</label>
            <select name="category" required>
              ${CATEGORIES.map(c => `<option ${c === 'Enhancement' ? 'selected' : ''}>${c}</option>`).join('')}
            </select>
          </div>

          <div class="field">
            <label>SUB CATEGORY *</label>
            <select name="sub_category" required>
              ${SUB_CATEGORIES.map(sc => `<option ${sc === 'Development' ? 'selected' : ''}>${sc}</option>`).join('')}
            </select>
          </div>

          <div class="field">
            <label>PROBLEM INTENSITY *</label>
            <select name="priority" required>
              ${PRIORITIES.map(pr => `<option ${pr === 'Medium' ? 'selected' : ''}>${pr}</option>`).join('')}
            </select>
          </div>
        </div>

        <div class="form-grid">
          <div class="field">
            <label>INTERNAL ASSIGNING</label>
            <input name="assigned_to" value="${esc(me.name)}" placeholder="Assigned employee name">
            <div class="field-hint">Defaults to you, or assign to an intern/colleague</div>
          </div>

          <div class="field">
            <label>WORK DATE *</label>
            <input name="work_date" type="date" value="${today()}" required>
          </div>
        </div>

        <div class="field">
          <label>REMARKS / COMMENTS</label>
          <input name="remarks" placeholder="Optional notes, current blocker, or context">
        </div>

        <div class="field">
          <label>ATTACHMENT LINK / DOCUMENT REFERENCE</label>
          <input name="attachment_url" placeholder="e.g. https://github.com/pr/42 or file documentation link">
        </div>

        <div class="field">
          <label>TASK DETAILS / SCOPE *</label>
          <textarea name="details" required placeholder="What will be done, requirements, test steps..."></textarea>
        </div>

        <label class="field-check">
          <input type="checkbox" name="auto_start" checked>
          <span>▶ Start recording time immediately (Starts Play timer on creation)</span>
        </label>

        <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:20px">
          <button type="button" class="btn btn-light" onclick="$('#taskModal').remove()">Cancel</button>
          <button class="btn btn-primary">Create Task & Save</button>
        </div>
      </form>
    </div>
  `;

  document.body.appendChild(modal);

  $('#newTaskForm').onsubmit = async e => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const body = Object.fromEntries(fd);
    body.auto_start = fd.get('auto_start') === 'on';

    try {
      await api('/tickets', { method: 'POST', body: JSON.stringify(body) });
      toast(body.auto_start ? 'Task created and timer started! ⏱' : 'Task created successfully.');
      $('#taskModal').remove();

      // Refresh active timer & reload views
      const meRes = await api('/me');
      activeUserTimer = meRes.activeTimer;
      renderTopTimerBanner();

      if (page === 'tickets') await fetchTickets();
      else if (page === 'dashboard') await renderDashboard();
    } catch (err) {
      toast(err.message, true);
    }
  };
};

// -------------------------------------------------------------
// NEW PROJECT MODAL (Open to Admin and all Users)
// -------------------------------------------------------------
window.openNewProjectModal = () => {
  const modal = document.createElement('div');
  modal.className = 'modal-backdrop';
  modal.id = 'projectModal';

  modal.innerHTML = `
    <div class="modal" style="width:min(100%, 500px)">
      <div class="modal-head">
        <div>
          <h3>Add New Project</h3>
          <p style="margin:4px 0 0;font-size:12px;color:var(--muted)">Projects are immediately available to all team members.</p>
        </div>
        <button class="modal-close" onclick="$('#projectModal').remove()">✕</button>
      </div>

      <form id="newProjectForm">
        <div class="field">
          <label>PROJECT NAME *</label>
          <input name="name" required maxlength="120" placeholder="e.g. JZD Customer Portal">
        </div>

        <div class="field">
          <label>DESCRIPTION</label>
          <textarea name="description" placeholder="Project scope, objectives, or client..."></textarea>
        </div>

        <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:20px">
          <button type="button" class="btn btn-light" onclick="$('#projectModal').remove()">Cancel</button>
          <button class="btn btn-primary">＋ Create Project</button>
        </div>
      </form>
    </div>
  `;

  document.body.appendChild(modal);

  $('#newProjectForm').onsubmit = async e => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.currentTarget));
    try {
      await api('/projects', { method: 'POST', body: JSON.stringify(body) });
      toast('Project added successfully!');
      $('#projectModal').remove();

      // Refresh projects
      const prRes = await api('/projects');
      projects = prRes.results || [];

      // Update any open select dropdowns
      const sel = $('#modalProjectSelect');
      if (sel) {
        sel.innerHTML = `<option value="">Select active project</option>` +
          projects.filter(p => p.status === 'Active').map(p => `<option value="${esc(p.name)}">${esc(p.name)}</option>`).join('');
        sel.value = body.name;
      }

      if (page === 'projects') renderProjectsPage();
    } catch (err) {
      toast(err.message, true);
    }
  };
};

// -------------------------------------------------------------
// TASK DETAIL / REVIEW MODAL
// -------------------------------------------------------------
window.openTaskDetailModal = async ticketId => {
  const t = taskCache.find(x => x.id === ticketId) || (await api('/tickets?id=' + ticketId)).results?.[0];
  if (!t) return toast('Task details not found.', true);

  const isAdmin = me.role === 'admin';
  const isOwner = t.user_id === me.id || t.assigned_to === me.name;
  const canEdit = isAdmin || isOwner;

  const modal = document.createElement('div');
  modal.className = 'modal-backdrop';
  modal.id = 'taskDetailModal';

  modal.innerHTML = `
    <div class="modal">
      <div class="modal-head">
        <div>
          <h3>Task Details & Time Record</h3>
          <p style="margin:4px 0 0;font-size:12px;color:var(--muted)">Task ID: ${t.id}</p>
        </div>
        <button class="modal-close" onclick="$('#taskDetailModal').remove()">✕</button>
      </div>

      <div style="display:grid;gap:16px">
        <div style="background:#f8fafc;padding:16px;border-radius:10px;border:1px solid var(--line)">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:8px">
            <h4 style="margin:0;font-size:16px;font-weight:700;color:var(--ink)">${esc(t.title)}</h4>
            ${intensityPill(t.priority)}
          </div>
          <div style="font-size:12px;color:var(--muted);display:flex;gap:10px;flex-wrap:wrap">
            <span>Project: <strong>${esc(t.project_name)}</strong></span>
            ${t.sub_project ? `<span>Sub-project: <strong>${esc(t.sub_project)}</strong></span>` : ''}
            <span>Category: ${categoryPill(t.category || t.ticket_type)}</span>
            <span>Sub-cat: <strong>${esc(t.sub_category || 'Development')}</strong></span>
          </div>
        </div>

        <div class="form-grid">
          <div class="panel" style="margin:0;padding:14px">
            <div class="stat-top"><span>Total Recorded Time</span> <span>⏱</span></div>
            <div style="font-family:'JetBrains Mono',monospace;font-size:24px;font-weight:700;color:var(--ink);margin:8px 0">
              ${formatDigitalClock(t.accumulated_seconds || 0)}
            </div>
            <div style="font-size:11px;color:var(--muted)">
              Equivalent: <strong>${Number(t.hours || 0).toFixed(2)} hours</strong>
            </div>
          </div>

          <div class="panel" style="margin:0;padding:14px">
            <div class="stat-top"><span>Time Stamps</span> <span>◷</span></div>
            <div style="font-size:12px;line-height:1.7;margin-top:6px">
              <div>Started: <strong>${t.started_at ? fmtTime(t.started_at) : 'Not started yet'}</strong></div>
              <div>Ended: <strong>${t.completed_at ? fmtTime(t.completed_at) : (t.status === 'Completed' ? 'Completed' : 'In Progress')}</strong></div>
              <div>Date: <strong>${fmtDate(t.work_date)}</strong></div>
            </div>
          </div>
        </div>

        <div>
          <label style="font-size:11px;font-weight:700;color:#4b586e;text-transform:uppercase">Task Scope & Details</label>
          <div style="background:#ffffff;border:1px solid var(--line);border-radius:8px;padding:12px;font-size:13px;line-height:1.6;margin-top:6px;white-space:pre-wrap">
            ${esc(t.details || 'No details provided.')}
          </div>
        </div>

        ${t.attachment_url ? `
          <div>
            <label style="font-size:11px;font-weight:700;color:#4b586e;text-transform:uppercase">Attachment Reference</label>
            <div style="margin-top:4px">
              <a href="${esc(t.attachment_url)}" target="_blank" rel="noopener noreferrer" style="color:var(--blue);font-size:13px;word-break:break-all">
                🔗 ${esc(t.attachment_url)}
              </a>
            </div>
          </div>
        ` : ''}

        <form id="editTaskForm">
          <div class="form-grid">
            <div class="field">
              <label>STATUS</label>
              <select name="status" ${canEdit ? '' : 'disabled'}>
                ${STATUSES.map(s => `<option ${s === t.status ? 'selected' : ''}>${s}</option>`).join('')}
              </select>
            </div>

            <div class="field">
              <label>PROBLEM INTENSITY</label>
              <select name="priority" ${canEdit ? '' : 'disabled'}>
                ${PRIORITIES.map(pr => `<option ${pr === t.priority ? 'selected' : ''}>${pr}</option>`).join('')}
              </select>
            </div>
          </div>

          <div class="field">
            <label>EMPLOYEE REMARKS / COMMENTS</label>
            <textarea name="remarks" ${canEdit ? '' : 'disabled'} placeholder="Add progress comments or blockers...">${esc(t.remarks || '')}</textarea>
          </div>

          ${isAdmin ? `
            <div class="field">
              <label>ADMIN REVIEW NOTES</label>
              <textarea name="admin_note" placeholder="Administrator verification note or feedback...">${esc(t.admin_note || '')}</textarea>
            </div>
          ` : t.admin_note ? `
            <div class="notice">
              <strong>Admin Note:</strong> ${esc(t.admin_note)}
            </div>
          ` : ''}

          <div style="display:flex;justify-content:space-between;align-items:center;margin-top:20px;border-top:1px solid var(--line);padding-top:16px">
            <div>
              ${canEdit ? `
                <button type="button" class="btn btn-danger btn-sm" onclick="deleteTask('${t.id}')">Delete Task</button>
              ` : ''}
            </div>
            <div style="display:flex;gap:10px">
              <button type="button" class="btn btn-light" onclick="$('#taskDetailModal').remove()">Close</button>
              ${canEdit ? `<button class="btn btn-primary">Save Changes</button>` : ''}
            </div>
          </div>
        </form>
      </div>
    </div>
  `;

  document.body.appendChild(modal);

  $('#editTaskForm').onsubmit = async e => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.currentTarget));
    try {
      await api(`/tickets/${t.id}`, { method: 'PATCH', body: JSON.stringify(body) });
      toast('Task updated successfully.');
      $('#taskDetailModal').remove();
      if (page === 'tickets') fetchTickets();
      else if (page === 'dashboard') renderDashboard();
    } catch (err) {
      toast(err.message, true);
    }
  };
};

window.deleteTask = async id => {
  if (!confirm('Are you sure you want to delete this task?')) return;
  try {
    await api(`/tickets/${id}`, { method: 'DELETE' });
    toast('Task deleted.');
    $('#taskDetailModal')?.remove();
    if (page === 'tickets') fetchTickets();
    else if (page === 'dashboard') renderDashboard();
  } catch (err) {
    toast(err.message, true);
  }
};

// -------------------------------------------------------------
// PROJECTS PAGE
// -------------------------------------------------------------
async function renderProjectsPage() {
  const prRes = await api('/projects');
  projects = prRes.results || [];
  const isAdmin = me.role === 'admin';

  $('#content').innerHTML = `
    <div class="page-title" style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:16px">
      <div>
        <h1>Projects Directory</h1>
        <p>Projects and sub-projects are available to all team members for task tracking.</p>
      </div>
      <button class="btn btn-primary" onclick="openNewProjectModal()">＋ Add Project</button>
    </div>

    <section class="panel">
      <div class="panel-head">
        <div>
          <h3>Active Projects (${projects.length})</h3>
          <p>Projects directory managed by team and administrators</p>
        </div>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Project Name</th>
              <th>Description</th>
              <th>Status</th>
              <th>Created Date</th>
              ${isAdmin ? '<th>Action</th>' : ''}
            </tr>
          </thead>
          <tbody>
            ${projects.length ? projects.map(p => `
              <tr>
                <td><strong>${esc(p.name)}</strong></td>
                <td style="color:var(--muted);max-width:320px;overflow:hidden;text-overflow:ellipsis">${esc(p.description || '—')}</td>
                <td><span class="pill pill-status-completed">${esc(p.status)}</span></td>
                <td>${fmtDate(p.created_at)}</td>
                ${isAdmin ? `
                  <td>
                    <button class="btn btn-sm btn-danger" onclick="deleteProject('${p.id}')">Delete</button>
                  </td>
                ` : ''}
              </tr>
            `).join('') : `
              <tr><td colspan="${isAdmin ? 5 : 4}" class="table-empty">No projects added yet. Click "＋ Add Project" to create one.</td></tr>
            `}
          </tbody>
        </table>
      </div>
    </section>
  `;
}

window.deleteProject = async id => {
  const pr = projects.find(p => p.id === id);
  const name = pr?.name || 'this project';
  if (!confirm(`Delete project "${name}"? Existing task history is preserved.`)) return;
  try {
    await api('/projects/' + id, { method: 'DELETE' });
    toast('Project deleted.');
    renderProjectsPage();
  } catch (err) {
    toast(err.message, true);
  }
};

// -------------------------------------------------------------
// ATTENDANCE & WORK LOGS PAGE (ADMIN & EMPLOYEE)
// -------------------------------------------------------------
async function renderAttendancePage() {
  const isAdmin = me.role === 'admin';
  if (isAdmin) {
    const uRes = await api('/users');
    users = (uRes.results || []).filter(u => u.role === 'employee');
  }

  $('#content').innerHTML = `
    <div class="page-title" style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:16px">
      <div>
        <h1>Employee Work & Attendance Logs</h1>
        <p>${isAdmin ? 'Track employee daily login times, logout times, session durations, and total task hours worked.' : 'View your daily login times, attendance records, and recorded work hours.'}</p>
      </div>
      <div style="display:flex;gap:10px">
        ${isAdmin ? `<button class="btn btn-excel" id="exportAttendanceBtn">⬇ Excel extract</button>` : ''}
        <button class="btn btn-light" id="refreshAttendance">↻ Refresh</button>
      </div>
    </div>

    <!-- Attendance Filters -->
    <section class="panel">
      <div class="filterbar">
        ${isAdmin ? `
          <div class="filter">
            <select id="attEmployeeFilter">
              <option value="">All Employees</option>
              ${users.map(u => `<option value="${u.id}">${esc(u.full_name)} (@${esc(u.username)})</option>`).join('')}
            </select>
          </div>
        ` : ''}

        <div class="filter">
          <input id="attDateFilter" type="date" value="${today()}" aria-label="Specific Date">
        </div>

        <div class="filter">
          <input id="attFromDateFilter" type="date" aria-label="From Date">
        </div>

        <div class="filter">
          <input id="attToDateFilter" type="date" aria-label="To Date">
        </div>
      </div>

      <!-- Attendance Table -->
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Employee Name</th>
              <th>Date</th>
              <th>Login Time</th>
              <th>Logout Time</th>
              <th>Online Session Duration</th>
              <th>Task Work Time</th>
              <th>Attendance Status</th>
            </tr>
          </thead>
          <tbody id="attendanceRowsContainer">
            <tr><td colspan="7" class="table-empty">Loading attendance logs...</td></tr>
          </tbody>
        </table>
      </div>
    </section>
  `;

  $('#refreshAttendance').onclick = fetchAttendance;
  $('#exportAttendanceBtn')?.addEventListener('click', () => {
    const q = new URLSearchParams();
    if ($('#attEmployeeFilter')?.value) q.set('employee', $('#attEmployeeFilter').value);
    if ($('#attFromDateFilter')?.value) q.set('from', $('#attFromDateFilter').value);
    if ($('#attToDateFilter')?.value) q.set('to', $('#attToDateFilter').value);
    window.location.href = '/api/export/attendance?' + q.toString();
  });

  ['attEmployeeFilter', 'attDateFilter', 'attFromDateFilter', 'attToDateFilter'].forEach(id => {
    $('#' + id)?.addEventListener('change', fetchAttendance);
  });

  await fetchAttendance();
}

async function fetchAttendance() {
  const q = new URLSearchParams();
  if ($('#attEmployeeFilter')?.value) q.set('employee', $('#attEmployeeFilter').value);
  if ($('#attDateFilter')?.value) q.set('date', $('#attDateFilter').value);
  if ($('#attFromDateFilter')?.value) q.set('from', $('#attFromDateFilter').value);
  if ($('#attToDateFilter')?.value) q.set('to', $('#attToDateFilter').value);

  try {
    const res = await api('/attendance?' + q.toString());
    attendanceCache = res.results || [];
    renderAttendanceRows();
  } catch (err) {
    toast(err.message, true);
  }
}

function renderAttendanceRows() {
  const container = $('#attendanceRowsContainer');
  if (!container) return;

  if (!attendanceCache.length) {
    container.innerHTML = `<tr><td colspan="7" class="table-empty">No attendance records found for selected dates.</td></tr>`;
    return;
  }

  container.innerHTML = attendanceCache.map(a => {
    const isOnline = !a.logout_time;
    const loginTime = fmtTime(a.login_time);
    const logoutTime = a.logout_time ? fmtTime(a.logout_time) : '<span style="color:var(--green-text);font-weight:700">🟢 Active Now</span>';

    return `
      <tr>
        <td>
          <strong>${esc(a.employee_name)}</strong>
          <small style="display:block;color:var(--muted)">@${esc(a.username)}</small>
        </td>
        <td>${fmtDate(a.log_date)}</td>
        <td><strong>${loginTime}</strong></td>
        <td>${logoutTime}</td>
        <td>
          <span class="time-tag ${isOnline ? 'active' : ''}">${a.formattedSession || formatSecs(a.total_seconds)}</span>
        </td>
        <td>
          <span class="time-tag active">${a.formattedTaskWork || '0s'} (${a.taskWorkHours || '0.00'}h)</span>
        </td>
        <td>
          <span class="pill ${a.status === 'Active' ? 'pill-status-completed' : a.status === 'Paused' ? 'pill-status-paused' : 'pill-status-notstarted'}">
            ${esc(a.status)}
          </span>
        </td>
      </tr>
    `;
  }).join('');
}

// -------------------------------------------------------------
// MANAGEMENT PAGE (ADMIN ONLY)
// -------------------------------------------------------------
async function renderManagementPage() {
  if (me.role !== 'admin') return go('dashboard');

  const uRes = await api('/users');
  users = uRes.results || [];
  const employees = users.filter(x => x.role === 'employee');

  $('#content').innerHTML = `
    <div class="page-title">
      <h1>Employee Management</h1>
      <p>Create employee and intern credentials, control workspace access, and oversee staff accounts.</p>
    </div>

    <!-- Create Employee Panel -->
    <section class="panel">
      <div class="panel-head">
        <div>
          <h3>Create Employee Access</h3>
          <p>Add new team members with individual login IDs and passwords.</p>
        </div>
        <span class="pill pill-status-inprogress">ADMIN ONLY</span>
      </div>

      <form id="createEmployeeForm">
        <div class="form-grid-3">
          <div class="field">
            <label>FULL NAME *</label>
            <input name="name" required maxlength="100" placeholder="e.g. John Doe">
          </div>

          <div class="field">
            <label>USERNAME / LOGIN ID *</label>
            <input name="username" required minlength="3" maxlength="80" pattern="[a-zA-Z0-9._@-]+" placeholder="e.g. john.doe or john@gmail.com">
          </div>

          <div class="field">
            <label>PASSWORD *</label>
            <input name="password" type="password" minlength="10" required placeholder="Minimum 10 characters">
          </div>
        </div>

        <div class="notice">
          Share login credentials securely with the employee. Employees can create tasks, projects, log work, and run timers.
        </div>

        <button class="btn btn-primary">＋ Create Employee Account</button>
      </form>
    </section>

    <!-- Team Directory -->
    <section class="panel">
      <div class="panel-head">
        <div>
          <h3>Team Directory (${employees.length})</h3>
          <p>${employees.filter(x => x.active).length} Active Accounts</p>
        </div>
        <button class="btn btn-sm btn-light" id="refreshUsersBtn">↻ Refresh</button>
      </div>

      <div class="team-cards">
        ${employees.length ? employees.map(x => `
          <article class="team-card">
            <div class="team-card-top">
              <div class="avatar">${esc(initials(x.full_name))}</div>
              <div>
                <strong>${esc(x.full_name)}</strong>
                <small>@${esc(x.username)}</small>
              </div>
            </div>

            <div class="team-meta">
              <span class="pill ${x.active ? 'pill-status-completed' : 'pill-status-blocked'}">
                ${x.active ? 'Active' : 'Inactive'}
              </span>
              <span>Joined ${fmtDate(x.created_at)}</span>
            </div>

            <div style="display:flex;justify-content:flex-end;margin-top:16px">
              <button class="btn btn-sm ${x.active ? 'btn-danger' : 'btn-success'}" onclick="toggleEmployeeStatus('${x.id}', ${x.active ? 'false' : 'true'})">
                ${x.active ? 'Deactivate' : 'Reactivate'}
              </button>
            </div>
          </article>
        `).join('') : `
          <div class="table-empty" style="grid-column:1/-1">No employee accounts created yet. Use the form above to add an employee.</div>
        `}
      </div>

      <div class="divider"></div>

      <!-- Admin Card -->
      <div class="team-card" style="max-width:380px">
        <div class="team-card-top">
          <div class="avatar">${esc(initials(me.name))}</div>
          <div>
            <strong>${esc(me.name)}</strong>
            <small>@${esc(me.username)}</small>
          </div>
        </div>
        <div class="team-meta">
          <span class="pill pill-intensity-medium">Administrator</span>
          <span>Full Access</span>
        </div>
      </div>
    </section>
  `;

  $('#createEmployeeForm').onsubmit = async e => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.currentTarget));
    try {
      await api('/users', { method: 'POST', body: JSON.stringify(body) });
      toast('Employee account created successfully!');
      e.currentTarget.reset();
      await renderManagementPage();
    } catch (err) {
      toast(err.message, true);
    }
  };

  $('#refreshUsersBtn').onclick = renderManagementPage;
}

window.toggleEmployeeStatus = async (id, activate) => {
  const emp = users.find(u => u.id === id);
  const name = emp?.full_name || 'this employee';
  if (!confirm(`${activate ? 'Reactivate' : 'Deactivate'} access for ${name}?`)) return;
  try {
    await api(`/users/${id}`, { method: 'PATCH', body: JSON.stringify({ active: activate }) });
    toast(`Account ${activate ? 'reactivated' : 'deactivated'}.`);
    await renderManagementPage();
  } catch (err) {
    toast(err.message, true);
  }
};

// -------------------------------------------------------------
// APP INITIALIZATION
// -------------------------------------------------------------
(async () => {
  try {
    const res = await api('/me');
    me = res.user;
    await load();
  } catch {
    loginView();
  }
})();

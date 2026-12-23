/**
 * app.js
 * ----------------------------------------------------------------------------
 * Main Application Controller:
 *   - Global state store (populated from real backend API /api/bootstrap)
 *   - Sidebar navigation & responsive drawer
 *   - Settings view (profile, reminder lead time, volume, sound, push alerts)
 *   - Notification slide-over drawer
 *   - Periodic background sync for teacher updates & live lecture highlighting
 * ----------------------------------------------------------------------------
 */

window.AppState = {
    user: null,
    settings: {
        reminderMinutes: 10,
        soundEnabled: true,
        browserNotifyEnabled: true,
        taskReminderHours: 24,
        autoMarkMissed: true,
        volume: 0.7
    },
    lectures: [],
    tasks: [],
    attendanceLogs: [],
    holidays: [],
    lectureOverrides: [],
    notifications: [],
    reminderStates: [],
    teacherStats: null
};

window.App = (function () {
    const { esc, closeModal, toast, timeAgo, playAlarmSound } = window.AppUtils;

    const VIEW_META = {
        dashboard: ['Dashboard', 'Your live engineering schedule and daily productivity'],
        timetable: ['Timetable', 'Manage daily & weekly lectures or scan with OCR'],
        reminders: ['Reminders', 'Smart alerts, browser notifications, sound & snooze'],
        tasks: ['Tasks & Assignments', 'Track homework, projects, exams and deadlines'],
        calendar: ['Calendar', 'Interactive weekly and monthly academic overview'],
        reports: ['Reports', 'Weekly and monthly attendance & productivity analytics'],
        teacher: ['Teacher Hub', 'Publish timetables, announce holidays & update lectures'],
        settings: ['Settings', 'Manage your profile, notifications & alarm preferences']
    };

    let currentView = 'dashboard';
    let liveSyncTimer = null;

    function updateBadges() {
        const unread = (window.AppState.notifications || []).filter(n => !n.isRead).length;
        const pendingTasks = (window.AppState.tasks || []).filter(t => t.status === 'pending').length;

        const topDot = document.getElementById('topbar-notif-dot');
        topDot.classList.toggle('hidden', unread === 0);

        const remBadge = document.getElementById('nav-reminder-badge');
        remBadge.textContent = unread;
        remBadge.classList.toggle('hidden', unread === 0);

        const taskBadge = document.getElementById('nav-tasks-badge');
        taskBadge.textContent = pendingTasks;
        taskBadge.classList.toggle('hidden', pendingTasks === 0);
    }

    function updateSidebarUser() {
        const u = window.AppState.user;
        if (!u) return;
        document.getElementById('sidebar-avatar').textContent = (u.name || 'U').charAt(0).toUpperCase();
        document.getElementById('sidebar-user-name').textContent = u.name;
        document.getElementById('sidebar-user-meta').textContent =
            `${u.sectionCode || u.department || u.role.toUpperCase()}${u.semester ? ' • ' + u.semester : ''}`;
        document.getElementById('sidebar-role-label').textContent =
            u.role === 'teacher' ? 'Teacher Portal' : 'Student Portal';
        document.getElementById('nav-teacher-item').classList.toggle('hidden', u.role !== 'teacher');
    }

    function renderSettings() {
        const container = document.getElementById('view-settings');
        const u = window.AppState.user;
        const s = window.AppState.settings;

        container.innerHTML = `
            <div class="grid-2">
                <div class="card">
                    <div class="card-header">
                        <div class="card-title">Profile Settings</div>
                        <span class="badge ${u.role === 'teacher' ? 'badge-purple' : 'badge-blue'}">${esc(u.role.toUpperCase())}</span>
                    </div>
                    <form id="settings-profile-form" class="auth-form">
                        <div class="form-group">
                            <label for="set-name">Full Name</label>
                            <input type="text" id="set-name" value="${esc(u.name)}" required />
                        </div>
                        <div class="form-group">
                            <label>Email Address</label>
                            <input type="email" value="${esc(u.email)}" disabled style="background:var(--bg-subtle);color:var(--text-muted);" />
                        </div>
                        <div class="form-row">
                            <div class="form-group">
                                <label for="set-dept">Department / Branch</label>
                                <input type="text" id="set-dept" value="${esc(u.department || '')}" placeholder="e.g., CSE" />
                            </div>
                            <div class="form-group">
                                <label for="set-section">Class / Section Code</label>
                                <input type="text" id="set-section" value="${esc(u.sectionCode || '')}" placeholder="e.g., CSE-3A" />
                            </div>
                        </div>
                        ${u.role === 'teacher' ? `
                            <div class="form-group">
                                <label for="set-emp">Faculty / Employee ID</label>
                                <input type="text" id="set-emp" value="${esc(u.employeeId || '')}" />
                            </div>
                        ` : `
                            <div class="form-group">
                                <label for="set-sem">Semester</label>
                                <input type="text" id="set-sem" value="${esc(u.semester || '')}" placeholder="e.g., 3rd Sem" />
                            </div>
                        `}
                        <div class="small muted">Tip: Match your <strong>Class / Section Code</strong> with your teacher's section to receive live timetable &amp; holiday syncs.</div>
                        <button type="submit" class="btn btn-primary">Save Profile</button>
                    </form>
                </div>

                <div class="card">
                    <div class="card-header">
                        <div class="card-title">Reminder &amp; Alarm Preferences</div>
                    </div>
                    <form id="settings-pref-form" class="auth-form">
                        <div class="form-group">
                            <label for="set-lead-min">Default Lecture Reminder Lead Time</label>
                            <select id="set-lead-min">
                                ${[5, 10, 15, 30].map(m => `<option value="${m}" ${Number(s.reminderMinutes) === m ? 'selected' : ''}>${m} minutes before lecture</option>`).join('')}
                            </select>
                        </div>
                        <div class="form-group">
                            <label for="set-task-hrs">Task Deadline Reminder Window (hours before due)</label>
                            <input type="number" id="set-task-hrs" min="1" max="168" value="${Number(s.taskReminderHours) || 24}" />
                        </div>
                        <div class="form-group">
                            <label for="set-volume">Alarm Volume (${Math.round((s.volume ?? 0.7) * 100)}%)</label>
                            <div class="flex-row gap-8">
                                <input type="range" id="set-volume" min="0.1" max="1" step="0.05" value="${s.volume ?? 0.7}" style="flex:1;" />
                                <button type="button" class="btn btn-outline btn-xs" id="btn-set-test-chime">Test</button>
                            </div>
                        </div>
                        <div class="setting-row">
                            <div>
                                <strong>Auto-Mark Past Unmarked Lectures as Missed</strong>
                                <div class="muted small">Helps keep attendance reports accurate automatically</div>
                            </div>
                            <label class="switch">
                                <input type="checkbox" id="set-auto-missed" ${s.autoMarkMissed !== false ? 'checked' : ''} />
                                <span class="slider"></span>
                            </label>
                        </div>
                        <div class="setting-row">
                            <div>
                                <strong>Browser Push Notifications</strong>
                                <div class="muted small">Desktop/mobile alerts for lectures &amp; teacher notices</div>
                            </div>
                            <label class="switch">
                                <input type="checkbox" id="set-browser-push" ${s.browserNotifyEnabled ? 'checked' : ''} />
                                <span class="slider"></span>
                            </label>
                        </div>
                        <div class="setting-row">
                            <div>
                                <strong>Alarm Sound Enabled</strong>
                                <div class="muted small">Play chime audio on reminder trigger</div>
                            </div>
                            <label class="switch">
                                <input type="checkbox" id="set-sound-on" ${s.soundEnabled ? 'checked' : ''} />
                                <span class="slider"></span>
                            </label>
                        </div>
                        <button type="submit" class="btn btn-primary">Save Preferences</button>
                    </form>
                </div>
            </div>

            <div class="card mt-20">
                <div class="card-header">
                    <div>
                        <div class="card-title">Link Multiple Devices</div>
                        <div class="card-subtitle">Sign in with the same email &amp; password on your phone, tablet, or laptop to keep timetables and tasks synced automatically.</div>
                    </div>
                    <button type="button" class="btn btn-secondary btn-xs" id="btn-sync-now">Sync Now</button>
                </div>
                <div id="settings-device-links" class="small muted">Checking local network share links...</div>
            </div>
        `;

        document.getElementById('btn-sync-now').addEventListener('click', async () => {
            try {
                await refreshData();
                toast('Synced latest data across devices!', 'success');
            } catch (err) { toast(err.message, 'error'); }
        });

        window.Api.getNetworkInfo().then(info => {
            const box = document.getElementById('settings-device-links');
            if (!box) return;
            const urls = info.lanUrls || [];
            const currentOrigin = window.location.origin;
            const isLocal = /^http:\/\/(localhost|127\.0\.0\.1)/i.test(currentOrigin);
            const rows = [];

            if (info.lanEnabled && urls.length) {
                urls.forEach(u => {
                    rows.push(`
                        <div class="flex-between gap-8" style="padding:10px 12px;background:var(--blue-50);border:1px solid var(--blue-100);border-radius:10px;margin-bottom:8px;flex-wrap:wrap;">
                            <div>
                                <div class="small" style="font-weight:700;color:var(--blue-700);">Same Wi-Fi Link (open on phone/tablet)</div>
                                <code style="font-size:0.9rem;color:var(--text-primary);">${esc(u)}</code>
                            </div>
                            <button type="button" class="btn btn-primary btn-xs" data-copy-url="${esc(u)}">Copy Link</button>
                        </div>
                    `);
                });
            } else if (isLocal) {
                rows.push(`
                    <div class="alert-banner alert-info" style="margin-bottom:10px;">
                        Currently listening on <strong>localhost only</strong>. To open CampusFlow from a phone or tablet on the same Wi-Fi, launch <strong>start-lan.bat</strong> (or install Node.js and run <code>node backend/server.js</code>).
                    </div>
                `);
                if (urls.length) {
                    rows.push(`<div class="small muted mb-12">Your PC's Wi-Fi address once LAN mode is enabled: <code>${esc(urls[0])}</code></div>`);
                }
            } else {
                rows.push(`
                    <div class="flex-between gap-8" style="padding:10px 12px;background:var(--blue-50);border:1px solid var(--blue-100);border-radius:10px;margin-bottom:8px;flex-wrap:wrap;">
                        <div>
                            <div class="small" style="font-weight:700;color:var(--blue-700);">Share this address with other devices</div>
                            <code style="font-size:0.9rem;color:var(--text-primary);">${esc(currentOrigin)}</code>
                        </div>
                        <button type="button" class="btn btn-primary btn-xs" data-copy-url="${esc(currentOrigin)}">Copy Link</button>
                    </div>
                `);
            }

            rows.push(`<div class="small muted">Auto-sync runs every <strong>15 seconds</strong> while open. For browser push notifications on phones/remote devices, host over <strong>HTTPS</strong> (e.g., Cloudflare Tunnel or cloud host).</div>`);
            box.innerHTML = rows.join('');

            box.querySelectorAll('[data-copy-url]').forEach(btn => {
                btn.addEventListener('click', async () => {
                    try {
                        await navigator.clipboard.writeText(btn.dataset.copyUrl);
                        toast('Link copied to clipboard!', 'success');
                    } catch (_) {
                        toast(btn.dataset.copyUrl, 'info', 5000);
                    }
                });
            });
        }).catch(() => {
            const box = document.getElementById('settings-device-links');
            if (box) box.textContent = 'Could not load network info right now.';
        });

        document.getElementById('settings-profile-form').addEventListener('submit', async (e) => {
            e.preventDefault();
            try {
                const payload = {
                    name: document.getElementById('set-name').value.trim(),
                    department: document.getElementById('set-dept').value.trim(),
                    sectionCode: document.getElementById('set-section').value.trim().toUpperCase()
                };
                if (u.role === 'teacher') payload.employeeId = document.getElementById('set-emp').value.trim();
                else payload.semester = document.getElementById('set-sem').value.trim();
                await window.Api.updateProfile(payload);
                toast('Profile updated! Syncing class timetable...', 'success');
                await refreshData();
            } catch (err) { toast(err.message, 'error'); }
        });

        document.getElementById('btn-set-test-chime').addEventListener('click', () => {
            playAlarmSound(Number(document.getElementById('set-volume').value));
        });

        document.getElementById('settings-pref-form').addEventListener('submit', async (e) => {
            e.preventDefault();
            try {
                const res = await window.Api.saveSettings({
                    reminderMinutes: Number(document.getElementById('set-lead-min').value),
                    taskReminderHours: Number(document.getElementById('set-task-hrs').value),
                    volume: Number(document.getElementById('set-volume').value),
                    autoMarkMissed: document.getElementById('set-auto-missed').checked,
                    browserNotifyEnabled: document.getElementById('set-browser-push').checked,
                    soundEnabled: document.getElementById('set-sound-on').checked
                });
                window.AppState.settings = res.settings;
                toast('Settings saved to database!', 'success');
                renderSettings();
            } catch (err) { toast(err.message, 'error'); }
        });
    }

    function renderNotificationsDrawer() {
        const list = window.AppState.notifications || [];
        const unread = list.filter(n => !n.isRead).length;
        document.getElementById('notif-drawer-subtitle').textContent = `${unread} unread update(s)`;
        const container = document.getElementById('notif-drawer-list');

        if (!list.length) {
            container.innerHTML = `<div class="muted small" style="padding:28px;text-align:center;">No notifications yet.</div>`;
            return;
        }

        const typeIcon = { holiday: '🎉', cancelled: '⛔', rescheduled: '🔄', timetable: '📅', reminder: '⏰', system: '✨' };
        container.innerHTML = list.map(n => `
            <div class="notif-item ${n.isRead ? '' : 'unread'}" data-read-ntf="${esc(n.id)}">
                <div class="notif-item-title">${typeIcon[n.type] || '🔔'} ${esc(n.title)}</div>
                <div class="notif-item-msg">${esc(n.message)}</div>
                <div class="notif-item-time">${timeAgo(n.createdAt)}</div>
            </div>
        `).join('');

        container.querySelectorAll('[data-read-ntf]').forEach(el => {
            el.addEventListener('click', async () => {
                const n = list.find(x => x.id === el.dataset.readNtf);
                if (!n || n.isRead) return;
                n.isRead = true;
                el.classList.remove('unread');
                updateBadges();
                try { await window.Api.markNotificationRead(n.id); } catch (_) {}
            });
        });
    }

    function renderCurrentView() {
        switch (currentView) {
            case 'dashboard': window.AppDashboard.render(); break;
            case 'timetable': window.AppTimetable.render(); break;
            case 'reminders': window.AppReminders.render(); break;
            case 'tasks': window.AppTasks.render(); break;
            case 'calendar': window.AppCalendar.render(); break;
            case 'reports': window.AppReports.render(); break;
            case 'teacher': window.AppTeacher.render(); break;
            case 'settings': renderSettings(); break;
        }
    }

    function navigate(view) {
        if (!VIEW_META[view]) view = 'dashboard';
        if (view === 'teacher' && window.AppState.user?.role !== 'teacher') view = 'dashboard';
        currentView = view;

        document.querySelectorAll('.nav-item').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.view === view);
        });
        document.querySelectorAll('.view-section').forEach(sec => {
            sec.classList.toggle('active', sec.id === `view-${view}`);
        });

        const [title, sub] = VIEW_META[view];
        document.getElementById('page-title').textContent = title;
        document.getElementById('page-subtitle').textContent = sub;

        // Close mobile sidebar after selection
        document.getElementById('sidebar').classList.remove('open');
        document.getElementById('sidebar-backdrop').classList.add('hidden');

        renderCurrentView();
    }

    async function refreshData() {
        const data = await window.Api.bootstrap();
        window.AppState.user = data.user;
        window.AppState.settings = data.settings;
        window.AppState.lectures = data.lectures || [];
        window.AppState.tasks = data.tasks || [];
        window.AppState.attendanceLogs = data.attendanceLogs || [];
        window.AppState.holidays = data.holidays || [];
        window.AppState.lectureOverrides = data.lectureOverrides || [];
        window.AppState.notifications = data.notifications || [];
        window.AppState.reminderStates = data.reminderStates || [];
        window.AppState.teacherStats = data.teacherStats || null;

        updateSidebarUser();
        updateBadges();
        renderCurrentView();
    }

    async function enterApp() {
        await refreshData();
        document.getElementById('auth-screen').classList.add('hidden');
        document.getElementById('app-shell').classList.remove('hidden');
        navigate(currentView);
        window.AppReminders.startEngine();

        // Periodically refresh every 15s to sync changes across linked devices & teacher updates
        if (liveSyncTimer) clearInterval(liveSyncTimer);
        let lastSyncSig = JSON.stringify({
            l: window.AppState.lectures.map(x => `${x.id}:${x.updatedAt}`),
            t: window.AppState.tasks.map(x => `${x.id}:${x.updatedAt}`),
            h: window.AppState.holidays.map(x => x.id),
            o: window.AppState.lectureOverrides.map(x => x.id),
            a: window.AppState.attendanceLogs.map(x => `${x.lectureId}:${x.date}:${x.status}`)
        });
        liveSyncTimer = setInterval(async () => {
            if (!window.Api.getToken() || document.hidden) return;
            try {
                const prevUnread = (window.AppState.notifications || []).filter(n => !n.isRead).length;
                const data = await window.Api.bootstrap();
                const nextSig = JSON.stringify({
                    l: (data.lectures || []).map(x => `${x.id}:${x.updatedAt}`),
                    t: (data.tasks || []).map(x => `${x.id}:${x.updatedAt}`),
                    h: (data.holidays || []).map(x => x.id),
                    o: (data.lectureOverrides || []).map(x => x.id),
                    a: (data.attendanceLogs || []).map(x => `${x.lectureId}:${x.date}:${x.status}`)
                });
                window.AppState.user = data.user || window.AppState.user;
                window.AppState.settings = data.settings || window.AppState.settings;
                window.AppState.lectures = data.lectures || [];
                window.AppState.tasks = data.tasks || [];
                window.AppState.attendanceLogs = data.attendanceLogs || [];
                window.AppState.holidays = data.holidays || [];
                window.AppState.lectureOverrides = data.lectureOverrides || [];
                window.AppState.notifications = data.notifications || [];
                window.AppState.reminderStates = data.reminderStates || [];
                const newUnread = window.AppState.notifications.filter(n => !n.isRead).length;
                if (newUnread > prevUnread) {
                    const newest = window.AppState.notifications[0];
                    if (newest) {
                        toast(`${newest.title}: ${newest.message}`, 'info', 4500);
                        window.AppReminders.sendBrowserNotification(newest.title, newest.message);
                    }
                }
                updateBadges();
                if (nextSig !== lastSyncSig || currentView === 'dashboard') {
                    lastSyncSig = nextSig;
                    if (!document.getElementById('modal-root').classList.contains('hidden')) return;
                    if (currentView === 'dashboard') window.AppDashboard.render();
                    else if (currentView === 'timetable') window.AppTimetable.render();
                    else if (currentView === 'tasks') window.AppTasks.render();
                    else if (currentView === 'calendar') window.AppCalendar.render();
                    else if (currentView === 'reminders') window.AppReminders.render();
                }
            } catch (_) { /* silent background poll */ }
        }, 15000);
    }

    async function logout() {
        try { await window.Api.logout(); } catch (_) {}
        window.Api.setToken('');
        window.AppState.user = null;
        window.AppReminders.stopEngine();
        if (liveSyncTimer) clearInterval(liveSyncTimer);
        document.getElementById('app-shell').classList.add('hidden');
        document.getElementById('auth-screen').classList.remove('hidden');
        currentView = 'dashboard';
        toast('Signed out securely.', 'info');
    }

    function wireGlobalEvents() {
        // Sidebar nav
        document.querySelectorAll('.nav-item').forEach(btn => {
            btn.addEventListener('click', () => navigate(btn.dataset.view));
        });

        // Mobile sidebar drawer
        const sidebar = document.getElementById('sidebar');
        const sbBackdrop = document.getElementById('sidebar-backdrop');
        document.getElementById('btn-open-sidebar').addEventListener('click', () => {
            sidebar.classList.add('open');
            sbBackdrop.classList.remove('hidden');
        });
        const closeSb = () => {
            sidebar.classList.remove('open');
            sbBackdrop.classList.add('hidden');
        };
        document.getElementById('btn-close-sidebar').addEventListener('click', closeSb);
        sbBackdrop.addEventListener('click', closeSb);

        // Quick OCR Upload button in topbar
        document.getElementById('btn-quick-upload').addEventListener('click', () => window.AppOCR.openUploadModal());

        // Logout
        document.getElementById('btn-logout').addEventListener('click', logout);

        // Notifications drawer
        const drawer = document.getElementById('notif-drawer');
        const drBackdrop = document.getElementById('notif-drawer-backdrop');
        document.getElementById('btn-open-notifs').addEventListener('click', () => {
            renderNotificationsDrawer();
            drawer.classList.remove('hidden');
            drBackdrop.classList.remove('hidden');
        });
        const closeDrawer = () => {
            drawer.classList.add('hidden');
            drBackdrop.classList.add('hidden');
        };
        document.getElementById('btn-close-notifs').addEventListener('click', closeDrawer);
        drBackdrop.addEventListener('click', closeDrawer);

        document.getElementById('btn-mark-all-read').addEventListener('click', async () => {
            try {
                await window.Api.markAllNotificationsRead();
                window.AppState.notifications.forEach(n => n.isRead = true);
                updateBadges();
                renderNotificationsDrawer();
                toast('All notifications marked read.', 'success');
            } catch (err) { toast(err.message, 'error'); }
        });

        // Modal close
        document.getElementById('btn-close-modal').addEventListener('click', closeModal);
        document.getElementById('modal-root').addEventListener('click', (e) => {
            if (e.target.id === 'modal-root') closeModal();
        });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                closeModal();
                closeDrawer();
            }
        });

        window.AppReminders.bindBannerEvents();
    }

    async function boot() {
        wireGlobalEvents();
        window.AppAuth.init(enterApp);

        if (window.Api.getToken()) {
            try {
                await enterApp();
            } catch (_) {
                window.Api.setToken('');
                document.getElementById('app-shell').classList.add('hidden');
                document.getElementById('auth-screen').classList.remove('hidden');
            }
        }
    }

    return { boot, navigate, refreshData, logout };
})();

document.addEventListener('DOMContentLoaded', () => window.App.boot());

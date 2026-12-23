/**
 * reminders.js
 * ----------------------------------------------------------------------------
 * Smart Reminder System:
 *   - Runs live check every 15 seconds for upcoming lectures, missed lectures,
 *     task deadlines, holidays, and cancelled/rescheduled alerts.
 *   - Browser Notification API + synthesized Web Audio alarm sound.
 *   - Selectable reminder lead time (5, 10, 15, or 30 minutes).
 *   - Snooze options (5, 10, and 15 minutes) persisted to backend!
 * ----------------------------------------------------------------------------
 */

window.AppReminders = (function () {
    const {
        esc, toDateStr, toMinutes, formatTime12, playAlarmSound,
        getLecturesForDate, toast, timeAgo
    } = window.AppUtils;

    let engineTimer = null;
    let activeBanner = null; // { key, title, message, type }
    const shownKeysThisSession = new Set();

    function getReminderState(key) {
        return (window.AppState.reminderStates || []).find(r => r.reminderKey === key) || null;
    }

    function sendBrowserNotification(title, body) {
        if (!window.AppState?.settings?.browserNotifyEnabled) return;
        if (!('Notification' in window)) return;
        if (Notification.permission === 'granted') {
            try {
                new Notification(title, {
                    body,
                    tag: title.slice(0, 40)
                });
            } catch (_) { /* ignore */ }
        }
    }

    function triggerAlert({ key, title, message, type = 'lecture' }) {
        activeBanner = { key, title, message, type };
        const banner = document.getElementById('live-reminder-banner');
        document.getElementById('rem-banner-title').textContent = title;
        document.getElementById('rem-banner-msg').textContent = message;
        banner.classList.remove('hidden');

        if (window.AppState?.settings?.soundEnabled) {
            playAlarmSound(window.AppState?.settings?.volume ?? 0.7);
        }
        sendBrowserNotification(title, message);
        toast(`${title}: ${message}`, 'info', 4500);
    }

    function hideBanner() {
        document.getElementById('live-reminder-banner')?.classList.add('hidden');
        activeBanner = null;
    }

    async function snoozeActive(minutes) {
        if (!activeBanner) return;
        const snoozeUntil = new Date(Date.now() + minutes * 60000).toISOString();
        const key = activeBanner.key;
        shownKeysThisSession.delete(key);
        hideBanner();
        try {
            await window.Api.saveReminderState({ key, snoozeUntil, dismissed: false });
            const existing = getReminderState(key);
            if (existing) {
                existing.snoozeUntil = snoozeUntil;
                existing.dismissed = false;
            } else {
                window.AppState.reminderStates.push({ reminderKey: key, snoozeUntil, dismissed: false });
            }
            toast(`Reminder snoozed for ${minutes} minutes.`, 'info');
        } catch (err) {
            toast(err.message, 'error');
        }
    }

    async function dismissActive() {
        if (!activeBanner) return;
        const key = activeBanner.key;
        hideBanner();
        try {
            await window.Api.saveReminderState({ key, snoozeUntil: null, dismissed: true });
            const existing = getReminderState(key);
            if (existing) existing.dismissed = true;
            else window.AppState.reminderStates.push({ reminderKey: key, snoozeUntil: null, dismissed: true });
        } catch (_) { /* ignore */ }
    }

    function checkReminders() {
        const state = window.AppState;
        if (!state || !state.user) return;

        const now = new Date();
        const nowMs = now.getTime();
        const todayStr = toDateStr(now);
        const nowMin = now.getHours() * 60 + now.getMinutes();
        const leadMin = Number(state.settings?.reminderMinutes) || 10;
        const resolved = getLecturesForDate(state, todayStr);

        // 1. Check upcoming lecture reminders (skip holidays and cancelled lectures!)
        if (!resolved.holiday) {
            for (const lec of resolved.lectures) {
                if (['cancelled', 'rescheduled-away', 'completed', 'missed', 'holiday'].includes(lec.status)) continue;
                const key = `lecture:${lec.id}:${todayStr}`;
                const st = getReminderState(key);
                if (st?.dismissed) continue;

                if (st?.snoozeUntil) {
                    const snMs = new Date(st.snoozeUntil).getTime();
                    if (nowMs < snMs) continue;
                    // Snooze expired — trigger again!
                    st.snoozeUntil = null;
                    shownKeysThisSession.delete(key);
                    triggerAlert({
                        key,
                        title: `⏰ Snoozed Lecture: ${lec.subject}`,
                        message: `${formatTime12(lec.effectiveStart)} – ${formatTime12(lec.effectiveEnd)}${lec.effectiveRoom ? ' • ' + lec.effectiveRoom : ''}`,
                        type: 'lecture'
                    });
                    return;
                }

                const startMin = toMinutes(lec.effectiveStart);
                const diff = startMin - nowMin;
                if (diff > 0 && diff <= leadMin && !shownKeysThisSession.has(key)) {
                    shownKeysThisSession.add(key);
                    triggerAlert({
                        key,
                        title: `Upcoming Lecture in ${diff} min: ${lec.subject}`,
                        message: `Starts at ${formatTime12(lec.effectiveStart)}${lec.effectiveRoom ? ' in ' + lec.effectiveRoom : ''}${lec.teacherName ? ' (' + lec.teacherName + ')' : ''}`,
                        type: 'lecture'
                    });
                    return;
                }
            }
        }

        // 2. Check upcoming task deadline reminders
        const taskLeadHours = Number(state.settings?.taskReminderHours) || 24;
        for (const task of (state.tasks || [])) {
            if (task.status === 'completed') continue;
            const dueMs = new Date(`${task.dueDate}T${task.dueTime || '23:59'}:00`).getTime();
            const hoursLeft = (dueMs - nowMs) / 3600000;
            if (hoursLeft > 0 && hoursLeft <= taskLeadHours) {
                const key = `task:${task.id}`;
                const st = getReminderState(key);
                if (st?.dismissed) continue;
                if (st?.snoozeUntil && nowMs < new Date(st.snoozeUntil).getTime()) continue;
                if (!shownKeysThisSession.has(key)) {
                    shownKeysThisSession.add(key);
                    const hrsText = hoursLeft < 1 ? `${Math.max(1, Math.round(hoursLeft * 60))} min` : `${Math.round(hoursLeft)}h`;
                    triggerAlert({
                        key,
                        title: `Task Deadline Soon: ${task.title}`,
                        message: `Due in ${hrsText} (${task.dueDate} ${formatTime12(task.dueTime || '23:59')}) • Priority: ${task.priority.toUpperCase()}`,
                        type: 'task'
                    });
                    return;
                }
            }
        }
    }

    function startEngine() {
        if (engineTimer) clearInterval(engineTimer);
        checkReminders();
        engineTimer = setInterval(checkReminders, 15000);
    }

    function stopEngine() {
        if (engineTimer) clearInterval(engineTimer);
        engineTimer = null;
        hideBanner();
    }

    function bindBannerEvents() {
        document.querySelectorAll('#live-reminder-banner [data-snooze]').forEach(btn => {
            btn.addEventListener('click', () => snoozeActive(Number(btn.dataset.snooze)));
        });
        document.getElementById('btn-dismiss-banner')?.addEventListener('click', dismissActive);
    }

    function render() {
        const container = document.getElementById('view-reminders');
        const state = window.AppState;
        const s = state.settings;
        const todayStr = toDateStr(new Date());
        const nowMin = new Date().getHours() * 60 + new Date().getMinutes();

        const resolved = getLecturesForDate(state, todayStr);
        const upcoming = resolved.lectures.filter(l => l.status === 'upcoming' && toMinutes(l.effectiveStart) >= nowMin);
        const missed = resolved.lectures.filter(l => l.status === 'missed');
        const overrides = (state.lectureOverrides || []).slice(-10).reverse();
        const holidays = (state.holidays || []).slice(-6).reverse();
        const notifPermission = 'Notification' in window ? Notification.permission : 'unsupported';

        container.innerHTML = `
            <div class="grid-2 mb-20">
                <!-- Smart Reminder Controls -->
                <div class="card">
                    <div class="card-header">
                        <div>
                            <div class="card-title">Smart Reminder Controls</div>
                            <div class="card-subtitle">Automatic alerts before every scheduled lecture</div>
                        </div>
                        <span class="badge ${notifPermission === 'granted' ? 'badge-emerald' : 'badge-amber'}">
                            Push: ${notifPermission === 'granted' ? 'Enabled' : notifPermission}
                        </span>
                    </div>

                    <div class="form-group mb-16">
                        <label>Remind me before every lecture:</label>
                        <div class="seg-tabs mt-8" style="width:100%;justify-content:space-between;">
                            ${[5, 10, 15, 30].map(m => `
                                <button type="button" class="seg-tab ${Number(s.reminderMinutes) === m ? 'active' : ''}" data-lead="${m}" style="flex:1;">
                                    ${m} min
                                </button>
                            `).join('')}
                        </div>
                    </div>

                    <div class="setting-row">
                        <div>
                            <strong>Browser Push Notifications</strong>
                            <div class="muted small">Popup alerts even when tab is in the background</div>
                        </div>
                        <label class="switch">
                            <input type="checkbox" id="rem-toggle-push" ${s.browserNotifyEnabled ? 'checked' : ''} />
                            <span class="slider"></span>
                        </label>
                    </div>
                    <div class="setting-row">
                        <div>
                            <strong>Alarm Sound Chime</strong>
                            <div class="muted small">Plays audio chime when a lecture reminder triggers</div>
                        </div>
                        <label class="switch">
                            <input type="checkbox" id="rem-toggle-sound" ${s.soundEnabled ? 'checked' : ''} />
                            <span class="slider"></span>
                        </label>
                    </div>

                    <div class="flex-row gap-8 flex-wrap mt-16">
                        <button type="button" class="btn btn-primary btn-sm" id="btn-enable-browser-notif">Enable Browser Alerts</button>
                        <button type="button" class="btn btn-purple btn-sm" id="btn-test-alarm">Test Alarm &amp; Snooze</button>
                    </div>
                </div>

                <!-- Missed & Upcoming Summary -->
                <div class="card">
                    <div class="card-header">
                        <div class="card-title">Today's Live Alerts</div>
                        <span class="badge badge-blue">${upcoming.length} upcoming • ${missed.length} missed</span>
                    </div>

                    ${missed.length ? `
                        <div class="alert-banner alert-danger">
                            ⚠ You have <strong>${missed.length} missed lecture(s)</strong> today. Mark attendance on the Dashboard if you attended.
                        </div>
                    ` : ''}

                    ${upcoming.length ? `
                        <div class="lecture-list">
                            ${upcoming.map(l => {
                                const mins = Math.max(0, toMinutes(l.effectiveStart) - nowMin);
                                const alertAt = Math.max(0, toMinutes(l.effectiveStart) - Number(s.reminderMinutes));
                                return `
                                    <div class="lecture-card" style="--lec-color:${esc(l.color || '#2563EB')};padding:12px;">
                                        <div class="lecture-info">
                                            <div class="lecture-subject">${esc(l.subject)}</div>
                                            <div class="lecture-meta">
                                                <span>Starts ${formatTime12(l.effectiveStart)} (in ${mins}m)</span>
                                                <span>🔔 Alert at ${formatTime12(`${String(Math.floor(alertAt / 60)).padStart(2, '0')}:${String(alertAt % 60).padStart(2, '0')}`)}</span>
                                            </div>
                                        </div>
                                        <span class="badge badge-blue">Armed</span>
                                    </div>
                                `;
                            }).join('')}
                        </div>
                    ` : `<div class="muted small" style="padding:18px 0;">No remaining lecture reminders armed for today.</div>`}
                </div>
            </div>

            <!-- Holidays & Cancelled/Rescheduled Feed -->
            <div class="grid-2">
                <div class="card">
                    <div class="card-header">
                        <div class="card-title">Cancelled &amp; Rescheduled Lectures</div>
                        <span class="badge badge-amber">${overrides.length}</span>
                    </div>
                    ${overrides.length ? overrides.map(o => `
                        <div class="notif-item" style="margin-bottom:8px;cursor:default;">
                            <div class="flex-between">
                                <span class="notif-item-title">${esc(o.subject)}</span>
                                <span class="badge ${o.action === 'cancelled' ? 'badge-rose' : 'badge-amber'}">${esc(o.action)}</span>
                            </div>
                            <div class="notif-item-msg">
                                Date: ${esc(o.originalDate)}
                                ${o.action === 'rescheduled' ? ` → Moved to ${esc(o.newDate)} (${formatTime12(o.newStartTime)} – ${formatTime12(o.newEndTime)}) ${esc(o.newClassroom || '')}` : ''}
                                ${o.reason ? ` • ${esc(o.reason)}` : ''}
                            </div>
                            <div class="notif-item-time">Updated by ${esc(o.teacherName)} • ${timeAgo(o.createdAt)}</div>
                        </div>
                    `).join('') : `<div class="muted small">No cancelled or rescheduled lecture notices.</div>`}
                </div>

                <div class="card">
                    <div class="card-header">
                        <div class="card-title">Holiday Announcements</div>
                        <span class="badge badge-purple">${holidays.length}</span>
                    </div>
                    ${holidays.length ? holidays.map(h => `
                        <div class="notif-item" style="margin-bottom:8px;cursor:default;background:var(--purple-50);border-color:var(--purple-100);">
                            <div class="notif-item-title">🎉 ${esc(h.title)}</div>
                            <div class="notif-item-msg">
                                ${esc(h.startDate)}${h.endDate !== h.startDate ? ` to ${esc(h.endDate)}` : ''}
                                ${h.message ? ` — ${esc(h.message)}` : ''}
                            </div>
                            <div class="notif-item-time">By ${esc(h.teacherName)} • For: ${esc(h.targetSection)}</div>
                        </div>
                    `).join('') : `<div class="muted small">No upcoming holidays announced yet.</div>`}
                </div>
            </div>
        `;

        container.querySelectorAll('[data-lead]').forEach(btn => {
            btn.addEventListener('click', async () => {
                try {
                    const res = await window.Api.saveSettings({ reminderMinutes: Number(btn.dataset.lead) });
                    window.AppState.settings = res.settings;
                    toast(`Lecture reminders set to ${res.settings.reminderMinutes} minutes before start.`, 'success');
                    render();
                } catch (err) { toast(err.message, 'error'); }
            });
        });

        document.getElementById('rem-toggle-push').addEventListener('change', async (e) => {
            const res = await window.Api.saveSettings({ browserNotifyEnabled: e.target.checked });
            window.AppState.settings = res.settings;
            toast('Browser notification preference saved.', 'success');
        });
        document.getElementById('rem-toggle-sound').addEventListener('change', async (e) => {
            const res = await window.Api.saveSettings({ soundEnabled: e.target.checked });
            window.AppState.settings = res.settings;
            toast('Alarm sound preference saved.', 'success');
        });

        document.getElementById('btn-enable-browser-notif').addEventListener('click', async () => {
            if (!('Notification' in window)) {
                return toast('Your browser does not support desktop notifications.', 'error');
            }
            const perm = await Notification.requestPermission();
            if (perm === 'granted') {
                toast('Browser notifications enabled!', 'success');
                sendBrowserNotification('CampusFlow Alerts Active', 'You will receive timely reminders before lectures and deadlines.');
            } else {
                toast('Notification permission was denied. Enable it in browser site settings.', 'info');
            }
            render();
        });

        document.getElementById('btn-test-alarm').addEventListener('click', () => {
            triggerAlert({
                key: 'test:' + Date.now(),
                title: 'Test Reminder: Engineering Lecture',
                message: 'Alarm sound & Snooze (5m / 10m / 15m) buttons are working properly!',
                type: 'test'
            });
        });
    }

    return { startEngine, stopEngine, bindBannerEvents, render, checkReminders, sendBrowserNotification };
})();

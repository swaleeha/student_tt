/**
 * dashboard.js
 * ----------------------------------------------------------------------------
 * Dashboard view:
 *   - Current date, day, and live digital clock
 *   - Today's complete timetable with live NOW highlight & status actions
 *   - Upcoming, completed, pending tasks, and missed lecture counts
 *   - Daily productivity percentage & weekly productivity summary chart
 * ----------------------------------------------------------------------------
 */

window.AppDashboard = (function () {
    const {
        esc, DAY_NAMES, toDateStr, toMinutes, formatTime12,
        getLecturesForDate, toast
    } = window.AppUtils;

    let clockInterval = null;

    function startLiveClock() {
        const update = () => {
            const now = new Date();
            const h24 = now.getHours();
            const h12 = String(h24 % 12 || 12).padStart(2, '0');
            const m = String(now.getMinutes()).padStart(2, '0');
            const s = String(now.getSeconds()).padStart(2, '0');
            const ampm = h24 >= 12 ? 'PM' : 'AM';

            const topClock = document.getElementById('topbar-clock');
            if (topClock) topClock.textContent = `${h12}:${m}:${s} ${ampm}`;

            const heroDigits = document.getElementById('hero-clock-digits');
            const heroAmpm = document.getElementById('hero-clock-ampm');
            if (heroDigits) heroDigits.textContent = `${h12}:${m}:${s}`;
            if (heroAmpm) heroAmpm.textContent = `${ampm} • ${DAY_NAMES[now.getDay()]}`;
        };
        update();
        if (clockInterval) clearInterval(clockInterval);
        clockInterval = setInterval(update, 1000);
    }

    function getGreeting() {
        const h = new Date().getHours();
        if (h < 12) return 'Good Morning';
        if (h < 17) return 'Good Afternoon';
        return 'Good Evening';
    }

    function statusBadge(item) {
        switch (item.status) {
            case 'ongoing': return `<span class="badge badge-live">● LIVE NOW</span>`;
            case 'completed': return `<span class="badge badge-emerald">✓ Completed</span>`;
            case 'missed': return `<span class="badge badge-rose">Missed</span>`;
            case 'cancelled': return `<span class="badge badge-slate">Cancelled</span>`;
            case 'rescheduled-away': return `<span class="badge badge-amber">Moved</span>`;
            case 'holiday': return `<span class="badge badge-purple">Holiday</span>`;
            default:
                return item.override && item.override.action === 'rescheduled'
                    ? `<span class="badge badge-amber">Rescheduled</span>`
                    : `<span class="badge badge-blue">Upcoming</span>`;
        }
    }

    function renderLectureRow(item, isStudentView) {
        const isCancelled = item.status === 'cancelled' || item.status === 'rescheduled-away';
        const isNow = item.status === 'ongoing';
        return `
            <div class="lecture-card ${isNow ? 'is-now' : ''} ${isCancelled ? 'is-cancelled' : ''}" style="--lec-color:${esc(item.color || '#2563EB')}">
                <div class="lecture-time-col">
                    <div class="lecture-time-start mono">${esc(formatTime12(item.effectiveStart))}</div>
                    <div class="lecture-time-end mono">${esc(formatTime12(item.effectiveEnd))}</div>
                </div>
                <div class="lecture-info">
                    <div class="lecture-subject">
                        <span>${esc(item.subject)}</span>
                        ${statusBadge(item)}
                        ${item.ownerRole === 'teacher' && isStudentView ? `<span class="badge badge-purple">Class Sync</span>` : ''}
                    </div>
                    <div class="lecture-meta">
                        ${item.teacherName ? `<span>👤 ${esc(item.teacherName)}</span>` : ''}
                        ${item.effectiveRoom ? `<span>📍 ${esc(item.effectiveRoom)}</span>` : ''}
                        ${item.override?.reason ? `<span>📝 ${esc(item.override.reason)}</span>` : ''}
                    </div>
                </div>
                ${!isCancelled && item.status !== 'holiday' ? `
                    <div class="lecture-actions">
                        <button type="button" class="btn ${item.attendance === 'completed' ? 'btn-primary' : 'btn-success'} btn-xs"
                            data-att-id="${esc(item.id)}" data-att-date="${esc(item.date)}" data-att-status="${item.attendance === 'completed' ? 'clear' : 'completed'}"
                            title="Mark as completed">✓</button>
                        <button type="button" class="btn ${item.attendance === 'missed' ? 'btn-danger' : 'btn-outline'} btn-xs"
                            data-att-id="${esc(item.id)}" data-att-date="${esc(item.date)}" data-att-status="${item.attendance === 'missed' ? 'clear' : 'missed'}"
                            title="Mark as missed">✕</button>
                    </div>
                ` : ''}
            </div>
        `;
    }

    async function render() {
        const container = document.getElementById('view-dashboard');
        const state = window.AppState;
        const user = state.user;
        const now = new Date();
        const todayStr = toDateStr(now);
        const nowMin = now.getHours() * 60 + now.getMinutes();

        const resolved = getLecturesForDate(state, todayStr);
        const activeLectures = resolved.lectures.filter(l => !['cancelled', 'rescheduled-away'].includes(l.status));

        const ongoingLecture = activeLectures.find(l => l.status === 'ongoing') || null;
        const upcomingLectures = activeLectures.filter(l => l.status === 'upcoming' && toMinutes(l.effectiveStart) > nowMin);
        const nextLecture = upcomingLectures[0] || null;
        const completedCount = activeLectures.filter(l => l.status === 'completed').length;
        const missedCount = activeLectures.filter(l => l.status === 'missed').length;

        const tasks = state.tasks || [];
        const pendingTasks = tasks.filter(t => t.status === 'pending');
        const overdueTasks = pendingTasks.filter(t => t.dueDate < todayStr);
        const dueTodayTasks = tasks.filter(t => t.dueDate === todayStr);
        const doneTodayTasks = dueTodayTasks.filter(t => t.status === 'completed').length;

        // Daily productivity formula (real data!)
        const denom = activeLectures.length + dueTodayTasks.length;
        const dailyProductivity = denom > 0
            ? Math.round(((completedCount + doneTodayTasks) / denom) * 100)
            : (resolved.holiday ? 100 : 0);

        const datePretty = now.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
        const nextCountdown = nextLecture ? Math.max(1, toMinutes(nextLecture.effectiveStart) - nowMin) : 0;

        container.innerHTML = `
            <!-- Hero Greeting & Live Digital Clock -->
            <div class="hero-banner mb-20">
                <div style="position:relative;z-index:1;">
                    <div class="hero-greeting">${getGreeting()}, ${user.role === 'teacher' ? 'Professor' : 'Engineer'} 👋</div>
                    <div class="hero-name">${esc(user.name)}</div>
                    <div class="hero-date-line">
                        <span>📅 ${DAY_NAMES[now.getDay()]}, ${datePretty}</span>
                        ${user.sectionCode ? `<span class="badge" style="background:rgba(255,255,255,0.2);color:#fff;">${esc(user.sectionCode)}</span>` : ''}
                        ${user.semester ? `<span class="badge" style="background:rgba(255,255,255,0.2);color:#fff;">${esc(user.semester)}</span>` : ''}
                    </div>
                </div>
                <div class="hero-clock-box">
                    <div class="hero-clock-digits mono" id="hero-clock-digits">--:--:--</div>
                    <div class="hero-clock-ampm" id="hero-clock-ampm">Live Clock</div>
                </div>
            </div>

            ${resolved.holiday ? `
                <div class="alert-banner alert-holiday mb-20">
                    🎉 <strong>Today is a Holiday: ${esc(resolved.holiday.title)}</strong>
                    ${resolved.holiday.message ? ` — ${esc(resolved.holiday.message)}` : ''}
                    (Announced by ${esc(resolved.holiday.teacherName)})
                </div>
            ` : ''}

            <!-- KPI Summary Row -->
            <div class="grid-4 mb-20">
                <div class="stat-card">
                    <div>
                        <div class="stat-label">Upcoming Lectures</div>
                        <div class="stat-value">${upcomingLectures.length}</div>
                        <div class="stat-foot">${ongoingLecture ? '1 live lecture running' : 'Remaining today'}</div>
                    </div>
                    <div class="stat-icon icon-blue">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
                    </div>
                </div>
                <div class="stat-card">
                    <div>
                        <div class="stat-label">Completed Lectures</div>
                        <div class="stat-value">${completedCount}</div>
                        <div class="stat-foot">of ${activeLectures.length} scheduled today</div>
                    </div>
                    <div class="stat-icon icon-emerald">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg>
                    </div>
                </div>
                <div class="stat-card">
                    <div>
                        <div class="stat-label">Pending Tasks</div>
                        <div class="stat-value">${pendingTasks.length}</div>
                        <div class="stat-foot">${overdueTasks.length ? `${overdueTasks.length} overdue` : 'All deadlines tracked'}</div>
                    </div>
                    <div class="stat-icon icon-purple">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 11l3 3L22 4"></path><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"></path></svg>
                    </div>
                </div>
                <div class="stat-card">
                    <div>
                        <div class="stat-label">Missed Lectures</div>
                        <div class="stat-value">${missedCount}</div>
                        <div class="stat-foot">Today's attendance alerts</div>
                    </div>
                    <div class="stat-icon icon-rose">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg>
                    </div>
                </div>
            </div>

            <!-- Main Two-Column Grid -->
            <div class="grid-main-side">
                <!-- Left: Today's Complete Timetable -->
                <div class="card">
                    <div class="card-header">
                        <div>
                            <div class="card-title">Today's Complete Timetable</div>
                            <div class="card-subtitle">${resolved.lectures.length} lecture(s) scheduled for ${DAY_NAMES[now.getDay()]}</div>
                        </div>
                        <div class="flex-row gap-8">
                            <button type="button" class="btn btn-secondary btn-xs" id="dash-btn-add-lec">+ Add Lecture</button>
                            <button type="button" class="btn btn-outline btn-xs" id="dash-btn-open-tt">Full Schedule</button>
                        </div>
                    </div>
                    ${resolved.lectures.length ? `
                        <div class="lecture-list">
                            ${resolved.lectures.map(item => renderLectureRow(item, user.role === 'student')).join('')}
                        </div>
                    ` : `
                        <div class="empty-state">
                            <div class="empty-icon">
                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2"></rect><line x1="3" y1="10" x2="21" y2="10"></line></svg>
                            </div>
                            <h4>No lectures scheduled for today</h4>
                            <p>Add your lectures manually or upload a timetable image/PDF using OCR.</p>
                            <div class="flex-row gap-8" style="justify-content:center;flex-wrap:wrap;">
                                <button type="button" class="btn btn-primary btn-sm" id="dash-empty-add">+ Add First Lecture</button>
                                <button type="button" class="btn btn-purple btn-sm" id="dash-empty-ocr">Upload Timetable OCR</button>
                            </div>
                        </div>
                    `}
                </div>

                <!-- Right Column: Next Lecture + Daily & Weekly Productivity -->
                <div style="display:flex;flex-direction:column;gap:20px;">
                    <div class="card">
                        <div class="card-header" style="margin-bottom:12px;">
                            <div class="card-title">Up Next</div>
                            <span class="badge badge-purple">Auto-Tracked</span>
                        </div>
                        ${ongoingLecture ? `
                            <div class="next-lecture-box" style="border-color:${esc(ongoingLecture.color || '#2563EB')};">
                                <span class="badge badge-live" style="margin-bottom:8px;">● HAPPENING RIGHT NOW</span>
                                <h3 style="font-size:1.1rem;font-weight:800;">${esc(ongoingLecture.subject)}</h3>
                                <div class="small muted mt-8">
                                    ⏰ ${formatTime12(ongoingLecture.effectiveStart)} – ${formatTime12(ongoingLecture.effectiveEnd)}
                                    ${ongoingLecture.effectiveRoom ? ` • 📍 ${esc(ongoingLecture.effectiveRoom)}` : ''}
                                </div>
                                ${ongoingLecture.teacherName ? `<div class="small muted mt-8">👤 ${esc(ongoingLecture.teacherName)}</div>` : ''}
                            </div>
                        ` : nextLecture ? `
                            <div class="next-lecture-box">
                                <span class="next-countdown">Starts in ${nextCountdown >= 60 ? `${Math.floor(nextCountdown / 60)}h ${nextCountdown % 60}m` : `${nextCountdown} min`}</span>
                                <h3 style="font-size:1.1rem;font-weight:800;">${esc(nextLecture.subject)}</h3>
                                <div class="small muted mt-8">
                                    ⏰ ${formatTime12(nextLecture.effectiveStart)} – ${formatTime12(nextLecture.effectiveEnd)}
                                    ${nextLecture.effectiveRoom ? ` • 📍 ${esc(nextLecture.effectiveRoom)}` : ''}
                                </div>
                                ${nextLecture.teacherName ? `<div class="small muted mt-8">👤 ${esc(nextLecture.teacherName)}</div>` : ''}
                            </div>
                        ` : `
                            <div class="muted small" style="padding:10px 0;">
                                No more lectures left today. Great time to finish pending assignments!
                            </div>
                        `}
                    </div>

                    <div class="card">
                        <div class="card-header" style="margin-bottom:10px;">
                            <div class="card-title">Daily Productivity</div>
                            <span class="badge badge-blue">${dailyProductivity}%</span>
                        </div>
                        <div class="donut-wrap">
                            ${window.AppCharts.renderDonut(dailyProductivity, 'Today', 126)}
                            <div style="min-width:150px;flex:1;">
                                <div class="flex-between small mb-12" style="margin-bottom:6px;">
                                    <span class="muted">Lectures Done</span>
                                    <strong>${completedCount}/${activeLectures.length}</strong>
                                </div>
                                <div class="flex-between small mb-12" style="margin-bottom:6px;">
                                    <span class="muted">Tasks Due Today</span>
                                    <strong>${doneTodayTasks}/${dueTodayTasks.length}</strong>
                                </div>
                                <div class="flex-between small">
                                    <span class="muted">Reminder Lead</span>
                                    <strong>${state.settings.reminderMinutes} min</strong>
                                </div>
                            </div>
                        </div>
                    </div>

                    <div class="card">
                        <div class="card-header" style="margin-bottom:8px;">
                            <div>
                                <div class="card-title">Weekly Productivity Summary</div>
                                <div class="card-subtitle" id="dash-week-subtitle">Loading weekly stats...</div>
                            </div>
                            <button type="button" class="btn btn-ghost btn-xs" id="dash-btn-reports">Details →</button>
                        </div>
                        <div id="dash-weekly-chart" class="chart-box">
                            <div class="muted small" style="padding:20px;text-align:center;">Loading chart...</div>
                        </div>
                    </div>
                </div>
            </div>
        `;

        startLiveClock();

        // Wire buttons
        document.getElementById('dash-btn-add-lec')?.addEventListener('click', () => window.AppTimetable.openLectureModal());
        document.getElementById('dash-empty-add')?.addEventListener('click', () => window.AppTimetable.openLectureModal());
        document.getElementById('dash-empty-ocr')?.addEventListener('click', () => window.AppOCR.openUploadModal());
        document.getElementById('dash-btn-open-tt')?.addEventListener('click', () => window.App.navigate('timetable'));
        document.getElementById('dash-btn-reports')?.addEventListener('click', () => window.App.navigate('reports'));

        // Attendance quick toggle buttons
        container.querySelectorAll('[data-att-id]').forEach(btn => {
            btn.addEventListener('click', async () => {
                try {
                    await window.Api.setAttendance({
                        lectureId: btn.dataset.attId,
                        date: btn.dataset.attDate,
                        status: btn.dataset.attStatus
                    });
                    toast(btn.dataset.attStatus === 'completed' ? 'Marked completed!' : (btn.dataset.attStatus === 'missed' ? 'Marked missed' : 'Attendance cleared'), 'success');
                    await window.App.refreshData();
                } catch (err) {
                    toast(err.message, 'error');
                }
            });
        });

        // Fetch real weekly productivity summary from backend
        try {
            const res = await window.Api.getReport('weekly', todayStr);
            const rep = res.report;
            const chartEl = document.getElementById('dash-weekly-chart');
            const subEl = document.getElementById('dash-week-subtitle');
            if (subEl) {
                subEl.textContent = `${rep.summary.overallProductivity}% overall • ${rep.summary.completed} completed • ${rep.summary.missed} missed`;
            }
            if (chartEl) {
                chartEl.innerHTML = window.AppCharts.renderBarChart(
                    rep.daily.map(d => ({
                        label: d.dayName,
                        value: d.productivity,
                        isHoliday: d.isHoliday,
                        tooltip: `${d.dayName} (${d.date}): ${d.productivity}% (${d.completed}/${d.scheduled} lectures)`
                    })),
                    { height: 165 }
                );
            }
        } catch (err) {
            console.warn('Weekly chart load error:', err);
        }
    }

    return { render, startLiveClock };
})();

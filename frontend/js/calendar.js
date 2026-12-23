/**
 * calendar.js
 * ----------------------------------------------------------------------------
 * Weekly & Monthly Overview Calendar:
 *   - Interactive monthly calendar showing lectures, tasks, exams & holidays
 *   - Weekly overview calendar with dates and attendance indicators
 *   - Clicking any date displays that day's full breakdown
 * ----------------------------------------------------------------------------
 */

window.AppCalendar = (function () {
    const {
        esc, DAY_SHORT, MONTH_NAMES, toDateStr, formatTime12,
        getWeekStart, getLecturesForDate
    } = window.AppUtils;

    let calView = 'month'; // 'month' | 'week'
    let cursorDate = new Date();
    let selectedDate = toDateStr(new Date());

    function renderMonthGrid(state) {
        const year = cursorDate.getFullYear();
        const month = cursorDate.getMonth();
        const firstDay = new Date(year, month, 1);
        const startDow = firstDay.getDay(); // 0=Sun
        const startCell = new Date(year, month, 1 - startDow);
        const todayStr = toDateStr(new Date());
        const tasks = state.tasks || [];

        const cells = [];
        for (let i = 0; i < 42; i++) {
            const d = new Date(startCell);
            d.setDate(startCell.getDate() + i);
            const dStr = toDateStr(d);
            const inMonth = d.getMonth() === month;
            const resolved = getLecturesForDate(state, dStr);
            const dayTasks = tasks.filter(t => t.dueDate === dStr);
            const hasItems = resolved.lectures.length > 0 || dayTasks.length > 0 || Boolean(resolved.holiday);

            const chips = [];
            if (resolved.holiday) {
                chips.push(`<div class="cal-chip" style="background:var(--purple-100);color:var(--purple-700);">🎉 ${esc(resolved.holiday.title)}</div>`);
            } else if (resolved.lectures.length) {
                chips.push(`<div class="cal-chip" style="background:var(--blue-50);color:var(--blue-700);">${resolved.lectures.length} lecture(s)</div>`);
            }
            dayTasks.slice(0, 2).forEach(t => {
                const bg = t.category === 'exam' ? 'var(--rose-50)' : 'var(--purple-50)';
                const fg = t.category === 'exam' ? 'var(--rose-600)' : 'var(--purple-700)';
                chips.push(`<div class="cal-chip" style="background:${bg};color:${fg};">${t.category === 'exam' ? '📝 ' : '• '}${esc(t.title)}</div>`);
            });
            if (dayTasks.length > 2) {
                chips.push(`<div class="cal-chip" style="background:#f1f5f9;color:#475569;">+${dayTasks.length - 2} more</div>`);
            }

            cells.push(`
                <div class="month-cell ${inMonth ? '' : 'other-month'} ${dStr === todayStr ? 'is-today' : ''} ${dStr === selectedDate ? 'is-selected' : ''} ${resolved.holiday ? 'is-holiday' : ''} ${hasItems ? 'has-dots' : ''}"
                     data-cal-date="${dStr}">
                    <div class="month-day-num">${d.getDate()}</div>
                    ${chips.join('')}
                </div>
            `);
        }

        return `
            <div class="month-grid-head">
                ${DAY_SHORT.map(n => `<div class="month-dow">${n}</div>`).join('')}
            </div>
            <div class="month-grid">${cells.join('')}</div>
        `;
    }

    function renderWeekGrid(state) {
        const weekStart = getWeekStart(cursorDate);
        const todayStr = toDateStr(new Date());
        const cols = [];
        for (let i = 0; i < 7; i++) {
            const d = new Date(weekStart);
            d.setDate(weekStart.getDate() + i);
            const dStr = toDateStr(d);
            const resolved = getLecturesForDate(state, dStr);
            const dayTasks = (state.tasks || []).filter(t => t.dueDate === dStr);

            cols.push(`
                <div class="week-col">
                    <div class="week-col-head ${dStr === todayStr ? 'is-today' : ''}" style="cursor:pointer;" data-cal-date="${dStr}">
                        ${DAY_SHORT[d.getDay()]} ${d.getDate()}
                    </div>
                    <div class="week-col-body">
                        ${resolved.holiday ? `<div class="cal-chip" style="background:var(--purple-100);color:var(--purple-700);padding:6px;">🎉 ${esc(resolved.holiday.title)}</div>` : ''}
                        ${resolved.lectures.map(l => `
                            <div class="week-slot ${l.status === 'cancelled' ? 'is-cancelled-slot' : ''}" style="background:${esc(l.color || '#2563EB')}" data-cal-date="${dStr}">
                                <strong>${esc(l.subject)}</strong>
                                <div>${formatTime12(l.effectiveStart)}</div>
                                <div>${l.status === 'completed' ? '✓ Done' : (l.status === 'missed' ? '✕ Missed' : (l.status === 'cancelled' ? 'Cancelled' : ''))}</div>
                            </div>
                        `).join('')}
                        ${dayTasks.map(t => `
                            <div class="cal-chip" style="background:${t.category === 'exam' ? 'var(--rose-50)' : 'var(--purple-50)'};color:${t.category === 'exam' ? 'var(--rose-600)' : 'var(--purple-700)'};padding:5px 7px;">
                                ${t.category === 'exam' ? '📝' : '✓'} ${esc(t.title)}
                            </div>
                        `).join('')}
                    </div>
                </div>
            `);
        }
        return `<div class="week-grid-wrap"><div class="week-grid">${cols.join('')}</div></div>`;
    }

    function renderSelectedDayPanel(state) {
        const resolved = getLecturesForDate(state, selectedDate);
        const dayTasks = (state.tasks || []).filter(t => t.dueDate === selectedDate);
        const dObj = new Date(selectedDate + 'T00:00:00');

        return `
            <div class="card mt-20">
                <div class="card-header">
                    <div>
                        <div class="card-title">Schedule for ${dObj.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</div>
                        <div class="card-subtitle">${resolved.lectures.length} lecture(s) • ${dayTasks.length} task(s) due</div>
                    </div>
                    <button type="button" class="btn btn-secondary btn-xs" id="cal-add-task-here">+ Add Task on This Date</button>
                </div>

                ${resolved.holiday ? `
                    <div class="alert-banner alert-holiday">🎉 <strong>Holiday: ${esc(resolved.holiday.title)}</strong> ${esc(resolved.holiday.message || '')}</div>
                ` : ''}

                <div class="grid-2">
                    <div>
                        <h4 class="small muted mb-12" style="text-transform:uppercase;letter-spacing:0.04em;">Lectures</h4>
                        ${resolved.lectures.length ? resolved.lectures.map(l => `
                            <div class="notif-item" style="margin-bottom:8px;border-left:4px solid ${esc(l.color || '#2563EB')};cursor:default;">
                                <div class="flex-between">
                                    <strong>${esc(l.subject)}</strong>
                                    <span class="badge ${l.status === 'completed' ? 'badge-emerald' : (l.status === 'cancelled' ? 'badge-rose' : (l.status === 'missed' ? 'badge-amber' : 'badge-blue'))}">${esc(l.status)}</span>
                                </div>
                                <div class="small muted mt-8">${formatTime12(l.effectiveStart)} – ${formatTime12(l.effectiveEnd)}${l.effectiveRoom ? ' • ' + esc(l.effectiveRoom) : ''}</div>
                            </div>
                        `).join('') : `<div class="muted small">No lectures on this date.</div>`}
                    </div>
                    <div>
                        <h4 class="small muted mb-12" style="text-transform:uppercase;letter-spacing:0.04em;">Assignments &amp; Exams Due</h4>
                        ${dayTasks.length ? dayTasks.map(t => `
                            <div class="notif-item" style="margin-bottom:8px;cursor:default;">
                                <div class="flex-between">
                                    <strong>${esc(t.title)}</strong>
                                    <span class="badge ${t.status === 'completed' ? 'badge-emerald' : 'badge-purple'}">${esc(t.status)}</span>
                                </div>
                                <div class="small muted mt-8">${esc(t.category.toUpperCase())} • Priority: ${esc(t.priority)} • ${formatTime12(t.dueTime || '23:59')}</div>
                            </div>
                        `).join('') : `<div class="muted small">No tasks or exams due on this date.</div>`}
                    </div>
                </div>
            </div>
        `;
    }

    function render() {
        const container = document.getElementById('view-calendar');
        const state = window.AppState;

        let heading = '';
        if (calView === 'month') {
            heading = `${MONTH_NAMES[cursorDate.getMonth()]} ${cursorDate.getFullYear()}`;
        } else {
            const ws = getWeekStart(cursorDate);
            const we = new Date(ws);
            we.setDate(ws.getDate() + 6);
            heading = `${ws.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} – ${we.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}`;
        }

        container.innerHTML = `
            <div class="card">
                <div class="card-header">
                    <div class="flex-row gap-8 flex-wrap">
                        <button type="button" class="icon-btn" id="cal-prev" aria-label="Previous">‹</button>
                        <h2 style="font-size:1.18rem;font-weight:800;min-width:190px;text-align:center;">${heading}</h2>
                        <button type="button" class="icon-btn" id="cal-next" aria-label="Next">›</button>
                        <button type="button" class="btn btn-outline btn-xs" id="cal-today">Today</button>
                    </div>
                    <div class="seg-tabs">
                        <button type="button" class="seg-tab ${calView === 'month' ? 'active' : ''}" id="cal-btn-month">Monthly View</button>
                        <button type="button" class="seg-tab ${calView === 'week' ? 'active' : ''}" id="cal-btn-week">Weekly View</button>
                    </div>
                </div>
                ${calView === 'month' ? renderMonthGrid(state) : renderWeekGrid(state)}
            </div>
            ${renderSelectedDayPanel(state)}
        `;

        document.getElementById('cal-prev').addEventListener('click', () => {
            if (calView === 'month') cursorDate.setMonth(cursorDate.getMonth() - 1);
            else cursorDate.setDate(cursorDate.getDate() - 7);
            render();
        });
        document.getElementById('cal-next').addEventListener('click', () => {
            if (calView === 'month') cursorDate.setMonth(cursorDate.getMonth() + 1);
            else cursorDate.setDate(cursorDate.getDate() + 7);
            render();
        });
        document.getElementById('cal-today').addEventListener('click', () => {
            cursorDate = new Date();
            selectedDate = toDateStr(cursorDate);
            render();
        });
        document.getElementById('cal-btn-month').addEventListener('click', () => { calView = 'month'; render(); });
        document.getElementById('cal-btn-week').addEventListener('click', () => { calView = 'week'; render(); });

        container.querySelectorAll('[data-cal-date]').forEach(el => {
            el.addEventListener('click', () => {
                selectedDate = el.dataset.calDate;
                render();
            });
        });

        document.getElementById('cal-add-task-here')?.addEventListener('click', () => {
            window.AppTasks.openTaskModal({
                title: '',
                category: 'assignment',
                priority: 'medium',
                dueDate: selectedDate,
                dueTime: '23:59'
            });
        });
    }

    return { render };
})();

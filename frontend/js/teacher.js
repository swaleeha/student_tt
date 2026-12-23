/**
 * teacher.js
 * ----------------------------------------------------------------------------
 * Separate Teacher Portal Hub:
 *   - Publish & edit class timetables (manual or OCR upload)
 *   - Announce holidays (single day or range) — notifies students automatically
 *   - Cancel or reschedule any lecture on a specific date — notifies students
 *   - Manage existing holidays and lecture overrides
 * ----------------------------------------------------------------------------
 */

window.AppTeacher = (function () {
    const { esc, DAY_SHORT, toDateStr, formatTime12, formatDisplayDate, toast } = window.AppUtils;

    function render() {
        const container = document.getElementById('view-teacher');
        const state = window.AppState;
        if (state.user.role !== 'teacher') {
            container.innerHTML = `<div class="alert-banner alert-danger">Teacher Hub is only available for teacher accounts.</div>`;
            return;
        }

        const lectures = state.lectures || [];
        const holidays = state.holidays || [];
        const overrides = state.lectureOverrides || [];
        const todayStr = toDateStr(new Date());
        const studentsCount = state.teacherStats?.studentsCount ?? 0;

        container.innerHTML = `
            <div class="grid-4 mb-20">
                <div class="stat-card">
                    <div>
                        <div class="stat-label">Published Lectures</div>
                        <div class="stat-value">${lectures.length}</div>
                        <div class="stat-foot">Active class timetable slots</div>
                    </div>
                    <div class="stat-icon icon-blue">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2"></rect><line x1="3" y1="10" x2="21" y2="10"></line></svg>
                    </div>
                </div>
                <div class="stat-card">
                    <div>
                        <div class="stat-label">Connected Students</div>
                        <div class="stat-value">${studentsCount}</div>
                        <div class="stat-foot">Section: ${esc(state.user.sectionCode || 'ALL')}</div>
                    </div>
                    <div class="stat-icon icon-emerald">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle></svg>
                    </div>
                </div>
                <div class="stat-card">
                    <div>
                        <div class="stat-label">Holidays Announced</div>
                        <div class="stat-value">${holidays.length}</div>
                        <div class="stat-foot">Synced to student calendars</div>
                    </div>
                    <div class="stat-icon icon-purple">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path></svg>
                    </div>
                </div>
                <div class="stat-card">
                    <div>
                        <div class="stat-label">Cancellations / Moves</div>
                        <div class="stat-value">${overrides.length}</div>
                        <div class="stat-foot">Real-time student alerts</div>
                    </div>
                    <div class="stat-icon icon-amber">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
                    </div>
                </div>
            </div>

            <!-- Quick Timetable Actions -->
            <div class="card mb-20">
                <div class="card-header" style="margin-bottom:0;">
                    <div>
                        <div class="card-title">Class Timetable Publishing</div>
                        <div class="card-subtitle">Changes you publish automatically appear on matching students' dashboards and trigger notifications.</div>
                    </div>
                    <div class="flex-row gap-8 flex-wrap">
                        <button type="button" class="btn btn-purple btn-sm" id="tch-btn-ocr">Upload Timetable (OCR)</button>
                        <button type="button" class="btn btn-primary btn-sm" id="tch-btn-add-lec">+ Add Class Lecture</button>
                    </div>
                </div>
            </div>

            <div class="grid-2 mb-20">
                <!-- Announce Holiday Form -->
                <div class="card">
                    <div class="card-header">
                        <div>
                            <div class="card-title">Announce Holiday</div>
                            <div class="card-subtitle">Students receive instant notifications &amp; reminders are paused.</div>
                        </div>
                    </div>
                    <form id="tch-holiday-form" class="auth-form">
                        <div class="form-group">
                            <label for="hol-title">Holiday Title *</label>
                            <input type="text" id="hol-title" placeholder="e.g., Tech Fest Day / Republic Day" required />
                        </div>
                        <div class="form-row">
                            <div class="form-group">
                                <label for="hol-start">Start Date *</label>
                                <input type="date" id="hol-start" value="${todayStr}" required />
                            </div>
                            <div class="form-group">
                                <label for="hol-end">End Date *</label>
                                <input type="date" id="hol-end" value="${todayStr}" required />
                            </div>
                        </div>
                        <div class="form-group">
                            <label for="hol-section">Target Section (or ALL)</label>
                            <input type="text" id="hol-section" value="${esc(state.user.sectionCode || 'ALL')}" placeholder="ALL or CSE-3A" />
                        </div>
                        <div class="form-group">
                            <label for="hol-msg">Message to Students</label>
                            <textarea id="hol-msg" placeholder="Optional circular note or instructions..."></textarea>
                        </div>
                        <button type="submit" class="btn btn-primary btn-block">Publish Holiday Notice</button>
                    </form>
                </div>

                <!-- Cancel / Reschedule Lecture Form -->
                <div class="card">
                    <div class="card-header">
                        <div>
                            <div class="card-title">Cancel or Reschedule Lecture</div>
                            <div class="card-subtitle">Update a specific lecture date and alert students automatically.</div>
                        </div>
                    </div>
                    ${lectures.length ? `
                        <form id="tch-override-form" class="auth-form">
                            <div class="form-group">
                                <label for="ovr-lecture">Select Lecture *</label>
                                <select id="ovr-lecture" required>
                                    ${lectures.map(l => `<option value="${esc(l.id)}">${esc(l.subject)} (${DAY_SHORT[l.dayOfWeek]} ${formatTime12(l.startTime)} • ${esc(l.targetSection || 'ALL')})</option>`).join('')}
                                </select>
                            </div>
                            <div class="form-row">
                                <div class="form-group">
                                    <label for="ovr-date">Original Date *</label>
                                    <input type="date" id="ovr-date" value="${todayStr}" required />
                                </div>
                                <div class="form-group">
                                    <label for="ovr-action">Action *</label>
                                    <select id="ovr-action">
                                        <option value="cancelled">Cancel Lecture</option>
                                        <option value="rescheduled">Reschedule Lecture</option>
                                    </select>
                                </div>
                            </div>
                            <div id="ovr-reschedule-fields" class="hidden" style="display:flex;flex-direction:column;gap:10px;">
                                <div class="form-row-3">
                                    <div class="form-group">
                                        <label for="ovr-new-date">New Date</label>
                                        <input type="date" id="ovr-new-date" value="${todayStr}" />
                                    </div>
                                    <div class="form-group">
                                        <label for="ovr-new-start">New Start</label>
                                        <input type="time" id="ovr-new-start" value="14:00" />
                                    </div>
                                    <div class="form-group">
                                        <label for="ovr-new-end">New End</label>
                                        <input type="time" id="ovr-new-end" value="15:00" />
                                    </div>
                                </div>
                                <div class="form-group">
                                    <label for="ovr-new-room">New Classroom (optional)</label>
                                    <input type="text" id="ovr-new-room" placeholder="e.g., Seminar Hall B" />
                                </div>
                            </div>
                            <div class="form-group">
                                <label for="ovr-reason">Reason / Note</label>
                                <input type="text" id="ovr-reason" placeholder="e.g., Faculty meeting / Extra lab session" />
                            </div>
                            <button type="submit" class="btn btn-primary btn-block">Send Update &amp; Notify Students</button>
                        </form>
                    ` : `<div class="muted small" style="padding:18px 0;">Add at least one class lecture first before cancelling or rescheduling.</div>`}
                </div>
            </div>

            <!-- Active Notices Management -->
            <div class="grid-2">
                <div class="card">
                    <div class="card-header"><div class="card-title">Published Holidays</div></div>
                    ${holidays.length ? holidays.map(h => `
                        <div class="notif-item" style="margin-bottom:8px;cursor:default;">
                            <div class="flex-between gap-8">
                                <strong>🎉 ${esc(h.title)}</strong>
                                <button type="button" class="btn btn-danger btn-xs" data-del-hol="${esc(h.id)}">Remove</button>
                            </div>
                            <div class="small muted mt-8">${formatDisplayDate(h.startDate)}${h.endDate !== h.startDate ? ` – ${formatDisplayDate(h.endDate)}` : ''} • For: ${esc(h.targetSection)}</div>
                        </div>
                    `).join('') : `<div class="muted small">No holidays published yet.</div>`}
                </div>
                <div class="card">
                    <div class="card-header"><div class="card-title">Active Lecture Updates</div></div>
                    ${overrides.length ? overrides.map(o => `
                        <div class="notif-item" style="margin-bottom:8px;cursor:default;">
                            <div class="flex-between gap-8">
                                <strong>${esc(o.subject)} <span class="badge ${o.action === 'cancelled' ? 'badge-rose' : 'badge-amber'}">${esc(o.action)}</span></strong>
                                <button type="button" class="btn btn-danger btn-xs" data-del-ovr="${esc(o.id)}">Revert</button>
                            </div>
                            <div class="small muted mt-8">Original: ${esc(o.originalDate)}${o.action === 'rescheduled' ? ` → ${esc(o.newDate)} (${formatTime12(o.newStartTime)}–${formatTime12(o.newEndTime)})` : ''}</div>
                        </div>
                    `).join('') : `<div class="muted small">No cancellations or reschedules active.</div>`}
                </div>
            </div>
        `;

        document.getElementById('tch-btn-ocr').addEventListener('click', () => window.AppOCR.openUploadModal());
        document.getElementById('tch-btn-add-lec').addEventListener('click', () => window.AppTimetable.openLectureModal());

        const actionSel = document.getElementById('ovr-action');
        const resFields = document.getElementById('ovr-reschedule-fields');
        if (actionSel && resFields) {
            const sync = () => resFields.classList.toggle('hidden', actionSel.value !== 'rescheduled');
            actionSel.addEventListener('change', sync);
            sync();
        }

        document.getElementById('tch-holiday-form').addEventListener('submit', async (e) => {
            e.preventDefault();
            try {
                await window.Api.createHoliday({
                    title: document.getElementById('hol-title').value.trim(),
                    startDate: document.getElementById('hol-start').value,
                    endDate: document.getElementById('hol-end').value,
                    targetSection: document.getElementById('hol-section').value.trim().toUpperCase() || 'ALL',
                    message: document.getElementById('hol-msg').value.trim()
                });
                toast('Holiday announced and students notified!', 'success');
                await window.App.refreshData();
            } catch (err) { toast(err.message, 'error'); }
        });

        document.getElementById('tch-override-form')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            const action = document.getElementById('ovr-action').value;
            try {
                await window.Api.createOverride({
                    lectureId: document.getElementById('ovr-lecture').value,
                    originalDate: document.getElementById('ovr-date').value,
                    action,
                    newDate: document.getElementById('ovr-new-date').value,
                    newStartTime: document.getElementById('ovr-new-start').value,
                    newEndTime: document.getElementById('ovr-new-end').value,
                    newClassroom: document.getElementById('ovr-new-room').value.trim(),
                    reason: document.getElementById('ovr-reason').value.trim()
                });
                toast(`Lecture ${action} and students notified!`, 'success');
                await window.App.refreshData();
            } catch (err) { toast(err.message, 'error'); }
        });

        container.querySelectorAll('[data-del-hol]').forEach(btn => {
            btn.addEventListener('click', async () => {
                if (!confirm('Remove this holiday notice?')) return;
                try {
                    await window.Api.deleteHoliday(btn.dataset.delHol);
                    toast('Holiday removed.', 'success');
                    await window.App.refreshData();
                } catch (err) { toast(err.message, 'error'); }
            });
        });
        container.querySelectorAll('[data-del-ovr]').forEach(btn => {
            btn.addEventListener('click', async () => {
                if (!confirm('Revert this lecture override?')) return;
                try {
                    await window.Api.deleteOverride(btn.dataset.delOvr);
                    toast('Lecture restored to normal schedule.', 'success');
                    await window.App.refreshData();
                } catch (err) { toast(err.message, 'error'); }
            });
        });
    }

    return { render };
})();

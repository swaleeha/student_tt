/**
 * timetable.js
 * ----------------------------------------------------------------------------
 * Timetable Management:
 *   - Add, edit, and delete lectures (real CRUD via backend API)
 *   - Daily & Weekly views
 *   - Color-coded subjects with custom color picker
 *   - Automatically highlights current lecture & shows next upcoming lecture
 *   - OCR Timetable Image/PDF Upload shortcut
 * ----------------------------------------------------------------------------
 */

window.AppTimetable = (function () {
    const {
        esc, DAY_NAMES, DAY_SHORT, toDateStr, toMinutes, formatTime12,
        colorForSubject, openModal, closeModal, renderColorPicker, bindColorPicker,
        getLecturesForDate, toast
    } = window.AppUtils;

    let mode = 'weekly'; // 'daily' | 'weekly'
    let selectedDay = new Date().getDay();

    function openLectureModal(lecture = null) {
        const isEdit = Boolean(lecture);
        const isTeacher = window.AppState.user.role === 'teacher';
        const defaultColor = lecture?.color || colorForSubject(lecture?.subject || 'CS');

        openModal(isEdit ? 'Edit Lecture' : 'Add New Lecture', `
            <form id="lecture-form" class="auth-form">
                <div class="form-group">
                    <label for="lec-subject">Subject Name *</label>
                    <input type="text" id="lec-subject" value="${esc(lecture?.subject || '')}" placeholder="e.g., Data Structures & Algorithms" required />
                </div>
                <div class="form-row">
                    <div class="form-group">
                        <label for="lec-teacher">Teacher Name</label>
                        <input type="text" id="lec-teacher" value="${esc(lecture?.teacherName || (isTeacher ? window.AppState.user.name : ''))}" placeholder="e.g., Prof. Kulkarni" />
                    </div>
                    <div class="form-group">
                        <label for="lec-room">Classroom / Lab</label>
                        <input type="text" id="lec-room" value="${esc(lecture?.classroom || '')}" placeholder="e.g., Room 302 / Lab 1" />
                    </div>
                </div>
                <div class="form-row-3">
                    <div class="form-group">
                        <label for="lec-day">Day of Week *</label>
                        <select id="lec-day">
                            ${[1, 2, 3, 4, 5, 6, 0].map(d => `<option value="${d}" ${(isEdit ? Number(lecture.dayOfWeek) : selectedDay) === d ? 'selected' : ''}>${DAY_NAMES[d]}</option>`).join('')}
                        </select>
                    </div>
                    <div class="form-group">
                        <label for="lec-start">Start Time *</label>
                        <input type="time" id="lec-start" value="${esc(lecture?.startTime || '09:00')}" required />
                    </div>
                    <div class="form-group">
                        <label for="lec-end">End Time *</label>
                        <input type="time" id="lec-end" value="${esc(lecture?.endTime || '10:00')}" required />
                    </div>
                </div>
                ${isTeacher ? `
                    <div class="form-group">
                        <label for="lec-section">Target Class / Section (use ALL for everyone)</label>
                        <input type="text" id="lec-section" value="${esc(lecture?.targetSection || window.AppState.user.sectionCode || 'ALL')}" placeholder="e.g., CSE-3A or ALL" />
                    </div>
                ` : ''}
                <div class="form-group">
                    <label>Subject Color</label>
                    ${renderColorPicker(defaultColor, 'lec-color')}
                </div>
                <div class="form-group">
                    <label for="lec-notes">Notes (optional)</label>
                    <input type="text" id="lec-notes" value="${esc(lecture?.notes || '')}" placeholder="e.g., Bring lab journal" />
                </div>
                <div class="flex-between mt-8" style="gap:8px;flex-wrap:wrap;">
                    ${isEdit ? `<button type="button" class="btn btn-danger btn-sm" id="btn-delete-lec">Delete Lecture</button>` : `<span></span>`}
                    <div class="flex-row gap-8">
                        <button type="button" class="btn btn-outline" id="btn-cancel-lec">Cancel</button>
                        <button type="submit" class="btn btn-primary" id="btn-save-lec">${isEdit ? 'Save Changes' : 'Add Lecture'}</button>
                    </div>
                </div>
            </form>
        `);

        bindColorPicker();

        document.getElementById('btn-cancel-lec').addEventListener('click', closeModal);
        document.getElementById('lec-subject').addEventListener('blur', (e) => {
            if (!isEdit && e.target.value.trim()) {
                const col = colorForSubject(e.target.value.trim());
                document.getElementById('lec-color').value = col;
            }
        });

        document.getElementById('btn-delete-lec')?.addEventListener('click', async () => {
            if (!confirm(`Delete "${lecture.subject}" from your timetable?`)) return;
            try {
                await window.Api.deleteLecture(lecture.id);
                toast('Lecture deleted.', 'success');
                closeModal();
                await window.App.refreshData();
            } catch (err) {
                toast(err.message, 'error');
            }
        });

        document.getElementById('lecture-form').addEventListener('submit', async (e) => {
            e.preventDefault();
            const btn = document.getElementById('btn-save-lec');
            btn.disabled = true;
            const payload = {
                subject: document.getElementById('lec-subject').value.trim(),
                teacherName: document.getElementById('lec-teacher').value.trim(),
                classroom: document.getElementById('lec-room').value.trim(),
                dayOfWeek: Number(document.getElementById('lec-day').value),
                startTime: document.getElementById('lec-start').value,
                endTime: document.getElementById('lec-end').value,
                color: document.getElementById('lec-color').value,
                notes: document.getElementById('lec-notes').value.trim()
            };
            if (isTeacher) {
                payload.targetSection = document.getElementById('lec-section').value.trim().toUpperCase() || 'ALL';
            }
            try {
                if (isEdit) {
                    await window.Api.updateLecture(lecture.id, payload);
                    toast('Lecture updated!', 'success');
                } else {
                    await window.Api.createLecture(payload);
                    toast('Lecture added to timetable!', 'success');
                }
                closeModal();
                await window.App.refreshData();
            } catch (err) {
                toast(err.message, 'error');
                btn.disabled = false;
            }
        });
    }

    function render() {
        const container = document.getElementById('view-timetable');
        const state = window.AppState;
        const user = state.user;
        const now = new Date();
        const todayDow = now.getDay();
        const todayStr = toDateStr(now);
        const nowMin = now.getHours() * 60 + now.getMinutes();

        const todayResolved = getLecturesForDate(state, todayStr);
        const liveLec = todayResolved.lectures.find(l => l.status === 'ongoing');
        const nextLec = todayResolved.lectures.find(l => l.status === 'upcoming' && toMinutes(l.effectiveStart) > nowMin);

        const dayOrder = [1, 2, 3, 4, 5, 6, 0];
        const dailyList = (state.lectures || [])
            .filter(l => Number(l.dayOfWeek) === selectedDay)
            .sort((a, b) => toMinutes(a.startTime) - toMinutes(b.startTime));

        container.innerHTML = `
            <!-- Top Actions Bar -->
            <div class="card mb-20">
                <div class="flex-between flex-wrap gap-12">
                    <div class="seg-tabs">
                        <button type="button" class="seg-tab ${mode === 'weekly' ? 'active' : ''}" id="tt-mode-weekly">Weekly View</button>
                        <button type="button" class="seg-tab ${mode === 'daily' ? 'active' : ''}" id="tt-mode-daily">Daily View</button>
                    </div>
                    <div class="flex-row gap-8 flex-wrap">
                        <button type="button" class="btn btn-purple btn-sm" id="tt-btn-ocr">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="17 8 12 3 7 8"></polyline><line x1="12" y1="3" x2="12" y2="15"></line></svg>
                            Upload Image / PDF (OCR)
                        </button>
                        <button type="button" class="btn btn-primary btn-sm" id="tt-btn-add">+ Add Lecture</button>
                    </div>
                </div>

                ${liveLec || nextLec ? `
                    <div class="alert-banner alert-info mt-16" style="margin-bottom:0;display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;">
                        ${liveLec
                            ? `<span>● <strong>Current Lecture:</strong> ${esc(liveLec.subject)} (${formatTime12(liveLec.effectiveStart)} – ${formatTime12(liveLec.effectiveEnd)})${liveLec.effectiveRoom ? ' • ' + esc(liveLec.effectiveRoom) : ''}</span>`
                            : `<span>No lecture currently in progress.</span>`
                        }
                        ${nextLec
                            ? `<span>⏭ <strong>Next Upcoming:</strong> ${esc(nextLec.subject)} at ${formatTime12(nextLec.effectiveStart)}</span>`
                            : `<span>No more lectures today.</span>`
                        }
                    </div>
                ` : ''}
            </div>

            ${mode === 'weekly' ? `
                <div class="week-grid-wrap">
                    <div class="week-grid">
                        ${dayOrder.map(dow => {
                            const list = (state.lectures || [])
                                .filter(l => Number(l.dayOfWeek) === dow)
                                .sort((a, b) => toMinutes(a.startTime) - toMinutes(b.startTime));
                            const isToday = dow === todayDow;
                            return `
                                <div class="week-col">
                                    <div class="week-col-head ${isToday ? 'is-today' : ''}">
                                        ${DAY_SHORT[dow]} ${isToday ? '• TODAY' : ''}
                                    </div>
                                    <div class="week-col-body">
                                        ${list.length ? list.map(lec => {
                                            const isNow = isToday && nowMin >= toMinutes(lec.startTime) && nowMin < toMinutes(lec.endTime);
                                            const canEdit = lec.ownerId === user.id;
                                            return `
                                                <div class="week-slot ${isNow ? 'is-now-slot' : ''}" style="background:${esc(lec.color || '#2563EB')}"
                                                    data-edit-lec="${canEdit ? esc(lec.id) : ''}" title="${canEdit ? 'Click to edit' : 'Published by teacher'}">
                                                    <strong>${esc(lec.subject)}</strong>
                                                    <div>${formatTime12(lec.startTime)} – ${formatTime12(lec.endTime)}</div>
                                                    ${lec.classroom ? `<div>📍 ${esc(lec.classroom)}</div>` : ''}
                                                    ${lec.teacherName ? `<div style="opacity:0.9;">👤 ${esc(lec.teacherName)}</div>` : ''}
                                                    ${isNow ? `<div style="margin-top:4px;font-weight:800;color:#fef08a;">● LIVE NOW</div>` : ''}
                                                </div>
                                            `;
                                        }).join('') : `<div class="muted small" style="text-align:center;margin-top:24px;opacity:0.6;">Free Day</div>`}
                                    </div>
                                </div>
                            `;
                        }).join('')}
                    </div>
                </div>
            ` : `
                <div class="card">
                    <div class="seg-tabs mb-16">
                        ${dayOrder.map(d => `
                            <button type="button" class="seg-tab ${selectedDay === d ? 'active' : ''}" data-pick-day="${d}">
                                ${DAY_SHORT[d]}${d === todayDow ? ' ★' : ''}
                            </button>
                        `).join('')}
                    </div>
                    ${dailyList.length ? `
                        <div class="lecture-list">
                            ${dailyList.map(lec => {
                                const isNow = selectedDay === todayDow && nowMin >= toMinutes(lec.startTime) && nowMin < toMinutes(lec.endTime);
                                const canEdit = lec.ownerId === user.id;
                                return `
                                    <div class="lecture-card ${isNow ? 'is-now' : ''}" style="--lec-color:${esc(lec.color || '#2563EB')}">
                                        <div class="lecture-time-col">
                                            <div class="lecture-time-start mono">${formatTime12(lec.startTime)}</div>
                                            <div class="lecture-time-end mono">${formatTime12(lec.endTime)}</div>
                                        </div>
                                        <div class="lecture-info">
                                            <div class="lecture-subject">
                                                <span>${esc(lec.subject)}</span>
                                                ${isNow ? `<span class="badge badge-live">● LIVE NOW</span>` : ''}
                                                ${lec.ownerRole === 'teacher' ? `<span class="badge badge-purple">${esc(lec.targetSection || 'CLASS')}</span>` : ''}
                                            </div>
                                            <div class="lecture-meta">
                                                ${lec.teacherName ? `<span>👤 ${esc(lec.teacherName)}</span>` : ''}
                                                ${lec.classroom ? `<span>📍 ${esc(lec.classroom)}</span>` : ''}
                                                ${lec.notes ? `<span>📝 ${esc(lec.notes)}</span>` : ''}
                                            </div>
                                        </div>
                                        ${canEdit ? `
                                            <div class="lecture-actions">
                                                <button type="button" class="btn btn-outline btn-xs" data-edit-lec="${esc(lec.id)}">Edit</button>
                                                <button type="button" class="btn btn-danger btn-xs" data-del-lec="${esc(lec.id)}">Delete</button>
                                            </div>
                                        ` : `<span class="badge badge-slate">Synced</span>`}
                                    </div>
                                `;
                            }).join('')}
                        </div>
                    ` : `
                        <div class="empty-state">
                            <h4>No lectures on ${DAY_NAMES[selectedDay]}</h4>
                            <p>Click below to add a lecture for ${DAY_NAMES[selectedDay]}.</p>
                            <button type="button" class="btn btn-primary btn-sm" id="tt-day-empty-add">+ Add Lecture</button>
                        </div>
                    `}
                </div>
            `}
        `;

        document.getElementById('tt-mode-weekly').addEventListener('click', () => { mode = 'weekly'; render(); });
        document.getElementById('tt-mode-daily').addEventListener('click', () => { mode = 'daily'; render(); });
        document.getElementById('tt-btn-add').addEventListener('click', () => openLectureModal());
        document.getElementById('tt-day-empty-add')?.addEventListener('click', () => openLectureModal());
        document.getElementById('tt-btn-ocr').addEventListener('click', () => window.AppOCR.openUploadModal());

        container.querySelectorAll('[data-pick-day]').forEach(btn => {
            btn.addEventListener('click', () => {
                selectedDay = Number(btn.dataset.pickDay);
                render();
            });
        });

        container.querySelectorAll('[data-edit-lec]').forEach(el => {
            el.addEventListener('click', () => {
                const id = el.dataset.editLec;
                if (!id) return toast('This lecture is managed by your teacher.', 'info');
                const lec = state.lectures.find(l => l.id === id);
                if (lec) openLectureModal(lec);
            });
        });

        container.querySelectorAll('[data-del-lec]').forEach(btn => {
            btn.addEventListener('click', async () => {
                const id = btn.dataset.delLec;
                const lec = state.lectures.find(l => l.id === id);
                if (!lec || !confirm(`Delete "${lec.subject}"?`)) return;
                try {
                    await window.Api.deleteLecture(id);
                    toast('Lecture deleted.', 'success');
                    await window.App.refreshData();
                } catch (err) {
                    toast(err.message, 'error');
                }
            });
        });
    }

    return { render, openLectureModal };
})();

/**
 * utils.js
 * ----------------------------------------------------------------------------
 * Shared helpers: safe HTML escaping, date/time formatting, subject colors,
 * Web Audio alarm chime, toast notifications, and modal helpers.
 * ----------------------------------------------------------------------------
 */

window.AppUtils = (function () {
    const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const MONTH_NAMES = [
        'January', 'February', 'March', 'April', 'May', 'June',
        'July', 'August', 'September', 'October', 'November', 'December'
    ];

    // Curated blue/purple/academic palette for distinct subject colors
    const SUBJECT_COLORS = [
        '#2563EB', // Royal Blue
        '#7C3AED', // Violet Purple
        '#0EA5E9', // Sky Blue
        '#6366F1', // Indigo
        '#059669', // Emerald
        '#D946EF', // Fuchsia
        '#F59E0B', // Amber
        '#E11D48', // Rose
        '#0D9488', // Teal
        '#4F46E5'  // Deep Indigo
    ];

    /**
     * Escapes HTML special characters to prevent XSS attacks.
     */
    function esc(value) {
        return String(value ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    /**
     * Formats a Date object as local YYYY-MM-DD.
     */
    function toDateStr(date = new Date()) {
        const d = date instanceof Date ? date : new Date(date);
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${day}`;
    }

    /**
     * Converts 'HH:mm' to total minutes since midnight.
     */
    function toMinutes(timeStr) {
        const [h, m] = String(timeStr || '00:00').split(':').map(Number);
        return (h || 0) * 60 + (m || 0);
    }

    /**
     * Formats 'HH:mm' (24h) into readable 12-hour format like '09:30 AM'.
     */
    function formatTime12(timeStr) {
        const [hRaw, mRaw] = String(timeStr || '00:00').split(':').map(Number);
        const h = Number.isFinite(hRaw) ? hRaw : 0;
        const m = Number.isFinite(mRaw) ? mRaw : 0;
        const ampm = h >= 12 ? 'PM' : 'AM';
        const h12 = h % 12 || 12;
        return `${String(h12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${ampm}`;
    }

    function formatDisplayDate(dateStr) {
        if (!dateStr) return '';
        const d = new Date(dateStr + 'T00:00:00');
        if (isNaN(d.getTime())) return dateStr;
        return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
    }

    function timeAgo(isoStr) {
        const diffSec = Math.floor((Date.now() - new Date(isoStr).getTime()) / 1000);
        if (diffSec < 60) return 'Just now';
        if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
        if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
        return `${Math.floor(diffSec / 86400)}d ago`;
    }

    /**
     * Picks a consistent color for a given subject name.
     */
    function colorForSubject(subject) {
        const s = String(subject || '').trim().toLowerCase();
        if (!s) return SUBJECT_COLORS[0];
        let hash = 0;
        for (let i = 0; i < s.length; i++) {
            hash = ((hash << 5) - hash) + s.charCodeAt(i);
            hash |= 0;
        }
        return SUBJECT_COLORS[Math.abs(hash) % SUBJECT_COLORS.length];
    }

    /**
     * Returns Monday-start Date for the week containing `refDate`.
     */
    function getWeekStart(refDate = new Date()) {
        const d = new Date(refDate);
        d.setHours(0, 0, 0, 0);
        const diff = (d.getDay() + 6) % 7;
        d.setDate(d.getDate() - diff);
        return d;
    }

    /**
     * Plays a pleasant multi-tone alarm chime using the Web Audio API.
     * No external MP3 files required — works 100% offline!
     */
    function playAlarmSound(volume = 0.7) {
        try {
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (!AudioCtx) return;
            const ctx = new AudioCtx();
            const masterGain = ctx.createGain();
            masterGain.gain.value = Math.max(0.05, Math.min(1, Number(volume) || 0.7)) * 0.25;
            masterGain.connect(ctx.destination);

            // Ascending bright engineering chime: C5 - E5 - G5 - C6
            const notes = [523.25, 659.25, 783.99, 1046.5];
            notes.forEach((freq, idx) => {
                const osc = ctx.createOscillator();
                const g = ctx.createGain();
                osc.type = 'triangle';
                osc.frequency.value = freq;
                const start = ctx.currentTime + idx * 0.14;
                g.gain.setValueAtTime(0.001, start);
                g.gain.exponentialRampToValueAtTime(1, start + 0.03);
                g.gain.exponentialRampToValueAtTime(0.001, start + 0.45);
                osc.connect(g);
                g.connect(masterGain);
                osc.start(start);
                osc.stop(start + 0.48);
            });
            setTimeout(() => { try { ctx.close(); } catch (_) {} }, 1400);
        } catch (err) {
            console.warn('Audio chime skipped:', err.message);
        }
    }

    /**
     * Shows a temporary toast notification in the bottom-right corner.
     */
    function toast(message, type = 'info', duration = 3400) {
        const container = document.getElementById('toast-container');
        if (!container) return;
        const el = document.createElement('div');
        el.className = `toast toast-${type}`;
        el.textContent = message;
        container.appendChild(el);
        setTimeout(() => {
            el.style.opacity = '0';
            el.style.transform = 'translateY(8px)';
            el.style.transition = 'all 0.22s ease';
            setTimeout(() => el.remove(), 240);
        }, duration);
    }

    /**
     * Opens the reusable modal dialog.
     */
    function openModal(title, htmlContent, options = {}) {
        const root = document.getElementById('modal-root');
        const card = document.getElementById('modal-card');
        document.getElementById('modal-title').textContent = title;
        document.getElementById('modal-body').innerHTML = htmlContent;
        card.classList.toggle('modal-lg', Boolean(options.large));
        root.classList.remove('hidden');
    }

    function closeModal() {
        document.getElementById('modal-root').classList.add('hidden');
        document.getElementById('modal-body').innerHTML = '';
    }

    /**
     * Returns resolved lectures for a specific date string ('YYYY-MM-DD'),
     * applying holiday checks, teacher cancellations, reschedules, and attendance.
     */
    function getLecturesForDate(state, dateStr) {
        const dObj = new Date(dateStr + 'T00:00:00');
        const dow = dObj.getDay();
        const holidays = state.holidays || [];
        const activeHoliday = holidays.find(h => dateStr >= h.startDate && dateStr <= h.endDate) || null;
        const overrides = state.lectureOverrides || [];
        const attendance = state.attendanceLogs || [];
        const now = new Date();
        const todayStr = toDateStr(now);
        const nowMin = now.getHours() * 60 + now.getMinutes();

        const items = [];
        for (const lec of (state.lectures || [])) {
            const ovForOrig = overrides.find(o => o.lectureId === lec.id && o.originalDate === dateStr);
            const movedHere = overrides.find(o => o.lectureId === lec.id && o.action === 'rescheduled' && o.newDate === dateStr && o.originalDate !== dateStr);

            if (Number(lec.dayOfWeek) === dow) {
                if (ovForOrig && ovForOrig.action === 'rescheduled' && ovForOrig.newDate !== dateStr) {
                    // Moved to another day — show notice card as rescheduled away
                    items.push({
                        ...lec,
                        date: dateStr,
                        effectiveStart: lec.startTime,
                        effectiveEnd: lec.endTime,
                        effectiveRoom: lec.classroom,
                        override: ovForOrig,
                        status: 'rescheduled-away',
                        attendance: null
                    });
                } else {
                    const effStart = ovForOrig && ovForOrig.action === 'rescheduled' ? ovForOrig.newStartTime : lec.startTime;
                    const effEnd = ovForOrig && ovForOrig.action === 'rescheduled' ? ovForOrig.newEndTime : lec.endTime;
                    const effRoom = ovForOrig && ovForOrig.action === 'rescheduled' && ovForOrig.newClassroom ? ovForOrig.newClassroom : lec.classroom;
                    const att = attendance.find(a => a.lectureId === lec.id && a.date === dateStr) || null;

                    let status = 'upcoming';
                    if (activeHoliday) {
                        status = 'holiday';
                    } else if (ovForOrig && ovForOrig.action === 'cancelled') {
                        status = 'cancelled';
                    } else if (att) {
                        status = att.status;
                    } else if (dateStr < todayStr) {
                        status = 'missed';
                    } else if (dateStr === todayStr) {
                        const sMin = toMinutes(effStart);
                        const eMin = toMinutes(effEnd);
                        if (nowMin >= sMin && nowMin < eMin) status = 'ongoing';
                        else if (nowMin >= eMin) status = state.settings?.autoMarkMissed !== false ? 'missed' : 'ended';
                    }

                    items.push({
                        ...lec,
                        date: dateStr,
                        effectiveStart: effStart,
                        effectiveEnd: effEnd,
                        effectiveRoom: effRoom,
                        override: ovForOrig || null,
                        status,
                        attendance: att ? att.status : null
                    });
                }
            } else if (movedHere) {
                const att = attendance.find(a => a.lectureId === lec.id && a.date === dateStr) || null;
                let status = 'upcoming';
                if (activeHoliday) status = 'holiday';
                else if (att) status = att.status;
                else if (dateStr < todayStr) status = 'missed';
                else if (dateStr === todayStr) {
                    const sMin = toMinutes(movedHere.newStartTime);
                    const eMin = toMinutes(movedHere.newEndTime);
                    if (nowMin >= sMin && nowMin < eMin) status = 'ongoing';
                    else if (nowMin >= eMin) status = 'missed';
                }
                items.push({
                    ...lec,
                    date: dateStr,
                    effectiveStart: movedHere.newStartTime,
                    effectiveEnd: movedHere.newEndTime,
                    effectiveRoom: movedHere.newClassroom || lec.classroom,
                    override: movedHere,
                    status,
                    attendance: att ? att.status : null
                });
            }
        }

        items.sort((a, b) => toMinutes(a.effectiveStart) - toMinutes(b.effectiveStart));
        return { holiday: activeHoliday, lectures: items };
    }

    /**
     * Color-swatch picker HTML used in add/edit lecture modals.
     */
    function renderColorPicker(selected = '#2563EB', inputId = 'lec-color') {
        const swatches = SUBJECT_COLORS.map(c =>
            `<button type="button" class="color-swatch ${c.toLowerCase() === selected.toLowerCase() ? 'selected' : ''}" data-color="${c}" style="background:${c}" aria-label="Color ${c}"></button>`
        ).join('');
        return `
            <div class="color-palette" data-target="${inputId}">
                ${swatches}
                <input type="color" id="${inputId}" value="${esc(selected)}" style="width:42px;height:30px;padding:1px;border-radius:8px;" />
            </div>
        `;
    }

    function bindColorPicker(container = document) {
        container.querySelectorAll('.color-palette').forEach(pal => {
            const targetId = pal.dataset.target;
            const input = document.getElementById(targetId);
            if (!input) return;
            pal.querySelectorAll('.color-swatch').forEach(btn => {
                btn.addEventListener('click', () => {
                    input.value = btn.dataset.color;
                    pal.querySelectorAll('.color-swatch').forEach(x => x.classList.remove('selected'));
                    btn.classList.add('selected');
                });
            });
            input.addEventListener('input', () => {
                pal.querySelectorAll('.color-swatch').forEach(x => x.classList.remove('selected'));
            });
        });
    }

    function downloadCsv(filename, rows) {
        const csv = rows.map(r => r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.click();
        URL.revokeObjectURL(url);
    }

    return {
        DAY_NAMES,
        DAY_SHORT,
        MONTH_NAMES,
        SUBJECT_COLORS,
        esc,
        toDateStr,
        toMinutes,
        formatTime12,
        formatDisplayDate,
        timeAgo,
        colorForSubject,
        getWeekStart,
        playAlarmSound,
        toast,
        openModal,
        closeModal,
        getLecturesForDate,
        renderColorPicker,
        bindColorPicker,
        downloadCsv
    };
})();

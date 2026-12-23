/**
 * ocr.js
 * ----------------------------------------------------------------------------
 * Timetable Image & PDF Upload with OCR extraction.
 * - Uses Tesseract.js (loaded on demand) for PNG/JPG/WEBP images.
 * - Uses PDF.js (loaded on demand) to extract embedded PDF text OR render
 *   PDF pages to canvas and run Tesseract OCR on scanned PDFs.
 * - Includes a smart heuristic parser + editable Review Table before saving.
 * - Also includes a Paste-Text / CSV fallback that works 100% offline!
 * ----------------------------------------------------------------------------
 */

window.AppOCR = (function () {
    const { esc, DAY_SHORT, colorForSubject, openModal, closeModal, toast } = window.AppUtils;

    let extractedRows = [];

    function loadScript(src) {
        return new Promise((resolve, reject) => {
            if (document.querySelector(`script[src="${src}"]`)) return resolve();
            const s = document.createElement('script');
            s.src = src;
            s.onload = () => resolve();
            s.onerror = () => reject(new Error(`Could not load OCR library (${src}). Check internet or use Paste Text mode.`));
            document.head.appendChild(s);
        });
    }

    function normalizeTime(token) {
        if (!token) return '';
        let t = String(token).trim().toUpperCase().replace(/\./g, ':');
        const ampmMatch = t.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
        if (ampmMatch) {
            let h = parseInt(ampmMatch[1], 10);
            const m = parseInt(ampmMatch[2], 10);
            const mer = ampmMatch[3].toUpperCase();
            if (mer === 'PM' && h < 12) h += 12;
            if (mer === 'AM' && h === 12) h = 0;
            return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
        }
        const m24 = t.match(/(\d{1,2}):(\d{2})/);
        if (m24) {
            const h = parseInt(m24[1], 10);
            const m = parseInt(m24[2], 10);
            if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
                return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
            }
        }
        return '';
    }

    function detectDay(text) {
        const lower = String(text || '').toLowerCase();
        const map = [
            { dow: 1, keys: ['monday', 'mon'] },
            { dow: 2, keys: ['tuesday', 'tues', 'tue'] },
            { dow: 3, keys: ['wednesday', 'wed'] },
            { dow: 4, keys: ['thursday', 'thurs', 'thu'] },
            { dow: 5, keys: ['friday', 'fri'] },
            { dow: 6, keys: ['saturday', 'sat'] },
            { dow: 0, keys: ['sunday', 'sun'] }
        ];
        for (const item of map) {
            for (const k of item.keys) {
                if (new RegExp(`\\b${k}\\b`, 'i').test(lower)) return item.dow;
            }
        }
        return null;
    }

    /**
     * Parses raw OCR or pasted timetable text into structured lecture objects.
     */
    function parseTimetableText(rawText) {
        const lines = String(rawText || '')
            .split(/\r?\n/)
            .map(l => l.trim())
            .filter(Boolean);

        const rows = [];
        let currentDay = 1; // Default Monday

        for (const line of lines) {
            // Check CSV / pipe-delimited format first: Day, Start, End, Subject, Teacher, Room
            if (line.includes(',') || line.includes('|') || line.includes('\t')) {
                const delim = line.includes('|') ? '|' : (line.includes('\t') ? '\t' : ',');
                const parts = line.split(delim).map(p => p.trim());
                if (parts.length >= 4) {
                    const d = detectDay(parts[0]);
                    const sTime = normalizeTime(parts[1]);
                    const eTime = normalizeTime(parts[2]);
                    if (d !== null && sTime && eTime && parts[3]) {
                        rows.push({
                            selected: true,
                            dayOfWeek: d,
                            startTime: sTime,
                            endTime: eTime,
                            subject: parts[3],
                            teacherName: parts[4] || '',
                            classroom: parts[5] || '',
                            color: colorForSubject(parts[3])
                        });
                        currentDay = d;
                        continue;
                    }
                }
            }

            // Freeform OCR line parsing
            const maybeDay = detectDay(line);
            if (maybeDay !== null) currentDay = maybeDay;

            // Find time range like "09:00 - 10:00" or "9:30 AM to 10:30 AM"
            const rangeMatch = line.match(/(\d{1,2}[:.]\d{2}\s*(?:AM|PM)?)\s*(?:-|–|—|to)\s*(\d{1,2}[:.]\d{2}\s*(?:AM|PM)?)/i);
            if (!rangeMatch) continue;

            const startTime = normalizeTime(rangeMatch[1]);
            const endTime = normalizeTime(rangeMatch[2]);
            if (!startTime || !endTime) continue;

            // Remove matched day and time range to isolate subject, teacher, and classroom
            let rest = line.replace(rangeMatch[0], ' ');
            rest = rest.replace(/\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tues|tue|wed|thurs|thu|fri|sat|sun)\b/gi, ' ');
            rest = rest.replace(/^[|\-,:;\s]+|[|\-,:;\s]+$/g, '').replace(/\s+/g, ' ').trim();

            let classroom = '';
            const roomMatch = rest.match(/\b((?:room|rm|hall|lab|cr|lh|block|r)\s*[-#:]?\s*[A-Z0-9-]{1,8})\b/i);
            if (roomMatch) {
                classroom = roomMatch[1].trim();
                rest = rest.replace(roomMatch[0], ' ').trim();
            }

            let teacherName = '';
            const profMatch = rest.match(/\b((?:prof\.?|dr\.?|mr\.?|ms\.?|mrs\.?)\s+[A-Za-z. ]{2,28})/i);
            if (profMatch) {
                teacherName = profMatch[1].trim();
                rest = rest.replace(profMatch[0], ' ').trim();
            }

            const subject = rest.replace(/^[|\-,:;\s()]+|[|\-,:;\s()]+$/g, '').trim() || 'Extracted Subject';
            rows.push({
                selected: true,
                dayOfWeek: currentDay,
                startTime,
                endTime,
                subject,
                teacherName,
                classroom,
                color: colorForSubject(subject)
            });
        }

        return rows;
    }

    async function extractFromImage(file, onProgress) {
        onProgress('Loading OCR engine (Tesseract.js)...', 10);
        await loadScript('https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js');
        onProgress('Scanning image text...', 30);
        const result = await window.Tesseract.recognize(file, 'eng', {
            logger: m => {
                if (m.status === 'recognizing text') {
                    onProgress(`Recognizing text (${Math.round(m.progress * 100)}%)...`, 30 + Math.round(m.progress * 65));
                }
            }
        });
        return result?.data?.text || '';
    }

    async function extractFromPdf(file, onProgress) {
        onProgress('Loading PDF reader (PDF.js)...', 10);
        await loadScript('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js');
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

        const buf = await file.arrayBuffer();
        const pdf = await window.pdfjsLib.getDocument({ data: buf }).promise;
        let combinedText = '';
        const pages = Math.min(pdf.numPages, 3);

        for (let i = 1; i <= pages; i++) {
            onProgress(`Reading PDF page ${i}/${pages}...`, 20 + Math.round((i / pages) * 35));
            const page = await pdf.getPage(i);
            const txt = await page.getTextContent();
            const pageText = txt.items.map(it => it.str + (it.hasEOL ? '\n' : ' ')).join('');
            combinedText += pageText + '\n';
        }

        // If PDF appears scanned (little embedded text), render page 1 to canvas and OCR it
        if (combinedText.trim().length < 25) {
            onProgress('Scanned PDF detected. Running OCR on page 1...', 58);
            const page = await pdf.getPage(1);
            const viewport = page.getViewport({ scale: 2 });
            const canvas = document.createElement('canvas');
            canvas.width = viewport.width;
            canvas.height = viewport.height;
            await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
            const blob = await new Promise(r => canvas.toBlob(r, 'image/png'));
            combinedText = await extractFromImage(blob, onProgress);
        }

        return combinedText;
    }

    function renderReviewRows() {
        const tbody = document.getElementById('ocr-review-tbody');
        const countEl = document.getElementById('ocr-row-count');
        if (!tbody) return;
        countEl.textContent = `${extractedRows.filter(r => r.selected).length} selected`;

        if (!extractedRows.length) {
            tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;padding:22px;" class="muted">No lecture rows yet. Upload an image/PDF, paste timetable text, or click "+ Add Row".</td></tr>`;
            return;
        }

        tbody.innerHTML = extractedRows.map((row, idx) => `
            <tr data-idx="${idx}">
                <td><input type="checkbox" class="ocr-sel" ${row.selected ? 'checked' : ''} /></td>
                <td>
                    <select class="ocr-day">
                        ${[1, 2, 3, 4, 5, 6, 0].map(d => `<option value="${d}" ${Number(row.dayOfWeek) === d ? 'selected' : ''}>${DAY_SHORT[d]}</option>`).join('')}
                    </select>
                </td>
                <td><input type="text" class="ocr-subj" value="${esc(row.subject)}" placeholder="Subject" /></td>
                <td><input type="text" class="ocr-teacher" value="${esc(row.teacherName)}" placeholder="Teacher" /></td>
                <td><input type="text" class="ocr-room" value="${esc(row.classroom)}" placeholder="Room/Lab" style="width:92px;" /></td>
                <td>
                    <div class="flex-row gap-6">
                        <input type="time" class="ocr-start" value="${esc(row.startTime)}" style="width:108px;" />
                        <input type="time" class="ocr-end" value="${esc(row.endTime)}" style="width:108px;" />
                    </div>
                </td>
                <td>
                    <div class="flex-row gap-6">
                        <input type="color" class="ocr-color" value="${esc(row.color)}" style="width:32px;height:30px;padding:1px;" />
                        <button type="button" class="btn btn-danger btn-xs ocr-del" title="Remove row">✕</button>
                    </div>
                </td>
            </tr>
        `).join('');

        tbody.querySelectorAll('tr').forEach(tr => {
            const idx = Number(tr.dataset.idx);
            const r = extractedRows[idx];
            if (!r) return;
            tr.querySelector('.ocr-sel').addEventListener('change', e => {
                r.selected = e.target.checked;
                countEl.textContent = `${extractedRows.filter(x => x.selected).length} selected`;
            });
            tr.querySelector('.ocr-day').addEventListener('change', e => r.dayOfWeek = Number(e.target.value));
            tr.querySelector('.ocr-subj').addEventListener('input', e => r.subject = e.target.value);
            tr.querySelector('.ocr-teacher').addEventListener('input', e => r.teacherName = e.target.value);
            tr.querySelector('.ocr-room').addEventListener('input', e => r.classroom = e.target.value);
            tr.querySelector('.ocr-start').addEventListener('change', e => r.startTime = e.target.value);
            tr.querySelector('.ocr-end').addEventListener('change', e => r.endTime = e.target.value);
            tr.querySelector('.ocr-color').addEventListener('input', e => r.color = e.target.value);
            tr.querySelector('.ocr-del').addEventListener('click', () => {
                extractedRows.splice(idx, 1);
                renderReviewRows();
            });
        });
    }

    function openUploadModal(options = {}) {
        const isTeacher = window.AppState?.user?.role === 'teacher';
        const defaultSection = options.targetSection || window.AppState?.user?.sectionCode || 'ALL';
        extractedRows = [];

        openModal('Upload Timetable (Image / PDF OCR)', `
            <div class="seg-tabs mb-16">
                <button type="button" class="seg-tab active" id="ocr-tab-file">Image / PDF Upload</button>
                <button type="button" class="seg-tab" id="ocr-tab-paste">Paste Text / CSV</button>
            </div>

            <div id="ocr-panel-file">
                <div class="dropzone" id="ocr-dropzone">
                    <div class="empty-icon" style="margin-bottom:8px;">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="17 8 12 3 7 8"></polyline><line x1="12" y1="3" x2="12" y2="15"></line></svg>
                    </div>
                    <strong>Drop your timetable image (PNG/JPG/WEBP) or PDF here</strong>
                    <div class="muted small mt-8">Or click to browse files from your device</div>
                    <input type="file" id="ocr-file-input" accept="image/*,.pdf" class="hidden" />
                </div>
                <div id="ocr-preview-wrap" class="mt-12 hidden">
                    <img id="ocr-img-preview" alt="Uploaded timetable preview" style="max-height:170px;border-radius:10px;border:1px solid var(--border-color);" />
                </div>
            </div>

            <div id="ocr-panel-paste" class="hidden">
                <label class="small" style="font-weight:700;">Paste timetable lines or CSV (works offline):</label>
                <textarea id="ocr-raw-text" class="mt-8" style="min-height:120px;" placeholder="Monday, 09:00, 10:00, Data Structures, Prof. Mehta, Room 302
Monday 10:15-11:15 Digital Electronics Dr. Rao Lab 2
Tuesday | 09:00 | 10:00 | Engineering Math III | Prof. Iyer | Hall A"></textarea>
                <button type="button" class="btn btn-secondary btn-sm mt-8" id="btn-parse-raw">Parse Text into Table</button>
            </div>

            <div id="ocr-progress-box" class="hidden mt-12">
                <div class="flex-between small mb-12" style="margin-bottom:6px;">
                    <span id="ocr-progress-label">Preparing...</span>
                    <span id="ocr-progress-pct">0%</span>
                </div>
                <div class="progress-track"><div class="progress-fill" id="ocr-progress-fill" style="width:0%;"></div></div>
            </div>

            <div class="flex-between mt-20 mb-12" style="flex-wrap:wrap;gap:8px;">
                <div>
                    <strong>Review &amp; Edit Extracted Lectures</strong>
                    <span class="badge badge-blue" id="ocr-row-count" style="margin-left:8px;">0 selected</span>
                </div>
                <button type="button" class="btn btn-outline btn-xs" id="btn-ocr-add-row">+ Add Row</button>
            </div>

            <div class="ocr-table-wrap">
                <table class="data-table">
                    <thead>
                        <tr>
                            <th style="width:34px;"></th>
                            <th>Day</th>
                            <th>Subject</th>
                            <th>Teacher</th>
                            <th>Room</th>
                            <th>Start / End</th>
                            <th>Color</th>
                        </tr>
                    </thead>
                    <tbody id="ocr-review-tbody"></tbody>
                </table>
            </div>

            <div class="flex-between mt-16 flex-wrap gap-12">
                <div class="flex-row gap-12 flex-wrap">
                    <label class="flex-row gap-6 small" style="cursor:pointer;">
                        <input type="checkbox" id="ocr-replace-existing" />
                        <span>Replace my existing lectures</span>
                    </label>
                    ${isTeacher ? `
                        <label class="flex-row gap-6 small">
                            <span>Target Class:</span>
                            <input type="text" id="ocr-target-section" value="${esc(defaultSection)}" style="width:110px;padding:5px 8px;" />
                        </label>
                    ` : ''}
                </div>
                <div class="flex-row gap-8">
                    <button type="button" class="btn btn-outline" id="btn-ocr-cancel">Cancel</button>
                    <button type="button" class="btn btn-primary" id="btn-ocr-save">Save to Timetable</button>
                </div>
            </div>
        `, { large: true });

        renderReviewRows();

        const tabFile = document.getElementById('ocr-tab-file');
        const tabPaste = document.getElementById('ocr-tab-paste');
        const panelFile = document.getElementById('ocr-panel-file');
        const panelPaste = document.getElementById('ocr-panel-paste');

        tabFile.addEventListener('click', () => {
            tabFile.classList.add('active'); tabPaste.classList.remove('active');
            panelFile.classList.remove('hidden'); panelPaste.classList.add('hidden');
        });
        tabPaste.addEventListener('click', () => {
            tabPaste.classList.add('active'); tabFile.classList.remove('active');
            panelPaste.classList.remove('hidden'); panelFile.classList.add('hidden');
        });

        const dropzone = document.getElementById('ocr-dropzone');
        const fileInput = document.getElementById('ocr-file-input');
        const progBox = document.getElementById('ocr-progress-box');
        const progLabel = document.getElementById('ocr-progress-label');
        const progPct = document.getElementById('ocr-progress-pct');
        const progFill = document.getElementById('ocr-progress-fill');

        function setProgress(msg, pct) {
            progBox.classList.remove('hidden');
            progLabel.textContent = msg;
            progPct.textContent = `${pct}%`;
            progFill.style.width = `${pct}%`;
        }

        async function processFile(file) {
            if (!file) return;
            const previewWrap = document.getElementById('ocr-preview-wrap');
            const imgPreview = document.getElementById('ocr-img-preview');
            if (file.type.startsWith('image/')) {
                imgPreview.src = URL.createObjectURL(file);
                previewWrap.classList.remove('hidden');
            } else {
                previewWrap.classList.add('hidden');
            }

            try {
                const rawText = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')
                    ? await extractFromPdf(file, setProgress)
                    : await extractFromImage(file, setProgress);

                setProgress('Parsing schedule details...', 96);
                const parsed = parseTimetableText(rawText);
                document.getElementById('ocr-raw-text').value = rawText;

                if (parsed.length) {
                    extractedRows = parsed;
                    renderReviewRows();
                    toast(`Extracted ${parsed.length} lecture(s)! Please review before saving.`, 'success');
                } else {
                    tabPaste.click();
                    toast('Text extracted, but format was unclear. Adjust lines and click "Parse Text".', 'info', 4800);
                }
                setProgress('Done', 100);
            } catch (err) {
                progBox.classList.add('hidden');
                toast(err.message || 'OCR failed. Try Paste Text mode.', 'error', 4800);
                tabPaste.click();
            }
        }

        dropzone.addEventListener('click', () => fileInput.click());
        fileInput.addEventListener('change', e => processFile(e.target.files[0]));
        dropzone.addEventListener('dragover', e => { e.preventDefault(); dropzone.classList.add('dragover'); });
        dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
        dropzone.addEventListener('drop', e => {
            e.preventDefault();
            dropzone.classList.remove('dragover');
            processFile(e.dataTransfer.files[0]);
        });

        document.getElementById('btn-parse-raw').addEventListener('click', () => {
            const raw = document.getElementById('ocr-raw-text').value;
            const parsed = parseTimetableText(raw);
            if (!parsed.length) {
                return toast('No lectures detected. Include day + time range like "Monday 09:00-10:00 Subject".', 'error');
            }
            extractedRows = parsed;
            renderReviewRows();
            toast(`Parsed ${parsed.length} lecture row(s).`, 'success');
        });

        document.getElementById('btn-ocr-add-row').addEventListener('click', () => {
            extractedRows.push({
                selected: true,
                dayOfWeek: 1,
                startTime: '09:00',
                endTime: '10:00',
                subject: '',
                teacherName: '',
                classroom: '',
                color: colorForSubject('New' + extractedRows.length)
            });
            renderReviewRows();
        });

        document.getElementById('btn-ocr-cancel').addEventListener('click', closeModal);

        document.getElementById('btn-ocr-save').addEventListener('click', async () => {
            const selected = extractedRows.filter(r => r.selected && r.subject.trim());
            if (!selected.length) return toast('Please select at least one valid lecture row.', 'error');

            const btn = document.getElementById('btn-ocr-save');
            btn.disabled = true;
            btn.textContent = 'Saving...';
            try {
                const payload = {
                    lectures: selected,
                    replaceExisting: document.getElementById('ocr-replace-existing').checked
                };
                if (isTeacher) {
                    payload.targetSection = document.getElementById('ocr-target-section').value.trim().toUpperCase() || 'ALL';
                }
                const res = await window.Api.bulkCreateLectures(payload);
                toast(`Saved ${res.count} lecture(s) to your timetable!`, 'success');
                closeModal();
                await window.App.refreshData();
            } catch (err) {
                toast(err.message || 'Could not save extracted timetable.', 'error');
                btn.disabled = false;
                btn.textContent = 'Save to Timetable';
            }
        });
    }

    return { openUploadModal, parseTimetableText };
})();

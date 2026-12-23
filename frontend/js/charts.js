/**
 * charts.js
 * ----------------------------------------------------------------------------
 * Crisp, zero-dependency SVG charts (Bar Chart, Donut Ring, Subject Bars)
 * tuned to the CampusFlow blue/purple/white theme. Works 100% offline!
 * ----------------------------------------------------------------------------
 */

window.AppCharts = (function () {
    const { esc } = window.AppUtils;

    /**
     * Renders a responsive vertical bar chart of daily productivity percentages.
     */
    function renderBarChart(items, options = {}) {
        if (!items || !items.length) {
            return `<div class="muted small" style="padding:24px;text-align:center;">No data yet for this period.</div>`;
        }
        const height = options.height || 180;
        const maxVal = 100;
        const gradId = 'barGrad_' + Math.random().toString(36).slice(2, 7);
        const barCount = items.length;
        const width = Math.max(320, barCount * (barCount > 14 ? 22 : 52));
        const padLeft = 32;
        const padBottom = 28;
        const padTop = 14;
        const plotW = width - padLeft - 10;
        const plotH = height - padTop - padBottom;
        const slotW = plotW / barCount;
        const barW = Math.max(8, Math.min(34, slotW * 0.56));

        const gridLines = [0, 25, 50, 75, 100].map(v => {
            const y = padTop + plotH - (v / maxVal) * plotH;
            return `
                <line x1="${padLeft}" y1="${y}" x2="${width - 8}" y2="${y}" stroke="#e2e8f5" stroke-dasharray="${v === 0 ? '' : '3 3'}" />
                <text x="${padLeft - 6}" y="${y + 4}" text-anchor="end" font-size="10" fill="#94a3b8">${v}</text>
            `;
        }).join('');

        const bars = items.map((item, idx) => {
            const val = Math.max(0, Math.min(100, Number(item.value) || 0));
            const h = (val / maxVal) * plotH;
            const x = padLeft + idx * slotW + (slotW - barW) / 2;
            const y = padTop + plotH - h;
            const fill = item.isHoliday ? '#cbd5e1' : `url(#${gradId})`;
            const showLabel = barCount <= 10 || idx % 3 === 0 || idx === barCount - 1;
            return `
                <g>
                    <title>${esc(item.tooltip || `${item.label}: ${val}%`)}</title>
                    <rect x="${x}" y="${padTop}" width="${barW}" height="${plotH}" rx="6" fill="#f1f5f9"></rect>
                    <rect x="${x}" y="${y}" width="${barW}" height="${Math.max(val > 0 ? 4 : 0, h)}" rx="6" fill="${fill}"></rect>
                    ${showLabel ? `<text x="${x + barW / 2}" y="${height - 8}" text-anchor="middle" font-size="10" font-weight="600" fill="#64748b">${esc(item.label)}</text>` : ''}
                </g>
            `;
        }).join('');

        return `
            <div style="overflow-x:auto;">
                <svg viewBox="0 0 ${width} ${height}" width="100%" style="min-width:${Math.min(width, 320)}px;max-height:${height + 16}px;display:block;">
                    <defs>
                        <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stop-color="#7c3aed" />
                            <stop offset="100%" stop-color="#2563eb" />
                        </linearGradient>
                    </defs>
                    ${gridLines}
                    ${bars}
                </svg>
            </div>
        `;
    }

    /**
     * Renders a crisp donut progress ring with centered percentage.
     */
    function renderDonut(percent, label = 'Productivity', size = 132, colorA = '#2563EB', colorB = '#7C3AED') {
        const pct = Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));
        const stroke = 12;
        const r = (size - stroke) / 2;
        const circ = 2 * Math.PI * r;
        const offset = circ - (pct / 100) * circ;
        const gradId = 'donut_' + Math.random().toString(36).slice(2, 7);

        return `
            <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" style="display:block;flex-shrink:0;">
                <defs>
                    <linearGradient id="${gradId}" x1="0" y1="0" x2="1" y2="1">
                        <stop offset="0%" stop-color="${colorA}" />
                        <stop offset="100%" stop-color="${colorB}" />
                    </linearGradient>
                </defs>
                <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="#e8eef9" stroke-width="${stroke}"></circle>
                <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="url(#${gradId})" stroke-width="${stroke}"
                    stroke-linecap="round" stroke-dasharray="${circ}" stroke-dashoffset="${offset}"
                    transform="rotate(-90 ${size / 2} ${size / 2})" style="transition:stroke-dashoffset 0.55s ease;"></circle>
                <text x="${size / 2}" y="${size / 2 - 2}" text-anchor="middle" font-size="${size * 0.21}" font-weight="800" fill="#0f172a">${pct}%</text>
                <text x="${size / 2}" y="${size / 2 + 16}" text-anchor="middle" font-size="11" font-weight="600" fill="#64748b">${esc(label)}</text>
            </svg>
        `;
    }

    /**
     * Renders horizontal subject-wise attendance bars.
     */
    function renderSubjectBars(subjects) {
        if (!subjects || !subjects.length) {
            return `<div class="muted small" style="padding:18px;text-align:center;">Add lectures to see subject-wise breakdown.</div>`;
        }
        return subjects.map(s => {
            const tracked = (s.completed || 0) + (s.missed || 0);
            const pct = tracked > 0 ? Math.round((s.completed / tracked) * 100) : 0;
            return `
                <div style="margin-bottom:13px;">
                    <div class="flex-between small" style="margin-bottom:5px;">
                        <strong style="display:flex;align-items:center;gap:7px;">
                            <span style="width:10px;height:10px;border-radius:3px;background:${esc(s.color || '#2563EB')};display:inline-block;"></span>
                            ${esc(s.subject)}
                        </strong>
                        <span class="muted">${s.completed}/${tracked || s.total} (${pct}%)</span>
                    </div>
                    <div class="progress-track">
                        <div class="progress-fill" style="width:${pct}%;background:${esc(s.color || '#2563EB')};"></div>
                    </div>
                </div>
            `;
        }).join('');
    }

    return { renderBarChart, renderDonut, renderSubjectBars };
})();

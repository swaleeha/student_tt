/**
 * reports.js
 * ----------------------------------------------------------------------------
 * Weekly & Monthly Productivity Reports:
 *   - Real backend-aggregated stats (attendance %, task rate, productivity)
 *   - Bar chart, donut ring, subject-wise breakdown
 *   - Completed lectures & pending assignments list
 *   - One-click CSV report export
 * ----------------------------------------------------------------------------
 */

window.AppReports = (function () {
    const { esc, toDateStr, formatDisplayDate, downloadCsv } = window.AppUtils;

    let reportType = 'weekly'; // 'weekly' | 'monthly'
    let refDate = toDateStr(new Date());
    let lastReport = null;

    async function render() {
        const container = document.getElementById('view-reports');
        container.innerHTML = `<div class="card"><div class="muted small" style="padding:28px;text-align:center;">Generating ${reportType} productivity report...</div></div>`;

        try {
            const res = await window.Api.getReport(reportType, refDate);
            const rep = res.report;
            lastReport = rep;
            const s = rep.summary;

            const pendingTasks = (window.AppState.tasks || [])
                .filter(t => t.status === 'pending')
                .sort((a, b) => a.dueDate.localeCompare(b.dueDate));

            container.innerHTML = `
                <div class="card mb-20">
                    <div class="flex-between flex-wrap gap-12">
                        <div class="seg-tabs">
                            <button type="button" class="seg-tab ${reportType === 'weekly' ? 'active' : ''}" id="rep-tab-weekly">Weekly Report</button>
                            <button type="button" class="seg-tab ${reportType === 'monthly' ? 'active' : ''}" id="rep-tab-monthly">Monthly Report</button>
                        </div>
                        <div class="flex-row gap-8 flex-wrap">
                            <input type="date" id="rep-ref-date" value="${esc(refDate)}" style="width:auto;padding:7px 10px;font-size:0.83rem;" />
                            <button type="button" class="btn btn-secondary btn-sm" id="rep-export-csv">Export CSV</button>
                            <button type="button" class="btn btn-outline btn-sm" onclick="window.print()">Print Report</button>
                        </div>
                    </div>
                    <div class="small muted mt-8">Period: <strong>${formatDisplayDate(rep.startDate)}</strong> to <strong>${formatDisplayDate(rep.endDate)}</strong></div>
                </div>

                <!-- Summary KPIs -->
                <div class="grid-4 mb-20">
                    <div class="stat-card">
                        <div>
                            <div class="stat-label">Overall Productivity</div>
                            <div class="stat-value">${s.overallProductivity}%</div>
                            <div class="stat-foot">Combined lecture + task score</div>
                        </div>
                        <div class="stat-icon icon-purple">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"></polyline><polyline points="17 6 23 6 23 12"></polyline></svg>
                        </div>
                    </div>
                    <div class="stat-card">
                        <div>
                            <div class="stat-label">Completed Lectures</div>
                            <div class="stat-value">${s.completed}</div>
                            <div class="stat-foot">${s.attendanceRate}% attendance rate</div>
                        </div>
                        <div class="stat-icon icon-emerald">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg>
                        </div>
                    </div>
                    <div class="stat-card">
                        <div>
                            <div class="stat-label">Missed / Cancelled</div>
                            <div class="stat-value">${s.missed}</div>
                            <div class="stat-foot">${s.cancelled} cancelled • ${s.holidayDays} holiday day(s)</div>
                        </div>
                        <div class="stat-icon icon-rose">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg>
                        </div>
                    </div>
                    <div class="stat-card">
                        <div>
                            <div class="stat-label">Tasks Completed</div>
                            <div class="stat-value">${s.tasksCompleted}/${s.tasksTotal}</div>
                            <div class="stat-foot">${s.taskRate}% done • ${s.tasksOverdue} overdue</div>
                        </div>
                        <div class="stat-icon icon-blue">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 11l3 3L22 4"></path><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"></path></svg>
                        </div>
                    </div>
                </div>

                <!-- Charts Grid -->
                <div class="grid-main-side mb-20">
                    <div class="card">
                        <div class="card-header">
                            <div class="card-title">${reportType === 'weekly' ? 'Daily' : 'Monthly'} Productivity Trend (%)</div>
                            <span class="badge badge-blue">${rep.daily.length} days</span>
                        </div>
                        ${window.AppCharts.renderBarChart(
                            rep.daily.map(d => ({
                                label: reportType === 'weekly' ? d.dayName : d.date.slice(-2),
                                value: d.productivity,
                                isHoliday: d.isHoliday,
                                tooltip: `${d.date}: ${d.productivity}% (${d.completed}/${d.scheduled} lectures, ${d.tasksCompleted} tasks done)`
                            })),
                            { height: 220 }
                        )}
                    </div>
                    <div class="card">
                        <div class="card-header">
                            <div class="card-title">Score Breakdown</div>
                        </div>
                        <div class="donut-wrap">
                            ${window.AppCharts.renderDonut(s.attendanceRate, 'Attendance', 120, '#2563EB', '#059669')}
                            ${window.AppCharts.renderDonut(s.taskRate, 'Tasks', 120, '#7C3AED', '#2563EB')}
                        </div>
                    </div>
                </div>

                <div class="grid-2">
                    <div class="card">
                        <div class="card-header">
                            <div class="card-title">Subject-Wise Attendance</div>
                        </div>
                        ${window.AppCharts.renderSubjectBars(rep.bySubject)}
                    </div>
                    <div class="card">
                        <div class="card-header">
                            <div class="card-title">Pending Assignments &amp; Deadlines</div>
                            <span class="badge badge-purple">${pendingTasks.length}</span>
                        </div>
                        ${pendingTasks.length ? pendingTasks.slice(0, 8).map(t => `
                            <div class="notif-item" style="margin-bottom:8px;cursor:default;">
                                <div class="flex-between">
                                    <strong>${esc(t.title)}</strong>
                                    <span class="badge ${t.dueDate < toDateStr() ? 'badge-rose' : 'badge-blue'}">${formatDisplayDate(t.dueDate)}</span>
                                </div>
                                <div class="small muted">${esc(t.category)} • ${esc(t.subject || 'General')} • Priority: ${esc(t.priority)}</div>
                            </div>
                        `).join('') : `<div class="muted small">All caught up! No pending assignments.</div>`}
                    </div>
                </div>
            `;

            document.getElementById('rep-tab-weekly').addEventListener('click', () => { reportType = 'weekly'; render(); });
            document.getElementById('rep-tab-monthly').addEventListener('click', () => { reportType = 'monthly'; render(); });
            document.getElementById('rep-ref-date').addEventListener('change', (e) => { refDate = e.target.value; render(); });
            document.getElementById('rep-export-csv').addEventListener('click', () => {
                if (!lastReport) return;
                const rows = [
                    ['Date', 'Day', 'Holiday', 'Scheduled Lectures', 'Completed', 'Missed', 'Tasks Completed', 'Tasks Pending', 'Productivity %'],
                    ...lastReport.daily.map(d => [d.date, d.dayName, d.isHoliday ? 'Yes' : 'No', d.scheduled, d.completed, d.missed, d.tasksCompleted, d.tasksPending, d.productivity])
                ];
                downloadCsv(`campusflow-${reportType}-report-${lastReport.startDate}.csv`, rows);
            });
        } catch (err) {
            container.innerHTML = `<div class="alert-banner alert-danger">Could not load report: ${esc(err.message)}</div>`;
        }
    }

    return { render };
})();

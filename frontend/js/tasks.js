/**
 * tasks.js
 * ----------------------------------------------------------------------------
 * Task & Assignment Tracker:
 *   - Assignments, homework, projects, and exam dates
 *   - Deadlines, priority levels (low/medium/high), subjects & descriptions
 *   - Completed, Pending, and Overdue filters
 *   - Task completion percentage progress bar
 * ----------------------------------------------------------------------------
 */

window.AppTasks = (function () {
    const { esc, toDateStr, formatDisplayDate, formatTime12, openModal, closeModal, toast } = window.AppUtils;

    let filter = 'all'; // 'all' | 'pending' | 'completed' | 'overdue'
    let categoryFilter = 'all';

    function openTaskModal(task = null) {
        const isEdit = Boolean(task);
        const defaultDate = task?.dueDate || toDateStr(new Date(Date.now() + 86400000));
        const subjects = [...new Set((window.AppState.lectures || []).map(l => l.subject).filter(Boolean))];

        openModal(isEdit ? 'Edit Task / Deadline' : 'Add Assignment, Project or Exam', `
            <form id="task-form" class="auth-form">
                <div class="form-group">
                    <label for="tsk-title">Title *</label>
                    <input type="text" id="tsk-title" value="${esc(task?.title || '')}" placeholder="e.g., DBMS Lab Report #4 or Mid-Sem Exam" required />
                </div>
                <div class="form-row">
                    <div class="form-group">
                        <label for="tsk-category">Category</label>
                        <select id="tsk-category">
                            <option value="assignment" ${task?.category === 'assignment' ? 'selected' : ''}>Assignment</option>
                            <option value="homework" ${task?.category === 'homework' ? 'selected' : ''}>Homework</option>
                            <option value="project" ${task?.category === 'project' ? 'selected' : ''}>Project</option>
                            <option value="exam" ${task?.category === 'exam' ? 'selected' : ''}>Exam Date</option>
                        </select>
                    </div>
                    <div class="form-group">
                        <label for="tsk-priority">Priority</label>
                        <select id="tsk-priority">
                            <option value="low" ${task?.priority === 'low' ? 'selected' : ''}>Low</option>
                            <option value="medium" ${!task || task?.priority === 'medium' ? 'selected' : ''}>Medium</option>
                            <option value="high" ${task?.priority === 'high' ? 'selected' : ''}>High</option>
                        </select>
                    </div>
                </div>
                <div class="form-group">
                    <label for="tsk-subject">Subject</label>
                    <input type="text" id="tsk-subject" list="subject-suggestions" value="${esc(task?.subject || '')}" placeholder="e.g., Operating Systems" />
                    <datalist id="subject-suggestions">
                        ${subjects.map(s => `<option value="${esc(s)}"></option>`).join('')}
                    </datalist>
                </div>
                <div class="form-row">
                    <div class="form-group">
                        <label for="tsk-date">Due Date *</label>
                        <input type="date" id="tsk-date" value="${esc(defaultDate)}" required />
                    </div>
                    <div class="form-group">
                        <label for="tsk-time">Due Time</label>
                        <input type="time" id="tsk-time" value="${esc(task?.dueTime || '23:59')}" />
                    </div>
                </div>
                <div class="form-group">
                    <label for="tsk-desc">Description / Checklist Notes</label>
                    <textarea id="tsk-desc" placeholder="Submission link, syllabus chapters, instructions...">${esc(task?.description || '')}</textarea>
                </div>
                <div class="flex-between mt-8">
                    ${isEdit ? `<button type="button" class="btn btn-danger btn-sm" id="btn-del-task">Delete</button>` : `<span></span>`}
                    <div class="flex-row gap-8">
                        <button type="button" class="btn btn-outline" id="btn-cancel-task">Cancel</button>
                        <button type="submit" class="btn btn-primary" id="btn-save-task">${isEdit ? 'Save Changes' : 'Save Task'}</button>
                    </div>
                </div>
            </form>
        `);

        document.getElementById('btn-cancel-task').addEventListener('click', closeModal);
        document.getElementById('btn-del-task')?.addEventListener('click', async () => {
            if (!confirm(`Delete "${task.title}"?`)) return;
            try {
                await window.Api.deleteTask(task.id);
                toast('Task deleted.', 'success');
                closeModal();
                await window.App.refreshData();
            } catch (err) { toast(err.message, 'error'); }
        });

        document.getElementById('task-form').addEventListener('submit', async (e) => {
            e.preventDefault();
            const btn = document.getElementById('btn-save-task');
            btn.disabled = true;
            const payload = {
                title: document.getElementById('tsk-title').value.trim(),
                category: document.getElementById('tsk-category').value,
                priority: document.getElementById('tsk-priority').value,
                subject: document.getElementById('tsk-subject').value.trim(),
                dueDate: document.getElementById('tsk-date').value,
                dueTime: document.getElementById('tsk-time').value || '23:59',
                description: document.getElementById('tsk-desc').value.trim()
            };
            try {
                if (isEdit) {
                    await window.Api.updateTask(task.id, payload);
                    toast('Task updated!', 'success');
                } else {
                    await window.Api.createTask(payload);
                    toast('Task added!', 'success');
                }
                closeModal();
                await window.App.refreshData();
            } catch (err) {
                toast(err.message, 'error');
                btn.disabled = false;
            }
        });
    }

    function catBadge(cat) {
        const map = {
            assignment: ['badge-blue', 'Assignment'],
            homework: ['badge-purple', 'Homework'],
            project: ['badge-emerald', 'Project'],
            exam: ['badge-rose', 'Exam']
        };
        const [cls, label] = map[cat] || ['badge-slate', cat];
        return `<span class="badge ${cls}">${label}</span>`;
    }

    function priBadge(pri) {
        if (pri === 'high') return `<span class="badge badge-rose">High</span>`;
        if (pri === 'low') return `<span class="badge badge-slate">Low</span>`;
        return `<span class="badge badge-amber">Medium</span>`;
    }

    function render() {
        const container = document.getElementById('view-tasks');
        const tasks = window.AppState.tasks || [];
        const todayStr = toDateStr(new Date());

        const completed = tasks.filter(t => t.status === 'completed');
        const pending = tasks.filter(t => t.status === 'pending' && t.dueDate >= todayStr);
        const overdue = tasks.filter(t => t.status === 'pending' && t.dueDate < todayStr);
        const completionPct = tasks.length > 0 ? Math.round((completed.length / tasks.length) * 100) : 0;

        let visible = tasks.slice();
        if (filter === 'pending') visible = tasks.filter(t => t.status === 'pending' && t.dueDate >= todayStr);
        else if (filter === 'completed') visible = completed;
        else if (filter === 'overdue') visible = overdue;

        if (categoryFilter !== 'all') {
            visible = visible.filter(t => t.category === categoryFilter);
        }

        visible.sort((a, b) => {
            if (a.status !== b.status) return a.status === 'pending' ? -1 : 1;
            return a.dueDate.localeCompare(b.dueDate);
        });

        container.innerHTML = `
            <div class="grid-4 mb-20">
                <div class="stat-card">
                    <div>
                        <div class="stat-label">Total Tasks</div>
                        <div class="stat-value">${tasks.length}</div>
                        <div class="stat-foot">Assignments, projects &amp; exams</div>
                    </div>
                    <div class="stat-icon icon-blue">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 11l3 3L22 4"></path><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"></path></svg>
                    </div>
                </div>
                <div class="stat-card">
                    <div>
                        <div class="stat-label">Pending</div>
                        <div class="stat-value">${pending.length}</div>
                        <div class="stat-foot">Upcoming deadlines</div>
                    </div>
                    <div class="stat-icon icon-purple">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
                    </div>
                </div>
                <div class="stat-card">
                    <div>
                        <div class="stat-label">Overdue</div>
                        <div class="stat-value" style="color:${overdue.length ? 'var(--rose-600)' : 'inherit'};">${overdue.length}</div>
                        <div class="stat-foot">Need immediate attention</div>
                    </div>
                    <div class="stat-icon icon-rose">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>
                    </div>
                </div>
                <div class="stat-card">
                    <div>
                        <div class="stat-label">Completed</div>
                        <div class="stat-value">${completionPct}%</div>
                        <div class="stat-foot">${completed.length} of ${tasks.length} done</div>
                    </div>
                    <div class="stat-icon icon-emerald">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg>
                    </div>
                </div>
            </div>

            <div class="card mb-20">
                <div class="flex-between small mb-12" style="margin-bottom:8px;">
                    <strong>Task Completion Progress</strong>
                    <span class="badge badge-purple">${completionPct}% Complete</span>
                </div>
                <div class="progress-track">
                    <div class="progress-fill" style="width:${completionPct}%;"></div>
                </div>
            </div>

            <div class="card">
                <div class="card-header">
                    <div class="seg-tabs">
                        <button type="button" class="seg-tab ${filter === 'all' ? 'active' : ''}" data-tfilter="all">All (${tasks.length})</button>
                        <button type="button" class="seg-tab ${filter === 'pending' ? 'active' : ''}" data-tfilter="pending">Pending (${pending.length})</button>
                        <button type="button" class="seg-tab ${filter === 'overdue' ? 'active' : ''}" data-tfilter="overdue">Overdue (${overdue.length})</button>
                        <button type="button" class="seg-tab ${filter === 'completed' ? 'active' : ''}" data-tfilter="completed">Completed (${completed.length})</button>
                    </div>
                    <div class="flex-row gap-8 flex-wrap">
                        <select id="tsk-cat-filter" style="width:auto;padding:7px 11px;font-size:0.82rem;">
                            <option value="all" ${categoryFilter === 'all' ? 'selected' : ''}>All Categories</option>
                            <option value="assignment" ${categoryFilter === 'assignment' ? 'selected' : ''}>Assignments</option>
                            <option value="homework" ${categoryFilter === 'homework' ? 'selected' : ''}>Homework</option>
                            <option value="project" ${categoryFilter === 'project' ? 'selected' : ''}>Projects</option>
                            <option value="exam" ${categoryFilter === 'exam' ? 'selected' : ''}>Exams</option>
                        </select>
                        <button type="button" class="btn btn-primary btn-sm" id="btn-add-task">+ Add Task</button>
                    </div>
                </div>

                ${visible.length ? `
                    <div class="lecture-list">
                        ${visible.map(t => {
                            const isDone = t.status === 'completed';
                            const isOverdue = !isDone && t.dueDate < todayStr;
                            return `
                                <div class="task-card ${isDone ? 'is-done' : ''} ${isOverdue ? 'is-overdue' : ''}">
                                    <button type="button" class="task-check ${isDone ? 'checked' : ''}" data-toggle-task="${esc(t.id)}" aria-label="Toggle task complete">
                                        ${isDone ? '✓' : ''}
                                    </button>
                                    <div class="task-body">
                                        <div class="flex-between gap-8 flex-wrap">
                                            <span class="task-title">${esc(t.title)}</span>
                                            <div class="flex-row gap-6">
                                                ${catBadge(t.category)}
                                                ${priBadge(t.priority)}
                                                ${isOverdue ? `<span class="badge badge-rose">OVERDUE</span>` : ''}
                                            </div>
                                        </div>
                                        ${t.description ? `<div class="small muted mt-8">${esc(t.description)}</div>` : ''}
                                        <div class="task-meta">
                                            ${t.subject ? `<span>📘 ${esc(t.subject)}</span>` : ''}
                                            <span>📅 Due ${formatDisplayDate(t.dueDate)} • ${formatTime12(t.dueTime || '23:59')}</span>
                                        </div>
                                    </div>
                                    <div class="flex-row gap-6">
                                        <button type="button" class="btn btn-outline btn-xs" data-edit-task="${esc(t.id)}">Edit</button>
                                        <button type="button" class="btn btn-danger btn-xs" data-del-task-row="${esc(t.id)}">Delete</button>
                                    </div>
                                </div>
                            `;
                        }).join('')}
                    </div>
                ` : `
                    <div class="empty-state">
                        <h4>No tasks in this view</h4>
                        <p>Track assignments, homework, semester projects, and exam dates here.</p>
                        <button type="button" class="btn btn-primary btn-sm" id="btn-empty-add-task">+ Add Your First Task</button>
                    </div>
                `}
            </div>
        `;

        document.getElementById('btn-add-task').addEventListener('click', () => openTaskModal());
        document.getElementById('btn-empty-add-task')?.addEventListener('click', () => openTaskModal());
        document.getElementById('tsk-cat-filter').addEventListener('change', (e) => {
            categoryFilter = e.target.value;
            render();
        });
        container.querySelectorAll('[data-tfilter]').forEach(btn => {
            btn.addEventListener('click', () => { filter = btn.dataset.tfilter; render(); });
        });
        container.querySelectorAll('[data-toggle-task]').forEach(btn => {
            btn.addEventListener('click', async () => {
                const task = tasks.find(x => x.id === btn.dataset.toggleTask);
                if (!task) return;
                const nextStatus = task.status === 'completed' ? 'pending' : 'completed';
                try {
                    await window.Api.updateTask(task.id, { status: nextStatus });
                    toast(nextStatus === 'completed' ? 'Task completed!' : 'Task reopened.', 'success');
                    await window.App.refreshData();
                } catch (err) { toast(err.message, 'error'); }
            });
        });
        container.querySelectorAll('[data-edit-task]').forEach(btn => {
            btn.addEventListener('click', () => {
                const task = tasks.find(x => x.id === btn.dataset.editTask);
                if (task) openTaskModal(task);
            });
        });
        container.querySelectorAll('[data-del-task-row]').forEach(btn => {
            btn.addEventListener('click', async () => {
                const task = tasks.find(x => x.id === btn.dataset.delTaskRow);
                if (!task || !confirm(`Delete "${task.title}"?`)) return;
                try {
                    await window.Api.deleteTask(task.id);
                    toast('Task deleted.', 'success');
                    await window.App.refreshData();
                } catch (err) { toast(err.message, 'error'); }
            });
        });
    }

    return { render, openTaskModal };
})();

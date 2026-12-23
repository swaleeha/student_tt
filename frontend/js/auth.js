/**
 * auth.js
 * ----------------------------------------------------------------------------
 * Separate Student & Teacher login and registration UI + backend sync.
 * ----------------------------------------------------------------------------
 */

window.AppAuth = (function () {
    let selectedRole = 'student';
    let authMode = 'login'; // 'login' | 'register'

    function updateAuthUI() {
        const isTeacher = selectedRole === 'teacher';
        const isReg = authMode === 'register';

        document.getElementById('tab-role-student').classList.toggle('active', !isTeacher);
        document.getElementById('tab-role-teacher').classList.toggle('active', isTeacher);

        const roleLabel = isTeacher ? 'Teacher' : 'Student';
        document.getElementById('auth-form-title').textContent = isReg
            ? `Create ${roleLabel} Account`
            : `${roleLabel} Sign In`;
        document.getElementById('auth-form-subtitle').textContent = isReg
            ? (isTeacher
                ? 'Publish timetables, cancel/reschedule lectures & announce holidays.'
                : 'Personal timetable, smart reminders, OCR scan & task tracker.')
            : (isTeacher
                ? 'Manage class schedules and notify students in real time.'
                : 'Access your personal timetable, reminders, and tasks.');

        document.getElementById('login-form').classList.toggle('hidden', isReg);
        document.getElementById('register-form').classList.toggle('hidden', !isReg);
        document.getElementById('reg-semester-group').classList.toggle('hidden', isTeacher);
        document.getElementById('reg-employee-group').classList.toggle('hidden', !isTeacher);

        document.getElementById('btn-login-submit').textContent = `Sign In as ${roleLabel}`;
        document.getElementById('btn-register-submit').textContent = `Create ${roleLabel} Account`;
        document.getElementById('auth-switch-text').textContent = isReg
            ? 'Already have an account?'
            : 'New to CampusFlow?';
        document.getElementById('btn-toggle-auth-mode').textContent = isReg
            ? 'Sign in instead'
            : 'Create an account';
        hideError();
    }

    function showError(msg) {
        const el = document.getElementById('auth-error');
        el.textContent = msg;
        el.classList.remove('hidden');
    }

    function hideError() {
        const el = document.getElementById('auth-error');
        el.textContent = '';
        el.classList.add('hidden');
    }

    async function checkServerStatus() {
        const chipText = document.getElementById('server-status-text');
        const dot = document.querySelector('#server-status-chip .status-pulse');
        try {
            const res = await window.Api.health();
            chipText.textContent = `Backend connected (${res.engine === 'node' ? 'Node.js' : 'PowerShell'} + Database)`;
            dot.classList.remove('offline');
        } catch (_) {
            chipText.textContent = 'Backend offline — launch start.bat to connect';
            dot.classList.add('offline');
        }
    }

    function init(onAuthenticated) {
        checkServerStatus();

        document.getElementById('tab-role-student').addEventListener('click', () => {
            selectedRole = 'student';
            updateAuthUI();
        });
        document.getElementById('tab-role-teacher').addEventListener('click', () => {
            selectedRole = 'teacher';
            updateAuthUI();
        });
        document.getElementById('btn-toggle-auth-mode').addEventListener('click', () => {
            authMode = authMode === 'login' ? 'register' : 'login';
            updateAuthUI();
        });

        document.getElementById('login-form').addEventListener('submit', async (e) => {
            e.preventDefault();
            hideError();
            const btn = document.getElementById('btn-login-submit');
            btn.disabled = true;
            btn.textContent = 'Signing in...';
            try {
                const email = document.getElementById('login-email').value.trim();
                const password = document.getElementById('login-password').value;
                const data = await window.Api.login({ email, password, role: selectedRole });
                window.Api.setToken(data.token);
                await onAuthenticated();
                window.AppUtils.toast(`Welcome back, ${data.user.name.split(' ')[0]}!`, 'success');
            } catch (err) {
                showError(err.message || 'Sign in failed.');
            } finally {
                btn.disabled = false;
                updateAuthUI();
            }
        });

        document.getElementById('register-form').addEventListener('submit', async (e) => {
            e.preventDefault();
            hideError();
            const btn = document.getElementById('btn-register-submit');
            btn.disabled = true;
            btn.textContent = 'Creating account...';
            try {
                const payload = {
                    role: selectedRole,
                    name: document.getElementById('reg-name').value.trim(),
                    email: document.getElementById('reg-email').value.trim(),
                    password: document.getElementById('reg-password').value,
                    department: document.getElementById('reg-department').value.trim(),
                    sectionCode: document.getElementById('reg-section').value.trim().toUpperCase(),
                    semester: selectedRole === 'student' ? document.getElementById('reg-semester').value : '',
                    employeeId: selectedRole === 'teacher' ? document.getElementById('reg-employee-id').value.trim() : ''
                };
                const data = await window.Api.register(payload);
                window.Api.setToken(data.token);
                await onAuthenticated();
                window.AppUtils.toast('Account created! Welcome to CampusFlow.', 'success');
            } catch (err) {
                showError(err.message || 'Registration failed.');
            } finally {
                btn.disabled = false;
                updateAuthUI();
            }
        });

        updateAuthUI();
    }

    return { init, checkServerStatus };
})();

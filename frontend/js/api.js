/**
 * api.js
 * ----------------------------------------------------------------------------
 * Clean REST API client talking to the CampusFlow backend (Node.js or
 * built-in Windows PowerShell server). Manages session token storage.
 * ----------------------------------------------------------------------------
 */

window.Api = (function () {
    const TOKEN_KEY = 'campusflow_token';

    function getToken() {
        return localStorage.getItem(TOKEN_KEY) || '';
    }

    function setToken(token) {
        if (token) localStorage.setItem(TOKEN_KEY, token);
        else localStorage.removeItem(TOKEN_KEY);
    }

    async function request(path, options = {}) {
        const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
        const token = getToken();
        if (token) headers.Authorization = `Bearer ${token}`;

        const res = await fetch(path, {
            method: options.method || 'GET',
            headers,
            body: options.body !== undefined ? JSON.stringify(options.body) : undefined
        });

        let data = {};
        try {
            data = await res.json();
        } catch (_) {
            data = {};
        }

        if (!res.ok) {
            const err = new Error(data.error || `Request failed (${res.status})`);
            err.status = res.status;
            throw err;
        }
        return data;
    }

    return {
        getToken,
        setToken,
        health: () => request('/api/health'),
        register: (payload) => request('/api/auth/register', { method: 'POST', body: payload }),
        login: (payload) => request('/api/auth/login', { method: 'POST', body: payload }),
        logout: () => request('/api/auth/logout', { method: 'POST' }),
        me: () => request('/api/auth/me'),
        updateProfile: (payload) => request('/api/auth/profile', { method: 'PUT', body: payload }),
        bootstrap: () => request('/api/bootstrap'),
        getNetworkInfo: () => request('/api/network-info'),

        getSettings: () => request('/api/settings'),
        saveSettings: (payload) => request('/api/settings', { method: 'PUT', body: payload }),

        getLectures: () => request('/api/lectures'),
        createLecture: (payload) => request('/api/lectures', { method: 'POST', body: payload }),
        bulkCreateLectures: (payload) => request('/api/lectures/bulk', { method: 'POST', body: payload }),
        updateLecture: (id, payload) => request(`/api/lectures/${encodeURIComponent(id)}`, { method: 'PUT', body: payload }),
        deleteLecture: (id) => request(`/api/lectures/${encodeURIComponent(id)}`, { method: 'DELETE' }),

        setAttendance: (payload) => request('/api/attendance', { method: 'POST', body: payload }),

        getTasks: () => request('/api/tasks'),
        createTask: (payload) => request('/api/tasks', { method: 'POST', body: payload }),
        updateTask: (id, payload) => request(`/api/tasks/${encodeURIComponent(id)}`, { method: 'PUT', body: payload }),
        deleteTask: (id) => request(`/api/tasks/${encodeURIComponent(id)}`, { method: 'DELETE' }),

        getHolidays: () => request('/api/holidays'),
        createHoliday: (payload) => request('/api/holidays', { method: 'POST', body: payload }),
        deleteHoliday: (id) => request(`/api/holidays/${encodeURIComponent(id)}`, { method: 'DELETE' }),

        getOverrides: () => request('/api/overrides'),
        createOverride: (payload) => request('/api/overrides', { method: 'POST', body: payload }),
        deleteOverride: (id) => request(`/api/overrides/${encodeURIComponent(id)}`, { method: 'DELETE' }),

        getNotifications: () => request('/api/notifications'),
        markAllNotificationsRead: () => request('/api/notifications/read-all', { method: 'POST' }),
        markNotificationRead: (id) => request(`/api/notifications/${encodeURIComponent(id)}/read`, { method: 'POST' }),

        saveReminderState: (payload) => request('/api/reminders/state', { method: 'POST', body: payload }),

        getReport: (type = 'weekly', date = '') =>
            request(`/api/reports?type=${encodeURIComponent(type)}${date ? '&date=' + encodeURIComponent(date) : ''}`)
    };
})();

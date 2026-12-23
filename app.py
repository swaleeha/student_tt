"""
CampusFlow - Unified Python Backend, SQLite Database & Multi-Device Host
------------------------------------------------------------------------
Runs with ONLY Python 3 standard library (zero pip installs required!).

Start command:
    python app.py

Optional environment variables:
    PORT=3000          (default: 3000)
    HOST=0.0.0.0       (default: 0.0.0.0 -> allows linking phones/tablets on same Wi-Fi)

Features:
    - Serves the existing frontend/ folder with ZERO modifications
    - Real persistent SQLite database (database.db) with WAL mode & thread locking
    - Automatically imports existing database.json data on first run (preserves accounts!)
    - Secure salted PBKDF2 password hashing + database-backed session tokens
    - Separate Student & Teacher roles with class/section broadcasting
    - Full CRUD REST API for Lectures, Tasks, Attendance, Holidays,
      Lecture Overrides (cancel/reschedule), Notifications & Reminder States
    - Weekly & Monthly Productivity Reports
    - Multi-device LAN hosting (prints Wi-Fi share URLs on startup)
"""

import hashlib
import hmac
import json
import mimetypes
import os
import re
import secrets
import socket
import sqlite3
import threading
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------

BASE_DIR = Path(__file__).resolve().parent
FRONTEND_DIR = BASE_DIR / "frontend"
DB_PATH = BASE_DIR / "database.db"
LEGACY_JSON_CANDIDATES = [
    BASE_DIR / "database.json",
    BASE_DIR / "backend" / "data" / "database.json",
]

HOST = os.environ.get("HOST", "0.0.0.0")
PORT = int(os.environ.get("PORT", "3000"))
SESSION_DAYS = 14
PBKDF2_ITERATIONS = 100_000
MAX_BODY_BYTES = 5 * 1024 * 1024  # 5 MB safety limit

DB_LOCK = threading.Lock()

# Ensure common web MIME types are registered properly on Windows
mimetypes.add_type("application/javascript; charset=utf-8", ".js")
mimetypes.add_type("text/css; charset=utf-8", ".css")
mimetypes.add_type("image/svg+xml", ".svg")
mimetypes.add_type("image/webp", ".webp")
mimetypes.add_type("font/woff2", ".woff2")


# ---------------------------------------------------------------------------
# General Helpers
# ---------------------------------------------------------------------------

def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def new_id(prefix: str) -> str:
    return f"{prefix}_{secrets.token_hex(6)}"


def is_valid_time(val: str) -> bool:
    return bool(re.match(r"^([01]\d|2[0-3]):[0-5]\d$", str(val or "")))


def is_valid_date(val: str) -> bool:
    if not re.match(r"^\d{4}-\d{2}-\d{2}$", str(val or "")):
        return False
    try:
        datetime.strptime(val, "%Y-%m-%d")
        return True
    except ValueError:
        return False


def is_valid_color(val: str) -> bool:
    return bool(re.match(r"^#[0-9A-Fa-f]{6}$", str(val or "")))


def to_minutes(time_str: str) -> int:
    try:
        h, m = str(time_str or "00:00").split(":")[:2]
        return int(h) * 60 + int(m)
    except Exception:
        return 0


def js_day_of_week(dt: datetime) -> int:
    """Convert Python weekday (Mon=0..Sun=6) to JS convention (Sun=0..Sat=6)."""
    return (dt.weekday() + 1) % 7


def matches_section(target_section: str, user_section: str) -> bool:
    target = str(target_section or "ALL").strip().upper()
    if not target or target in ("ALL", "*"):
        return True
    mine = str(user_section or "").strip().upper()
    return len(mine) > 0 and target == mine


def get_lan_urls(port: int) -> list:
    """Detect local IPv4 addresses so phones/tablets on the same Wi-Fi can connect."""
    ips = set()
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        if ip and not ip.startswith("127.") and not ip.startswith("169.254."):
            ips.add(ip)
    except Exception:
        pass

    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if ip and not ip.startswith("127.") and not ip.startswith("169.254."):
                ips.add(ip)
    except Exception:
        pass

    return [f"http://{ip}:{port}" for ip in sorted(ips)]


def parse_iso_utc(iso_str: str) -> datetime:
    s = str(iso_str or "").strip()
    if not s:
        return datetime.fromtimestamp(0, tz=timezone.utc)
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(s)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except ValueError:
        return datetime.fromtimestamp(0, tz=timezone.utc)


def as_list(val) -> list:
    if val is None:
        return []
    if isinstance(val, list):
        return val
    return [val]


# ---------------------------------------------------------------------------
# Security: PBKDF2 Password Hashing
# ---------------------------------------------------------------------------

def hash_password(password: str, salt_hex: str = None, algo: str = "pbkdf2-sha256") -> dict:
    salt = bytes.fromhex(salt_hex) if salt_hex else secrets.token_bytes(16)
    digest = "sha1" if algo == "pbkdf2-sha1" else "sha256"
    derived = hashlib.pbkdf2_hmac(digest, str(password).encode("utf-8"), salt, PBKDF2_ITERATIONS, dklen=32)
    return {
        "hash": derived.hex(),
        "salt": salt.hex(),
        "algo": "pbkdf2-sha1" if digest == "sha1" else "pbkdf2-sha256",
    }


def verify_password(password: str, user_row: dict) -> bool:
    stored_hash = user_row.get("passwordHash") or ""
    salt_hex = user_row.get("passwordSalt") or ""
    if not stored_hash or not salt_hex:
        return False
    algo = user_row.get("hashAlgo") or "pbkdf2-sha256"
    try:
        computed = hash_password(password, salt_hex=salt_hex, algo=algo)
        return hmac.compare_digest(computed["hash"], stored_hash)
    except Exception:
        return False


# ---------------------------------------------------------------------------
# SQLite Database Layer
# ---------------------------------------------------------------------------

def get_conn() -> sqlite3.Connection:
    conn = sqlite3.connect(str(DB_PATH), timeout=15, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode = WAL;")
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


def init_db() -> None:
    """Create database tables (if missing) and migrate legacy database.json once."""
    with DB_LOCK:
        conn = get_conn()
        try:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS users (
                    id            TEXT PRIMARY KEY,
                    name          TEXT NOT NULL,
                    email         TEXT NOT NULL UNIQUE,
                    password_hash TEXT NOT NULL,
                    password_salt TEXT NOT NULL,
                    hash_algo     TEXT NOT NULL DEFAULT 'pbkdf2-sha256',
                    role          TEXT NOT NULL CHECK (role IN ('student', 'teacher')),
                    department    TEXT DEFAULT '',
                    semester      TEXT DEFAULT '',
                    section_code  TEXT DEFAULT '',
                    employee_id   TEXT DEFAULT '',
                    created_at    TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS sessions (
                    token      TEXT PRIMARY KEY,
                    user_id    TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    expires_at TEXT NOT NULL,
                    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS settings (
                    user_id                TEXT PRIMARY KEY,
                    reminder_minutes       INTEGER NOT NULL DEFAULT 10,
                    sound_enabled          INTEGER NOT NULL DEFAULT 1,
                    browser_notify_enabled INTEGER NOT NULL DEFAULT 1,
                    task_reminder_hours    INTEGER NOT NULL DEFAULT 24,
                    auto_mark_missed       INTEGER NOT NULL DEFAULT 1,
                    volume                 REAL NOT NULL DEFAULT 0.7,
                    updated_at             TEXT NOT NULL,
                    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS lectures (
                    id             TEXT PRIMARY KEY,
                    owner_id       TEXT NOT NULL,
                    owner_role     TEXT NOT NULL CHECK (owner_role IN ('student', 'teacher')),
                    target_section TEXT DEFAULT '',
                    subject        TEXT NOT NULL,
                    teacher_name   TEXT DEFAULT '',
                    classroom      TEXT DEFAULT '',
                    day_of_week    INTEGER NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
                    start_time     TEXT NOT NULL,
                    end_time       TEXT NOT NULL,
                    color          TEXT NOT NULL DEFAULT '#2563EB',
                    notes          TEXT DEFAULT '',
                    created_at     TEXT NOT NULL,
                    updated_at     TEXT NOT NULL,
                    FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS attendance_logs (
                    id         TEXT PRIMARY KEY,
                    user_id    TEXT NOT NULL,
                    lecture_id TEXT NOT NULL,
                    date       TEXT NOT NULL,
                    status     TEXT NOT NULL CHECK (status IN ('completed', 'missed')),
                    updated_at TEXT NOT NULL,
                    UNIQUE (user_id, lecture_id, date),
                    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
                    FOREIGN KEY (lecture_id) REFERENCES lectures(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS tasks (
                    id          TEXT PRIMARY KEY,
                    user_id     TEXT NOT NULL,
                    title       TEXT NOT NULL,
                    category    TEXT NOT NULL CHECK (category IN ('assignment', 'homework', 'project', 'exam')),
                    subject     TEXT DEFAULT '',
                    description TEXT DEFAULT '',
                    due_date    TEXT NOT NULL,
                    due_time    TEXT DEFAULT '23:59',
                    priority    TEXT NOT NULL CHECK (priority IN ('low', 'medium', 'high')),
                    status      TEXT NOT NULL CHECK (status IN ('pending', 'completed')) DEFAULT 'pending',
                    created_at  TEXT NOT NULL,
                    updated_at  TEXT NOT NULL,
                    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS holidays (
                    id             TEXT PRIMARY KEY,
                    teacher_id     TEXT NOT NULL,
                    teacher_name   TEXT NOT NULL,
                    title          TEXT NOT NULL,
                    start_date     TEXT NOT NULL,
                    end_date       TEXT NOT NULL,
                    target_section TEXT NOT NULL DEFAULT 'ALL',
                    message        TEXT DEFAULT '',
                    created_at     TEXT NOT NULL,
                    FOREIGN KEY (teacher_id) REFERENCES users(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS lecture_overrides (
                    id             TEXT PRIMARY KEY,
                    teacher_id     TEXT NOT NULL,
                    teacher_name   TEXT NOT NULL,
                    lecture_id     TEXT NOT NULL,
                    subject        TEXT NOT NULL,
                    original_date  TEXT NOT NULL,
                    target_section TEXT NOT NULL DEFAULT 'ALL',
                    action         TEXT NOT NULL CHECK (action IN ('cancelled', 'rescheduled')),
                    new_date       TEXT DEFAULT '',
                    new_start_time TEXT DEFAULT '',
                    new_end_time   TEXT DEFAULT '',
                    new_classroom  TEXT DEFAULT '',
                    reason         TEXT DEFAULT '',
                    created_at     TEXT NOT NULL,
                    FOREIGN KEY (teacher_id) REFERENCES users(id) ON DELETE CASCADE,
                    FOREIGN KEY (lecture_id) REFERENCES lectures(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS notifications (
                    id             TEXT PRIMARY KEY,
                    user_id        TEXT,
                    target_section TEXT NOT NULL DEFAULT 'ALL',
                    type           TEXT NOT NULL,
                    title          TEXT NOT NULL,
                    message        TEXT NOT NULL,
                    ref_date       TEXT DEFAULT '',
                    read_by_json   TEXT NOT NULL DEFAULT '[]',
                    created_at     TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS reminder_states (
                    id           TEXT PRIMARY KEY,
                    user_id      TEXT NOT NULL,
                    reminder_key TEXT NOT NULL,
                    snooze_until TEXT,
                    dismissed    INTEGER NOT NULL DEFAULT 0,
                    updated_at   TEXT NOT NULL,
                    UNIQUE (user_id, reminder_key),
                    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                );

                CREATE INDEX IF NOT EXISTS idx_lectures_owner ON lectures(owner_id);
                CREATE INDEX IF NOT EXISTS idx_tasks_user ON tasks(user_id);
                CREATE INDEX IF NOT EXISTS idx_att_user_date ON attendance_logs(user_id, date);
                CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
                """
            )
            conn.commit()
            migrate_legacy_json(conn)
        finally:
            conn.close()


def migrate_legacy_json(conn: sqlite3.Connection) -> None:
    """One-time auto-import from existing database.json if SQLite has no users yet."""
    user_count = conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]
    if user_count > 0:
        return

    src = next((p for p in LEGACY_JSON_CANDIDATES if p.is_file()), None)
    if not src:
        return

    try:
        raw = src.read_text(encoding="utf-8-sig").strip()
        if not raw:
            return
        data = json.loads(raw)
    except Exception as exc:
        print(f"  [WARN] Could not read legacy {src.name}: {exc}")
        return

    imported_users = 0
    try:
        for u in as_list(data.get("users")):
            conn.execute(
                """INSERT OR IGNORE INTO users
                   (id, name, email, password_hash, password_salt, hash_algo, role, department, semester, section_code, employee_id, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    u.get("id"),
                    u.get("name", ""),
                    str(u.get("email", "")).lower(),
                    u.get("passwordHash", ""),
                    u.get("passwordSalt", ""),
                    u.get("hashAlgo", "pbkdf2-sha256"),
                    "teacher" if u.get("role") == "teacher" else "student",
                    str(u.get("department") or ""),
                    str(u.get("semester") or ""),
                    str(u.get("sectionCode") or "").upper(),
                    str(u.get("employeeId") or ""),
                    str(u.get("createdAt") or utc_now_iso()),
                ),
            )
            imported_users += 1

        for s in as_list(data.get("sessions")):
            conn.execute(
                "INSERT OR IGNORE INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
                (s.get("token"), s.get("userId"), str(s.get("createdAt") or utc_now_iso()), str(s.get("expiresAt") or utc_now_iso())),
            )

        for st in as_list(data.get("settings")):
            conn.execute(
                """INSERT OR IGNORE INTO settings
                   (user_id, reminder_minutes, sound_enabled, browser_notify_enabled, task_reminder_hours, auto_mark_missed, volume, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    st.get("userId"),
                    int(st.get("reminderMinutes", 10)),
                    1 if st.get("soundEnabled", True) else 0,
                    1 if st.get("browserNotifyEnabled", True) else 0,
                    int(st.get("taskReminderHours", 24)),
                    1 if st.get("autoMarkMissed", True) else 0,
                    float(st.get("volume", 0.7)),
                    str(st.get("updatedAt") or utc_now_iso()),
                ),
            )

        for lec in as_list(data.get("lectures")):
            conn.execute(
                """INSERT OR IGNORE INTO lectures
                   (id, owner_id, owner_role, target_section, subject, teacher_name, classroom, day_of_week, start_time, end_time, color, notes, created_at, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    lec.get("id"),
                    lec.get("ownerId"),
                    "teacher" if lec.get("ownerRole") == "teacher" else "student",
                    str(lec.get("targetSection") or "").upper(),
                    str(lec.get("subject") or ""),
                    str(lec.get("teacherName") or ""),
                    str(lec.get("classroom") or ""),
                    int(lec.get("dayOfWeek", 1)),
                    str(lec.get("startTime") or "09:00"),
                    str(lec.get("endTime") or "10:00"),
                    str(lec.get("color") or "#2563EB"),
                    str(lec.get("notes") or ""),
                    str(lec.get("createdAt") or utc_now_iso()),
                    str(lec.get("updatedAt") or utc_now_iso()),
                ),
            )

        for att in as_list(data.get("attendanceLogs")):
            conn.execute(
                "INSERT OR IGNORE INTO attendance_logs (id, user_id, lecture_id, date, status, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
                (att.get("id"), att.get("userId"), att.get("lectureId"), att.get("date"), att.get("status"), str(att.get("updatedAt") or utc_now_iso())),
            )

        for t in as_list(data.get("tasks")):
            conn.execute(
                """INSERT OR IGNORE INTO tasks
                   (id, user_id, title, category, subject, description, due_date, due_time, priority, status, created_at, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    t.get("id"),
                    t.get("userId"),
                    str(t.get("title") or ""),
                    str(t.get("category") or "assignment"),
                    str(t.get("subject") or ""),
                    str(t.get("description") or ""),
                    str(t.get("dueDate") or ""),
                    str(t.get("dueTime") or "23:59"),
                    str(t.get("priority") or "medium"),
                    str(t.get("status") or "pending"),
                    str(t.get("createdAt") or utc_now_iso()),
                    str(t.get("updatedAt") or utc_now_iso()),
                ),
            )

        for h in as_list(data.get("holidays")):
            conn.execute(
                """INSERT OR IGNORE INTO holidays
                   (id, teacher_id, teacher_name, title, start_date, end_date, target_section, message, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    h.get("id"),
                    h.get("teacherId"),
                    str(h.get("teacherName") or ""),
                    str(h.get("title") or ""),
                    str(h.get("startDate") or ""),
                    str(h.get("endDate") or h.get("startDate") or ""),
                    str(h.get("targetSection") or "ALL").upper(),
                    str(h.get("message") or ""),
                    str(h.get("createdAt") or utc_now_iso()),
                ),
            )

        for ov in as_list(data.get("lectureOverrides")):
            conn.execute(
                """INSERT OR IGNORE INTO lecture_overrides
                   (id, teacher_id, teacher_name, lecture_id, subject, original_date, target_section, action, new_date, new_start_time, new_end_time, new_classroom, reason, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    ov.get("id"),
                    ov.get("teacherId"),
                    str(ov.get("teacherName") or ""),
                    ov.get("lectureId"),
                    str(ov.get("subject") or ""),
                    str(ov.get("originalDate") or ""),
                    str(ov.get("targetSection") or "ALL").upper(),
                    "rescheduled" if ov.get("action") == "rescheduled" else "cancelled",
                    str(ov.get("newDate") or ""),
                    str(ov.get("newStartTime") or ""),
                    str(ov.get("newEndTime") or ""),
                    str(ov.get("newClassroom") or ""),
                    str(ov.get("reason") or ""),
                    str(ov.get("createdAt") or utc_now_iso()),
                ),
            )

        for n in as_list(data.get("notifications")):
            conn.execute(
                """INSERT OR IGNORE INTO notifications
                   (id, user_id, target_section, type, title, message, ref_date, read_by_json, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    n.get("id"),
                    n.get("userId") or None,
                    str(n.get("targetSection") or "ALL").upper(),
                    str(n.get("type") or "system"),
                    str(n.get("title") or ""),
                    str(n.get("message") or ""),
                    str(n.get("refDate") or ""),
                    json.dumps(as_list(n.get("readBy"))),
                    str(n.get("createdAt") or utc_now_iso()),
                ),
            )

        for r in as_list(data.get("reminderStates")):
            conn.execute(
                """INSERT OR IGNORE INTO reminder_states
                   (id, user_id, reminder_key, snooze_until, dismissed, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?)""",
                (
                    r.get("id"),
                    r.get("userId"),
                    str(r.get("reminderKey") or ""),
                    r.get("snoozeUntil") or None,
                    1 if r.get("dismissed") else 0,
                    str(r.get("updatedAt") or utc_now_iso()),
                ),
            )

        conn.commit()
        if imported_users > 0:
            print(f"  [MIGRATED] Imported {imported_users} existing account(s) from {src.name} into database.db")
    except Exception as exc:
        conn.rollback()
        print(f"  [WARN] Legacy migration failed: {exc}")


# ---------------------------------------------------------------------------
# Row Serializers (match exact frontend camelCase contract)
# ---------------------------------------------------------------------------

def row_user(r: sqlite3.Row, include_secrets: bool = False) -> dict:
    d = {
        "id": r["id"],
        "name": r["name"],
        "email": r["email"],
        "role": r["role"],
        "department": r["department"] or "",
        "semester": r["semester"] or "",
        "sectionCode": r["section_code"] or "",
        "employeeId": r["employee_id"] or "",
        "createdAt": r["created_at"],
    }
    if include_secrets:
        d["passwordHash"] = r["password_hash"]
        d["passwordSalt"] = r["password_salt"]
        d["hashAlgo"] = r["hash_algo"]
    return d


def row_settings(r: sqlite3.Row, user_id: str) -> dict:
    if r is None:
        return {
            "userId": user_id,
            "reminderMinutes": 10,
            "soundEnabled": True,
            "browserNotifyEnabled": True,
            "taskReminderHours": 24,
            "autoMarkMissed": True,
            "volume": 0.7,
            "updatedAt": utc_now_iso(),
        }
    return {
        "userId": r["user_id"],
        "reminderMinutes": int(r["reminder_minutes"]),
        "soundEnabled": bool(r["sound_enabled"]),
        "browserNotifyEnabled": bool(r["browser_notify_enabled"]),
        "taskReminderHours": int(r["task_reminder_hours"]),
        "autoMarkMissed": bool(r["auto_mark_missed"]),
        "volume": float(r["volume"]),
        "updatedAt": r["updated_at"],
    }


def row_lecture(r: sqlite3.Row) -> dict:
    return {
        "id": r["id"],
        "ownerId": r["owner_id"],
        "ownerRole": r["owner_role"],
        "targetSection": r["target_section"] or "",
        "subject": r["subject"],
        "teacherName": r["teacher_name"] or "",
        "classroom": r["classroom"] or "",
        "dayOfWeek": int(r["day_of_week"]),
        "startTime": r["start_time"],
        "endTime": r["end_time"],
        "color": r["color"] or "#2563EB",
        "notes": r["notes"] or "",
        "createdAt": r["created_at"],
        "updatedAt": r["updated_at"],
    }


def row_attendance(r: sqlite3.Row) -> dict:
    return {
        "id": r["id"],
        "userId": r["user_id"],
        "lectureId": r["lecture_id"],
        "date": r["date"],
        "status": r["status"],
        "updatedAt": r["updated_at"],
    }


def row_task(r: sqlite3.Row) -> dict:
    return {
        "id": r["id"],
        "userId": r["user_id"],
        "title": r["title"],
        "category": r["category"],
        "subject": r["subject"] or "",
        "description": r["description"] or "",
        "dueDate": r["due_date"],
        "dueTime": r["due_time"] or "23:59",
        "priority": r["priority"],
        "status": r["status"],
        "createdAt": r["created_at"],
        "updatedAt": r["updated_at"],
    }


def row_holiday(r: sqlite3.Row) -> dict:
    return {
        "id": r["id"],
        "teacherId": r["teacher_id"],
        "teacherName": r["teacher_name"],
        "title": r["title"],
        "startDate": r["start_date"],
        "endDate": r["end_date"],
        "targetSection": r["target_section"],
        "message": r["message"] or "",
        "createdAt": r["created_at"],
    }


def row_override(r: sqlite3.Row) -> dict:
    return {
        "id": r["id"],
        "teacherId": r["teacher_id"],
        "teacherName": r["teacher_name"],
        "lectureId": r["lecture_id"],
        "subject": r["subject"],
        "originalDate": r["original_date"],
        "targetSection": r["target_section"],
        "action": r["action"],
        "newDate": r["new_date"] or "",
        "newStartTime": r["new_start_time"] or "",
        "newEndTime": r["new_end_time"] or "",
        "newClassroom": r["new_classroom"] or "",
        "reason": r["reason"] or "",
        "createdAt": r["created_at"],
    }


def row_notification(r: sqlite3.Row, user_id: str) -> dict:
    try:
        read_by = json.loads(r["read_by_json"] or "[]")
    except Exception:
        read_by = []
    return {
        "id": r["id"],
        "userId": r["user_id"],
        "targetSection": r["target_section"],
        "type": r["type"],
        "title": r["title"],
        "message": r["message"],
        "refDate": r["ref_date"] or "",
        "readBy": read_by,
        "isRead": user_id in read_by,
        "createdAt": r["created_at"],
    }


def row_reminder_state(r: sqlite3.Row) -> dict:
    return {
        "id": r["id"],
        "userId": r["user_id"],
        "reminderKey": r["reminder_key"],
        "snoozeUntil": r["snooze_until"],
        "dismissed": bool(r["dismissed"]),
        "updatedAt": r["updated_at"],
    }


# ---------------------------------------------------------------------------
# Domain Queries
# ---------------------------------------------------------------------------

def add_notification(conn, *, user_id=None, target_section="ALL", ntype="system", title="", message="", ref_date=""):
    conn.execute(
        """INSERT INTO notifications (id, user_id, target_section, type, title, message, ref_date, read_by_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, '[]', ?)""",
        (
            new_id("ntf"),
            user_id,
            str(target_section or "ALL").strip().upper(),
            ntype,
            str(title or "Update")[:120],
            str(message or "")[:500],
            ref_date or "",
            utc_now_iso(),
        ),
    )
    # Keep latest 500 notifications
    conn.execute(
        """DELETE FROM notifications WHERE id NOT IN (
               SELECT id FROM notifications ORDER BY created_at DESC LIMIT 500
           )"""
    )


def get_visible_lectures(conn, user: dict) -> list:
    if user["role"] == "teacher":
        rows = conn.execute("SELECT * FROM lectures WHERE owner_id = ?", (user["id"],)).fetchall()
        return [row_lecture(r) for r in rows]
    rows = conn.execute("SELECT * FROM lectures WHERE owner_id = ? OR owner_role = 'teacher'", (user["id"],)).fetchall()
    out = []
    for r in rows:
        if r["owner_id"] == user["id"] or matches_section(r["target_section"], user["sectionCode"]):
            out.append(row_lecture(r))
    return out


def get_visible_holidays(conn, user: dict) -> list:
    rows = conn.execute("SELECT * FROM holidays ORDER BY start_date ASC").fetchall()
    if user["role"] == "teacher":
        return [row_holiday(r) for r in rows if r["teacher_id"] == user["id"] or matches_section(r["target_section"], user["sectionCode"])]
    return [row_holiday(r) for r in rows if matches_section(r["target_section"], user["sectionCode"])]


def get_visible_overrides(conn, user: dict) -> list:
    if user["role"] == "teacher":
        rows = conn.execute("SELECT * FROM lecture_overrides WHERE teacher_id = ? ORDER BY created_at ASC", (user["id"],)).fetchall()
        return [row_override(r) for r in rows]
    rows = conn.execute("SELECT * FROM lecture_overrides ORDER BY created_at ASC").fetchall()
    return [row_override(r) for r in rows if matches_section(r["target_section"], user["sectionCode"])]


def get_visible_notifications(conn, user: dict) -> list:
    rows = conn.execute("SELECT * FROM notifications ORDER BY created_at DESC LIMIT 200").fetchall()
    out = []
    for r in rows:
        if r["user_id"]:
            if r["user_id"] == user["id"]:
                out.append(row_notification(r, user["id"]))
        elif user["role"] == "teacher":
            if r["type"] != "reminder" and matches_section(r["target_section"], user["sectionCode"]):
                out.append(row_notification(r, user["id"]))
        else:
            if matches_section(r["target_section"], user["sectionCode"]):
                out.append(row_notification(r, user["id"]))
    return out


def get_user_settings(conn, user_id: str) -> dict:
    r = conn.execute("SELECT * FROM settings WHERE user_id = ?", (user_id,)).fetchone()
    return row_settings(r, user_id)


def create_session(conn, user_id: str) -> str:
    token = secrets.token_hex(24)
    now = datetime.now(timezone.utc)
    expires = now + timedelta(days=SESSION_DAYS)
    conn.execute(
        "INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
        (token, user_id, now.isoformat().replace("+00:00", "Z"), expires.isoformat().replace("+00:00", "Z")),
    )
    return token


def build_report(conn, user: dict, start_date: str, end_date: str) -> dict:
    lectures = get_visible_lectures(conn, user)
    holidays = get_visible_holidays(conn, user)
    overrides = get_visible_overrides(conn, user)
    attendance = [row_attendance(r) for r in conn.execute("SELECT * FROM attendance_logs WHERE user_id = ?", (user["id"],)).fetchall()]
    tasks = [row_task(r) for r in conn.execute("SELECT * FROM tasks WHERE user_id = ?", (user["id"],)).fetchall()]

    start_dt = datetime.strptime(start_date, "%Y-%m-%d")
    end_dt = datetime.strptime(end_date, "%Y-%m-%d")
    now = datetime.now()
    today_str = now.strftime("%Y-%m-%d")
    now_min = now.hour * 60 + now.minute

    total_scheduled = completed = missed = cancelled = holiday_days = 0
    daily = []
    by_subject = {}

    cursor = start_dt
    while cursor <= end_dt:
        d_str = cursor.strftime("%Y-%m-%d")
        dow = js_day_of_week(cursor)
        is_holiday = any(h["startDate"] <= d_str <= h["endDate"] for h in holidays)
        day_total = day_completed = day_missed = 0

        if is_holiday:
            holiday_days += 1
        else:
            for lec in lectures:
                if int(lec["dayOfWeek"]) != dow:
                    continue
                ov = next((o for o in overrides if o["lectureId"] == lec["id"] and o["originalDate"] == d_str), None)
                if ov and ov["action"] == "cancelled":
                    cancelled += 1
                    continue
                att = next((a for a in attendance if a["lectureId"] == lec["id"] and a["date"] == d_str), None)
                end_t = ov["newEndTime"] if (ov and ov["action"] == "rescheduled" and ov["newEndTime"]) else lec["endTime"]
                end_min = to_minutes(end_t)

                total_scheduled += 1
                day_total += 1
                subj = lec["subject"]
                if subj not in by_subject:
                    by_subject[subj] = {"subject": subj, "color": lec["color"] or "#2563EB", "total": 0, "completed": 0, "missed": 0}
                by_subject[subj]["total"] += 1

                if att and att["status"] == "completed":
                    completed += 1
                    day_completed += 1
                    by_subject[subj]["completed"] += 1
                elif att and att["status"] == "missed":
                    missed += 1
                    day_missed += 1
                    by_subject[subj]["missed"] += 1
                elif d_str < today_str or (d_str == today_str and now_min > end_min):
                    missed += 1
                    day_missed += 1
                    by_subject[subj]["missed"] += 1

        day_t_comp = sum(1 for t in tasks if t["status"] == "completed" and t["dueDate"] == d_str)
        day_t_pend = sum(1 for t in tasks if t["status"] == "pending" and t["dueDate"] == d_str)
        denom = day_total + day_t_comp + day_t_pend
        day_pct = round(((day_completed + day_t_comp) / denom) * 100) if denom > 0 else (100 if is_holiday else 0)

        daily.append({
            "date": d_str,
            "dayName": cursor.strftime("%a"),
            "isHoliday": is_holiday,
            "scheduled": day_total,
            "completed": day_completed,
            "missed": day_missed,
            "tasksCompleted": day_t_comp,
            "tasksPending": day_t_pend,
            "productivity": day_pct,
        })
        cursor += timedelta(days=1)

    period_tasks = [t for t in tasks if start_date <= t["dueDate"] <= end_date]
    t_comp = sum(1 for t in period_tasks if t["status"] == "completed")
    t_pend = sum(1 for t in period_tasks if t["status"] == "pending")
    t_over = sum(1 for t in tasks if t["status"] == "pending" and t["dueDate"] < today_str)

    tracked = completed + missed
    att_rate = round((completed / tracked) * 100) if tracked > 0 else 0
    task_rate = round((t_comp / len(period_tasks)) * 100) if period_tasks else 0
    if tracked > 0 and period_tasks:
        overall = round(att_rate * 0.6 + task_rate * 0.4)
    elif tracked > 0:
        overall = att_rate
    elif period_tasks:
        overall = task_rate
    else:
        overall = 0

    return {
        "startDate": start_date,
        "endDate": end_date,
        "summary": {
            "totalScheduled": total_scheduled,
            "completed": completed,
            "missed": missed,
            "cancelled": cancelled,
            "upcoming": max(0, total_scheduled - completed - missed),
            "holidayDays": holiday_days,
            "attendanceRate": att_rate,
            "tasksTotal": len(period_tasks),
            "tasksCompleted": t_comp,
            "tasksPending": t_pend,
            "tasksOverdue": t_over,
            "taskRate": task_rate,
            "overallProductivity": overall,
        },
        "daily": daily,
        "bySubject": sorted(by_subject.values(), key=lambda x: -x["total"]),
    }


# ---------------------------------------------------------------------------
# HTTP Request Handler
# ---------------------------------------------------------------------------

class CampusFlowHandler(BaseHTTPRequestHandler):
    server_version = "CampusFlow-Python/1.0"

    def log_message(self, fmt, *args):
        # Clean concise console log
        print(f"  [{datetime.now().strftime('%H:%M:%S')}] {self.address_string()} - {fmt % args}")

    def send_cors_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")

    def send_json(self, status: int, payload: dict):
        body = json.dumps(payload, separators=(",", ":")).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_cors_headers()
        self.end_headers()
        self.wfile.write(body)

    def read_json_body(self) -> dict:
        length = int(self.headers.get("Content-Length", "0") or 0)
        if length <= 0:
            return {}
        if length > MAX_BODY_BYTES:
            raise ValueError("Request body too large.")
        raw = self.rfile.read(length).decode("utf-8").strip()
        if not raw:
            return {}
        return json.loads(raw)

    def get_auth(self, conn):
        hdr = self.headers.get("Authorization", "")
        if not hdr.startswith("Bearer "):
            return None, None
        token = hdr[7:].strip()
        if not token:
            return None, None

        row = conn.execute(
            """SELECT s.expires_at, u.* FROM sessions s
               JOIN users u ON u.id = s.user_id
               WHERE s.token = ?""",
            (token,),
        ).fetchone()
        if row is None:
            return None, None
        if parse_iso_utc(row["expires_at"]) <= datetime.now(timezone.utc):
            conn.execute("DELETE FROM sessions WHERE token = ?", (token,))
            conn.commit()
            return None, None
        return row_user(row), token

    # ---- HTTP verb entry points ----

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_cors_headers()
        self.end_headers()

    def do_GET(self):
        self.dispatch("GET")

    def do_POST(self):
        self.dispatch("POST")

    def do_PUT(self):
        self.dispatch("PUT")

    def do_PATCH(self):
        self.dispatch("PATCH")

    def do_DELETE(self):
        self.dispatch("DELETE")

    def dispatch(self, method: str):
        parsed = urlparse(self.path)
        pathname = parsed.path
        query = parse_qs(parsed.query)

        if pathname.startswith("/api/"):
            try:
                self.handle_api(method, pathname, query)
            except ValueError as exc:
                self.send_json(400, {"error": str(exc)})
            except json.JSONDecodeError:
                self.send_json(400, {"error": "Invalid JSON payload."})
            except Exception as exc:
                print(f"  [ERROR] {method} {pathname}: {exc}")
                self.send_json(500, {"error": "Internal server error."})
        else:
            self.serve_static(pathname)

    # ---- Static frontend serving (untouched frontend/) ----

    def serve_static(self, pathname: str):
        rel = unquote(pathname)
        if rel == "/":
            rel = "/index.html"
        rel = rel.lstrip("/\\")
        target = (FRONTEND_DIR / rel).resolve()
        root = FRONTEND_DIR.resolve()

        # Prevent directory traversal attacks
        try:
            target.relative_to(root)
        except ValueError:
            self.send_response(403)
            self.end_headers()
            self.wfile.write(b"Forbidden")
            return

        if not target.is_file():
            target = FRONTEND_DIR / "index.html"

        ctype, _ = mimetypes.guess_type(str(target))
        if not ctype:
            ctype = "application/octet-stream"
        data = target.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    # ---- REST API routes ----

    def handle_api(self, method: str, pathname: str, query: dict):
        if pathname == "/api/health" and method == "GET":
            return self.send_json(200, {
                "ok": True,
                "engine": "python",
                "database": "sqlite",
                "time": utc_now_iso(),
            })

        with DB_LOCK:
            conn = get_conn()
            try:
                # ---- AUTH: REGISTER ----
                if pathname == "/api/auth/register" and method == "POST":
                    body = self.read_json_body()
                    name = str(body.get("name") or "").strip()
                    email = str(body.get("email") or "").strip().lower()
                    password = str(body.get("password") or "")
                    role = "teacher" if body.get("role") == "teacher" else "student"

                    if len(name) < 2:
                        return self.send_json(400, {"error": "Please enter your full name."})
                    if "@" not in email:
                        return self.send_json(400, {"error": "Please enter a valid email address."})
                    if len(password) < 6:
                        return self.send_json(400, {"error": "Password must be at least 6 characters."})
                    if conn.execute("SELECT 1 FROM users WHERE email = ?", (email,)).fetchone():
                        return self.send_json(409, {"error": "An account with this email already exists."})

                    hashed = hash_password(password)
                    uid = new_id("tch" if role == "teacher" else "stu")
                    now_iso = utc_now_iso()
                    conn.execute(
                        """INSERT INTO users
                           (id, name, email, password_hash, password_salt, hash_algo, role, department, semester, section_code, employee_id, created_at)
                           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                        (
                            uid,
                            name,
                            email,
                            hashed["hash"],
                            hashed["salt"],
                            hashed["algo"],
                            role,
                            str(body.get("department") or "").strip(),
                            str(body.get("semester") or "").strip(),
                            str(body.get("sectionCode") or "").strip().upper(),
                            str(body.get("employeeId") or "").strip(),
                            now_iso,
                        ),
                    )
                    conn.execute("INSERT INTO settings (user_id, updated_at) VALUES (?, ?)", (uid, now_iso))
                    token = create_session(conn, uid)
                    first_name = name.split(" ")[0]
                    msg = (
                        "Your teacher portal is ready. Publish class timetables, announce holidays, or reschedule lectures."
                        if role == "teacher"
                        else "Add your lectures, upload a timetable image with OCR, and enable browser notifications to stay on track."
                    )
                    add_notification(conn, user_id=uid, ntype="system", title=f"Welcome to CampusFlow, {first_name}!", message=msg)
                    conn.commit()
                    u_row = conn.execute("SELECT * FROM users WHERE id = ?", (uid,)).fetchone()
                    return self.send_json(201, {
                        "token": token,
                        "user": row_user(u_row),
                        "settings": get_user_settings(conn, uid),
                    })

                # ---- AUTH: LOGIN ----
                if pathname == "/api/auth/login" and method == "POST":
                    body = self.read_json_body()
                    email = str(body.get("email") or "").strip().lower()
                    password = str(body.get("password") or "")
                    expected_role = body.get("role") if body.get("role") in ("student", "teacher") else None

                    u_row = conn.execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()
                    if u_row is None or not verify_password(password, row_user(u_row, include_secrets=True)):
                        return self.send_json(401, {"error": "Invalid email or password."})
                    if expected_role and u_row["role"] != expected_role:
                        tab = "Teacher" if u_row["role"] == "teacher" else "Student"
                        return self.send_json(403, {
                            "error": f"This email is registered as a {u_row['role']}. Please switch to the {tab} login tab."
                        })

                    token = create_session(conn, u_row["id"])
                    conn.commit()
                    return self.send_json(200, {
                        "token": token,
                        "user": row_user(u_row),
                        "settings": get_user_settings(conn, u_row["id"]),
                    })

                # ---- Protected routes below ----
                user, token = self.get_auth(conn)
                if not user:
                    return self.send_json(401, {"error": "Authentication required. Please sign in."})

                # ---- AUTH: LOGOUT / ME / PROFILE ----
                if pathname == "/api/auth/logout" and method == "POST":
                    conn.execute("DELETE FROM sessions WHERE token = ?", (token,))
                    conn.commit()
                    return self.send_json(200, {"ok": True})

                if pathname == "/api/auth/me" and method == "GET":
                    return self.send_json(200, {"user": user, "settings": get_user_settings(conn, user["id"])})

                if pathname == "/api/auth/profile" and method == "PUT":
                    body = self.read_json_body()
                    name = str(body["name"]).strip() if "name" in body and len(str(body["name"]).strip()) >= 2 else user["name"]
                    dept = str(body["department"]).strip() if "department" in body else user["department"]
                    sem = str(body["semester"]).strip() if "semester" in body else user["semester"]
                    sec = str(body["sectionCode"]).strip().upper() if "sectionCode" in body else user["sectionCode"]
                    emp = str(body["employeeId"]).strip() if ("employeeId" in body and user["role"] == "teacher") else user["employeeId"]
                    conn.execute(
                        "UPDATE users SET name=?, department=?, semester=?, section_code=?, employee_id=? WHERE id=?",
                        (name, dept, sem, sec, emp, user["id"]),
                    )
                    conn.commit()
                    u_row = conn.execute("SELECT * FROM users WHERE id = ?", (user["id"],)).fetchone()
                    return self.send_json(200, {"user": row_user(u_row)})

                # ---- NETWORK INFO (Multi-Device LAN Links) ----
                if pathname == "/api/network-info" and method == "GET":
                    return self.send_json(200, {
                        "engine": "python",
                        "port": PORT,
                        "lanEnabled": HOST in ("0.0.0.0", "::", ""),
                        "lanUrls": get_lan_urls(PORT),
                    })

                # ---- BOOTSTRAP ----
                if pathname == "/api/bootstrap" and method == "GET":
                    students_count = 0
                    if user["role"] == "teacher":
                        s_rows = conn.execute("SELECT section_code FROM users WHERE role = 'student'").fetchall()
                        t_sec = user["sectionCode"] or "ALL"
                        students_count = sum(1 for r in s_rows if matches_section(t_sec, r["section_code"]))

                    return self.send_json(200, {
                        "user": user,
                        "settings": get_user_settings(conn, user["id"]),
                        "lectures": get_visible_lectures(conn, user),
                        "tasks": [row_task(r) for r in conn.execute("SELECT * FROM tasks WHERE user_id = ?", (user["id"],)).fetchall()],
                        "attendanceLogs": [row_attendance(r) for r in conn.execute("SELECT * FROM attendance_logs WHERE user_id = ?", (user["id"],)).fetchall()],
                        "holidays": get_visible_holidays(conn, user),
                        "lectureOverrides": get_visible_overrides(conn, user),
                        "notifications": get_visible_notifications(conn, user),
                        "reminderStates": [row_reminder_state(r) for r in conn.execute("SELECT * FROM reminder_states WHERE user_id = ?", (user["id"],)).fetchall()],
                        "teacherStats": {"studentsCount": students_count} if user["role"] == "teacher" else None,
                    })

                # ---- SETTINGS ----
                if pathname == "/api/settings" and method == "GET":
                    return self.send_json(200, {"settings": get_user_settings(conn, user["id"])})

                if pathname == "/api/settings" and method == "PUT":
                    body = self.read_json_body()
                    cur = get_user_settings(conn, user["id"])
                    if "reminderMinutes" in body and int(body["reminderMinutes"]) in (5, 10, 15, 30):
                        cur["reminderMinutes"] = int(body["reminderMinutes"])
                    if isinstance(body.get("soundEnabled"), bool):
                        cur["soundEnabled"] = body["soundEnabled"]
                    if isinstance(body.get("browserNotifyEnabled"), bool):
                        cur["browserNotifyEnabled"] = body["browserNotifyEnabled"]
                    if isinstance(body.get("autoMarkMissed"), bool):
                        cur["autoMarkMissed"] = body["autoMarkMissed"]
                    if "taskReminderHours" in body:
                        cur["taskReminderHours"] = max(1, min(168, int(body["taskReminderHours"] or 24)))
                    if "volume" in body:
                        cur["volume"] = max(0.0, min(1.0, float(body["volume"])))
                    cur["updatedAt"] = utc_now_iso()
                    conn.execute(
                        """INSERT INTO settings (user_id, reminder_minutes, sound_enabled, browser_notify_enabled, task_reminder_hours, auto_mark_missed, volume, updated_at)
                           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                           ON CONFLICT(user_id) DO UPDATE SET
                             reminder_minutes=excluded.reminder_minutes,
                             sound_enabled=excluded.sound_enabled,
                             browser_notify_enabled=excluded.browser_notify_enabled,
                             task_reminder_hours=excluded.task_reminder_hours,
                             auto_mark_missed=excluded.auto_mark_missed,
                             volume=excluded.volume,
                             updated_at=excluded.updated_at""",
                        (
                            user["id"],
                            cur["reminderMinutes"],
                            1 if cur["soundEnabled"] else 0,
                            1 if cur["browserNotifyEnabled"] else 0,
                            cur["taskReminderHours"],
                            1 if cur["autoMarkMissed"] else 0,
                            cur["volume"],
                            cur["updatedAt"],
                        ),
                    )
                    conn.commit()
                    return self.send_json(200, {"settings": cur})

                # ---- LECTURES ----
                if pathname == "/api/lectures" and method == "GET":
                    return self.send_json(200, {"lectures": get_visible_lectures(conn, user)})

                if pathname == "/api/lectures" and method == "POST":
                    body = self.read_json_body()
                    subject = str(body.get("subject") or "").strip()
                    dow = int(body.get("dayOfWeek", -1))
                    start_t = str(body.get("startTime") or "").strip()
                    end_t = str(body.get("endTime") or "").strip()
                    if not subject:
                        return self.send_json(400, {"error": "Subject name is required."})
                    if not (0 <= dow <= 6):
                        return self.send_json(400, {"error": "Day of week must be between 0 (Sun) and 6 (Sat)."})
                    if not is_valid_time(start_t) or not is_valid_time(end_t):
                        return self.send_json(400, {"error": "Start and end time must use HH:mm format."})
                    if to_minutes(end_t) <= to_minutes(start_t):
                        return self.send_json(400, {"error": "End time must be after start time."})

                    lid = new_id("lec")
                    now_iso = utc_now_iso()
                    target_sec = str(body.get("targetSection") or user["sectionCode"] or "ALL").strip().upper() if user["role"] == "teacher" else ""
                    teacher_name = str(body.get("teacherName") or (user["name"] if user["role"] == "teacher" else "")).strip()
                    classroom = str(body.get("classroom") or "").strip()
                    color = body["color"] if is_valid_color(body.get("color")) else "#2563EB"
                    notes = str(body.get("notes") or "").strip()

                    conn.execute(
                        """INSERT INTO lectures
                           (id, owner_id, owner_role, target_section, subject, teacher_name, classroom, day_of_week, start_time, end_time, color, notes, created_at, updated_at)
                           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                        (lid, user["id"], user["role"], target_sec, subject, teacher_name, classroom, dow, start_t, end_t, color, notes, now_iso, now_iso),
                    )
                    if user["role"] == "teacher":
                        add_notification(
                            conn,
                            target_section=target_sec or "ALL",
                            ntype="timetable",
                            title=f"New Lecture Added: {subject}",
                            message=f"{user['name']} added {subject} ({start_t}-{end_t}) in {classroom or 'TBA'}.",
                        )
                    conn.commit()
                    r = conn.execute("SELECT * FROM lectures WHERE id = ?", (lid,)).fetchone()
                    return self.send_json(201, {"lecture": row_lecture(r)})

                if pathname == "/api/lectures/bulk" and method == "POST":
                    body = self.read_json_body()
                    items = body.get("lectures") if isinstance(body.get("lectures"), list) else []
                    if not items:
                        return self.send_json(400, {"error": "No lectures provided to save."})

                    target_sec = str(body.get("targetSection") or user["sectionCode"] or "ALL").strip().upper() if user["role"] == "teacher" else ""
                    if body.get("replaceExisting"):
                        if user["role"] == "teacher":
                            conn.execute("DELETE FROM lectures WHERE owner_id = ? AND target_section = ?", (user["id"], target_sec))
                        else:
                            conn.execute("DELETE FROM lectures WHERE owner_id = ?", (user["id"],))

                    now_iso = utc_now_iso()
                    created = []
                    for row in items:
                        subj = str(row.get("subject") or "").strip()
                        dow = int(row.get("dayOfWeek", -1))
                        st = str(row.get("startTime") or "").strip()
                        et = str(row.get("endTime") or "").strip()
                        if not subj or not (0 <= dow <= 6) or not is_valid_time(st) or not is_valid_time(et):
                            continue
                        if to_minutes(et) <= to_minutes(st):
                            continue
                        lid = new_id("lec")
                        t_name = str(row.get("teacherName") or (user["name"] if user["role"] == "teacher" else "")).strip()
                        room = str(row.get("classroom") or "").strip()
                        color = row["color"] if is_valid_color(row.get("color")) else "#2563EB"
                        notes = str(row.get("notes") or "").strip()
                        conn.execute(
                            """INSERT INTO lectures
                               (id, owner_id, owner_role, target_section, subject, teacher_name, classroom, day_of_week, start_time, end_time, color, notes, created_at, updated_at)
                               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                            (lid, user["id"], user["role"], target_sec, subj, t_name, room, dow, st, et, color, notes, now_iso, now_iso),
                        )
                        created.append(row_lecture(conn.execute("SELECT * FROM lectures WHERE id = ?", (lid,)).fetchone()))

                    if not created:
                        conn.rollback()
                        return self.send_json(400, {"error": "None of the submitted lecture rows were valid."})
                    if user["role"] == "teacher":
                        add_notification(
                            conn,
                            target_section=target_sec or "ALL",
                            ntype="timetable",
                            title=f"Timetable Updated ({len(created)} lectures)",
                            message=f"{user['name']} published {len(created)} lectures for {target_sec or 'ALL'}.",
                        )
                    conn.commit()
                    return self.send_json(201, {"lectures": created, "count": len(created)})

                m = re.match(r"^/api/lectures/([a-zA-Z0-9_-]+)$", pathname)
                if m:
                    lid = m.group(1)
                    r = conn.execute("SELECT * FROM lectures WHERE id = ?", (lid,)).fetchone()
                    if r is None:
                        return self.send_json(404, {"error": "Lecture not found."})
                    if r["owner_id"] != user["id"]:
                        return self.send_json(403, {"error": "You can only modify lectures you created."})

                    if method == "PUT":
                        body = self.read_json_body()
                        lec = row_lecture(r)
                        if "subject" in body and str(body["subject"]).strip():
                            lec["subject"] = str(body["subject"]).strip()
                        if "teacherName" in body:
                            lec["teacherName"] = str(body["teacherName"]).strip()
                        if "classroom" in body:
                            lec["classroom"] = str(body["classroom"]).strip()
                        if "dayOfWeek" in body and 0 <= int(body["dayOfWeek"]) <= 6:
                            lec["dayOfWeek"] = int(body["dayOfWeek"])
                        if "startTime" in body and is_valid_time(body["startTime"]):
                            lec["startTime"] = body["startTime"]
                        if "endTime" in body and is_valid_time(body["endTime"]):
                            lec["endTime"] = body["endTime"]
                        if to_minutes(lec["endTime"]) <= to_minutes(lec["startTime"]):
                            return self.send_json(400, {"error": "End time must be after start time."})
                        if is_valid_color(body.get("color")):
                            lec["color"] = body["color"]
                        if "notes" in body:
                            lec["notes"] = str(body["notes"]).strip()
                        if user["role"] == "teacher" and "targetSection" in body:
                            lec["targetSection"] = str(body["targetSection"] or "ALL").strip().upper()
                        lec["updatedAt"] = utc_now_iso()
                        conn.execute(
                            """UPDATE lectures SET subject=?, teacher_name=?, classroom=?, day_of_week=?, start_time=?, end_time=?, color=?, notes=?, target_section=?, updated_at=?
                               WHERE id=?""",
                            (lec["subject"], lec["teacherName"], lec["classroom"], lec["dayOfWeek"], lec["startTime"], lec["endTime"], lec["color"], lec["notes"], lec["targetSection"], lec["updatedAt"], lid),
                        )
                        if user["role"] == "teacher":
                            add_notification(
                                conn,
                                target_section=lec["targetSection"] or "ALL",
                                ntype="timetable",
                                title=f"Lecture Updated: {lec['subject']}",
                                message=f"{user['name']} updated {lec['subject']} to {lec['startTime']}-{lec['endTime']} ({lec['classroom'] or 'TBA'}).",
                            )
                        conn.commit()
                        return self.send_json(200, {"lecture": lec})

                    if method == "DELETE":
                        conn.execute("DELETE FROM lectures WHERE id = ?", (lid,))
                        conn.commit()
                        return self.send_json(200, {"ok": True, "id": lid})

                # ---- ATTENDANCE ----
                if pathname == "/api/attendance" and method == "POST":
                    body = self.read_json_body()
                    lid = str(body.get("lectureId") or "").strip()
                    date_str = str(body.get("date") or "").strip()
                    status = body.get("status")
                    if not lid or not is_valid_date(date_str):
                        return self.send_json(400, {"error": "Valid lectureId and date are required."})
                    if status not in ("completed", "missed", "clear"):
                        return self.send_json(400, {"error": "Status must be completed, missed, or clear."})

                    conn.execute("DELETE FROM attendance_logs WHERE user_id=? AND lecture_id=? AND date=?", (user["id"], lid, date_str))
                    if status != "clear":
                        conn.execute(
                            "INSERT INTO attendance_logs (id, user_id, lecture_id, date, status, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
                            (new_id("att"), user["id"], lid, date_str, status, utc_now_iso()),
                        )
                    conn.commit()
                    return self.send_json(200, {"ok": True, "lectureId": lid, "date": date_str, "status": status})

                # ---- TASKS ----
                if pathname == "/api/tasks" and method == "GET":
                    rows = conn.execute("SELECT * FROM tasks WHERE user_id = ?", (user["id"],)).fetchall()
                    return self.send_json(200, {"tasks": [row_task(r) for r in rows]})

                if pathname == "/api/tasks" and method == "POST":
                    body = self.read_json_body()
                    title = str(body.get("title") or "").strip()
                    due_date = str(body.get("dueDate") or "").strip()
                    if not title:
                        return self.send_json(400, {"error": "Task title is required."})
                    if not is_valid_date(due_date):
                        return self.send_json(400, {"error": "Please select a valid due date."})
                    tid = new_id("tsk")
                    now_iso = utc_now_iso()
                    cat = body.get("category") if body.get("category") in ("assignment", "homework", "project", "exam") else "assignment"
                    pri = body.get("priority") if body.get("priority") in ("low", "medium", "high") else "medium"
                    due_time = body.get("dueTime") if is_valid_time(body.get("dueTime")) else "23:59"
                    status = "completed" if body.get("status") == "completed" else "pending"
                    conn.execute(
                        """INSERT INTO tasks (id, user_id, title, category, subject, description, due_date, due_time, priority, status, created_at, updated_at)
                           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                        (tid, user["id"], title, cat, str(body.get("subject") or "").strip(), str(body.get("description") or "").strip(), due_date, due_time, pri, status, now_iso, now_iso),
                    )
                    conn.commit()
                    r = conn.execute("SELECT * FROM tasks WHERE id = ?", (tid,)).fetchone()
                    return self.send_json(201, {"task": row_task(r)})

                m = re.match(r"^/api/tasks/([a-zA-Z0-9_-]+)$", pathname)
                if m:
                    tid = m.group(1)
                    r = conn.execute("SELECT * FROM tasks WHERE id = ? AND user_id = ?", (tid, user["id"])).fetchone()
                    if r is None:
                        return self.send_json(404, {"error": "Task not found."})

                    if method in ("PUT", "PATCH"):
                        body = self.read_json_body()
                        t = row_task(r)
                        if "title" in body and str(body["title"]).strip():
                            t["title"] = str(body["title"]).strip()
                        if body.get("category") in ("assignment", "homework", "project", "exam"):
                            t["category"] = body["category"]
                        if "subject" in body:
                            t["subject"] = str(body["subject"]).strip()
                        if "description" in body:
                            t["description"] = str(body["description"]).strip()
                        if "dueDate" in body and is_valid_date(body["dueDate"]):
                            t["dueDate"] = body["dueDate"]
                        if "dueTime" in body and is_valid_time(body["dueTime"]):
                            t["dueTime"] = body["dueTime"]
                        if body.get("priority") in ("low", "medium", "high"):
                            t["priority"] = body["priority"]
                        if body.get("status") in ("pending", "completed"):
                            t["status"] = body["status"]
                        t["updatedAt"] = utc_now_iso()
                        conn.execute(
                            """UPDATE tasks SET title=?, category=?, subject=?, description=?, due_date=?, due_time=?, priority=?, status=?, updated_at=?
                               WHERE id=? AND user_id=?""",
                            (t["title"], t["category"], t["subject"], t["description"], t["dueDate"], t["dueTime"], t["priority"], t["status"], t["updatedAt"], tid, user["id"]),
                        )
                        conn.commit()
                        return self.send_json(200, {"task": t})

                    if method == "DELETE":
                        conn.execute("DELETE FROM tasks WHERE id = ? AND user_id = ?", (tid, user["id"]))
                        conn.commit()
                        return self.send_json(200, {"ok": True, "id": tid})

                # ---- HOLIDAYS ----
                if pathname == "/api/holidays" and method == "GET":
                    return self.send_json(200, {"holidays": get_visible_holidays(conn, user)})

                if pathname == "/api/holidays" and method == "POST":
                    if user["role"] != "teacher":
                        return self.send_json(403, {"error": "Only teachers can announce holidays."})
                    body = self.read_json_body()
                    title = str(body.get("title") or "").strip()
                    sd = str(body.get("startDate") or "").strip()
                    ed = str(body.get("endDate") or sd).strip()
                    if not title or not is_valid_date(sd) or not is_valid_date(ed):
                        return self.send_json(400, {"error": "Holiday title and valid dates are required."})
                    if ed < sd:
                        return self.send_json(400, {"error": "End date cannot be before start date."})
                    hid = new_id("hol")
                    ts = str(body.get("targetSection") or "ALL").strip().upper()
                    msg = str(body.get("message") or "").strip()
                    conn.execute(
                        """INSERT INTO holidays (id, teacher_id, teacher_name, title, start_date, end_date, target_section, message, created_at)
                           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                        (hid, user["id"], user["name"], title, sd, ed, ts, msg, utc_now_iso()),
                    )
                    range_txt = sd if sd == ed else f"{sd} to {ed}"
                    add_notification(
                        conn,
                        target_section=ts,
                        ntype="holiday",
                        title=f"Holiday Announced: {title}",
                        message=f"{range_txt}{' - ' + msg if msg else ''} (by {user['name']})",
                        ref_date=sd,
                    )
                    conn.commit()
                    r = conn.execute("SELECT * FROM holidays WHERE id = ?", (hid,)).fetchone()
                    return self.send_json(201, {"holiday": row_holiday(r)})

                m = re.match(r"^/api/holidays/([a-zA-Z0-9_-]+)$", pathname)
                if m and method == "DELETE":
                    if user["role"] != "teacher":
                        return self.send_json(403, {"error": "Only teachers can delete holidays."})
                    hid = m.group(1)
                    conn.execute("DELETE FROM holidays WHERE id = ? AND teacher_id = ?", (hid, user["id"]))
                    conn.commit()
                    return self.send_json(200, {"ok": True, "id": hid})

                # ---- LECTURE OVERRIDES ----
                if pathname == "/api/overrides" and method == "GET":
                    return self.send_json(200, {"lectureOverrides": get_visible_overrides(conn, user)})

                if pathname == "/api/overrides" and method == "POST":
                    if user["role"] != "teacher":
                        return self.send_json(403, {"error": "Only teachers can cancel or reschedule lectures."})
                    body = self.read_json_body()
                    lid = str(body.get("lectureId") or "").strip()
                    orig_date = str(body.get("originalDate") or "").strip()
                    action = "rescheduled" if body.get("action") == "rescheduled" else "cancelled"
                    l_row = conn.execute("SELECT * FROM lectures WHERE id = ? AND owner_id = ?", (lid, user["id"])).fetchone()
                    if l_row is None:
                        return self.send_json(404, {"error": "Selected lecture was not found."})
                    if not is_valid_date(orig_date):
                        return self.send_json(400, {"error": "Valid original date is required."})
                    nst = str(body.get("newStartTime") or "").strip()
                    net = str(body.get("newEndTime") or "").strip()
                    if action == "rescheduled":
                        if not is_valid_time(nst) or not is_valid_time(net):
                            return self.send_json(400, {"error": "New start and end times are required for rescheduling."})
                        if to_minutes(net) <= to_minutes(nst):
                            return self.send_json(400, {"error": "New end time must be after new start time."})

                    conn.execute("DELETE FROM lecture_overrides WHERE lecture_id = ? AND original_date = ?", (lid, orig_date))
                    oid = new_id("ovr")
                    nd = str(body.get("newDate") or orig_date)
                    if not is_valid_date(nd):
                        nd = orig_date
                    n_room = str(body.get("newClassroom") or l_row["classroom"] or "").strip() if action == "rescheduled" else ""
                    reason = str(body.get("reason") or "").strip()
                    ts = l_row["target_section"] or "ALL"
                    conn.execute(
                        """INSERT INTO lecture_overrides
                           (id, teacher_id, teacher_name, lecture_id, subject, original_date, target_section, action, new_date, new_start_time, new_end_time, new_classroom, reason, created_at)
                           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                        (oid, user["id"], user["name"], lid, l_row["subject"], orig_date, ts, action, nd, nst if action == "rescheduled" else "", net if action == "rescheduled" else "", n_room, reason, utc_now_iso()),
                    )
                    if action == "cancelled":
                        add_notification(
                            conn,
                            target_section=ts,
                            ntype="cancelled",
                            title=f"Lecture Cancelled: {l_row['subject']}",
                            message=f"{l_row['subject']} on {orig_date} has been cancelled by {user['name']}.{' Reason: ' + reason if reason else ''}",
                            ref_date=orig_date,
                        )
                    else:
                        add_notification(
                            conn,
                            target_section=ts,
                            ntype="rescheduled",
                            title=f"Lecture Rescheduled: {l_row['subject']}",
                            message=f"{l_row['subject']} on {orig_date} moved to {nd} ({nst}-{net}) in {n_room or 'TBA'}.{' Note: ' + reason if reason else ''}",
                            ref_date=orig_date,
                        )
                    conn.commit()
                    r = conn.execute("SELECT * FROM lecture_overrides WHERE id = ?", (oid,)).fetchone()
                    return self.send_json(201, {"override": row_override(r)})

                m = re.match(r"^/api/overrides/([a-zA-Z0-9_-]+)$", pathname)
                if m and method == "DELETE":
                    if user["role"] != "teacher":
                        return self.send_json(403, {"error": "Only teachers can remove overrides."})
                    oid = m.group(1)
                    conn.execute("DELETE FROM lecture_overrides WHERE id = ? AND teacher_id = ?", (oid, user["id"]))
                    conn.commit()
                    return self.send_json(200, {"ok": True, "id": oid})

                # ---- NOTIFICATIONS ----
                if pathname == "/api/notifications" and method == "GET":
                    return self.send_json(200, {"notifications": get_visible_notifications(conn, user)})

                if pathname == "/api/notifications/read-all" and method == "POST":
                    for n in get_visible_notifications(conn, user):
                        rb = n["readBy"]
                        if user["id"] not in rb:
                            rb.append(user["id"])
                            conn.execute("UPDATE notifications SET read_by_json = ? WHERE id = ?", (json.dumps(rb), n["id"]))
                    conn.commit()
                    return self.send_json(200, {"ok": True})

                m = re.match(r"^/api/notifications/([a-zA-Z0-9_-]+)/read$", pathname)
                if m and method == "POST":
                    nid = m.group(1)
                    r = conn.execute("SELECT read_by_json FROM notifications WHERE id = ?", (nid,)).fetchone()
                    if r is not None:
                        try:
                            rb = json.loads(r["read_by_json"] or "[]")
                        except Exception:
                            rb = []
                        if user["id"] not in rb:
                            rb.append(user["id"])
                            conn.execute("UPDATE notifications SET read_by_json = ? WHERE id = ?", (json.dumps(rb), nid))
                            conn.commit()
                    return self.send_json(200, {"ok": True})

                # ---- REMINDER STATES (Snooze & Dismiss) ----
                if pathname == "/api/reminders/state" and method == "POST":
                    body = self.read_json_body()
                    key = str(body.get("key") or "").strip()
                    if not key:
                        return self.send_json(400, {"error": "Reminder key is required."})
                    existing = conn.execute("SELECT * FROM reminder_states WHERE user_id = ? AND reminder_key = ?", (user["id"], key)).fetchone()
                    now_iso = utc_now_iso()
                    if existing is None:
                        rid = new_id("rem")
                        sn = body.get("snoozeUntil")
                        dis = 1 if body.get("dismissed") else 0
                        conn.execute(
                            "INSERT INTO reminder_states (id, user_id, reminder_key, snooze_until, dismissed, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
                            (rid, user["id"], key, sn, dis, now_iso),
                        )
                    else:
                        sn = body["snoozeUntil"] if "snoozeUntil" in body else existing["snooze_until"]
                        dis = (1 if body["dismissed"] else 0) if isinstance(body.get("dismissed"), bool) else existing["dismissed"]
                        conn.execute(
                            "UPDATE reminder_states SET snooze_until = ?, dismissed = ?, updated_at = ? WHERE id = ?",
                            (sn, dis, now_iso, existing["id"]),
                        )
                    conn.commit()
                    updated = conn.execute("SELECT * FROM reminder_states WHERE user_id = ? AND reminder_key = ?", (user["id"], key)).fetchone()
                    return self.send_json(200, {"state": row_reminder_state(updated)})

                # ---- REPORTS ----
                if pathname == "/api/reports" and method == "GET":
                    rtype = "monthly" if (query.get("type", ["weekly"])[0] == "monthly") else "weekly"
                    ref_param = query.get("date", [""])[0]
                    ref = datetime.strptime(ref_param, "%Y-%m-%d") if is_valid_date(ref_param) else datetime.now()
                    if rtype == "weekly":
                        start_dt = ref - timedelta(days=ref.weekday())  # Monday start
                        end_dt = start_dt + timedelta(days=6)
                    else:
                        start_dt = ref.replace(day=1)
                        next_month = (start_dt.replace(day=28) + timedelta(days=4)).replace(day=1)
                        end_dt = next_month - timedelta(days=1)
                    rep = build_report(conn, user, start_dt.strftime("%Y-%m-%d"), end_dt.strftime("%Y-%m-%d"))
                    return self.send_json(200, {"type": rtype, "report": rep})

                return self.send_json(404, {"error": f"Unknown API route: {method} {pathname}"})
            finally:
                conn.close()


# ---------------------------------------------------------------------------
# Entry Point
# ---------------------------------------------------------------------------

def main():
    init_db()
    server = ThreadingHTTPServer((HOST, PORT), CampusFlowHandler)
    lan_urls = get_lan_urls(PORT)

    print("")
    print("  ============================================================")
    print("    CampusFlow - Python Backend & SQLite Database Server")
    print("  ============================================================")
    print(f"    This PC:       http://localhost:{PORT}")
    if HOST in ("0.0.0.0", "::", "") and lan_urls:
        for url in lan_urls:
            print(f"    Same Wi-Fi:    {url}")
    print(f"    Database:      {DB_PATH.name} (SQLite WAL mode)")
    print(f"    Frontend:      {FRONTEND_DIR.name}/")
    print("    Press Ctrl+C to stop.")
    print("  ============================================================")
    print("")

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n  Server stopped.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()

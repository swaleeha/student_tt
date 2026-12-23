# CampusFlow — Student Timetable Reminder & Tracker

Simple, clean full-stack architecture with the **entire backend and database in Python** (`app.py`), serving the existing `frontend/` with zero modifications.

---

## Project Structure

```text
student-timetable-tracker/
├── app.py          # Complete Python backend + SQLite database + multi-device server
├── database.db     # Auto-created SQLite database (WAL mode, created on first run)
├── database.json   # Preserved legacy data (auto-imported into database.db once)
├── README.md       # Setup & multi-device guide
└── frontend/       # Existing HTML, CSS & JS frontend (unchanged)
```

---

## How to Run

Requires **Python 3** (no `pip install` needed — uses only Python's standard library).

```powershell
cd C:\Users\ADMIN\.gemini\antigravity\scratch\student-timetable-tracker
python app.py
```

On first run:
- `database.db` (SQLite) is created automatically.
- Your existing accounts and data from `database.json` are automatically imported (password hashes preserved).
- The server starts on `0.0.0.0:3000` so multiple devices can connect immediately.

---

## Link Multiple Devices

### 1. Same Wi-Fi (Phone, Tablet, or Another Laptop)
When you run `python app.py`, the terminal prints:
```text
  This PC:       http://localhost:3000
  Same Wi-Fi:    http://192.168.x.x:3000
```
1. Connect your phone/tablet to the **same Wi-Fi** as the PC running `python app.py`.
2. Open the **Same Wi-Fi** URL printed in the terminal (also available inside **Settings → Link Multiple Devices**).
3. Sign in with the same email and password — changes sync automatically across all devices every 15 seconds via SQLite (`database.db`).
4. If Windows Firewall prompts when Python starts, click **Allow access** for Private networks.

### 2. Over the Internet (Anywhere / Mobile Data + Browser Push Notifications)
- **Quick HTTPS tunnel (Cloudflare Tunnel):**
  ```powershell
  cloudflared tunnel --url http://localhost:3000
  ```
  Share the generated `https://...trycloudflare.com` URL.
- **Cloud hosting (Render / Railway / PythonAnywhere / VPS):**
  - Upload `app.py`, `frontend/` (and `database.db` if keeping existing accounts).
  - Start command: `python app.py`
  - Uses `PORT` environment variable automatically.
  - Because cloud hosts provide HTTPS, **Browser Push Notifications** work on phones too!

---

## Environment Variables (Optional)

| Variable | Default   | Purpose |
|----------|-----------|---------|
| `PORT`   | `3000`    | HTTP server port |
| `HOST`   | `0.0.0.0` | Network interface (`0.0.0.0` for multi-device LAN, `127.0.0.1` for local only) |

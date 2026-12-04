#!/usr/bin/env python3
"""Samadhan Setu static site, account API, and SQLite persistence."""

from datetime import datetime, timezone
import base64
import binascii
from email.utils import parseaddr
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import hashlib
import hmac
import json
import math
import os
from pathlib import Path
import re
import secrets
import sqlite3
from http.cookies import SimpleCookie
import time
from urllib.parse import unquote, urlsplit
import uuid

ROOT = Path(__file__).resolve().parent
DB_PATH = ROOT / "samadhan_setu.db"
PORT = 8000
SESSION_COOKIE = "samadhan_session"
SESSION_SECONDS = 60 * 60 * 24 * 7
PASSWORD_ITERATIONS = 310_000
CATEGORIES = {"Water", "Agriculture", "Healthcare", "Education", "Environment", "Infrastructure", "Other"}
CHALLENGES = {
    "water": "Clean water, close to home",
    "agriculture": "Farms ready for tomorrow",
    "health": "Care that travels further",
    "education": "Every learner belongs",
    "environment": "Protect the places we share",
    "infrastructure": "Infrastructure that connects",
}
CONTRIBUTION_TYPES = {"Mentoring", "Engineering or technology", "Community outreach", "Funding or materials", "Research", "Other"}
CONTRIBUTION_STATUSES = {"pending", "accepted", "declined"}
STATUSES = {"submitted", "reviewing", "approved", "matched", "in_progress", "completed", "rejected"}
STATUS_LABELS = {
    "submitted": "Submitted",
    "reviewing": "Under review",
    "approved": "Approved",
    "matched": "Matched with a team",
    "in_progress": "In progress",
    "completed": "Completed",
    "rejected": "Not approved",
}


def connect_db():
    db = sqlite3.connect(DB_PATH, timeout=10)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    return db


def initialize_database():
    with connect_db() as db:
        db.execute("""CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            email TEXT NOT NULL UNIQUE COLLATE NOCASE,
            password_salt TEXT NOT NULL,
            password_hash TEXT NOT NULL,
            created_at TEXT NOT NULL
        )""")
        db.execute("""CREATE TABLE IF NOT EXISTS administrators (
            admin_id TEXT PRIMARY KEY COLLATE NOCASE,
            password_salt TEXT NOT NULL,
            password_hash TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )""")
        db.execute("""CREATE TABLE IF NOT EXISTS sessions (
            token_hash TEXT PRIMARY KEY,
            user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
            admin_id TEXT REFERENCES administrators(admin_id) ON DELETE CASCADE,
            expires_at INTEGER NOT NULL,
            CHECK ((user_id IS NULL) != (admin_id IS NULL))
        )""")
        db.execute("""CREATE TABLE IF NOT EXISTS reports (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            location TEXT NOT NULL,
            category TEXT NOT NULL,
            description TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'submitted',
            created_at TEXT NOT NULL,
            latitude REAL,
            longitude REAL,
            photo BLOB,
            photo_mime TEXT,
            user_id INTEGER REFERENCES users(id) ON DELETE SET NULL
        )""")
        db.execute("""CREATE TABLE IF NOT EXISTS report_status_history (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
            status TEXT NOT NULL,
            note TEXT NOT NULL,
            changed_by TEXT NOT NULL,
            changed_at TEXT NOT NULL
        )""")
        db.execute("""CREATE TABLE IF NOT EXISTS contributions (
            id TEXT PRIMARY KEY,
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            challenge_id TEXT NOT NULL,
            challenge_title TEXT NOT NULL,
            contribution_type TEXT NOT NULL,
            message TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'pending',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )""")
        db.execute("""CREATE TABLE IF NOT EXISTS university_verifications (
            id TEXT PRIMARY KEY,
            user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
            representative_name TEXT NOT NULL,
            institution_name TEXT NOT NULL,
            institution_email TEXT NOT NULL,
            role TEXT NOT NULL,
            department TEXT NOT NULL,
            website TEXT NOT NULL,
            collaboration TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'pending',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )""")
        columns = {row[1] for row in db.execute("PRAGMA table_info(reports)")}
        for name, sql_type in (("latitude", "REAL"), ("longitude", "REAL"), ("photo", "BLOB"), ("photo_mime", "TEXT"), ("user_id", "INTEGER REFERENCES users(id) ON DELETE SET NULL")):
            if name not in columns:
                db.execute(f"ALTER TABLE reports ADD COLUMN {name} {sql_type}")
        db.execute("CREATE INDEX IF NOT EXISTS reports_user_created ON reports(user_id, created_at DESC)")
        db.execute("CREATE INDEX IF NOT EXISTS report_history_created ON report_status_history(report_id, changed_at ASC)")
        db.execute("""INSERT INTO report_status_history (report_id, status, note, changed_by, changed_at)
            SELECT r.id, r.status, 'Current status', 'system', r.created_at FROM reports r
            WHERE NOT EXISTS (SELECT 1 FROM report_status_history h WHERE h.report_id=r.id)""")
        db.execute("CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at)")
        db.execute("CREATE INDEX IF NOT EXISTS contributions_user_created ON contributions(user_id, created_at DESC)")
        db.execute("CREATE INDEX IF NOT EXISTS contributions_status ON contributions(status, created_at DESC)")
        db.execute("CREATE INDEX IF NOT EXISTS university_verifications_status ON university_verifications(status, created_at DESC)")
        db.execute("DELETE FROM sessions WHERE expires_at < ?", (int(time.time()),))
        admin_id = os.environ.get("SAMADHAN_ADMIN_ID", "").strip()
        admin_password = os.environ.get("SAMADHAN_ADMIN_PASSWORD", "")
        if admin_id and admin_password:
            if len(admin_password) < 14:
                raise RuntimeError("SAMADHAN_ADMIN_PASSWORD must be at least 14 characters.")
            salt, hashed = hash_password(admin_password)
            db.execute("""INSERT INTO administrators (admin_id, password_salt, password_hash, updated_at)
                VALUES (?, ?, ?, ?) ON CONFLICT(admin_id) DO UPDATE SET
                password_salt=excluded.password_salt, password_hash=excluded.password_hash, updated_at=excluded.updated_at""",
                (admin_id, salt, hashed, utc_now()))


def utc_now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def hash_password(password, salt=None):
    salt = salt or secrets.token_bytes(16)
    result = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, PASSWORD_ITERATIONS)
    return salt.hex(), result.hex()


def verify_password(password, salt_hex, expected_hash):
    try:
        _, candidate = hash_password(password, bytes.fromhex(salt_hex))
    except (ValueError, TypeError):
        return False
    return hmac.compare_digest(candidate, expected_hash)


def clean_text(value, field, max_length):
    if not isinstance(value, str):
        raise ValueError(f"{field} is required.")
    value = value.strip()
    if not value:
        raise ValueError(f"{field} is required.")
    if len(value) > max_length:
        raise ValueError(f"{field} must be {max_length} characters or fewer.")
    return value


def parse_coordinate(value, name, minimum, maximum):
    if value in (None, ""):
        return None
    try:
        coordinate = float(value)
    except (TypeError, ValueError):
        raise ValueError(f"{name} must be a number.") from None
    if not math.isfinite(coordinate) or not minimum <= coordinate <= maximum:
        raise ValueError(f"{name} is outside the valid range.")
    return coordinate


def decode_photo(value):
    if value in (None, ""):
        return None, None
    if not isinstance(value, str) or "," not in value:
        raise ValueError("The attached photo is invalid.")
    header, encoded = value.split(",", 1)
    mime = header.removeprefix("data:").removesuffix(";base64")
    if mime not in {"image/jpeg", "image/png", "image/webp"}:
        raise ValueError("Attach a JPEG, PNG, or WebP photo.")
    photo = base64.b64decode(encoded, validate=True)
    signatures = {
        "image/jpeg": photo.startswith(b"\xff\xd8\xff"),
        "image/png": photo.startswith(b"\x89PNG\r\n\x1a\n"),
        "image/webp": len(photo) >= 12 and photo.startswith(b"RIFF") and photo[8:12] == b"WEBP",
    }
    if not signatures[mime] or len(photo) > 5_000_000:
        raise ValueError("The photo is invalid or too large. Choose another photo.")
    return photo, mime


def validate_email(value):
    email = clean_text(value, "Email", 254).lower()
    if parseaddr(email)[1] != email or "@" not in email or email.startswith("@") or email.endswith("@"):
        raise ValueError("Enter a valid email address.")
    return email


def new_session(db, *, user_id=None, admin_id=None):
    raw_token = secrets.token_urlsafe(32)
    token_hash = hashlib.sha256(raw_token.encode()).hexdigest()
    db.execute("INSERT INTO sessions (token_hash, user_id, admin_id, expires_at) VALUES (?, ?, ?, ?)",
               (token_hash, user_id, admin_id, int(time.time()) + SESSION_SECONDS))
    return raw_token


class SamadhanHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def end_headers(self):
        # Keep account pages and their scripts fresh after local updates.
        if Path(urlsplit(self.path).path).suffix in {".html", ".js", ".css"}:
            self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def send_json(self, status, payload, extra_headers=None):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for key, value in (extra_headers or {}).items():
            self.send_header(key, value)
        self.end_headers()
        self.wfile.write(body)

    def read_json(self, maximum=8_000_000):
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0 or length > maximum:
            raise ValueError("Please send a valid request.")
        payload = json.loads(self.rfile.read(length))
        if not isinstance(payload, dict):
            raise ValueError("Please send a valid request.")
        return payload

    def cookie_value(self, name):
        cookies = SimpleCookie()
        try:
            cookies.load(self.headers.get("Cookie", ""))
            return cookies[name].value if name in cookies else None
        except Exception:
            return None

    def current_session(self):
        raw_token = self.cookie_value(SESSION_COOKIE)
        if not raw_token:
            return None
        token_hash = hashlib.sha256(raw_token.encode()).hexdigest()
        with connect_db() as db:
            row = db.execute("""SELECT s.user_id, s.admin_id, u.name, u.email
                FROM sessions s LEFT JOIN users u ON u.id=s.user_id
                WHERE s.token_hash=? AND s.expires_at>?""", (token_hash, int(time.time()))).fetchone()
        if not row:
            return None
        if row["admin_id"]:
            return {"role": "admin", "adminId": row["admin_id"]}
        return {"role": "user", "userId": row["user_id"], "name": row["name"], "email": row["email"]}

    def session_cookie(self, token, max_age=SESSION_SECONDS):
        secure = "; Secure" if self.headers.get("X-Forwarded-Proto", "").lower() == "https" else ""
        return f"{SESSION_COOKIE}={token}; Path=/; HttpOnly; SameSite=Strict; Max-Age={max_age}{secure}"

    def require_same_origin(self):
        origin = self.headers.get("Origin")
        if origin and urlsplit(origin).netloc != self.headers.get("Host"):
            raise PermissionError("Request origin is not allowed.")

    def route_not_found(self):
        self.send_json(404, {"error": "API endpoint not found."})

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == "/api/health":
            self.send_json(200, {"ok": True, "database": "sqlite"})
            return
        if path == "/api/me":
            session = self.current_session()
            if not session:
                self.send_json(401, {"error": "Please sign in."})
                return
            self.send_json(200, {"user": session})
            return
        if path == "/api/my/reports":
            session = self.current_session()
            if not session or session["role"] != "user":
                self.send_json(401, {"error": "Please sign in with a user account."})
                return
            with connect_db() as db:
                rows = db.execute("""SELECT id, location, category, description, status, created_at,
                    latitude, longitude, photo_mime FROM reports WHERE user_id=? ORDER BY created_at DESC""",
                    (session["userId"],)).fetchall()
                reports = []
                for row in rows:
                    report = dict(row) | {"hasPhoto": bool(row["photo_mime"])}
                    report["history"] = [dict(event) for event in db.execute(
                        "SELECT status, note, changed_by, changed_at FROM report_status_history WHERE report_id=? ORDER BY id ASC",
                        (row["id"],)).fetchall()]
                    reports.append(report)
            self.send_json(200, {"reports": reports})
            return
        if path == "/api/admin/reports":
            session = self.current_session()
            if not session or session["role"] != "admin":
                self.send_json(403, {"error": "Admin sign-in is required."})
                return
            with connect_db() as db:
                rows = db.execute("""SELECT r.id, r.name, r.location, r.category, r.description, r.status,
                    r.created_at, r.latitude, r.longitude, r.photo_mime, u.email FROM reports r
                    LEFT JOIN users u ON u.id=r.user_id ORDER BY r.created_at DESC""").fetchall()
            self.send_json(200, {"reports": [dict(row) | {"hasPhoto": bool(row["photo_mime"])} for row in rows]})
            return
        if path == "/api/my/contributions":
            session = self.current_session()
            if not session or session["role"] != "user":
                self.send_json(401, {"error": "Please sign in with a user account."})
                return
            with connect_db() as db:
                rows = db.execute("""SELECT id, challenge_id, challenge_title, contribution_type, message,
                    status, created_at, updated_at FROM contributions WHERE user_id=? ORDER BY created_at DESC""",
                    (session["userId"],)).fetchall()
            self.send_json(200, {"contributions": [dict(row) for row in rows]})
            return
        if path == "/api/my/university-verification":
            session = self.current_session()
            if not session or session["role"] != "user":
                self.send_json(401, {"error": "Please sign in with a user account."})
                return
            with connect_db() as db:
                row = db.execute("""SELECT id, institution_name, institution_email, role, department,
                    website, collaboration, status, created_at, updated_at FROM university_verifications
                    WHERE user_id=?""", (session["userId"],)).fetchone()
            self.send_json(200, {"request": dict(row) if row else None})
            return
        if path == "/api/admin/universities":
            session = self.current_session()
            if not session or session["role"] != "admin":
                self.send_json(403, {"error": "Admin sign-in is required."})
                return
            with connect_db() as db:
                rows = db.execute("""SELECT v.id, v.representative_name, v.institution_name,
                    v.institution_email, v.role, v.department, v.website, v.collaboration, v.status,
                    v.created_at, v.updated_at, u.email AS account_email FROM university_verifications v
                    JOIN users u ON u.id=v.user_id ORDER BY v.created_at DESC""").fetchall()
            self.send_json(200, {"requests": [dict(row) for row in rows]})
            return
        if path == "/api/admin/contributions":
            session = self.current_session()
            if not session or session["role"] != "admin":
                self.send_json(403, {"error": "Admin sign-in is required."})
                return
            with connect_db() as db:
                rows = db.execute("""SELECT c.id, c.challenge_id, c.challenge_title, c.contribution_type,
                    c.message, c.status, c.created_at, u.name, u.email FROM contributions c
                    JOIN users u ON u.id=c.user_id ORDER BY c.created_at DESC""").fetchall()
            self.send_json(200, {"contributions": [dict(row) for row in rows]})
            return
        photo_match = re.fullmatch(r"/api/reports/(SS-[A-F0-9]{8})/photo", path)
        if photo_match:
            session = self.current_session()
            if not session:
                self.send_json(401, {"error": "Please sign in."})
                return
            with connect_db() as db:
                report = db.execute("SELECT user_id, photo, photo_mime FROM reports WHERE id=?", (photo_match.group(1),)).fetchone()
            permitted = report and (session["role"] == "admin" or report["user_id"] == session["userId"])
            if not permitted or not report["photo"]:
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header("Content-Type", report["photo_mime"])
            self.send_header("Content-Length", str(len(report["photo"])))
            self.send_header("Cache-Control", "private, no-store")
            self.end_headers()
            self.wfile.write(report["photo"])
            return
        if path.startswith("/api/"):
            self.route_not_found()
            return
        if Path(unquote(path)).name in {DB_PATH.name, "server.py"}:
            self.send_error(404)
            return
        super().do_GET()

    def do_POST(self):
        path = urlsplit(self.path).path
        if path in {"/api/register", "/api/login", "/api/admin/login", "/api/logout", "/api/reports", "/api/contributions", "/api/university-verification"}:
            try:
                self.require_same_origin()
            except PermissionError as error:
                self.send_json(403, {"error": str(error)})
                return
        try:
            if path == "/api/register":
                self.register_user()
            elif path == "/api/login":
                self.login_user()
            elif path == "/api/admin/login":
                self.login_admin()
            elif path == "/api/logout":
                self.logout()
            elif path == "/api/reports":
                self.create_report()
            elif path == "/api/contributions":
                self.create_contribution()
            elif path == "/api/university-verification":
                self.create_university_verification()
            else:
                self.route_not_found()
        except (ValueError, json.JSONDecodeError, binascii.Error) as error:
            self.send_json(400, {"error": str(error)})
        except sqlite3.IntegrityError:
            self.send_json(409, {"error": "That email is already registered."})
        except sqlite3.Error:
            self.send_json(500, {"error": "A database error occurred. Please try again."})

    def do_PATCH(self):
        path = urlsplit(self.path).path
        try:
            self.require_same_origin()
        except PermissionError as error:
            self.send_json(403, {"error": str(error)})
            return
        report_prefix = "/api/admin/reports/"
        contribution_prefix = "/api/admin/contributions/"
        university_prefix = "/api/admin/universities/"
        if not path.startswith(report_prefix) and not path.startswith(contribution_prefix) and not path.startswith(university_prefix):
            self.route_not_found()
            return
        session = self.current_session()
        if not session or session["role"] != "admin":
            self.send_json(403, {"error": "Admin sign-in is required."})
            return
        try:
            data = self.read_json(2_000)
            if path.startswith(report_prefix):
                record_id = path[len(report_prefix):]
                status = clean_text(data.get("status"), "Status", 30)
                if status not in STATUSES:
                    raise ValueError("Choose a valid report status.")
                note = data.get("note", "")
                if not isinstance(note, str) or len(note.strip()) > 500:
                    raise ValueError("Update note must be 500 characters or fewer.")
                note = note.strip()
                now = utc_now()
                with connect_db() as db:
                    previous = db.execute("SELECT status FROM reports WHERE id=?", (record_id,)).fetchone()
                    if not previous:
                        self.send_json(404, {"error": "Report not found."})
                        return
                    cursor = db.execute("UPDATE reports SET status=? WHERE id=?", (status, record_id))
                    if status != previous["status"] or note:
                        event_note = note or STATUS_LABELS[status]
                        db.execute("""INSERT INTO report_status_history
                            (report_id, status, note, changed_by, changed_at) VALUES (?, ?, ?, ?, ?)""",
                            (record_id, status, event_note, session["adminId"], now))
                entity = "Report"
            elif path.startswith(contribution_prefix):
                record_id = path[len(contribution_prefix):]
                status = clean_text(data.get("status"), "Status", 30)
                if status not in CONTRIBUTION_STATUSES:
                    raise ValueError("Choose a valid offer status.")
                with connect_db() as db:
                    cursor = db.execute("UPDATE contributions SET status=?, updated_at=? WHERE id=?",
                                        (status, utc_now(), record_id))
                entity = "Offer"
            else:
                record_id = path[len(university_prefix):]
                status = clean_text(data.get("status"), "Status", 30)
                if status not in {"pending", "approved", "rejected"}:
                    raise ValueError("Choose a valid university verification status.")
                with connect_db() as db:
                    cursor = db.execute("UPDATE university_verifications SET status=?, updated_at=? WHERE id=?",
                                        (status, utc_now(), record_id))
                entity = "University verification"
            if not cursor.rowcount:
                self.send_json(404, {"error": f"{entity} not found."})
                return
            label = STATUS_LABELS[status] if status in STATUS_LABELS else {"pending": "Under review", "accepted": "Accepted", "declined": "Not selected", "approved": "Verified", "rejected": "Not approved"}[status]
            self.send_json(200, {"id": record_id, "status": status, "label": label})
        except (ValueError, json.JSONDecodeError) as error:
            self.send_json(400, {"error": str(error)})
        except sqlite3.Error:
            self.send_json(500, {"error": "The report could not be updated."})

    def register_user(self):
        data = self.read_json(4_000)
        name = clean_text(data.get("name"), "Name", 100)
        email = validate_email(data.get("email"))
        password = data.get("password")
        if not isinstance(password, str) or len(password) < 8 or len(password) > 256:
            raise ValueError("Password must be between 8 and 256 characters.")
        salt, hashed = hash_password(password)
        with connect_db() as db:
            cursor = db.execute("INSERT INTO users (name, email, password_salt, password_hash, created_at) VALUES (?, ?, ?, ?, ?)",
                                (name, email, salt, hashed, utc_now()))
            user_id = cursor.lastrowid
            token = new_session(db, user_id=user_id)
        self.send_json(201, {"user": {"role": "user", "userId": user_id, "name": name, "email": email}},
                       {"Set-Cookie": self.session_cookie(token)})

    def login_user(self):
        data = self.read_json(4_000)
        email = validate_email(data.get("email"))
        password = data.get("password")
        if not isinstance(password, str):
            raise ValueError("Email or password is incorrect.")
        with connect_db() as db:
            user = db.execute("SELECT * FROM users WHERE email=? COLLATE NOCASE", (email,)).fetchone()
            if not user or not verify_password(password, user["password_salt"], user["password_hash"]):
                self.send_json(401, {"error": "Email or password is incorrect."})
                return
            token = new_session(db, user_id=user["id"])
        self.send_json(200, {"user": {"role": "user", "userId": user["id"], "name": user["name"], "email": user["email"]}},
                       {"Set-Cookie": self.session_cookie(token)})

    def login_admin(self):
        data = self.read_json(4_000)
        admin_id = clean_text(data.get("adminId"), "Admin ID", 100)
        password = data.get("password")
        if not isinstance(password, str):
            raise ValueError("Admin ID or password is incorrect.")
        with connect_db() as db:
            admin = db.execute("SELECT * FROM administrators WHERE admin_id=? COLLATE NOCASE", (admin_id,)).fetchone()
            if not admin or not verify_password(password, admin["password_salt"], admin["password_hash"]):
                self.send_json(401, {"error": "Admin ID or password is incorrect."})
                return
            token = new_session(db, admin_id=admin["admin_id"])
        self.send_json(200, {"user": {"role": "admin", "adminId": admin["admin_id"]}},
                       {"Set-Cookie": self.session_cookie(token)})

    def logout(self):
        raw_token = self.cookie_value(SESSION_COOKIE)
        if raw_token:
            token_hash = hashlib.sha256(raw_token.encode()).hexdigest()
            with connect_db() as db:
                db.execute("DELETE FROM sessions WHERE token_hash=?", (token_hash,))
        self.send_json(200, {"ok": True}, {"Set-Cookie": self.session_cookie("", 0)})

    def create_report(self):
        session = self.current_session()
        if not session or session["role"] != "user":
            self.send_json(401, {"error": "Sign in with a user account before submitting a report."})
            return
        data = self.read_json()
        name = session["name"]
        location = clean_text(data.get("location"), "Community or district", 160)
        category = clean_text(data.get("category"), "Category", 40)
        description = clean_text(data.get("description"), "Description", 3000)
        if category not in CATEGORIES:
            raise ValueError("Please choose a valid issue area.")
        if len(description) < 12:
            raise ValueError("Description must be at least 12 characters.")
        latitude = parse_coordinate(data.get("latitude"), "Latitude", -90, 90)
        longitude = parse_coordinate(data.get("longitude"), "Longitude", -180, 180)
        if (latitude is None) != (longitude is None):
            raise ValueError("Both location coordinates are required.")
        if latitude is None:
            raise ValueError("Your current location is required to submit a report.")
        photo, photo_mime = decode_photo(data.get("photo", ""))
        report_id = f"SS-{uuid.uuid4().hex[:8].upper()}"
        created_at = utc_now()
        with connect_db() as db:
            db.execute("""INSERT INTO reports (id, user_id, name, location, category, description,
                created_at, latitude, longitude, photo, photo_mime) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (report_id, session["userId"], name, location, category, description, created_at,
                 latitude, longitude, photo, photo_mime))
            db.execute("""INSERT INTO report_status_history (report_id, status, note, changed_by, changed_at)
                VALUES (?, 'submitted', 'Report submitted', 'system', ?)""", (report_id, created_at))
        self.send_json(201, {"id": report_id, "createdAt": created_at, "status": "submitted"})

    def create_contribution(self):
        session = self.current_session()
        if not session or session["role"] != "user":
            self.send_json(401, {"error": "Sign in with a user account before offering to help."})
            return
        data = self.read_json(10_000)
        challenge_id = clean_text(data.get("challengeId"), "Challenge", 40)
        if challenge_id not in CHALLENGES:
            raise ValueError("Choose a valid challenge.")
        contribution_type = clean_text(data.get("contributionType"), "Contribution type", 50)
        if contribution_type not in CONTRIBUTION_TYPES:
            raise ValueError("Choose a valid way to contribute.")
        message = clean_text(data.get("message"), "Offer details", 2000)
        if len(message) < 12:
            raise ValueError("Please add at least 12 characters about how you can help.")
        contribution_id = f"CO-{uuid.uuid4().hex[:8].upper()}"
        now = utc_now()
        with connect_db() as db:
            db.execute("""INSERT INTO contributions (id, user_id, challenge_id, challenge_title,
                contribution_type, message, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                (contribution_id, session["userId"], challenge_id, CHALLENGES[challenge_id], contribution_type, message, now, now))
        self.send_json(201, {"id": contribution_id, "status": "pending", "createdAt": now})

    def create_university_verification(self):
        session = self.current_session()
        if not session or session["role"] != "user":
            self.send_json(401, {"error": "Sign in with a user account before requesting university verification."})
            return
        data = self.read_json(8_000)
        representative_name = clean_text(data.get("representativeName"), "Your name", 100)
        institution_name = clean_text(data.get("institutionName"), "University or institution", 180)
        institution_email = validate_email(data.get("institutionEmail"))
        role = clean_text(data.get("role"), "Role", 40)
        if role not in {"Student", "Faculty", "Researcher", "University administrator", "Other"}:
            raise ValueError("Choose a valid university role.")
        department = clean_text(data.get("department"), "Department or faculty", 140)
        website = clean_text(data.get("website"), "Institution website", 300)
        website_parts = urlsplit(website)
        if website_parts.scheme not in {"https", "http"} or not website_parts.hostname:
            raise ValueError("Enter a valid institution website starting with https://.")
        collaboration = clean_text(data.get("collaboration"), "Collaboration details", 1500)
        if len(collaboration) < 20:
            raise ValueError("Please provide at least 20 characters about your collaboration idea.")
        request_id = f"UV-{uuid.uuid4().hex[:8].upper()}"
        now = utc_now()
        with connect_db() as db:
            db.execute("""INSERT INTO university_verifications
                (id, user_id, representative_name, institution_name, institution_email, role,
                 department, website, collaboration, status, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
                ON CONFLICT(user_id) DO UPDATE SET id=excluded.id,
                 representative_name=excluded.representative_name, institution_name=excluded.institution_name,
                 institution_email=excluded.institution_email, role=excluded.role, department=excluded.department,
                 website=excluded.website, collaboration=excluded.collaboration, status='pending',
                 created_at=excluded.created_at, updated_at=excluded.updated_at""",
                (request_id, session["userId"], representative_name, institution_name, institution_email,
                 role, department, website, collaboration, now, now))
        self.send_json(201, {"request": {"id": request_id, "institution_name": institution_name,
            "institution_email": institution_email, "role": role, "department": department,
            "website": website, "collaboration": collaboration, "status": "pending",
            "created_at": now, "updated_at": now}})

    def log_message(self, format, *args):
        super().log_message(format, *args)


if __name__ == "__main__":
    initialize_database()
    server = ThreadingHTTPServer(("127.0.0.1", PORT), SamadhanHandler)
    print(f"Samadhan Setu running at http://127.0.0.1:{PORT}")
    print(f"SQLite database: {DB_PATH}")
    if not (os.environ.get("SAMADHAN_ADMIN_ID") and os.environ.get("SAMADHAN_ADMIN_PASSWORD")):
        print("Admin login is not configured. Set SAMADHAN_ADMIN_ID and SAMADHAN_ADMIN_PASSWORD before starting.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nServer stopped.")
    finally:
        server.server_close()

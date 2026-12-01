"""
api/operational_db.py

Operational Relational Database Engine for the Urban Service Resolution Platform.
Uses standard library sqlite3 with WAL mode, foreign keys, and connection pooling.
Stores new complaints, user accounts, status audit history, notifications, and feedback.
Completely decoupled from the read-only DuckDB historical archive.
"""

import sqlite3
import os
import re
import json
import hashlib
import secrets
import threading
from pathlib import Path
from datetime import datetime
from typing import Optional, List, Dict, Any, Tuple

# Database file location in data/ (used when DATABASE_URL is unset)
DB_DIR = Path(__file__).resolve().parent.parent / "data"
DB_DIR.mkdir(parents=True, exist_ok=True)
DB_PATH = DB_DIR / "operational.db"

_PG_POOL = None
_PG_POOL_LOCK = threading.Lock()


def get_database_url() -> str:
    """Return configured PostgreSQL DATABASE_URL, or empty string for local SQLite."""
    return os.environ.get("DATABASE_URL", "").strip()


def is_postgres() -> bool:
    """Return True when DATABASE_URL is configured for PostgreSQL."""
    return bool(get_database_url())


def is_unique_violation(exc: Exception) -> bool:
    """Detect unique constraint violations across both SQLite and PostgreSQL."""
    msg = str(exc).lower()
    return (
        "unique constraint failed" in msg
        or "duplicate key value violates unique constraint" in msg
    )


class _FlexRow(dict):
    """Dict row that also supports integer positional indexing like sqlite3.Row."""

    def __getitem__(self, key):
        if isinstance(key, int):
            return list(self.values())[key]
        return super().__getitem__(key)


def _flex_row_factory(cursor):
    if cursor.description is None:
        return None
    cols = [desc[0] for desc in cursor.description]

    def make_row(values):
        return _FlexRow(zip(cols, values))

    return make_row


def translate_sql_for_postgres(sql: str) -> str:
    """Convert SQLite-style ? placeholders and INSERT OR IGNORE into PostgreSQL syntax."""
    out: List[str] = []
    in_single_quote = False
    i = 0
    n = len(sql)
    while i < n:
        ch = sql[i]
        if ch == "'":
            out.append(ch)
            if in_single_quote and i + 1 < n and sql[i + 1] == "'":
                out.append("'")
                i += 2
                continue
            in_single_quote = not in_single_quote
        elif ch == "?" and not in_single_quote:
            out.append("%s")
        else:
            out.append(ch)
        i += 1

    translated = "".join(out)
    if re.search(r"\bINSERT\s+OR\s+IGNORE\s+INTO\b", translated, re.IGNORECASE):
        translated = re.sub(
            r"\bINSERT\s+OR\s+IGNORE\s+INTO\b",
            "INSERT INTO",
            translated,
            flags=re.IGNORECASE,
        )
        stripped = translated.rstrip()
        has_semi = stripped.endswith(";")
        body = stripped[:-1].rstrip() if has_semi else stripped
        if not re.search(r"\bON\s+CONFLICT\b", body, re.IGNORECASE):
            body = f"{body} ON CONFLICT DO NOTHING"
        translated = f"{body};" if has_semi else body
    return translated


class PGCursorWrapper:
    """Cursor wrapper translating SQLite-style queries for psycopg v3."""

    def __init__(self, cursor):
        self._cursor = cursor
        self.lastrowid = None

    def execute(self, sql: str, params: Any = None):
        pg_sql = translate_sql_for_postgres(sql)
        self._cursor.execute(pg_sql, params if params is not None else ())
        return self

    def executemany(self, sql: str, seq_of_params: Any):
        pg_sql = translate_sql_for_postgres(sql)
        self._cursor.executemany(pg_sql, seq_of_params)
        return self

    def fetchone(self):
        return self._cursor.fetchone()

    def fetchall(self):
        return self._cursor.fetchall()

    @property
    def rowcount(self):
        return self._cursor.rowcount

    @property
    def description(self):
        return self._cursor.description

    def close(self):
        self._cursor.close()


class PGConnectionWrapper:
    """Connection wrapper matching sqlite3.Connection transaction and close semantics."""

    def __init__(self, pool, conn):
        self._pool = pool
        self._conn = conn
        self._tx_stack: List[Any] = []
        self._closed = False

    def cursor(self) -> PGCursorWrapper:
        return PGCursorWrapper(self._conn.cursor())

    def execute(self, sql: str, params: Any = None) -> PGCursorWrapper:
        cur = self.cursor()
        cur.execute(sql, params)
        return cur

    def executemany(self, sql: str, seq_of_params: Any) -> PGCursorWrapper:
        cur = self.cursor()
        cur.executemany(sql, seq_of_params)
        return cur

    def commit(self) -> None:
        self._conn.commit()

    def rollback(self) -> None:
        self._conn.rollback()

    def close(self) -> None:
        if not self._closed:
            self._closed = True
            self._pool.putconn(self._conn)

    def __enter__(self):
        tx = self._conn.transaction()
        tx.__enter__()
        self._tx_stack.append(tx)
        return self

    def __exit__(self, exc_type, exc_val, exc_tb):
        tx = self._tx_stack.pop()
        return tx.__exit__(exc_type, exc_val, exc_tb)


def _get_pg_pool():
    global _PG_POOL
    if _PG_POOL is not None:
        return _PG_POOL
    with _PG_POOL_LOCK:
        if _PG_POOL is None:
            from psycopg_pool import ConnectionPool

            db_url = get_database_url()
            min_size = int(os.environ.get("DB_POOL_MIN", "1"))
            max_size = int(os.environ.get("DB_POOL_MAX", "5"))
            kwargs: Dict[str, Any] = {
                "row_factory": _flex_row_factory,
                "prepare_threshold": None,
            }
            if (
                "sslmode=" not in db_url.lower()
                and "localhost" not in db_url.lower()
                and "127.0.0.1" not in db_url
            ):
                kwargs["sslmode"] = "require"
            _PG_POOL = ConnectionPool(
                conninfo=db_url,
                min_size=min_size,
                max_size=max_size,
                kwargs=kwargs,
                open=True,
            )
    return _PG_POOL


def insert_returning_id(cursor: Any, sql: str, params: Any = None) -> int:
    """Execute an INSERT statement and return the generated row id on both SQLite and PostgreSQL."""
    if is_postgres():
        cleaned = sql.rstrip().rstrip(";")
        if not re.search(r"\bRETURNING\b", cleaned, re.IGNORECASE):
            cleaned = f"{cleaned} RETURNING id;"
        cursor.execute(cleaned, params if params is not None else ())
        row = cursor.fetchone()
        return int(row["id"] if isinstance(row, dict) else row[0])
    cursor.execute(sql, params if params is not None else ())
    return int(cursor.lastrowid)


def get_db_connection():
    """Create a connection to PostgreSQL (when DATABASE_URL is set) or local SQLite."""
    if is_postgres():
        pool = _get_pg_pool()
        return PGConnectionWrapper(pool, pool.getconn())
    conn = sqlite3.connect(str(DB_PATH), timeout=15.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA journal_mode = WAL;")
    conn.execute("PRAGMA synchronous = NORMAL;")
    return conn


# --------------------------------------------------
# PASSWORD HASHING (Standard Library PBKDF2-HMAC-SHA256)
# --------------------------------------------------

def hash_password(password: str) -> str:
    """Hash password with secure salt using standard library hashlib."""
    salt = secrets.token_hex(16)
    key = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        salt.encode("utf-8"),
        iterations=100000
    )
    return f"{salt}${key.hex()}"


def verify_password(password: str, hashed_value: str) -> bool:
    """Verify plain password against stored salt$hash."""
    try:
        parts = hashed_value.split("$")
        if len(parts) != 2:
            return False
        salt, expected_hash = parts
        key = hashlib.pbkdf2_hmac(
            "sha256",
            password.encode("utf-8"),
            salt.encode("utf-8"),
            iterations=100000
        )
        return secrets.compare_digest(key.hex(), expected_hash)
    except Exception:
        return False


CONFIGURED_DEPARTMENTS = [
    {
        "code": "DSNY",
        "name": "Department of Sanitation",
        "agency_name": "Department of Sanitation",
        "description": "Trash collection, illegal dumping, street sweeping, and recycling enforcement.",
        "contact": "212-555-0144"
    },
    {
        "code": "DOT",
        "name": "Department of Transportation",
        "agency_name": "Department of Transportation",
        "description": "Potholes, cave-ins, traffic signals, crosswalks, bridge and highway repairs.",
        "contact": "212-555-0188"
    },
    {
        "code": "NYPD",
        "name": "New York City Police Department",
        "agency_name": "New York City Police Department",
        "description": "Blocked hydrants, illegal parking obstruction, noise violations, traffic safety.",
        "contact": "212-555-0155"
    },
    {
        "code": "DEP",
        "name": "Department of Environmental Protection",
        "agency_name": "Department of Environmental Protection",
        "description": "Hydrant leaks, water pressure, hazardous odors, sewer catch-basin backups.",
        "contact": "212-555-0177"
    },
    {
        "code": "DOB",
        "name": "Department of Buildings",
        "agency_name": "Department of Buildings",
        "description": "Structural safety, unpermitted construction, scaffolding hazards, elevator maintenance.",
        "contact": "212-555-0120"
    },
    {
        "code": "DPR",
        "name": "Department of Parks and Recreation",
        "agency_name": "Department of Parks and Recreation",
        "description": "Downed tree limbs, park pathways, playground maintenance, public green spaces.",
        "contact": "212-555-0130"
    }
]

CANONICAL_CATEGORY_CATALOG = [
    {
        "category": "Dirty Conditions",
        "ml_agency": "DSNY",
        "ml_agency_name": "Department of Sanitation",
        "details": ["Trash / Illegal Dumping", "Dumpster Overflow", "Litter Basket Full", "Dead Animal"],
    },
    {
        "category": "Illegal Parking",
        "ml_agency": "NYPD",
        "ml_agency_name": "New York City Police Department",
        "details": ["Blocked Hydrant", "Blocked Crosswalk", "Double Parked", "Commercial Overnight Parking"],
    },
    {
        "category": "Street Condition",
        "ml_agency": "DOT",
        "ml_agency_name": "Department of Transportation",
        "details": ["Pothole Emergency", "Cave-in", "Rough Street", "Missing Manhole Cover"],
    },
    {
        "category": "Noise - Residential",
        "ml_agency": "NYPD",
        "ml_agency_name": "New York City Police Department",
        "details": ["Loud Music/Party", "Banging/Pounding", "Barking Dog"],
    },
    {
        "category": "Water Maintenance",
        "ml_agency": "DEP",
        "ml_agency_name": "Department of Environmental Protection",
        "details": ["Leak (Hydrant)", "No Water", "Low Water Pressure", "Water Main Break"],
    },
    {
        "category": "Sidewalk Condition",
        "ml_agency": "DOT",
        "ml_agency_name": "Department of Transportation",
        "details": ["Broken Sidewalk", "Raised Sidewalk Slab", "Missing Curb"],
    },
]

DEFAULT_CATEGORY_MAPPINGS = [
    ("Dirty Conditions", "DSNY"),
    ("Illegal Parking", "NYPD"),
    ("Street Condition", "DOT"),
    ("Noise - Residential", "NYPD"),
    ("Water Maintenance", "DEP"),
    ("Sidewalk Condition", "DOT"),
]


# --------------------------------------------------
# DATABASE INITIALIZATION & SCHEMA
# --------------------------------------------------

def init_postgres_schema(seed_defaults: bool = True):
    """Create all 19 tables, indexes, and optional default seeds in PostgreSQL."""
    conn = get_db_connection()
    try:
        with conn:
            conn.execute("""
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
                email TEXT UNIQUE NOT NULL,
                password_hash TEXT NOT NULL,
                full_name TEXT NOT NULL,
                role TEXT NOT NULL CHECK(role IN ('citizen', 'staff', 'admin', 'super_admin')),
                department TEXT,
                phone TEXT,
                city TEXT,
                ward TEXT,
                public_alias TEXT,
                leaderboard_consent INTEGER NOT NULL DEFAULT 0,
                is_active INTEGER NOT NULL DEFAULT 1,
                must_change_password INTEGER NOT NULL DEFAULT 0,
                token_version INTEGER NOT NULL DEFAULT 1,
                last_login_at TEXT,
                admin_permissions TEXT DEFAULT '["*"]',
                is_owner INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );
            """)

            conn.execute("""
            CREATE TABLE IF NOT EXISTS complaints (
                id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
                reference_no TEXT UNIQUE NOT NULL,
                citizen_id INTEGER NOT NULL REFERENCES users(id),
                problem TEXT NOT NULL,
                problem_detail TEXT NOT NULL,
                agency TEXT NOT NULL,
                agency_name TEXT NOT NULL,
                borough TEXT NOT NULL,
                incident_zip TEXT NOT NULL,
                incident_address TEXT NOT NULL,
                location_type TEXT NOT NULL,
                channel TEXT NOT NULL DEFAULT 'ONLINE',
                description TEXT NOT NULL,
                evidence_url TEXT,
                latitude DOUBLE PRECISION,
                longitude DOUBLE PRECISION,
                location_source TEXT DEFAULT 'UNVERIFIED',
                gps_accuracy DOUBLE PRECISION,
                normalized_address TEXT,
                status TEXT NOT NULL DEFAULT 'Submitted' CHECK(
                    status IN (
                        'Submitted',
                        'Under Review',
                        'Assigned',
                        'In Progress',
                        'On Hold',
                        'Resolved - Pending Verification',
                        'Closed',
                        'Rejected'
                    )
                ),
                suggested_priority TEXT NOT NULL DEFAULT 'Medium' CHECK(
                    suggested_priority IN ('Low', 'Medium', 'High', 'Emergency')
                ),
                priority TEXT NOT NULL DEFAULT 'Medium' CHECK(
                    priority IN ('Low', 'Medium', 'High', 'Emergency')
                ),
                priority_override_reason TEXT,
                assigned_department TEXT,
                assigned_staff_id INTEGER REFERENCES users(id),
                predicted_duration_days DOUBLE PRECISION,
                predicted_duration_hours DOUBLE PRECISION,
                prediction_model_version TEXT,
                prediction_timestamp TEXT,
                hold_reason TEXT,
                hold_until TEXT,
                resolution_notes TEXT,
                resolution_evidence_url TEXT,
                actual_resolution_hours DOUBLE PRECISION,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                resolved_at TEXT,
                closed_at TEXT,
                canonical_complaint_id INTEGER REFERENCES complaints(id),
                duplicate_status TEXT NOT NULL DEFAULT 'NONE' CHECK(
                    duplicate_status IN ('NONE', 'CANDIDATE', 'DUPLICATE', 'CANONICAL')
                ),
                completion_details TEXT,
                resolution_latitude DOUBLE PRECISION,
                resolution_longitude DOUBLE PRECISION,
                resolution_gps_accuracy DOUBLE PRECISION,
                location_captured_at TEXT,
                formatted_address TEXT,
                resolution_location_source TEXT,
                resolution_location_captured_at TEXT,
                resolution_address TEXT,
                city TEXT,
                ward TEXT
            );
            """)

            conn.execute("""
            CREATE TABLE IF NOT EXISTS admin_audit_logs (
                id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
                actor_id INTEGER REFERENCES users(id),
                actor_email TEXT,
                action TEXT NOT NULL,
                target_user_id INTEGER REFERENCES users(id),
                target_email TEXT,
                details TEXT,
                created_at TEXT NOT NULL
            );
            """)
            conn.execute("CREATE INDEX IF NOT EXISTS idx_admin_audit_created ON admin_audit_logs(created_at DESC);")

            conn.execute("""
            CREATE TABLE IF NOT EXISTS login_events (
                id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
                email TEXT NOT NULL,
                account_type TEXT NOT NULL DEFAULT 'user',
                account_id INTEGER,
                role TEXT,
                success INTEGER NOT NULL,
                failure_reason TEXT,
                ip_address TEXT,
                user_agent TEXT,
                created_at TEXT NOT NULL
            );
            """)
            conn.execute("CREATE INDEX IF NOT EXISTS idx_login_events_created ON login_events(created_at DESC);")

            conn.execute("""
            CREATE TABLE IF NOT EXISTS departments (
                id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
                department_code TEXT NOT NULL,
                department_name TEXT NOT NULL,
                description TEXT DEFAULT '',
                contact_person TEXT,
                contact_email TEXT,
                contact_number TEXT,
                supported_categories TEXT NOT NULL DEFAULT '[]',
                status TEXT NOT NULL DEFAULT 'Active' CHECK(status IN ('Active', 'Inactive')),
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                created_by INTEGER REFERENCES users(id)
            );
            """)
            conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_departments_code_ci ON departments(UPPER(department_code));")
            conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_departments_name_ci ON departments(UPPER(department_name));")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_departments_status ON departments(status);")

            conn.execute("""
            CREATE TABLE IF NOT EXISTS department_accounts (
                id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
                department_id INTEGER NOT NULL UNIQUE REFERENCES departments(id) ON DELETE CASCADE,
                department_code TEXT NOT NULL,
                email TEXT NOT NULL,
                password_hash TEXT NOT NULL,
                is_active INTEGER NOT NULL DEFAULT 1,
                email_verified INTEGER NOT NULL DEFAULT 1,
                must_change_password INTEGER NOT NULL DEFAULT 1,
                temp_password_expires_at TEXT,
                token_version INTEGER NOT NULL DEFAULT 1,
                delivery_status TEXT NOT NULL DEFAULT 'NOT_SENT',
                last_delivery_error TEXT,
                last_login_at TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            """)
            conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_dept_acct_email_ci ON department_accounts(UPPER(email));")

            conn.execute("""
            CREATE TABLE IF NOT EXISTS otp_resets (
                id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
                account_type TEXT NOT NULL CHECK(account_type IN ('user', 'admin', 'citizen', 'staff', 'department')),
                account_id INTEGER NOT NULL,
                email TEXT NOT NULL,
                otp_hash TEXT NOT NULL,
                attempts INTEGER NOT NULL DEFAULT 0,
                max_attempts INTEGER NOT NULL DEFAULT 5,
                expires_at TEXT NOT NULL,
                used_at TEXT,
                created_at TEXT NOT NULL
            );
            """)
            conn.execute("CREATE INDEX IF NOT EXISTS idx_otp_email_created ON otp_resets(UPPER(email), created_at DESC);")

            conn.execute("CREATE INDEX IF NOT EXISTS idx_complaints_ref ON complaints(reference_no);")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_complaints_citizen ON complaints(citizen_id);")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_complaints_staff ON complaints(assigned_staff_id);")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_complaints_dept ON complaints(assigned_department);")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_complaints_status ON complaints(status);")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_complaints_canonical ON complaints(canonical_complaint_id);")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_complaints_dup_status ON complaints(duplicate_status);")

            conn.execute("""
            CREATE TABLE IF NOT EXISTS department_category_mappings (
                id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
                category_name TEXT NOT NULL,
                department_code TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                updated_by INTEGER REFERENCES users(id)
            );
            """)
            conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_dept_cat_map_ci ON department_category_mappings(UPPER(category_name));")

            conn.execute("""
            CREATE TABLE IF NOT EXISTS complaint_duplicates (
                id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
                original_complaint_id INTEGER NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
                duplicate_complaint_id INTEGER NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
                match_tier TEXT NOT NULL CHECK(match_tier IN ('STRONG', 'POSSIBLE')),
                match_reason TEXT NOT NULL,
                distance_meters DOUBLE PRECISION,
                review_status TEXT NOT NULL DEFAULT 'PENDING' CHECK(review_status IN ('PENDING', 'LINKED', 'DISMISSED')),
                reviewed_by INTEGER REFERENCES users(id),
                reviewed_at TEXT,
                review_notes TEXT,
                created_at TEXT NOT NULL,
                UNIQUE(original_complaint_id, duplicate_complaint_id)
            );
            """)
            conn.execute("CREATE INDEX IF NOT EXISTS idx_dup_original ON complaint_duplicates(original_complaint_id);")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_dup_duplicate ON complaint_duplicates(duplicate_complaint_id);")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_dup_status ON complaint_duplicates(review_status);")

            conn.execute("""
            CREATE TABLE IF NOT EXISTS complaint_evidence (
                id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
                complaint_id INTEGER NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
                uploader_id INTEGER NOT NULL REFERENCES users(id),
                uploader_role TEXT,
                file_path TEXT NOT NULL,
                stored_filename TEXT,
                original_filename TEXT NOT NULL,
                file_size INTEGER NOT NULL,
                content_type TEXT NOT NULL,
                evidence_type TEXT NOT NULL DEFAULT 'COMPLETION' CHECK(evidence_type IN ('COMPLETION', 'INITIAL', 'INSPECTION')),
                evidence_stage TEXT DEFAULT 'WORKER_AFTER' CHECK(evidence_stage IN ('CITIZEN_BEFORE', 'WORKER_AFTER')),
                latitude DOUBLE PRECISION,
                longitude DOUBLE PRECISION,
                gps_accuracy DOUBLE PRECISION,
                location_source TEXT DEFAULT 'DEVICE_GPS',
                notes TEXT,
                created_at TEXT NOT NULL,
                capture_source TEXT,
                device_capture_timestamp TEXT,
                server_received_at TEXT,
                is_watermarked INTEGER NOT NULL DEFAULT 0,
                gps_metadata_status TEXT
            );
            """)
            conn.execute("CREATE INDEX IF NOT EXISTS idx_evidence_complaint ON complaint_evidence(complaint_id);")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_evidence_uploader ON complaint_evidence(uploader_id);")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_evidence_stage ON complaint_evidence(complaint_id, evidence_stage);")

            conn.execute("""
            CREATE TABLE IF NOT EXISTS complaint_history (
                id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
                complaint_id INTEGER NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
                actor_id INTEGER REFERENCES users(id),
                actor_name TEXT NOT NULL,
                actor_role TEXT NOT NULL,
                from_status TEXT,
                to_status TEXT NOT NULL,
                action TEXT NOT NULL,
                comment TEXT,
                is_public INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL
            );
            """)
            conn.execute("CREATE INDEX IF NOT EXISTS idx_history_complaint ON complaint_history(complaint_id);")

            conn.execute("""
            CREATE TABLE IF NOT EXISTS complaint_feedback (
                id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
                complaint_id INTEGER UNIQUE NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
                citizen_id INTEGER NOT NULL REFERENCES users(id),
                rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
                feedback_text TEXT,
                created_at TEXT NOT NULL
            );
            """)

            conn.execute("""
            CREATE TABLE IF NOT EXISTS notifications (
                id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                complaint_id INTEGER REFERENCES complaints(id) ON DELETE CASCADE,
                title TEXT NOT NULL,
                message TEXT NOT NULL,
                is_read INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );
            """)
            conn.execute("CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read);")

            conn.execute("""
            CREATE TABLE IF NOT EXISTS reward_config (
                id INTEGER PRIMARY KEY CHECK(id = 1),
                pending_submission_points INTEGER NOT NULL DEFAULT 5,
                verified_closure_points INTEGER NOT NULL DEFAULT 20,
                useful_evidence_points INTEGER NOT NULL DEFAULT 5,
                unique_issue_bonus_points INTEGER NOT NULL DEFAULT 5,
                duplicate_points INTEGER NOT NULL DEFAULT 0,
                rejected_points INTEGER NOT NULL DEFAULT 0,
                bronze_min INTEGER NOT NULL DEFAULT 0,
                silver_min INTEGER NOT NULL DEFAULT 100,
                gold_min INTEGER NOT NULL DEFAULT 300,
                platinum_min INTEGER NOT NULL DEFAULT 600,
                diamond_min INTEGER NOT NULL DEFAULT 1000,
                city_leaderboard_enabled INTEGER NOT NULL DEFAULT 1,
                ward_leaderboard_enabled INTEGER NOT NULL DEFAULT 1,
                consent_migrated_v1 INTEGER NOT NULL DEFAULT 0,
                city_migrated_v2 INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL,
                updated_by INTEGER REFERENCES users(id)
            );
            """)

            conn.execute("""
            CREATE TABLE IF NOT EXISTS citizen_reward_accounts (
                citizen_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
                available_points INTEGER NOT NULL DEFAULT 0,
                pending_points INTEGER NOT NULL DEFAULT 0,
                lifetime_points INTEGER NOT NULL DEFAULT 0,
                current_level TEXT NOT NULL DEFAULT 'Bronze Citizen',
                verified_complaints_count INTEGER NOT NULL DEFAULT 0,
                unique_issues_count INTEGER NOT NULL DEFAULT 0,
                is_flagged_suspicious INTEGER NOT NULL DEFAULT 0,
                suspicious_reason TEXT,
                updated_at TEXT NOT NULL
            );
            """)

            conn.execute("""
            CREATE TABLE IF NOT EXISTS citizen_reward_transactions (
                id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
                transaction_ref TEXT UNIQUE NOT NULL,
                idempotency_key TEXT UNIQUE NOT NULL,
                citizen_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                complaint_id INTEGER REFERENCES complaints(id) ON DELETE SET NULL,
                complaint_reference TEXT,
                event_type TEXT NOT NULL CHECK(event_type IN (
                    'SUBMISSION_PENDING',
                    'VERIFIED_CLOSURE',
                    'USEFUL_EVIDENCE',
                    'UNIQUE_ISSUE_BONUS',
                    'DUPLICATE_VOID',
                    'REJECTED_VOID',
                    'REOPEN_REVERSAL',
                    'MANUAL_ADJUSTMENT'
                )),
                points INTEGER NOT NULL,
                status TEXT NOT NULL CHECK(status IN ('PENDING', 'APPROVED', 'REVERSED')),
                reason TEXT NOT NULL,
                description TEXT,
                city TEXT,
                ward TEXT,
                civic_category TEXT,
                actor_id INTEGER REFERENCES users(id),
                related_transaction_id INTEGER REFERENCES citizen_reward_transactions(id),
                created_at TEXT NOT NULL,
                approved_at TEXT
            );
            """)
            conn.execute("CREATE INDEX IF NOT EXISTS idx_rtx_citizen_status ON citizen_reward_transactions(citizen_id, status);")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_rtx_city_ward_status ON citizen_reward_transactions(city, ward, status, approved_at);")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_rtx_complaint ON citizen_reward_transactions(complaint_id);")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_rtx_approved_at ON citizen_reward_transactions(approved_at);")

            conn.execute("""
            CREATE TABLE IF NOT EXISTS citizen_badges (
                id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
                code TEXT UNIQUE NOT NULL,
                name TEXT NOT NULL,
                description TEXT NOT NULL,
                category_filter TEXT,
                required_verified_count INTEGER NOT NULL DEFAULT 1,
                is_enabled INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL
            );
            """)

            conn.execute("""
            CREATE TABLE IF NOT EXISTS citizen_badge_awards (
                id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
                citizen_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                badge_id INTEGER NOT NULL REFERENCES citizen_badges(id) ON DELETE CASCADE,
                awarded_at TEXT NOT NULL,
                trigger_complaint_id INTEGER REFERENCES complaints(id) ON DELETE SET NULL,
                UNIQUE(citizen_id, badge_id)
            );
            """)
            conn.execute("CREATE INDEX IF NOT EXISTS idx_badge_awards_citizen ON citizen_badge_awards(citizen_id);")

            conn.execute("""
            CREATE TABLE IF NOT EXISTS citizen_recognition_awards (
                id INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
                certificate_no TEXT UNIQUE NOT NULL,
                citizen_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                scope TEXT NOT NULL CHECK(scope IN ('CITY', 'WARD')),
                city TEXT NOT NULL,
                ward TEXT,
                period_key TEXT NOT NULL,
                rank_at_nomination INTEGER,
                points_at_nomination INTEGER NOT NULL DEFAULT 0,
                status TEXT NOT NULL DEFAULT 'Eligible' CHECK(status IN (
                    'Eligible', 'Shortlisted', 'Under Review', 'Approved', 'Rejected', 'Issued'
                )),
                certificate_type TEXT NOT NULL DEFAULT 'PLATFORM_PARTICIPATION' CHECK(certificate_type IN (
                    'PLATFORM_PARTICIPATION', 'OFFICIAL_MUNICIPAL'
                )),
                issuing_authority TEXT NOT NULL DEFAULT 'Urban Service Resolution Platform',
                decision_notes TEXT,
                nominated_by INTEGER REFERENCES users(id),
                approved_by INTEGER REFERENCES users(id),
                issued_at TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            """)
            conn.execute("""
            CREATE UNIQUE INDEX IF NOT EXISTS idx_rec_unique_nomination
            ON citizen_recognition_awards(citizen_id, scope, city, COALESCE(ward, ''), period_key);
            """)
            conn.execute("CREATE INDEX IF NOT EXISTS idx_rec_status ON citizen_recognition_awards(status, scope, city, ward);")

            if seed_defaults:
                now_seed = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")
                cat_by_dept = {}
                for cat_name, d_code in DEFAULT_CATEGORY_MAPPINGS:
                    cat_by_dept.setdefault(d_code, []).append(cat_name)

                for d in CONFIGURED_DEPARTMENTS:
                    exists = conn.execute(
                        "SELECT 1 FROM departments WHERE UPPER(department_code) = UPPER(?);",
                        (d["code"],),
                    ).fetchone()
                    if not exists:
                        conn.execute(
                            """
                            INSERT INTO departments (
                                department_code, department_name, description, contact_number,
                                supported_categories, status, created_at, updated_at
                            ) VALUES (?, ?, ?, ?, ?, 'Active', ?, ?);
                            """,
                            (
                                d["code"],
                                d["name"],
                                d.get("description", ""),
                                d.get("contact", ""),
                                json.dumps(cat_by_dept.get(d["code"], [])),
                                now_seed,
                                now_seed,
                            ),
                        )

                for cat_name, d_code in DEFAULT_CATEGORY_MAPPINGS:
                    cat_exists = conn.execute(
                        "SELECT 1 FROM department_category_mappings WHERE UPPER(category_name) = UPPER(?);",
                        (cat_name,),
                    ).fetchone()
                    if not cat_exists:
                        conn.execute(
                            """
                            INSERT INTO department_category_mappings (category_name, department_code, updated_at)
                            VALUES (?, ?, ?);
                            """,
                            (cat_name, d_code, now_seed),
                        )

                conn.execute(
                    "INSERT INTO reward_config (id, updated_at) VALUES (1, ?) ON CONFLICT (id) DO NOTHING;",
                    (now_seed,),
                )
                default_badges = [
                    ("ACTIVE_CITIZEN", "Active Citizen", "Earned by having your first civic complaint officially verified and closed.", None, 1, 1, now_seed),
                    ("COMMUNITY_CONTRIBUTOR", "Community Contributor", "Earned for 3 verified unique civic issue resolutions.", None, 3, 1, now_seed),
                    ("CIVIC_CHAMPION", "Civic Champion", "Earned for 5 verified unique civic issue resolutions.", None, 5, 1, now_seed),
                    ("CONSISTENT_CONTRIBUTOR", "Consistent Contributor", "Earned for 10 verified civic resolutions across the platform.", None, 10, 1, now_seed),
                    ("CLEAN_CITY_HERO", "Clean City Hero", "Earned for 2 verified sanitation, waste, or dirty condition resolutions.", "DSNY|Dirty Conditions|Missed Collection|Illegal Dumping|Sanitation", 2, 1, now_seed),
                    ("WATER_GUARDIAN", "Water Guardian", "Earned for 2 verified water, sewer, or hydrant resolutions.", "DEP|Water|Sewer|Hydrant|Leak", 2, 1, now_seed),
                    ("ROAD_SAFETY_REPORTER", "Road Safety Reporter", "Earned for 2 verified street, pothole, signal, or traffic safety resolutions.", "DOT|NYPD|Pothole|Street|Traffic|Signal|Parking", 2, 1, now_seed),
                ]
                conn.executemany(
                    """
                    INSERT INTO citizen_badges (
                        code, name, description, category_filter, required_verified_count, is_enabled, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (code) DO NOTHING;
                    """,
                    default_badges,
                )
    finally:
        conn.close()


def init_operational_db():
    """Create tables, indexes, and initial seed accounts if they do not exist."""
    if is_postgres():
        init_postgres_schema(seed_defaults=True)
        return
    conn = get_db_connection()
    try:
        with conn:
            # 1. Users table
            conn.execute("""
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                email TEXT UNIQUE NOT NULL,
                password_hash TEXT NOT NULL,
                full_name TEXT NOT NULL,
                role TEXT NOT NULL CHECK(role IN ('citizen', 'staff', 'admin', 'super_admin')),
                department TEXT,
                phone TEXT,
                city TEXT,
                ward TEXT,
                public_alias TEXT,
                leaderboard_consent INTEGER NOT NULL DEFAULT 0,
                is_active INTEGER NOT NULL DEFAULT 1,
                must_change_password INTEGER NOT NULL DEFAULT 0,
                token_version INTEGER NOT NULL DEFAULT 1,
                last_login_at TEXT,
                admin_permissions TEXT DEFAULT '["*"]',
                is_owner INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );
            """)

            # Safe, idempotent migration for existing users table to allow 'super_admin' role
            users_schema = conn.execute(
                "SELECT sql FROM sqlite_master WHERE type='table' AND name='users';"
            ).fetchone()
            if users_schema and "'super_admin'" not in (users_schema[0] or ""):
                conn.execute("PRAGMA foreign_keys = OFF;")
                conn.execute("PRAGMA table_info(users);")
                existing_cols = [r["name"] for r in conn.execute("PRAGMA table_info(users);").fetchall()]
                conn.execute("""
                CREATE TABLE users_new (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    email TEXT UNIQUE NOT NULL,
                    password_hash TEXT NOT NULL,
                    full_name TEXT NOT NULL,
                    role TEXT NOT NULL CHECK(role IN ('citizen', 'staff', 'admin', 'super_admin')),
                    department TEXT,
                    phone TEXT,
                    city TEXT,
                    ward TEXT,
                    public_alias TEXT,
                    leaderboard_consent INTEGER NOT NULL DEFAULT 0,
                    is_active INTEGER NOT NULL DEFAULT 1,
                    must_change_password INTEGER NOT NULL DEFAULT 0,
                    token_version INTEGER NOT NULL DEFAULT 1,
                    last_login_at TEXT,
                    admin_permissions TEXT DEFAULT '["*"]',
                    is_owner INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL
                );
                """)
                copy_cols = [
                    c for c in (
                        "id", "email", "password_hash", "full_name", "role", "department", "phone",
                        "city", "ward", "public_alias", "leaderboard_consent", "is_active",
                        "must_change_password", "token_version", "last_login_at",
                        "admin_permissions", "is_owner", "created_at"
                    ) if c in existing_cols
                ]
                cols_csv = ", ".join(copy_cols)
                conn.execute(f"INSERT INTO users_new ({cols_csv}) SELECT {cols_csv} FROM users;")
                conn.execute("DROP TABLE users;")
                conn.execute("ALTER TABLE users_new RENAME TO users;")
                conn.execute("PRAGMA foreign_keys = ON;")

            # 2. Complaints table
            conn.execute("""
            CREATE TABLE IF NOT EXISTS complaints (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                reference_no TEXT UNIQUE NOT NULL,
                citizen_id INTEGER NOT NULL REFERENCES users(id),
                problem TEXT NOT NULL,
                problem_detail TEXT NOT NULL,
                agency TEXT NOT NULL,
                agency_name TEXT NOT NULL,
                borough TEXT NOT NULL,
                incident_zip TEXT NOT NULL,
                incident_address TEXT NOT NULL,
                location_type TEXT NOT NULL,
                channel TEXT NOT NULL DEFAULT 'ONLINE',
                description TEXT NOT NULL,
                evidence_url TEXT,
                latitude REAL,
                longitude REAL,
                location_source TEXT DEFAULT 'UNVERIFIED',
                gps_accuracy REAL,
                normalized_address TEXT,
                status TEXT NOT NULL DEFAULT 'Submitted' CHECK(
                    status IN (
                        'Submitted',
                        'Under Review',
                        'Assigned',
                        'In Progress',
                        'On Hold',
                        'Resolved - Pending Verification',
                        'Closed',
                        'Rejected'
                    )
                ),
                suggested_priority TEXT NOT NULL DEFAULT 'Medium' CHECK(
                    suggested_priority IN ('Low', 'Medium', 'High', 'Emergency')
                ),
                priority TEXT NOT NULL DEFAULT 'Medium' CHECK(
                    priority IN ('Low', 'Medium', 'High', 'Emergency')
                ),
                priority_override_reason TEXT,
                assigned_department TEXT,
                assigned_staff_id INTEGER REFERENCES users(id),
                predicted_duration_days REAL,
                predicted_duration_hours REAL,
                prediction_model_version TEXT,
                prediction_timestamp TEXT,
                hold_reason TEXT,
                hold_until TEXT,
                resolution_notes TEXT,
                resolution_evidence_url TEXT,
                actual_resolution_hours REAL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                resolved_at TEXT,
                closed_at TEXT,
                canonical_complaint_id INTEGER REFERENCES complaints(id),
                duplicate_status TEXT NOT NULL DEFAULT 'NONE' CHECK(
                    duplicate_status IN ('NONE', 'CANDIDATE', 'DUPLICATE', 'CANONICAL')
                )
            );
            """)

            # Safe column migration for existing operational databases
            cursor = conn.cursor()
            cursor.execute("PRAGMA table_info(complaints);")
            columns = [row["name"] for row in cursor.fetchall()]
            if "suggested_priority" not in columns:
                cursor.execute("ALTER TABLE complaints ADD COLUMN suggested_priority TEXT DEFAULT 'Medium';")
                cursor.execute("UPDATE complaints SET suggested_priority = priority WHERE suggested_priority IS NULL;")
            if "priority_override_reason" not in columns:
                cursor.execute("ALTER TABLE complaints ADD COLUMN priority_override_reason TEXT;")
            if "location_source" not in columns:
                cursor.execute("ALTER TABLE complaints ADD COLUMN location_source TEXT DEFAULT 'UNVERIFIED';")
            if "gps_accuracy" not in columns:
                cursor.execute("ALTER TABLE complaints ADD COLUMN gps_accuracy REAL;")
            if "normalized_address" not in columns:
                cursor.execute("ALTER TABLE complaints ADD COLUMN normalized_address TEXT;")
            if "canonical_complaint_id" not in columns:
                cursor.execute("ALTER TABLE complaints ADD COLUMN canonical_complaint_id INTEGER REFERENCES complaints(id);")
            if "duplicate_status" not in columns:
                cursor.execute("ALTER TABLE complaints ADD COLUMN duplicate_status TEXT DEFAULT 'NONE';")
                cursor.execute("UPDATE complaints SET duplicate_status = 'NONE' WHERE duplicate_status IS NULL;")
            if "completion_details" not in columns:
                cursor.execute("ALTER TABLE complaints ADD COLUMN completion_details TEXT;")
            if "resolution_latitude" not in columns:
                cursor.execute("ALTER TABLE complaints ADD COLUMN resolution_latitude REAL;")
            if "resolution_longitude" not in columns:
                cursor.execute("ALTER TABLE complaints ADD COLUMN resolution_longitude REAL;")
            if "resolution_gps_accuracy" not in columns:
                cursor.execute("ALTER TABLE complaints ADD COLUMN resolution_gps_accuracy REAL;")
            if "location_captured_at" not in columns:
                cursor.execute("ALTER TABLE complaints ADD COLUMN location_captured_at TEXT;")
            if "formatted_address" not in columns:
                cursor.execute("ALTER TABLE complaints ADD COLUMN formatted_address TEXT;")
            if "resolution_location_source" not in columns:
                cursor.execute("ALTER TABLE complaints ADD COLUMN resolution_location_source TEXT;")
            if "resolution_location_captured_at" not in columns:
                cursor.execute("ALTER TABLE complaints ADD COLUMN resolution_location_captured_at TEXT;")
            if "resolution_address" not in columns:
                cursor.execute("ALTER TABLE complaints ADD COLUMN resolution_address TEXT;")
            if "city" not in columns:
                cursor.execute("ALTER TABLE complaints ADD COLUMN city TEXT;")
            if "ward" not in columns:
                cursor.execute("ALTER TABLE complaints ADD COLUMN ward TEXT;")

            # Safe column migration for users (jurisdiction & opt-in leaderboard privacy)
            cursor.execute("PRAGMA table_info(users);")
            user_columns = [row["name"] for row in cursor.fetchall()]
            if "city" not in user_columns:
                cursor.execute("ALTER TABLE users ADD COLUMN city TEXT;")
            if "ward" not in user_columns:
                cursor.execute("ALTER TABLE users ADD COLUMN ward TEXT;")
            if "public_alias" not in user_columns:
                cursor.execute("ALTER TABLE users ADD COLUMN public_alias TEXT;")
            if "leaderboard_consent" not in user_columns:
                cursor.execute("ALTER TABLE users ADD COLUMN leaderboard_consent INTEGER NOT NULL DEFAULT 0;")
            if "is_active" not in user_columns:
                cursor.execute("ALTER TABLE users ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1;")
            if "must_change_password" not in user_columns:
                cursor.execute("ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0;")
            if "token_version" not in user_columns:
                cursor.execute("ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 1;")
            if "last_login_at" not in user_columns:
                cursor.execute("ALTER TABLE users ADD COLUMN last_login_at TEXT;")
            if "admin_permissions" not in user_columns:
                cursor.execute("ALTER TABLE users ADD COLUMN admin_permissions TEXT DEFAULT '[\"*\"]';")
            if "is_owner" not in user_columns:
                cursor.execute("ALTER TABLE users ADD COLUMN is_owner INTEGER NOT NULL DEFAULT 0;")

            # Admin & Security Audit Log Table
            conn.execute("""
            CREATE TABLE IF NOT EXISTS admin_audit_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                actor_id INTEGER REFERENCES users(id),
                actor_email TEXT,
                action TEXT NOT NULL,
                target_user_id INTEGER REFERENCES users(id),
                target_email TEXT,
                details TEXT,
                created_at TEXT NOT NULL
            );
            """)
            conn.execute("CREATE INDEX IF NOT EXISTS idx_admin_audit_created ON admin_audit_logs(created_at DESC);")

            # Login & Security Events Audit Log (Success & Failed Login Attempts)
            conn.execute("""
            CREATE TABLE IF NOT EXISTS login_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                email TEXT NOT NULL,
                account_type TEXT NOT NULL DEFAULT 'user',
                account_id INTEGER,
                role TEXT,
                success INTEGER NOT NULL,
                failure_reason TEXT,
                ip_address TEXT,
                user_agent TEXT,
                created_at TEXT NOT NULL
            );
            """)
            conn.execute("CREATE INDEX IF NOT EXISTS idx_login_events_created ON login_events(created_at DESC);")

            # Department Independent Login Accounts
            conn.execute("""
            CREATE TABLE IF NOT EXISTS department_accounts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                department_id INTEGER NOT NULL UNIQUE REFERENCES departments(id) ON DELETE CASCADE,
                department_code TEXT NOT NULL,
                email TEXT NOT NULL,
                password_hash TEXT NOT NULL,
                is_active INTEGER NOT NULL DEFAULT 1,
                email_verified INTEGER NOT NULL DEFAULT 1,
                must_change_password INTEGER NOT NULL DEFAULT 1,
                temp_password_expires_at TEXT,
                token_version INTEGER NOT NULL DEFAULT 1,
                delivery_status TEXT NOT NULL DEFAULT 'NOT_SENT',
                last_delivery_error TEXT,
                last_login_at TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            """)
            conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_dept_acct_email_ci ON department_accounts(UPPER(email));")

            # Single-use OTP Password Reset Tokens (Admin, Citizen, Staff & Department Accounts)
            conn.execute("""
            CREATE TABLE IF NOT EXISTS otp_resets (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                account_type TEXT NOT NULL CHECK(account_type IN ('user', 'admin', 'citizen', 'staff', 'department')),
                account_id INTEGER NOT NULL,
                email TEXT NOT NULL,
                otp_hash TEXT NOT NULL,
                attempts INTEGER NOT NULL DEFAULT 0,
                max_attempts INTEGER NOT NULL DEFAULT 5,
                expires_at TEXT NOT NULL,
                used_at TEXT,
                created_at TEXT NOT NULL
            );
            """)
            otp_schema = conn.execute(
                "SELECT sql FROM sqlite_master WHERE type='table' AND name='otp_resets';"
            ).fetchone()
            if otp_schema and "'citizen'" not in (otp_schema[0] or ""):
                conn.execute("""
                CREATE TABLE otp_resets_new (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    account_type TEXT NOT NULL CHECK(account_type IN ('user', 'admin', 'citizen', 'staff', 'department')),
                    account_id INTEGER NOT NULL,
                    email TEXT NOT NULL,
                    otp_hash TEXT NOT NULL,
                    attempts INTEGER NOT NULL DEFAULT 0,
                    max_attempts INTEGER NOT NULL DEFAULT 5,
                    expires_at TEXT NOT NULL,
                    used_at TEXT,
                    created_at TEXT NOT NULL
                );
                """)
                conn.execute("""
                INSERT INTO otp_resets_new (id, account_type, account_id, email, otp_hash, attempts, max_attempts, expires_at, used_at, created_at)
                SELECT id, account_type, account_id, email, otp_hash, attempts, max_attempts, expires_at, used_at, created_at FROM otp_resets;
                """)
                conn.execute("DROP TABLE otp_resets;")
                conn.execute("ALTER TABLE otp_resets_new RENAME TO otp_resets;")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_otp_email_created ON otp_resets(UPPER(email), created_at DESC);")

            # Indexes for high performance
            conn.execute("CREATE INDEX IF NOT EXISTS idx_complaints_ref ON complaints(reference_no);")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_complaints_citizen ON complaints(citizen_id);")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_complaints_staff ON complaints(assigned_staff_id);")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_complaints_dept ON complaints(assigned_department);")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_complaints_status ON complaints(status);")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_complaints_canonical ON complaints(canonical_complaint_id);")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_complaints_dup_status ON complaints(duplicate_status);")

            # 2a. Municipal Departments & Category Mappings (Safe, Additive, Idempotent)
            conn.execute("""
            CREATE TABLE IF NOT EXISTS departments (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                department_code TEXT NOT NULL,
                department_name TEXT NOT NULL,
                description TEXT DEFAULT '',
                contact_person TEXT,
                contact_email TEXT,
                contact_number TEXT,
                supported_categories TEXT NOT NULL DEFAULT '[]',
                status TEXT NOT NULL DEFAULT 'Active' CHECK(status IN ('Active', 'Inactive')),
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                created_by INTEGER REFERENCES users(id)
            );
            """)
            conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_departments_code_ci ON departments(UPPER(department_code));")
            conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_departments_name_ci ON departments(UPPER(department_name));")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_departments_status ON departments(status);")

            conn.execute("""
            CREATE TABLE IF NOT EXISTS department_category_mappings (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                category_name TEXT NOT NULL,
                department_code TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                updated_by INTEGER REFERENCES users(id)
            );
            """)
            conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_dept_cat_map_ci ON department_category_mappings(UPPER(category_name));")

            # Idempotently seed initial departments if not already present (preserves Admin edits/deactivations)
            now_seed = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")
            cat_by_dept = {}
            for cat_name, d_code in DEFAULT_CATEGORY_MAPPINGS:
                cat_by_dept.setdefault(d_code, []).append(cat_name)

            for d in CONFIGURED_DEPARTMENTS:
                exists = cursor.execute(
                    "SELECT 1 FROM departments WHERE UPPER(department_code) = UPPER(?);",
                    (d["code"],)
                ).fetchone()
                if not exists:
                    cursor.execute("""
                    INSERT INTO departments (
                        department_code, department_name, description, contact_number,
                        supported_categories, status, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, 'Active', ?, ?);
                    """, (
                        d["code"],
                        d["name"],
                        d.get("description", ""),
                        d.get("contact", ""),
                        json.dumps(cat_by_dept.get(d["code"], [])),
                        now_seed,
                        now_seed
                    ))

            # Idempotently seed default category mappings only if category not yet mapped
            for cat_name, d_code in DEFAULT_CATEGORY_MAPPINGS:
                cat_exists = cursor.execute(
                    "SELECT 1 FROM department_category_mappings WHERE UPPER(category_name) = UPPER(?);",
                    (cat_name,)
                ).fetchone()
                if not cat_exists:
                    cursor.execute("""
                    INSERT INTO department_category_mappings (category_name, department_code, updated_at)
                    VALUES (?, ?, ?);
                    """, (cat_name, d_code, now_seed))

            # 2b. Central Duplicate Intelligence & Candidate Review Queue
            conn.execute("""
            CREATE TABLE IF NOT EXISTS complaint_duplicates (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                original_complaint_id INTEGER NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
                duplicate_complaint_id INTEGER NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
                match_tier TEXT NOT NULL CHECK(match_tier IN ('STRONG', 'POSSIBLE')),
                match_reason TEXT NOT NULL,
                distance_meters REAL,
                review_status TEXT NOT NULL DEFAULT 'PENDING' CHECK(review_status IN ('PENDING', 'LINKED', 'DISMISSED')),
                reviewed_by INTEGER REFERENCES users(id),
                reviewed_at TEXT,
                review_notes TEXT,
                created_at TEXT NOT NULL,
                UNIQUE(original_complaint_id, duplicate_complaint_id)
            );
            """)
            conn.execute("CREATE INDEX IF NOT EXISTS idx_dup_original ON complaint_duplicates(original_complaint_id);")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_dup_duplicate ON complaint_duplicates(duplicate_complaint_id);")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_dup_status ON complaint_duplicates(review_status);")

            # 2c. Completion Evidence & Field Verification Assets
            conn.execute("""
            CREATE TABLE IF NOT EXISTS complaint_evidence (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                complaint_id INTEGER NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
                uploader_id INTEGER NOT NULL REFERENCES users(id),
                uploader_role TEXT,
                file_path TEXT NOT NULL,
                stored_filename TEXT,
                original_filename TEXT NOT NULL,
                file_size INTEGER NOT NULL,
                content_type TEXT NOT NULL,
                evidence_type TEXT NOT NULL DEFAULT 'COMPLETION' CHECK(evidence_type IN ('COMPLETION', 'INITIAL', 'INSPECTION')),
                evidence_stage TEXT DEFAULT 'WORKER_AFTER' CHECK(evidence_stage IN ('CITIZEN_BEFORE', 'WORKER_AFTER')),
                latitude REAL,
                longitude REAL,
                gps_accuracy REAL,
                location_source TEXT DEFAULT 'DEVICE_GPS',
                notes TEXT,
                created_at TEXT NOT NULL
            );
            """)

            cursor.execute("PRAGMA table_info(complaint_evidence);")
            ev_columns = [row["name"] for row in cursor.fetchall()]
            if "evidence_stage" not in ev_columns:
                cursor.execute("ALTER TABLE complaint_evidence ADD COLUMN evidence_stage TEXT;")
            if "stored_filename" not in ev_columns:
                cursor.execute("ALTER TABLE complaint_evidence ADD COLUMN stored_filename TEXT;")
            if "uploader_role" not in ev_columns:
                cursor.execute("ALTER TABLE complaint_evidence ADD COLUMN uploader_role TEXT;")
            if "capture_source" not in ev_columns:
                cursor.execute("ALTER TABLE complaint_evidence ADD COLUMN capture_source TEXT;")
            if "device_capture_timestamp" not in ev_columns:
                cursor.execute("ALTER TABLE complaint_evidence ADD COLUMN device_capture_timestamp TEXT;")
            if "server_received_at" not in ev_columns:
                cursor.execute("ALTER TABLE complaint_evidence ADD COLUMN server_received_at TEXT;")
            if "is_watermarked" not in ev_columns:
                cursor.execute("ALTER TABLE complaint_evidence ADD COLUMN is_watermarked INTEGER NOT NULL DEFAULT 0;")
            if "gps_metadata_status" not in ev_columns:
                cursor.execute("ALTER TABLE complaint_evidence ADD COLUMN gps_metadata_status TEXT;")

            # Safe idempotent backfill for pre-existing evidence rows
            cursor.execute("UPDATE complaint_evidence SET server_received_at = created_at WHERE server_received_at IS NULL;")
            cursor.execute("UPDATE complaint_evidence SET capture_source = 'GALLERY_UPLOAD' WHERE capture_source IS NULL;")
            cursor.execute("""
            UPDATE complaint_evidence
            SET evidence_stage = CASE
                WHEN evidence_type = 'INITIAL' THEN 'CITIZEN_BEFORE'
                WHEN EXISTS (
                    SELECT 1 FROM users u WHERE u.id = complaint_evidence.uploader_id AND u.role = 'citizen'
                ) THEN 'CITIZEN_BEFORE'
                ELSE 'WORKER_AFTER'
            END
            WHERE evidence_stage IS NULL;
            """)
            cursor.execute("""
            UPDATE complaint_evidence
            SET uploader_role = (
                SELECT u.role FROM users u WHERE u.id = complaint_evidence.uploader_id
            )
            WHERE uploader_role IS NULL;
            """)
            missing_stored = cursor.execute(
                "SELECT id, file_path FROM complaint_evidence WHERE stored_filename IS NULL;"
            ).fetchall()
            for row in missing_stored:
                cursor.execute(
                    "UPDATE complaint_evidence SET stored_filename = ? WHERE id = ?;",
                    (os.path.basename(row["file_path"] or ""), row["id"]),
                )

            conn.execute("CREATE INDEX IF NOT EXISTS idx_evidence_complaint ON complaint_evidence(complaint_id);")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_evidence_uploader ON complaint_evidence(uploader_id);")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_evidence_stage ON complaint_evidence(complaint_id, evidence_stage);")

            # 3. Status Audit History (Chronological Timeline)
            conn.execute("""
            CREATE TABLE IF NOT EXISTS complaint_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                complaint_id INTEGER NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
                actor_id INTEGER REFERENCES users(id),
                actor_name TEXT NOT NULL,
                actor_role TEXT NOT NULL,
                from_status TEXT,
                to_status TEXT NOT NULL,
                action TEXT NOT NULL,
                comment TEXT,
                is_public INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL
            );
            """)
            conn.execute("CREATE INDEX IF NOT EXISTS idx_history_complaint ON complaint_history(complaint_id);")

            # 4. Citizen Feedback
            conn.execute("""
            CREATE TABLE IF NOT EXISTS complaint_feedback (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                complaint_id INTEGER UNIQUE NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
                citizen_id INTEGER NOT NULL REFERENCES users(id),
                rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
                feedback_text TEXT,
                created_at TEXT NOT NULL
            );
            """)

            # 5. Notifications
            conn.execute("""
            CREATE TABLE IF NOT EXISTS notifications (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                complaint_id INTEGER REFERENCES complaints(id) ON DELETE CASCADE,
                title TEXT NOT NULL,
                message TEXT NOT NULL,
                is_read INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );
            """)
            conn.execute("CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read);")

            # --------------------------------------------------
            # 6. CITIZEN CIVIC REWARDS, LEADERBOARDS & RECOGNITION TABLES
            # --------------------------------------------------

            # 6a. Configurable Reward Scoring & Level Thresholds
            conn.execute("""
            CREATE TABLE IF NOT EXISTS reward_config (
                id INTEGER PRIMARY KEY CHECK(id = 1),
                pending_submission_points INTEGER NOT NULL DEFAULT 5,
                verified_closure_points INTEGER NOT NULL DEFAULT 20,
                useful_evidence_points INTEGER NOT NULL DEFAULT 5,
                unique_issue_bonus_points INTEGER NOT NULL DEFAULT 5,
                duplicate_points INTEGER NOT NULL DEFAULT 0,
                rejected_points INTEGER NOT NULL DEFAULT 0,
                bronze_min INTEGER NOT NULL DEFAULT 0,
                silver_min INTEGER NOT NULL DEFAULT 100,
                gold_min INTEGER NOT NULL DEFAULT 300,
                platinum_min INTEGER NOT NULL DEFAULT 600,
                diamond_min INTEGER NOT NULL DEFAULT 1000,
                city_leaderboard_enabled INTEGER NOT NULL DEFAULT 1,
                ward_leaderboard_enabled INTEGER NOT NULL DEFAULT 1,
                consent_migrated_v1 INTEGER NOT NULL DEFAULT 0,
                city_migrated_v2 INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL,
                updated_by INTEGER REFERENCES users(id)
            );
            """)

            cursor.execute("PRAGMA table_info(reward_config);")
            rc_cols = [row["name"] for row in cursor.fetchall()]
            if "consent_migrated_v1" not in rc_cols:
                cursor.execute("ALTER TABLE reward_config ADD COLUMN consent_migrated_v1 INTEGER NOT NULL DEFAULT 0;")
            if "city_migrated_v2" not in rc_cols:
                cursor.execute("ALTER TABLE reward_config ADD COLUMN city_migrated_v2 INTEGER NOT NULL DEFAULT 0;")

            # 6b. Citizen Reward Accounts (Materialized Balance Summary)
            conn.execute("""
            CREATE TABLE IF NOT EXISTS citizen_reward_accounts (
                citizen_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
                available_points INTEGER NOT NULL DEFAULT 0,
                pending_points INTEGER NOT NULL DEFAULT 0,
                lifetime_points INTEGER NOT NULL DEFAULT 0,
                current_level TEXT NOT NULL DEFAULT 'Bronze Citizen',
                verified_complaints_count INTEGER NOT NULL DEFAULT 0,
                unique_issues_count INTEGER NOT NULL DEFAULT 0,
                is_flagged_suspicious INTEGER NOT NULL DEFAULT 0,
                suspicious_reason TEXT,
                updated_at TEXT NOT NULL
            );
            """)

            # 6c. Immutable Reward Transaction Ledger
            conn.execute("""
            CREATE TABLE IF NOT EXISTS citizen_reward_transactions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                transaction_ref TEXT UNIQUE NOT NULL,
                idempotency_key TEXT UNIQUE NOT NULL,
                citizen_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                complaint_id INTEGER REFERENCES complaints(id) ON DELETE SET NULL,
                complaint_reference TEXT,
                event_type TEXT NOT NULL CHECK(event_type IN (
                    'SUBMISSION_PENDING',
                    'VERIFIED_CLOSURE',
                    'USEFUL_EVIDENCE',
                    'UNIQUE_ISSUE_BONUS',
                    'DUPLICATE_VOID',
                    'REJECTED_VOID',
                    'REOPEN_REVERSAL',
                    'MANUAL_ADJUSTMENT'
                )),
                points INTEGER NOT NULL,
                status TEXT NOT NULL CHECK(status IN ('PENDING', 'APPROVED', 'REVERSED')),
                reason TEXT NOT NULL,
                description TEXT,
                city TEXT,
                ward TEXT,
                civic_category TEXT,
                actor_id INTEGER REFERENCES users(id),
                related_transaction_id INTEGER REFERENCES citizen_reward_transactions(id),
                created_at TEXT NOT NULL,
                approved_at TEXT
            );
            """)
            conn.execute("CREATE INDEX IF NOT EXISTS idx_rtx_citizen_status ON citizen_reward_transactions(citizen_id, status);")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_rtx_city_ward_status ON citizen_reward_transactions(city, ward, status, approved_at);")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_rtx_complaint ON citizen_reward_transactions(complaint_id);")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_rtx_approved_at ON citizen_reward_transactions(approved_at);")

            # 6d. Achievement Badges Catalog
            conn.execute("""
            CREATE TABLE IF NOT EXISTS citizen_badges (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                code TEXT UNIQUE NOT NULL,
                name TEXT NOT NULL,
                description TEXT NOT NULL,
                category_filter TEXT,
                required_verified_count INTEGER NOT NULL DEFAULT 1,
                is_enabled INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL
            );
            """)

            # 6e. Earned Citizen Badges
            conn.execute("""
            CREATE TABLE IF NOT EXISTS citizen_badge_awards (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                citizen_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                badge_id INTEGER NOT NULL REFERENCES citizen_badges(id) ON DELETE CASCADE,
                awarded_at TEXT NOT NULL,
                trigger_complaint_id INTEGER REFERENCES complaints(id) ON DELETE SET NULL,
                UNIQUE(citizen_id, badge_id)
            );
            """)
            conn.execute("CREATE INDEX IF NOT EXISTS idx_badge_awards_citizen ON citizen_badge_awards(citizen_id);")

            # 6f. Municipal Recognition & Certificates
            conn.execute("""
            CREATE TABLE IF NOT EXISTS citizen_recognition_awards (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                certificate_no TEXT UNIQUE NOT NULL,
                citizen_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                scope TEXT NOT NULL CHECK(scope IN ('CITY', 'WARD')),
                city TEXT NOT NULL,
                ward TEXT,
                period_key TEXT NOT NULL,
                rank_at_nomination INTEGER,
                points_at_nomination INTEGER NOT NULL DEFAULT 0,
                status TEXT NOT NULL DEFAULT 'Eligible' CHECK(status IN (
                    'Eligible', 'Shortlisted', 'Under Review', 'Approved', 'Rejected', 'Issued'
                )),
                certificate_type TEXT NOT NULL DEFAULT 'PLATFORM_PARTICIPATION' CHECK(certificate_type IN (
                    'PLATFORM_PARTICIPATION', 'OFFICIAL_MUNICIPAL'
                )),
                issuing_authority TEXT NOT NULL DEFAULT 'Urban Service Resolution Platform',
                decision_notes TEXT,
                nominated_by INTEGER REFERENCES users(id),
                approved_by INTEGER REFERENCES users(id),
                issued_at TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            """)
            conn.execute("""
            CREATE UNIQUE INDEX IF NOT EXISTS idx_rec_unique_nomination
            ON citizen_recognition_awards(citizen_id, scope, city, ifnull(ward, ''), period_key);
            """)
            conn.execute("CREATE INDEX IF NOT EXISTS idx_rec_status ON citizen_recognition_awards(status, scope, city, ward);")

            now_cfg_str = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")
            conn.execute("""
            INSERT OR IGNORE INTO reward_config (id, updated_at) VALUES (1, ?);
            """, (now_cfg_str,))

            # One-time idempotent migration: enforce explicit opt-in consent (0) and clear borough-as-ward values
            mig_row = conn.execute("SELECT consent_migrated_v1 FROM reward_config WHERE id = 1;").fetchone()
            if mig_row and int(mig_row["consent_migrated_v1"]) == 0:
                conn.execute("UPDATE users SET leaderboard_consent = 0;")
                conn.execute("""
                UPDATE users
                SET ward = NULL
                WHERE UPPER(COALESCE(ward, '')) IN ('MANHATTAN', 'BROOKLYN', 'QUEENS', 'BRONX', 'STATEN ISLAND');
                """)
                conn.execute("""
                UPDATE complaints
                SET ward = NULL
                WHERE UPPER(COALESCE(ward, '')) IN ('MANHATTAN', 'BROOKLYN', 'QUEENS', 'BRONX', 'STATEN ISLAND');
                """)
                conn.execute("""
                UPDATE citizen_reward_transactions
                SET ward = NULL
                WHERE UPPER(COALESCE(ward, '')) IN ('MANHATTAN', 'BROOKLYN', 'QUEENS', 'BRONX', 'STATEN ISLAND');
                """)
                conn.execute("UPDATE reward_config SET consent_migrated_v1 = 1 WHERE id = 1;")

            # One-time idempotent migration: clear unverified/defaulted city values when coordinates are absent
            city_mig_row = conn.execute("SELECT city_migrated_v2 FROM reward_config WHERE id = 1;").fetchone()
            if city_mig_row and int(city_mig_row["city_migrated_v2"]) == 0:
                conn.execute("""
                UPDATE complaints
                SET city = NULL
                WHERE latitude IS NULL OR longitude IS NULL
                   OR NOT (latitude BETWEEN 40.477 AND 40.917 AND longitude BETWEEN -74.259 AND -73.700);
                """)
                conn.execute("UPDATE users SET city = NULL WHERE role = 'citizen';")
                conn.execute("UPDATE reward_config SET city_migrated_v2 = 1 WHERE id = 1;")

            default_badges = [
                ("ACTIVE_CITIZEN", "Active Citizen", "Earned by having your first civic complaint officially verified and closed.", None, 1, 1, now_cfg_str),
                ("COMMUNITY_CONTRIBUTOR", "Community Contributor", "Earned for 3 verified unique civic issue resolutions.", None, 3, 1, now_cfg_str),
                ("CIVIC_CHAMPION", "Civic Champion", "Earned for 5 verified unique civic issue resolutions.", None, 5, 1, now_cfg_str),
                ("CONSISTENT_CONTRIBUTOR", "Consistent Contributor", "Earned for 10 verified civic resolutions across the platform.", None, 10, 1, now_cfg_str),
                ("CLEAN_CITY_HERO", "Clean City Hero", "Earned for 2 verified sanitation, waste, or dirty condition resolutions.", "DSNY|Dirty Conditions|Missed Collection|Illegal Dumping|Sanitation", 2, 1, now_cfg_str),
                ("WATER_GUARDIAN", "Water Guardian", "Earned for 2 verified water, sewer, or hydrant resolutions.", "DEP|Water|Sewer|Hydrant|Leak", 2, 1, now_cfg_str),
                ("ROAD_SAFETY_REPORTER", "Road Safety Reporter", "Earned for 2 verified street, pothole, signal, or traffic safety resolutions.", "DOT|NYPD|Pothole|Street|Traffic|Signal|Parking", 2, 1, now_cfg_str),
            ]
            conn.executemany("""
            INSERT OR IGNORE INTO citizen_badges (
                code, name, description, category_filter, required_verified_count, is_enabled, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?);
            """, default_badges)

            # --------------------------------------------------
            # SEED DEFAULT USERS (If table is empty or missing departments)
            # --------------------------------------------------
            cursor.execute("SELECT count(*) FROM users;")
            user_count = cursor.fetchone()[0]

            now_str = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")
            if user_count == 0:
                seed_users = [
                    (
                        "admin@civic.nyc.gov",
                        hash_password("AdminPass123!"),
                        "Marcus Vance",
                        "admin",
                        "Operations",
                        "212-555-0100",
                        now_str
                    ),
                    (
                        "officer.smith@dsny.nyc.gov",
                        hash_password("StaffPass123!"),
                        "Officer Sarah Smith",
                        "staff",
                        "DSNY",
                        "212-555-0144",
                        now_str
                    ),
                    (
                        "officer.chen@dot.nyc.gov",
                        hash_password("StaffPass123!"),
                        "Officer David Chen",
                        "staff",
                        "DOT",
                        "212-555-0188",
                        now_str
                    ),
                    (
                        "officer.rivera@nypd.nyc.gov",
                        hash_password("StaffPass123!"),
                        "Officer Marcus Rivera",
                        "staff",
                        "NYPD",
                        "212-555-0155",
                        now_str
                    ),
                    (
                        "inspector.rostova@dep.nyc.gov",
                        hash_password("StaffPass123!"),
                        "Inspector Elena Rostova",
                        "staff",
                        "DEP",
                        "212-555-0177",
                        now_str
                    ),
                    (
                        "inspector.miller@dob.nyc.gov",
                        hash_password("StaffPass123!"),
                        "Inspector Frank Miller",
                        "staff",
                        "DOB",
                        "212-555-0122",
                        now_str
                    ),
                    (
                        "ranger.vance@parks.nyc.gov",
                        hash_password("StaffPass123!"),
                        "Ranger Chloe Vance",
                        "staff",
                        "DPR",
                        "212-555-0133",
                        now_str
                    ),
                    (
                        "citizen.jane@nyc.net",
                        hash_password("CitizenPass123!"),
                        "Jane Doe",
                        "citizen",
                        None,
                        "718-555-0199",
                        now_str
                    ),
                ]
                cursor.executemany("""
                INSERT INTO users (email, password_hash, full_name, role, department, phone, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?);
                """, seed_users)

                # Seed sample operational complaints to populate dashboards immediately
                seed_sample_complaints(conn, now_str)
            else:
                # Ensure NYPD, DEP, DOB, and DPR staff exist in existing operational DBs
                additional_staff = [
                    (
                        "officer.rivera@nypd.nyc.gov",
                        hash_password("StaffPass123!"),
                        "Officer Marcus Rivera",
                        "staff",
                        "NYPD",
                        "212-555-0155",
                        now_str
                    ),
                    (
                        "inspector.rostova@dep.nyc.gov",
                        hash_password("StaffPass123!"),
                        "Inspector Elena Rostova",
                        "staff",
                        "DEP",
                        "212-555-0177",
                        now_str
                    ),
                    (
                        "inspector.miller@dob.nyc.gov",
                        hash_password("StaffPass123!"),
                        "Inspector Frank Miller",
                        "staff",
                        "DOB",
                        "212-555-0122",
                        now_str
                    ),
                    (
                        "ranger.vance@parks.nyc.gov",
                        hash_password("StaffPass123!"),
                        "Ranger Chloe Vance",
                        "staff",
                        "DPR",
                        "212-555-0133",
                        now_str
                    )
                ]
                for u in additional_staff:
                    cursor.execute("SELECT id FROM users WHERE email = ?;", (u[0],))
                    if not cursor.fetchone():
                        cursor.execute("""
                        INSERT INTO users (email, password_hash, full_name, role, department, phone, created_at)
                        VALUES (?, ?, ?, ?, ?, ?, ?);
                        """, u)

    finally:
        conn.close()


def seed_sample_complaints(conn: sqlite3.Connection, base_time: str):
    """Seed a realistic set of initial operational complaints spanning different statuses."""
    cursor = conn.cursor()

    # Get user IDs
    cursor.execute("SELECT id FROM users WHERE email = 'citizen.jane@nyc.net';")
    citizen_row = cursor.fetchone()
    citizen_id = citizen_row[0] if citizen_row else 1

    cursor.execute("SELECT id FROM users WHERE email = 'officer.smith@dsny.nyc.gov';")
    smith_row = cursor.fetchone()
    smith_id = smith_row[0] if smith_row else 2

    cursor.execute("SELECT id FROM users WHERE email = 'officer.chen@dot.nyc.gov';")
    chen_row = cursor.fetchone()
    chen_id = chen_row[0] if chen_row else 3

    cursor.execute("SELECT id FROM users WHERE email = 'admin@civic.nyc.gov';")
    admin_row = cursor.fetchone()
    admin_id = admin_row[0] if admin_row else 1

    sample_complaints = [
        # 1. Submitted (New, Unassigned)
        {
            "reference_no": "NYC-2026-90412",
            "citizen_id": citizen_id,
            "problem": "Dirty Conditions",
            "problem_detail": "Trash / Illegal Dumping",
            "agency": "DSNY",
            "agency_name": "Department of Sanitation",
            "borough": "MANHATTAN",
            "incident_zip": "10001",
            "incident_address": "450 7th Ave",
            "location_type": "Sidewalk",
            "description": "Heavy bags of uncollected commercial garbage overflowing onto pedestrian sidewalk.",
            "latitude": 40.7505,
            "longitude": -73.9934,
            "status": "Submitted",
            "priority": "Medium",
            "assigned_department": "DSNY",
            "assigned_staff_id": None,
            "predicted_duration_days": 0.54,
            "predicted_duration_hours": 13.0,
            "prediction_model_version": "LightGBM_L2",
            "created_at": "2026-10-18 09:30:00",
            "updated_at": "2026-10-18 09:30:00",
            "history": [
                ("Submitted", "Submitted", "Complaint registered via citizen portal. Initial AI prediction: 13.0 hours.", "Jane Doe", "citizen", 1, "2026-10-18 09:30:00")
            ]
        },
        # 2. In Progress (Assigned to Officer Smith, DSNY)
        {
            "reference_no": "NYC-2026-88124",
            "citizen_id": citizen_id,
            "problem": "Dirty Conditions",
            "problem_detail": "Dumpster Overflow",
            "agency": "DSNY",
            "agency_name": "Department of Sanitation",
            "borough": "BROOKLYN",
            "incident_zip": "11201",
            "incident_address": "120 Adams St",
            "location_type": "Commercial",
            "description": "Large construction dumpster overflowing with debris onto bike lane.",
            "latitude": 40.6980,
            "longitude": -73.9890,
            "status": "In Progress",
            "priority": "High",
            "assigned_department": "DSNY",
            "assigned_staff_id": smith_id,
            "predicted_duration_days": 0.75,
            "predicted_duration_hours": 18.0,
            "prediction_model_version": "LightGBM_L2",
            "created_at": "2026-10-17 14:15:00",
            "updated_at": "2026-10-18 10:00:00",
            "history": [
                ("Submitted", "Submitted", "Complaint registered via citizen portal. Initial AI prediction: 18.0 hours.", "Jane Doe", "citizen", 1, "2026-10-17 14:15:00"),
                ("Submitted", "Assigned", "Assigned to DSNY enforcement squad.", "Marcus Vance", "admin", 1, "2026-10-17 15:00:00"),
                ("Assigned", "In Progress", "Officer Smith acknowledged ticket and dispatched sanitation inspection truck #402.", "Officer Sarah Smith", "staff", 1, "2026-10-18 10:00:00")
            ]
        },
        # 3. On Hold (Pothole needing contractor asphalt crew)
        {
            "reference_no": "NYC-2026-77319",
            "citizen_id": citizen_id,
            "problem": "Street Condition",
            "problem_detail": "Pothole Emergency",
            "agency": "DOT",
            "agency_name": "Department of Transportation",
            "borough": "QUEENS",
            "incident_zip": "11375",
            "incident_address": "71st Ave & Queens Blvd",
            "location_type": "Street",
            "description": "Deep 8-inch pothole causing tire damage in center lane.",
            "latitude": 40.7215,
            "longitude": -73.8445,
            "status": "On Hold",
            "priority": "Emergency",
            "assigned_department": "DOT",
            "assigned_staff_id": chen_id,
            "predicted_duration_days": 1.2,
            "predicted_duration_hours": 28.8,
            "prediction_model_version": "LightGBM_L2",
            "hold_reason": "Severe rainfall prevented hot asphalt application; rescheduled for dry conditions.",
            "hold_until": "2026-10-21 08:00:00",
            "created_at": "2026-10-16 11:00:00",
            "updated_at": "2026-10-17 16:30:00",
            "history": [
                ("Submitted", "Submitted", "Pothole reported by citizen.", "Jane Doe", "citizen", 1, "2026-10-16 11:00:00"),
                ("Submitted", "Assigned", "Assigned to DOT Queens rapid repair crew.", "Marcus Vance", "admin", 1, "2026-10-16 11:30:00"),
                ("Assigned", "In Progress", "Crew inspected site and placed emergency reflective safety cones.", "Officer David Chen", "staff", 1, "2026-10-16 13:00:00"),
                ("In Progress", "On Hold", "Heavy rain storm halted paving. Resuming upon ground dry-out.", "Officer David Chen", "staff", 1, "2026-10-17 16:30:00")
            ]
        },
        # 4. Resolved - Pending Verification (Staff completed work)
        {
            "reference_no": "NYC-2026-64102",
            "citizen_id": citizen_id,
            "problem": "Illegal Parking",
            "problem_detail": "Blocked Hydrant",
            "agency": "NYPD",
            "agency_name": "New York City Police Department",
            "borough": "BRONX",
            "incident_zip": "10451",
            "incident_address": "Grand Concourse & E 161st St",
            "location_type": "Street/Sidewalk",
            "description": "Commercial truck parked directly across active fire hydrant.",
            "latitude": 40.8260,
            "longitude": -73.9230,
            "status": "Resolved - Pending Verification",
            "priority": "High",
            "assigned_department": "NYPD",
            "assigned_staff_id": None,
            "predicted_duration_days": 0.15,
            "predicted_duration_hours": 3.6,
            "prediction_model_version": "LightGBM_L2",
            "resolution_notes": "Summons #NYPD-88219 issued. Vehicle towed from hydrant zone.",
            "created_at": "2026-10-19 08:00:00",
            "updated_at": "2026-10-19 11:15:00",
            "resolved_at": "2026-10-19 11:15:00",
            "history": [
                ("Submitted", "Submitted", "Vehicle blocking hydrant reported.", "Jane Doe", "citizen", 1, "2026-10-19 08:00:00"),
                ("Submitted", "In Progress", "Patrol car dispatched to location.", "Marcus Vance", "admin", 1, "2026-10-19 08:45:00"),
                ("In Progress", "Resolved - Pending Verification", "Summons issued and tow truck cleared hydrant.", "Marcus Vance", "admin", 1, "2026-10-19 11:15:00")
            ]
        },
        # 5. Closed (Fully Verified & Closed)
        {
            "reference_no": "NYC-2026-51980",
            "citizen_id": citizen_id,
            "problem": "Noise - Residential",
            "problem_detail": "Loud Music/Party",
            "agency": "NYPD",
            "agency_name": "New York City Police Department",
            "borough": "MANHATTAN",
            "incident_zip": "10002",
            "incident_address": "88 Ludlow St",
            "location_type": "Residential",
            "description": "Excessive stereo noise past midnight.",
            "latitude": 40.7180,
            "longitude": -73.9900,
            "status": "Closed",
            "priority": "Low",
            "assigned_department": "NYPD",
            "assigned_staff_id": None,
            "predicted_duration_days": 0.1,
            "predicted_duration_hours": 2.4,
            "actual_resolution_hours": 2.2,
            "prediction_model_version": "LightGBM_L2",
            "resolution_notes": "Officers arrived at scene, tenant complied with noise reduction order.",
            "created_at": "2026-10-15 01:00:00",
            "updated_at": "2026-10-15 03:12:00",
            "resolved_at": "2026-10-15 03:12:00",
            "closed_at": "2026-10-15 03:15:00",
            "history": [
                ("Submitted", "Submitted", "Noise complaint received.", "Jane Doe", "citizen", 1, "2026-10-15 01:00:00"),
                ("Submitted", "In Progress", "Unit 14 dispatched.", "Marcus Vance", "admin", 1, "2026-10-15 01:30:00"),
                ("In Progress", "Resolved - Pending Verification", "Condition corrected on arrival.", "Marcus Vance", "admin", 1, "2026-10-15 03:12:00"),
                ("Resolved - Pending Verification", "Closed", "Admin verified officer bodycam log. Case closed.", "Marcus Vance", "admin", 1, "2026-10-15 03:15:00")
            ]
        }
    ]

    for item in sample_complaints:
        complaint_id = insert_returning_id(cursor, """
        INSERT INTO complaints (
            reference_no, citizen_id, problem, problem_detail, agency, agency_name,
            borough, incident_zip, incident_address, location_type, description,
            latitude, longitude, status, suggested_priority, priority, priority_override_reason,
            assigned_department, assigned_staff_id, predicted_duration_days, predicted_duration_hours,
            prediction_model_version, prediction_timestamp, hold_reason, hold_until, resolution_notes,
            actual_resolution_hours, created_at, updated_at, resolved_at, closed_at
        ) VALUES (
            ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        );
        """, (
            item["reference_no"],
            item["citizen_id"],
            item["problem"],
            item["problem_detail"],
            item["agency"],
            item["agency_name"],
            item["borough"],
            item["incident_zip"],
            item["incident_address"],
            item["location_type"],
            item["description"],
            item["latitude"],
            item["longitude"],
            item["status"],
            item.get("suggested_priority", item["priority"]),
            item["priority"],
            item.get("priority_override_reason"),
            item["assigned_department"],
            item["assigned_staff_id"],
            item["predicted_duration_days"],
            item["predicted_duration_hours"],
            item["prediction_model_version"],
            item["created_at"],
            item.get("hold_reason"),
            item.get("hold_until"),
            item.get("resolution_notes"),
            item.get("actual_resolution_hours"),
            item["created_at"],
            item["updated_at"],
            item.get("resolved_at"),
            item.get("closed_at")
        ))

        # Insert history events
        for h in item["history"]:
            cursor.execute("""
            INSERT INTO complaint_history (
                complaint_id, actor_name, actor_role, from_status, to_status, action, comment, is_public, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);
            """, (
                complaint_id,
                h[3],
                h[4],
                h[0],
                h[1],
                h[1],
                h[2],
                h[5],
                h[6]
            ))

    # Add 1 sample feedback record for the closed complaint
    cursor.execute("SELECT id FROM complaints WHERE reference_no = 'NYC-2026-51980';")
    closed_row = cursor.fetchone()
    if closed_row:
        cursor.execute("""
        INSERT INTO complaint_feedback (complaint_id, citizen_id, rating, feedback_text, created_at)
        VALUES (?, ?, 5, 'Quick response in the middle of the night. Thank you!', '2026-10-15 09:00:00');
        """, (closed_row[0], citizen_id))


# Ensure database and seed data are ready on import
init_operational_db()

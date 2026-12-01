"""
scripts/migrate_sqlite_to_postgres.py

One-time, idempotent, read-only-source migration from local SQLite (data/operational.db)
to PostgreSQL (configured via DATABASE_URL).

Does NOT modify data/operational.db.
Usage:
    DATABASE_URL="postgresql://..." python -m scripts.migrate_sqlite_to_postgres
"""

import os
import sqlite3
import sys
from pathlib import Path

from api import operational_db as db

SQLITE_PATH = Path(__file__).resolve().parent.parent / "data" / "operational.db"

# Foreign-key safe insertion order across all 19 tables
TABLE_ORDER = [
    "users",
    "departments",
    "department_category_mappings",
    "department_accounts",
    "complaints",
    "complaint_duplicates",
    "complaint_evidence",
    "complaint_history",
    "complaint_feedback",
    "notifications",
    "admin_audit_logs",
    "login_events",
    "otp_resets",
    "reward_config",
    "citizen_reward_accounts",
    "citizen_reward_transactions",
    "citizen_badges",
    "citizen_badge_awards",
    "citizen_recognition_awards",
]

IDENTITY_TABLES = [
    "users",
    "departments",
    "department_category_mappings",
    "department_accounts",
    "complaints",
    "complaint_duplicates",
    "complaint_evidence",
    "complaint_history",
    "complaint_feedback",
    "notifications",
    "admin_audit_logs",
    "login_events",
    "otp_resets",
    "citizen_reward_transactions",
    "citizen_badges",
    "citizen_badge_awards",
    "citizen_recognition_awards",
]


def migrate():
    if not db.is_postgres():
        print("ERROR: DATABASE_URL environment variable must be set to target PostgreSQL.")
        sys.exit(1)

    if not SQLITE_PATH.is_file():
        print(f"ERROR: Source SQLite database not found: {SQLITE_PATH}")
        sys.exit(1)

    print(f"Reading source SQLite (read-only): {SQLITE_PATH}")
    src = sqlite3.connect(f"file:{SQLITE_PATH}?mode=ro", uri=True)
    src.row_factory = sqlite3.Row

    print("Initializing PostgreSQL schema (19 tables)...")
    db.init_postgres_schema(seed_defaults=False)

    pg = db.get_db_connection()
    try:
        with pg:
            # Verify target is empty to prevent accidental duplicate/overwrite
            existing_users = pg.execute("SELECT COUNT(*) FROM users;").fetchone()[0]
            if existing_users > 0:
                print(
                    f"ABORTED: Target PostgreSQL 'users' table already has {existing_users} rows. "
                    "Use a clean database before migrating."
                )
                sys.exit(1)

            deferred_canonical = []
            deferred_related_tx = []

            for table in TABLE_ORDER:
                rows = src.execute(f"SELECT * FROM {table};").fetchall()
                if not rows:
                    print(f"  {table}: 0 rows (skipped)")
                    continue

                cols = list(rows[0].keys())
                placeholders = ", ".join(["?"] * len(cols))
                col_list = ", ".join(cols)
                sql = f"INSERT INTO {table} ({col_list}) VALUES ({placeholders});"

                batch = []
                for r in rows:
                    vals = dict(r)
                    if table == "complaints" and vals.get("canonical_complaint_id") is not None:
                        deferred_canonical.append((vals["canonical_complaint_id"], vals["id"]))
                        vals["canonical_complaint_id"] = None
                    elif (
                        table == "citizen_reward_transactions"
                        and vals.get("related_transaction_id") is not None
                    ):
                        deferred_related_tx.append((vals["related_transaction_id"], vals["id"]))
                        vals["related_transaction_id"] = None
                    batch.append(tuple(vals[c] for c in cols))

                pg.executemany(sql, batch)
                print(f"  {table}: migrated {len(batch)} rows")

            # Restore self-referential foreign keys
            for canonical_id, comp_id in deferred_canonical:
                pg.execute(
                    "UPDATE complaints SET canonical_complaint_id = ? WHERE id = ?;",
                    (canonical_id, comp_id),
                )
            for rel_tx_id, tx_id in deferred_related_tx:
                pg.execute(
                    "UPDATE citizen_reward_transactions SET related_transaction_id = ? WHERE id = ?;",
                    (rel_tx_id, tx_id),
                )

            # Reset PostgreSQL identity sequences to MAX(id)
            for table in IDENTITY_TABLES:
                pg.execute(
                    f"SELECT setval(pg_get_serial_sequence('{table}', 'id'), "
                    f"COALESCE((SELECT MAX(id) FROM {table}), 1), "
                    f"(SELECT COUNT(*) > 0 FROM {table}));"
                )

        # Verify row-count parity
        print("\nVerifying row counts:")
        mismatches = 0
        for table in TABLE_ORDER:
            s_cnt = src.execute(f"SELECT COUNT(*) FROM {table};").fetchone()[0]
            p_cnt = pg.execute(f"SELECT COUNT(*) FROM {table};").fetchone()[0]
            status = "OK" if s_cnt == p_cnt else "MISMATCH"
            if s_cnt != p_cnt:
                mismatches += 1
            print(f"  {table}: sqlite={s_cnt} postgres={p_cnt} [{status}]")

        if mismatches:
            print(f"\nFAILED: {mismatches} table count mismatches detected.")
            sys.exit(1)
        print("\nMigration completed and verified with 100% row-count parity.")
    finally:
        pg.close()
        src.close()


if __name__ == "__main__":
    migrate()

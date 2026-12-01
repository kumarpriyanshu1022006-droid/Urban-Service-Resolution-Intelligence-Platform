"""
api/bootstrap_owner.py

Idempotent Platform Owner (super_admin) Provisioning CLI & Helper.
- Creates exactly one primary Platform Owner (role='super_admin', is_owner=1) if none exists.
- Never auto-promotes any existing seeded Admin account.
- Uses configurable email (--email or PLATFORM_OWNER_EMAIL env var).
- Generates a cryptographically secure random temporary password, sets must_change_password = 1,
  and prints the one-time credential to terminal output once.
- Never stores plaintext passwords or creates duplicate owners.

Usage:
    python -m api.bootstrap_owner --email owner@yourdomain.gov
"""

import argparse
import os
import secrets
from datetime import datetime
from typing import Optional, Dict, Any

import api.operational_db as db


def provision_platform_owner(
    email: Optional[str] = None,
    full_name: str = "Platform Owner",
) -> Dict[str, Any]:
    """Provision the single primary Platform Owner (super_admin) if none exists."""
    db.init_operational_db()
    conn = db.get_db_connection()
    now_str = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")
    try:
        cursor = conn.cursor()
        existing = cursor.execute(
            "SELECT id, email FROM users WHERE role = 'super_admin' OR is_owner = 1 LIMIT 1;"
        ).fetchone()
        if existing:
            return {
                "created": False,
                "email": existing["email"],
                "message": f"Existing Platform Owner preserved ({existing['email']}). No duplicate created.",
            }

        target_email = (email or os.environ.get("PLATFORM_OWNER_EMAIL") or "").strip().lower()
        if not target_email or "@" not in target_email or "." not in target_email.split("@")[-1]:
            raise ValueError(
                "A valid owner email must be supplied via --email or PLATFORM_OWNER_EMAIL environment variable."
            )

        conflict_user = cursor.execute(
            "SELECT id, role FROM users WHERE LOWER(email) = LOWER(?);",
            (target_email,),
        ).fetchone()
        if conflict_user:
            raise ValueError(
                f"Email '{target_email}' is already used by an existing '{conflict_user['role']}' account. "
                "Use a dedicated Platform Owner email (existing Admin accounts are never auto-promoted)."
            )

        conflict_dept = cursor.execute(
            "SELECT id FROM department_accounts WHERE LOWER(email) = LOWER(?);",
            (target_email,),
        ).fetchone()
        if conflict_dept:
            raise ValueError(f"Email '{target_email}' is already assigned to a department account.")

        temp_pw = secrets.token_urlsafe(14)
        pw_hash = db.hash_password(temp_pw)
        clean_name = (full_name or "Platform Owner").strip()

        with conn:
            owner_id = db.insert_returning_id(
                cursor,
                """
                INSERT INTO users (
                    email, password_hash, full_name, role, is_active,
                    must_change_password, token_version, admin_permissions, is_owner, created_at
                ) VALUES (?, ?, ?, 'super_admin', 1, 1, 1, '["*"]', 1, ?);
                """,
                (target_email, pw_hash, clean_name, now_str),
            )
            cursor.execute(
                """
                INSERT INTO admin_audit_logs (actor_id, actor_email, action, target_user_id, target_email, details, created_at)
                VALUES (?, ?, 'cli_owner_bootstrap', ?, ?, 'Primary Platform Owner (super_admin) provisioned', ?);
                """,
                (owner_id, target_email, owner_id, target_email, now_str),
            )

        return {
            "created": True,
            "owner_id": owner_id,
            "email": target_email,
            "temporary_password": temp_pw,
            "message": "Platform Owner (super_admin) created. Sign in and change your temporary password immediately.",
        }
    finally:
        conn.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Provision the primary Platform Owner (super_admin) account.")
    parser.add_argument("--email", help="Platform Owner email address (or set PLATFORM_OWNER_EMAIL).")
    parser.add_argument("--name", default="Platform Owner", help="Display name for the Platform Owner.")
    args = parser.parse_args()
    res = provision_platform_owner(email=args.email, full_name=args.name)
    print(res["message"])
    if res.get("created"):
        print(f"Owner Email: {res['email']}")
        print(f"One-Time Temporary Password: {res['temporary_password']}")
        print("IMPORTANT: Store this safely and change it immediately on first login.")

"""
api/bootstrap_admin.py

Idempotent Initial Admin Account Provisioning CLI & Helper.
- Creates exactly one initial Admin account if NO admin exists.
- Uses configurable email (--email or INITIAL_ADMIN_EMAIL env var).
- Generates a strong random temporary password, sets must_change_password = 1,
  and prints the one-time credential to terminal output once.
- Never creates duplicate Admin accounts or overwrites existing Admins.

Usage:
    python -m api.bootstrap_admin --email admin@yourcity.gov
"""

import argparse
import os
import secrets
from datetime import datetime
from typing import Optional, Dict, Any

import api.operational_db as db


def provision_initial_admin(email: Optional[str] = None) -> Dict[str, Any]:
    db.init_operational_db()
    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        existing = cursor.execute(
            "SELECT id, email FROM users WHERE role = 'admin' LIMIT 1;"
        ).fetchone()
        if existing:
            return {
                "created": False,
                "email": existing["email"],
                "message": f"Existing Admin account preserved ({existing['email']}). No duplicate created.",
            }

        target_email = (email or os.environ.get("INITIAL_ADMIN_EMAIL") or "").strip().lower()
        if not target_email or "@" not in target_email:
            raise ValueError(
                "A valid Admin email must be supplied via --email or INITIAL_ADMIN_EMAIL environment variable."
            )

        temp_pw = secrets.token_urlsafe(12)
        hashed = db.hash_password(temp_pw)
        now_str = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")
        with conn:
            cursor.execute("""
            INSERT INTO users (
                email, password_hash, full_name, role, is_active,
                must_change_password, token_version, created_at
            ) VALUES (?, ?, 'Municipal Administrator', 'admin', 1, 1, 1, ?);
            """, (target_email, hashed, now_str))
        return {
            "created": True,
            "email": target_email,
            "temporary_password": temp_pw,
            "message": "Initial Admin account created. Change temporary password immediately after first login.",
        }
    finally:
        conn.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Provision initial Municipal Admin account.")
    parser.add_argument("--email", help="Initial Admin email address (or set INITIAL_ADMIN_EMAIL).")
    args = parser.parse_args()
    res = provision_initial_admin(args.email)
    print(res["message"])
    if res.get("created"):
        print(f"Email: {res['email']}")
        print(f"One-Time Temporary Password: {res['temporary_password']}")

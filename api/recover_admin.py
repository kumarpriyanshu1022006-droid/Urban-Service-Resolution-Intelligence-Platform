"""
api/recover_admin.py

Secure Local CLI for Recovering Access to an Existing Municipal Admin Account.
- Locates the existing Admin account without creating duplicates.
- Generates a cryptographically secure random temporary password.
- Stores only the PBKDF2-HMAC-SHA256 password hash via api.operational_db.hash_password.
- Sets must_change_password = 1 so Admin must set a new password immediately after login.
- Increments token_version to invalidate all prior sessions/tokens.
- Preserves the existing Admin email unless --new-email is explicitly provided.
- Prints the temporary password once to stdout and never logs or stores it in plaintext.

Usage:
    python -m api.recover_admin
    python -m api.recover_admin --email admin@civic.nyc.gov
    python -m api.recover_admin --email admin@civic.nyc.gov --new-email security@city.gov
"""

import argparse
import secrets
from datetime import datetime
from typing import Optional, Dict, Any

import api.operational_db as db


def recover_admin_password(
    email: Optional[str] = None,
    new_email: Optional[str] = None,
) -> Dict[str, Any]:
    """Reset an existing Admin account's password to a one-time random temporary password."""
    db.init_operational_db()
    conn = db.get_db_connection()
    now_str = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")
    try:
        cursor = conn.cursor()

        if email and email.strip():
            target_lookup = email.strip().lower()
            admin_row = cursor.execute(
                """
                SELECT id, email, full_name, role, is_active, token_version
                FROM users
                WHERE LOWER(email) = LOWER(?) AND role = 'admin';
                """,
                (target_lookup,),
            ).fetchone()
            if not admin_row:
                raise ValueError(
                    f"No Admin account found matching '{email.strip()}'. No account was created or modified."
                )
        else:
            admins = cursor.execute(
                """
                SELECT id, email, full_name, role, is_active, token_version
                FROM users
                WHERE role = 'admin'
                ORDER BY id ASC;
                """
            ).fetchall()
            if not admins:
                raise ValueError(
                    "No Admin account exists in the database. Run 'python -m api.bootstrap_admin --email <email>' instead."
                )
            if len(admins) > 1:
                raise ValueError(
                    "Multiple Admin accounts exist. Specify the target Admin with --email <admin-email>."
                )
            admin_row = admins[0]

        final_email = admin_row["email"]
        if new_email is not None:
            clean_new_email = new_email.strip().lower()
            if "@" not in clean_new_email or "." not in clean_new_email.split("@")[-1]:
                raise ValueError("Invalid --new-email address.")
            conflict_user = cursor.execute(
                "SELECT id FROM users WHERE LOWER(email) = LOWER(?) AND id != ?;",
                (clean_new_email, admin_row["id"]),
            ).fetchone()
            conflict_dept = cursor.execute(
                "SELECT id FROM department_accounts WHERE LOWER(email) = LOWER(?);",
                (clean_new_email,),
            ).fetchone()
            if conflict_user or conflict_dept:
                raise ValueError(f"Email '{clean_new_email}' is already assigned to another account.")
            final_email = clean_new_email

        temp_pw = secrets.token_urlsafe(12)
        pw_hash = db.hash_password(temp_pw)
        old_tv = admin_row["token_version"] or 1
        new_tv = old_tv + 1

        with conn:
            cursor.execute(
                """
                UPDATE users
                SET email = ?,
                    password_hash = ?,
                    must_change_password = 1,
                    is_active = 1,
                    token_version = ?
                WHERE id = ? AND role = 'admin';
                """,
                (final_email, pw_hash, new_tv, admin_row["id"]),
            )
            cursor.execute(
                """
                INSERT INTO admin_audit_logs (actor_id, actor_email, action, target_user_id, target_email, details, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?);
                """,
                (
                    admin_row["id"],
                    final_email,
                    "cli_admin_password_recovery",
                    admin_row["id"],
                    final_email,
                    f"CLI recovery executed; must_change_password=1; token_version={old_tv}->{new_tv}",
                    now_str,
                ),
            )

        return {
            "recovered": True,
            "admin_id": admin_row["id"],
            "email": final_email,
            "temporary_password": temp_pw,
            "must_change_password": True,
            "token_version": new_tv,
            "message": "Admin temporary password generated. Old sessions invalidated.",
        }
    finally:
        conn.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(
        description="Recover access to an existing Municipal Admin account via a one-time temporary password."
    )
    parser.add_argument(
        "--email",
        help="Existing Admin email address (optional if only one Admin account exists).",
    )
    parser.add_argument(
        "--new-email",
        help="Optional new Admin email address (existing email is preserved if omitted).",
    )
    args = parser.parse_args()
    res = recover_admin_password(email=args.email, new_email=args.new_email)
    print(res["message"])
    print(f"Admin Email: {res['email']}")
    print(f"One-Time Temporary Password: {res['temporary_password']}")
    print("IMPORTANT: Sign in with this temporary password and set a new password immediately.")

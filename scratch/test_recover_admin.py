"""
Isolated tests for api.recover_admin (CLI Admin Account Recovery).
Runs on a temporary copy of data/operational.db so production data is untouched.
"""

import shutil
import sqlite3
import tempfile
from pathlib import Path
from fastapi import FastAPI
from fastapi.testclient import TestClient

import api.operational_db as db
import api.operational_router as opr
import api.recover_admin as recover_admin
from api.auth import generate_token


def run_tests():
    src_db = Path(db.DB_PATH)
    assert src_db.exists(), f"{src_db} must exist"

    tmp_dir = tempfile.mkdtemp(prefix="test_recover_admin_")
    tmp_db = Path(tmp_dir) / "operational.db"
    shutil.copy2(src_db, tmp_db)

    orig_db_path = db.DB_PATH
    db.DB_PATH = str(tmp_db)

    try:
        db.init_operational_db()
        app = FastAPI()
        app.include_router(opr.router, prefix="/api/operations")
        client = TestClient(app)

        # Snapshot counts of existing operational tables before recovery
        conn = db.get_db_connection()
        before_counts = {
            t: conn.execute(f"SELECT count(*) FROM {t};").fetchone()[0]
            for t in ("users", "departments", "complaints", "complaint_history", "complaint_evidence", "notifications")
        }
        admin_before = dict(
            conn.execute(
                "SELECT id, email, password_hash, token_version FROM users WHERE role = 'admin' LIMIT 1;"
            ).fetchone()
        )
        citizen_before = dict(
            conn.execute("SELECT id, email FROM users WHERE role = 'citizen' LIMIT 1;").fetchone()
        )
        conn.close()

        # Generate a valid session token BEFORE recovery
        old_token = generate_token(
            admin_before["id"],
            admin_before["email"],
            "admin",
            token_version=admin_before["token_version"] or 1,
        )
        old_headers = {"Authorization": f"Bearer {old_token}"}
        assert client.get("/api/operations/auth/me", headers=old_headers).status_code == 200

        # 1. Invalid target (citizen email or nonexistent email) must fail and not create duplicate admin
        for bad_email in (citizen_before["email"], "nonexistent.admin@city.gov"):
            try:
                recover_admin.recover_admin_password(email=bad_email)
                raise AssertionError(f"Expected ValueError for {bad_email}")
            except ValueError:
                pass

        # 2. Successful recovery preserving existing Admin email
        rec = recover_admin.recover_admin_password()
        assert rec["recovered"] is True
        assert rec["email"] == admin_before["email"]
        assert rec["must_change_password"] is True
        assert rec["token_version"] == (admin_before["token_version"] or 1) + 1
        temp_pw = rec["temporary_password"]
        assert len(temp_pw) >= 12

        # 3. Verify DB stores only hash (not plaintext), no duplicate admin created, audit log has no plaintext pw
        conn = db.get_db_connection()
        admins = conn.execute("SELECT id, email, password_hash, must_change_password, token_version FROM users WHERE role = 'admin';").fetchall()
        assert len(admins) == 1, f"Expected exactly 1 admin, found {len(admins)}"
        adm = dict(admins[0])
        assert adm["password_hash"] != temp_pw
        assert db.verify_password(temp_pw, adm["password_hash"]) is True
        assert adm["must_change_password"] == 1
        assert adm["token_version"] == rec["token_version"]

        audit_row = conn.execute(
            "SELECT action, details FROM admin_audit_logs ORDER BY id DESC LIMIT 1;"
        ).fetchone()
        assert audit_row["action"] == "cli_admin_password_recovery"
        assert temp_pw not in (audit_row["details"] or "")

        # Verify operational data integrity (all counts unchanged)
        after_counts = {
            t: conn.execute(f"SELECT count(*) FROM {t};").fetchone()[0]
            for t in ("users", "departments", "complaints", "complaint_history", "complaint_evidence", "notifications")
        }
        conn.close()
        assert before_counts == after_counts, f"Operational counts changed: {before_counts} -> {after_counts}"

        # 4. Old token is invalidated (401)
        assert client.get("/api/operations/auth/me", headers=old_headers).status_code == 401

        # 5. Invalid credentials fail (401); temporary password succeeds with must_change_password=True
        assert client.post(
            "/api/operations/auth/login",
            json={"email": adm["email"], "password": "WrongPassword123!"}
        ).status_code == 401

        login_res = client.post(
            "/api/operations/auth/login",
            json={"email": adm["email"], "password": temp_pw}
        )
        assert login_res.status_code == 200, login_res.text
        assert login_res.json()["user"]["must_change_password"] is True
        temp_headers = {"Authorization": f"Bearer {login_res.json()['token']}"}

        # 6. Admin sets a new permanent password -> clears must_change_password and rotates token_version
        chg_res = client.post(
            "/api/operations/auth/change-password",
            headers=temp_headers,
            json={"current_password": temp_pw, "new_password": "NewSecureAdminPass2026!"}
        )
        assert chg_res.status_code == 200, chg_res.text
        assert client.get("/api/operations/auth/me", headers=temp_headers).status_code == 401

        new_login = client.post(
            "/api/operations/auth/login",
            json={"email": adm["email"], "password": "NewSecureAdminPass2026!"}
        )
        assert new_login.status_code == 200
        assert new_login.json()["user"]["must_change_password"] is False

        print("ALL ADMIN RECOVERY CLI TESTS PASSED (100%)")
    finally:
        db.DB_PATH = orig_db_path
        shutil.rmtree(tmp_dir, ignore_errors=True)


if __name__ == "__main__":
    run_tests()

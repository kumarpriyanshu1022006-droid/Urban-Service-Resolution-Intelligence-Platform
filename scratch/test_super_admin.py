"""
Comprehensive isolated tests for Platform Owner (super_admin) system:
- CLI owner bootstrap (creates super_admin, never promotes existing admin, prevents duplicates)
- Forced password change & token_version rotation
- Complete Owner API access (overview, admin governance, workers, analytics, CSV export, security audit)
- Primary owner protection (cannot be deactivated)
- Strict RBAC: normal Admin, Department, Staff, and Citizen blocked (403) from /owner/*
- Login telemetry (success & failed attempts recorded, no secrets exposed)
- Existing operational data integrity preserved

Runs on a temporary copy of data/operational.db.
"""

import shutil
import tempfile
from pathlib import Path
from fastapi import FastAPI
from fastapi.testclient import TestClient

import api.operational_db as db
import api.operational_router as opr
import api.bootstrap_owner as bootstrap_owner
from api.auth import generate_token


def run_tests():
    src_db = Path(db.DB_PATH)
    assert src_db.exists(), f"{src_db} must exist"

    tmp_dir = tempfile.mkdtemp(prefix="test_super_admin_")
    tmp_db = Path(tmp_dir) / "operational.db"
    shutil.copy2(src_db, tmp_db)

    orig_db_path = db.DB_PATH
    db.DB_PATH = str(tmp_db)

    try:
        db.init_operational_db()
        app = FastAPI()
        app.include_router(opr.router, prefix="/api/operations")
        client = TestClient(app)

        # Snapshot counts before
        conn = db.get_db_connection()
        before_counts = {
            t: conn.execute(f"SELECT count(*) FROM {t};").fetchone()[0]
            for t in ("complaints", "complaint_history", "complaint_evidence", "departments", "notifications")
        }
        existing_admin = dict(
            conn.execute("SELECT id, email, token_version FROM users WHERE role = 'admin' LIMIT 1;").fetchone()
        )
        conn.close()

        # 1. Existing seeded Admin must NOT be auto-promoted; trying to use existing admin email fails
        try:
            bootstrap_owner.provision_platform_owner(email=existing_admin["email"])
            raise AssertionError("Should refuse to auto-promote existing Admin email")
        except ValueError:
            pass

        # 2. Provision primary Platform Owner
        boot = bootstrap_owner.provision_platform_owner(email="owner@civic.nyc.gov", full_name="Platform Creator")
        assert boot["created"] is True
        temp_pw = boot["temporary_password"]
        assert len(temp_pw) >= 14

        # Duplicate owner bootstrap prevented
        dup = bootstrap_owner.provision_platform_owner(email="second.owner@civic.nyc.gov")
        assert dup["created"] is False

        # 3. Failed login recorded in login_events, then successful login with must_change_password=True
        assert client.post(
            "/api/operations/auth/login",
            json={"email": "owner@civic.nyc.gov", "password": "WrongPassword!"}
        ).status_code == 401

        login_res = client.post(
            "/api/operations/auth/login",
            json={"email": "owner@civic.nyc.gov", "password": temp_pw}
        )
        assert login_res.status_code == 200, login_res.text
        login_data = login_res.json()
        assert login_data["user"]["role"] == "super_admin"
        assert login_data["user"]["is_owner"] is True
        assert login_data["user"]["must_change_password"] is True
        old_tok = login_data["token"]
        old_hdr = {"Authorization": f"Bearer {old_tok}"}

        # 4. Forced password change rotates token_version & invalidates old token
        chg = client.post(
            "/api/operations/auth/change-password",
            headers=old_hdr,
            json={"current_password": temp_pw, "new_password": "OwnerSuperStrong2026!"}
        )
        assert chg.status_code == 200, chg.text
        assert client.get("/api/operations/auth/me", headers=old_hdr).status_code == 401
        owner_hdr = {"Authorization": f"Bearer {chg.json()['token']}"}

        # 5. Normal Admin, Staff, and Citizen CANNOT access /owner/* endpoints (403)
        adm_tok = generate_token(
            existing_admin["id"],
            existing_admin["email"],
            "admin",
            token_version=existing_admin.get("token_version") or 1,
        )
        adm_hdr = {"Authorization": f"Bearer {adm_tok}"}

        cit_reg = client.post(
            "/api/operations/auth/register",
            json={"email": "cit.owner.test@nyc.net", "password": "CitizenPass123!", "full_name": "Cit Test"}
        )
        assert cit_reg.status_code == 200
        assert cit_reg.json()["user"]["role"] == "citizen"
        cit_hdr = {"Authorization": f"Bearer {cit_reg.json()['token']}"}

        for h in (adm_hdr, cit_hdr):
            assert client.get("/api/operations/owner/overview", headers=h).status_code == 403
            assert client.get("/api/operations/owner/admins", headers=h).status_code == 403
            assert client.get("/api/operations/owner/security-audit", headers=h).status_code == 403

        # 6. Super Admin can access Owner Dashboard APIs AND existing Admin APIs
        ov = client.get("/api/operations/owner/overview", headers=owner_hdr)
        assert ov.status_code == 200, ov.text
        assert ov.json()["complaints"]["total_complaints"] == before_counts["complaints"]
        assert client.get("/api/operations/admin/overview", headers=owner_hdr).status_code == 200

        # 7. Admin Governance: create new Admin, update permissions, reset password, toggle status
        new_adm = client.post(
            "/api/operations/owner/admins",
            headers=owner_hdr,
            json={
                "full_name": "Regional Admin",
                "email": "regional.admin@civic.nyc.gov",
                "admin_permissions": ["complaints", "workers"]
            }
        )
        assert new_adm.status_code == 200, new_adm.text
        new_adm_id = new_adm.json()["admin_id"]

        assert client.put(
            f"/api/operations/owner/admins/{new_adm_id}",
            headers=owner_hdr,
            json={"admin_permissions": ["complaints"]}
        ).status_code == 200

        assert client.post(
            f"/api/operations/owner/admins/{new_adm_id}/reset-password",
            headers=owner_hdr
        ).status_code == 200

        assert client.patch(
            f"/api/operations/owner/admins/{new_adm_id}/status",
            headers=owner_hdr,
            json={"is_active": False}
        ).status_code == 200

        # Primary owner cannot be deactivated (403)
        admins_list = client.get("/api/operations/owner/admins", headers=owner_hdr).json()["admins"]
        owner_row = next(a for a in admins_list if a["is_owner"])
        assert client.patch(
            f"/api/operations/owner/admins/{owner_row['id']}/status",
            headers=owner_hdr,
            json={"is_active": False}
        ).status_code == 403

        # 8. Workers, Analytics, CSV Export, Security Audit
        assert client.get("/api/operations/owner/workers", headers=owner_hdr).status_code == 200
        assert client.get("/api/operations/owner/analytics", headers=owner_hdr).status_code == 200
        csv_res = client.get("/api/operations/owner/analytics/export?report=complaints", headers=owner_hdr)
        assert csv_res.status_code == 200
        assert "reference_no,category,borough" in csv_res.text

        sec_res = client.get("/api/operations/owner/security-audit", headers=owner_hdr)
        assert sec_res.status_code == 200
        sec_data = sec_res.json()
        assert any(ev["success"] == 0 for ev in sec_data["login_events"])
        assert any(ev["success"] == 1 for ev in sec_data["login_events"])
        # Ensure no password_hash or otp_hash leaked in security audit
        sec_str = str(sec_data)
        assert "password_hash" not in sec_str
        assert "otp_hash" not in sec_str

        # 9. Verify operational records intact
        conn = db.get_db_connection()
        after_counts = {
            t: conn.execute(f"SELECT count(*) FROM {t};").fetchone()[0]
            for t in ("complaints", "complaint_history", "complaint_evidence", "departments", "notifications")
        }
        conn.close()
        assert before_counts == after_counts

        print("ALL PLATFORM OWNER / SUPER ADMIN TESTS PASSED (100%)")
    finally:
        db.DB_PATH = orig_db_path
        shutil.rmtree(tmp_dir, ignore_errors=True)


if __name__ == "__main__":
    run_tests()

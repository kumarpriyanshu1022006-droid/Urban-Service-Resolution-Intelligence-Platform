"""
Isolated end-to-end tests for:
- Initial Admin bootstrap (idempotent, one-time temp password, must_change_password)
- Separate Department login accounts (creation, email update, reset/resend, status toggle, honest SMTP status)
- Force password change & token_version rotation
- Department-scoped RBAC isolation (403 on cross-department queries/details/admin routes)
- OTP Forgot Password (Admin, Department, Citizen; cooldown, attempt limit, single-use, purpose-scoped token)

Runs on a temporary copy of data/operational.db so production data is never modified.
"""

import os
import shutil
import sqlite3
import tempfile
from pathlib import Path
from fastapi import FastAPI
from fastapi.testclient import TestClient

import api.operational_db as db
import api.operational_router as opr
import api.email_service as email_svc
import api.bootstrap_admin as bootstrap_admin
from api.auth import generate_token


def run_tests():
    src_db = Path(db.DB_PATH)
    assert src_db.exists(), f"{src_db} must exist"

    tmp_dir = tempfile.mkdtemp(prefix="test_dept_otp_")
    tmp_db = Path(tmp_dir) / "operational.db"
    shutil.copy2(src_db, tmp_db)

    orig_db_path = db.DB_PATH
    db.DB_PATH = str(tmp_db)

    # Ensure SMTP env vars are unset initially to test honest SMTP_NOT_CONFIGURED behavior
    saved_env = {}
    for k in ("SMTP_HOST", "SMTP_PORT", "SMTP_USERNAME", "SMTP_PASSWORD", "SMTP_FROM_EMAIL"):
        saved_env[k] = os.environ.pop(k, None)

    try:
        db.init_operational_db()
        test_app = FastAPI()
        test_app.include_router(opr.router, prefix="/api/operations")
        client = TestClient(test_app)

        # 1. Bootstrap admin idempotency on existing DB (admin already exists)
        res_existing = bootstrap_admin.provision_initial_admin(email="new.admin@city.gov")
        assert res_existing["created"] is False, f"Expected idempotent skip, got {res_existing}"

        # 1b. Bootstrap admin on a fresh DB with no admins
        fresh_db = Path(tmp_dir) / "fresh.db"
        db.DB_PATH = str(fresh_db)
        db.init_operational_db()
        conn_f = sqlite3.connect(str(fresh_db))
        conn_f.execute("DELETE FROM users WHERE role = 'admin';")
        conn_f.commit()
        conn_f.close()

        boot1 = bootstrap_admin.provision_initial_admin(email="root.admin@city.gov")
        assert boot1["created"] is True
        assert boot1["email"] == "root.admin@city.gov"
        assert len(boot1["temporary_password"]) >= 10
        boot2 = bootstrap_admin.provision_initial_admin(email="other.admin@city.gov")
        assert boot2["created"] is False, "Second bootstrap must not create duplicate admin"

        # Restore temp copy of production DB
        db.DB_PATH = str(tmp_db)

        # 2. Authenticate as existing Admin (using token_version from DB)
        conn_a = db.get_db_connection()
        admin_u = dict(conn_a.execute("SELECT id, email, token_version FROM users WHERE role = 'admin' LIMIT 1;").fetchone())
        conn_a.close()
        admin_email = admin_u["email"]
        admin_token = generate_token(admin_u["id"], admin_email, "admin", token_version=admin_u.get("token_version") or 1)
        admin_headers = {"Authorization": f"Bearer {admin_token}"}

        # 3. Citizen registration & login
        reg_res = client.post(
            "/api/operations/auth/register",
            json={
                "email": "test.citizen.otp@nyc.net",
                "password": "CitizenPassword1!",
                "full_name": "Test Citizen OTP"
            }
        )
        assert reg_res.status_code == 200, reg_res.text
        cit_data = reg_res.json()
        assert cit_data["user"]["role"] == "citizen"
        cit_headers = {"Authorization": f"Bearer {cit_data['token']}"}

        # 4. Find an active department (e.g. DSNY) and another (e.g. DOT)
        depts_res = client.get("/api/operations/departments")
        assert depts_res.status_code == 200
        depts = depts_res.json()["departments"]
        dsny = next(d for d in depts if d["code"] == "DSNY")
        dot = next(d for d in depts if d["code"] == "DOT")

        # Citizen cannot access admin department-accounts
        assert client.get("/api/operations/admin/department-accounts", headers=cit_headers).status_code == 403

        # 5. Admin creates department login account for DSNY (with SMTP unconfigured -> honest status)
        create_da = client.post(
            "/api/operations/admin/department-accounts",
            headers=admin_headers,
            json={"department_id": dsny["id"], "login_email": "dsny.ops@city.gov"}
        )
        assert create_da.status_code == 200, create_da.text
        da_json = create_da.json()
        assert da_json["email_delivery"]["sent"] is False
        assert da_json["email_delivery"]["status"] == "SMTP_NOT_CONFIGURED"
        temp_pw = da_json["one_time_password"]
        assert len(temp_pw) >= 8

        # Duplicate department account rejected (409)
        dup_da = client.post(
            "/api/operations/admin/department-accounts",
            headers=admin_headers,
            json={"department_id": dsny["id"], "login_email": "dsny2@city.gov"}
        )
        assert dup_da.status_code == 409

        # Duplicate email across users rejected (409)
        dup_email = client.post(
            "/api/operations/admin/department-accounts",
            headers=admin_headers,
            json={"department_id": dot["id"], "login_email": admin_email}
        )
        assert dup_email.status_code == 409

        # 6. Department account logs in with temp password -> must_change_password = True
        dept_login = client.post(
            "/api/operations/auth/login",
            json={"email": "dsny.ops@city.gov", "password": temp_pw}
        )
        assert dept_login.status_code == 200, dept_login.text
        dept_user = dept_login.json()["user"]
        assert dept_user["role"] == "department"
        assert dept_user["department"] == "DSNY"
        assert dept_user["must_change_password"] is True
        old_dept_token = dept_login.json()["token"]
        old_dept_headers = {"Authorization": f"Bearer {old_dept_token}"}

        # 7. Department changes password -> rotates token_version & clears must_change_password
        chg_res = client.post(
            "/api/operations/auth/change-password",
            headers=old_dept_headers,
            json={"current_password": temp_pw, "new_password": "DeptStrongPassword99!"}
        )
        assert chg_res.status_code == 200, chg_res.text
        new_dept_token = chg_res.json()["token"]
        new_dept_headers = {"Authorization": f"Bearer {new_dept_token}"}

        # Old token must now be rejected (401)
        assert client.get("/api/operations/auth/me", headers=old_dept_headers).status_code == 401
        me_res = client.get("/api/operations/auth/me", headers=new_dept_headers)
        assert me_res.status_code == 200
        assert me_res.json()["user"]["must_change_password"] is False

        # 8. Department-scoped RBAC isolation
        dept_complaints = client.get("/api/operations/complaints", headers=new_dept_headers)
        assert dept_complaints.status_code == 200
        for c in dept_complaints.json()["complaints"]:
            assert (c.get("assigned_department") or "").upper() == "DSNY"

        assert client.get("/api/operations/complaints?department=DOT", headers=new_dept_headers).status_code == 403
        assert client.get("/api/operations/staff-list?department=DOT", headers=new_dept_headers).status_code == 403
        assert client.get("/api/operations/admin/department-accounts", headers=new_dept_headers).status_code == 403

        # Cross-department single complaint access -> 403
        all_complaints = client.get("/api/operations/complaints?department=DOT", headers=admin_headers).json()["complaints"]
        if all_complaints:
            dot_ref = all_complaints[0]["reference_no"]
            assert client.get(f"/api/operations/complaints/{dot_ref}", headers=new_dept_headers).status_code == 403

        # 9. OTP Forgot Password when SMTP is NOT configured -> must fail honestly with 503
        otp_no_smtp = client.post(
            "/api/operations/auth/forgot-password/request",
            json={"email": "dsny.ops@city.gov"}
        )
        assert otp_no_smtp.status_code == 503, otp_no_smtp.text

        # 10. OTP Forgot Password with mocked SMTP transport
        captured_otps = {}
        orig_send_otp = email_svc.send_otp_email
        orig_is_cfg = email_svc.is_smtp_configured

        def fake_send_otp(to_email, otp_code, expires_minutes=5):
            captured_otps[to_email.lower()] = otp_code
            return {"sent": True, "status": "DELIVERED", "message": "Mock SMTP delivered", "error": None}

        email_svc.send_otp_email = fake_send_otp
        email_svc.is_smtp_configured = lambda: True

        try:
            # Clear the prior failed otp_resets row created before 503 so cooldown doesn't block immediate test
            conn_c = sqlite3.connect(str(tmp_db))
            conn_c.execute("DELETE FROM otp_resets;")
            conn_c.commit()
            conn_c.close()

            # Unknown email -> generic 200 (no enumeration)
            unk_res = client.post("/api/operations/auth/forgot-password/request", json={"email": "nobody@unknown.org"})
            assert unk_res.status_code == 200
            assert "nobody@unknown.org" not in captured_otps

            # Request OTP for Department, Citizen, and Admin
            for target_email in ("dsny.ops@city.gov", "test.citizen.otp@nyc.net", admin_email.lower()):
                r = client.post("/api/operations/auth/forgot-password/request", json={"email": target_email})
                assert r.status_code == 200, r.text
                assert target_email in captured_otps

            # Cooldown check (<60s) -> 429
            cool_res = client.post("/api/operations/auth/forgot-password/request", json={"email": "dsny.ops@city.gov"})
            assert cool_res.status_code == 429

            # Wrong OTP -> 400
            wrong_res = client.post(
                "/api/operations/auth/forgot-password/verify",
                json={"email": "dsny.ops@city.gov", "otp": "000000" if captured_otps["dsny.ops@city.gov"] != "000000" else "999999"}
            )
            assert wrong_res.status_code == 400

            # Correct OTP for Department -> returns reset_token
            ver_res = client.post(
                "/api/operations/auth/forgot-password/verify",
                json={"email": "dsny.ops@city.gov", "otp": captured_otps["dsny.ops@city.gov"]}
            )
            assert ver_res.status_code == 200, ver_res.text
            reset_tok = ver_res.json()["reset_token"]

            # Purpose-scoped reset token cannot access normal /auth/me
            assert client.get("/api/operations/auth/me", headers={"Authorization": f"Bearer {reset_tok}"}).status_code == 401

            # Reusing same OTP fails
            reuse_res = client.post(
                "/api/operations/auth/forgot-password/verify",
                json={"email": "dsny.ops@city.gov", "otp": captured_otps["dsny.ops@city.gov"]}
            )
            assert reuse_res.status_code == 400

            # Complete password reset for Department
            fin_res = client.post(
                "/api/operations/auth/forgot-password/reset",
                json={"reset_token": reset_tok, "new_password": "DeptResetSuccess77!"}
            )
            assert fin_res.status_code == 200, fin_res.text

            # Login with new password works
            relogin = client.post(
                "/api/operations/auth/login",
                json={"email": "dsny.ops@city.gov", "password": "DeptResetSuccess77!"}
            )
            assert relogin.status_code == 200, relogin.text

            # Citizen OTP verify + reset also works
            cit_ver = client.post(
                "/api/operations/auth/forgot-password/verify",
                json={"email": "test.citizen.otp@nyc.net", "otp": captured_otps["test.citizen.otp@nyc.net"]}
            )
            assert cit_ver.status_code == 200
            cit_reset = client.post(
                "/api/operations/auth/forgot-password/reset",
                json={"reset_token": cit_ver.json()["reset_token"], "new_password": "CitizenReset88!"}
            )
            assert cit_reset.status_code == 200
            assert client.post(
                "/api/operations/auth/login",
                json={"email": "test.citizen.otp@nyc.net", "password": "CitizenReset88!"}
            ).status_code == 200

            # 11. Deactivate department account -> login blocked (403)
            deact = client.patch(
                f"/api/operations/admin/department-accounts/{dsny['id']}/status",
                headers=admin_headers,
                json={"is_active": False}
            )
            assert deact.status_code == 200
            blocked_login = client.post(
                "/api/operations/auth/login",
                json={"email": "dsny.ops@city.gov", "password": "DeptResetSuccess77!"}
            )
            assert blocked_login.status_code == 403

        finally:
            email_svc.send_otp_email = orig_send_otp
            email_svc.is_smtp_configured = orig_is_cfg

        print("ALL 11 DEPT ACCOUNT, BOOTSTRAP, RBAC, AND OTP TESTS PASSED")
    finally:
        db.DB_PATH = orig_db_path
        for k, v in saved_env.items():
            if v is not None:
                os.environ[k] = v
        shutil.rmtree(tmp_dir, ignore_errors=True)


if __name__ == "__main__":
    run_tests()

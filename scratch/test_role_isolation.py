"""
Comprehensive Role-Based Access & Isolation Test Suite:
- Citizen registration forces citizen role (ignores forged role fields)
- Citizen isolation (403 on other citizens' complaints/evidence, 403 on staff/dept/admin/owner/analytics)
- Staff isolation (403 on other departments' complaints, evidence, notes, analytics, admin/owner)
- Department isolation (403 on other departments' complaints, evidence, staff-list, analytics, admin/owner)
- Unauthenticated 401 enforcement on complaint detail & evidence endpoints
- Logout-all session revocation (401 on revoked token)
- Platform Owner unrestricted access & data integrity

Runs on an isolated temporary copy of data/operational.db.
"""

import shutil
import tempfile
from pathlib import Path
from fastapi import FastAPI
from fastapi.testclient import TestClient

import api.operational_db as db
import api.operational_router as opr
import api.historical_router as hist_r
import api.rewards_router as rewards_r
import api.bootstrap_owner as bootstrap_owner
from api.auth import generate_token


def run_tests():
    src_db = Path(db.DB_PATH)
    assert src_db.exists(), f"{src_db} must exist"

    tmp_dir = tempfile.mkdtemp(prefix="test_role_isolation_")
    tmp_db = Path(tmp_dir) / "operational.db"
    shutil.copy2(src_db, tmp_db)

    orig_db_path = db.DB_PATH
    db.DB_PATH = str(tmp_db)

    try:
        db.init_operational_db()
        app = FastAPI()
        app.include_router(opr.router, prefix="/api/operations")
        app.include_router(hist_r.router)
        app.include_router(rewards_r.router)
        client = TestClient(app)

        # 1. Public registration ALWAYS creates citizen, even if role='admin' or 'super_admin' is injected
        reg1 = client.post(
            "/api/operations/auth/register",
            json={
                "email": "cit.iso1@nyc.net",
                "password": "CitizenPassword1!",
                "full_name": "Citizen Iso One",
                "role": "super_admin",
            },
        )
        assert reg1.status_code == 200, reg1.text
        assert reg1.json()["user"]["role"] == "citizen"
        cit1_id = reg1.json()["user"]["id"]
        cit1_hdr = {"Authorization": f"Bearer {reg1.json()['token']}"}

        reg2 = client.post(
            "/api/operations/auth/register",
            json={
                "email": "cit.iso2@nyc.net",
                "password": "CitizenPassword2!",
                "full_name": "Citizen Iso Two",
            },
        )
        assert reg2.status_code == 200
        cit2_id = reg2.json()["user"]["id"]
        cit2_hdr = {"Authorization": f"Bearer {reg2.json()['token']}"}

        # Pick existing complaints & evidence from DB for cross-user / cross-dept checks
        conn = db.get_db_connection()
        dsny_comp = dict(
            conn.execute(
                "SELECT id, reference_no, citizen_id, assigned_department FROM complaints WHERE UPPER(assigned_department) = 'DSNY' LIMIT 1;"
            ).fetchone()
        )
        dot_comp = dict(
            conn.execute(
                "SELECT id, reference_no, citizen_id, assigned_department FROM complaints WHERE UPPER(assigned_department) = 'DOT' LIMIT 1;"
            ).fetchone()
        )
        dsny_staff = dict(
            conn.execute(
                "SELECT id, email, department, token_version FROM users WHERE role = 'staff' AND UPPER(department) = 'DSNY' LIMIT 1;"
            ).fetchone()
        )
        admin_u = dict(
            conn.execute(
                "SELECT id, email, token_version FROM users WHERE role = 'admin' LIMIT 1;"
            ).fetchone()
        )
        dsny_dept = dict(
            conn.execute("SELECT id, department_code FROM departments WHERE UPPER(department_code) = 'DSNY' LIMIT 1;").fetchone()
        )
        ev_row = conn.execute(
            "SELECT e.id, c.reference_no, c.citizen_id, c.assigned_department FROM complaint_evidence e JOIN complaints c ON c.id = e.complaint_id LIMIT 1;"
        ).fetchone()
        conn.close()

        # 2. Unauthenticated requests blocked (401)
        assert client.get(f"/api/operations/complaints/{dsny_comp['reference_no']}").status_code == 401
        assert client.get("/api/operations/complaints").status_code == 401
        if ev_row:
            assert client.get(f"/api/operations/evidence/{ev_row['id']}/file").status_code == 401

        # 3. Citizen isolation: cannot view other citizen's complaint, evidence, or any staff/dept/admin/owner endpoint
        assert client.get(f"/api/operations/complaints/{dsny_comp['reference_no']}", headers=cit1_hdr).status_code == 403
        assert client.get(f"/api/operations/complaints/{dsny_comp['reference_no']}/evidence", headers=cit1_hdr).status_code == 403
        if ev_row and ev_row["citizen_id"] != cit1_id:
            assert client.get(f"/api/operations/evidence/{ev_row['id']}/file", headers=cit1_hdr).status_code == 403
        for ep in (
            "/api/operations/staff-list",
            "/api/operations/analytics/overview",
            "/api/operations/admin/overview",
            "/api/operations/admin/citizens",
            "/api/operations/admin/workers",
            "/api/operations/admin/department-accounts",
            "/api/operations/owner/overview",
            "/api/operations/owner/admins",
            "/api/historical/status",
            "/api/rewards/admin/config",
        ):
            assert client.get(ep, headers=cit1_hdr).status_code == 403, f"Citizen not blocked on {ep}"

        # 4. Staff isolation (DSNY staff cannot access DOT complaint/evidence/notes, analytics, admin, owner)
        staff_hdr = {
            "Authorization": f"Bearer {generate_token(dsny_staff['id'], dsny_staff['email'], 'staff', token_version=dsny_staff.get('token_version') or 1)}"
        }
        assert client.get(f"/api/operations/complaints/{dsny_comp['reference_no']}", headers=staff_hdr).status_code == 200
        assert client.get(f"/api/operations/complaints/{dot_comp['reference_no']}", headers=staff_hdr).status_code == 403
        assert client.get(f"/api/operations/complaints/{dot_comp['reference_no']}/evidence", headers=staff_hdr).status_code == 403
        assert client.post(
            f"/api/operations/complaints/{dot_comp['reference_no']}/notes",
            headers=staff_hdr,
            json={"comment": "Cross-dept note attempt", "is_public": False},
        ).status_code == 403
        for ep in (
            "/api/operations/analytics/overview",
            "/api/operations/admin/overview",
            "/api/operations/owner/overview",
            "/api/historical/status",
            "/api/rewards/admin/config",
        ):
            assert client.get(ep, headers=staff_hdr).status_code == 403, f"Staff not blocked on {ep}"

        # 5. Department account isolation (DSNY department login cannot access DOT complaints/evidence/staff/analytics/admin/owner)
        adm_hdr = {
            "Authorization": f"Bearer {generate_token(admin_u['id'], admin_u['email'], 'admin', token_version=admin_u.get('token_version') or 1)}"
        }
        da_create = client.post(
            "/api/operations/admin/department-accounts",
            headers=adm_hdr,
            json={"department_id": dsny_dept["id"], "login_email": "dsny.iso@city.gov"},
        )
        assert da_create.status_code == 200, da_create.text
        da_login = client.post(
            "/api/operations/auth/login",
            json={"email": "dsny.iso@city.gov", "password": da_create.json()["one_time_password"]},
        )
        assert da_login.status_code == 200
        assert da_login.json()["user"]["role"] == "department"
        dept_hdr = {"Authorization": f"Bearer {da_login.json()['token']}"}

        assert client.get(f"/api/operations/complaints/{dsny_comp['reference_no']}", headers=dept_hdr).status_code == 200
        assert client.get(f"/api/operations/complaints/{dot_comp['reference_no']}", headers=dept_hdr).status_code == 403
        assert client.get(f"/api/operations/complaints/{dot_comp['reference_no']}/evidence", headers=dept_hdr).status_code == 403
        assert client.get("/api/operations/staff-list?department=DOT", headers=dept_hdr).status_code == 403
        for ep in (
            "/api/operations/analytics/overview",
            "/api/operations/admin/overview",
            "/api/operations/owner/overview",
            "/api/historical/status",
            "/api/rewards/admin/config",
        ):
            assert client.get(ep, headers=dept_hdr).status_code == 403, f"Department not blocked on {ep}"

        # 6. Logout-all immediately revokes active session token
        assert client.post("/api/operations/auth/logout-all", headers=cit2_hdr).status_code == 200
        assert client.get("/api/operations/auth/me", headers=cit2_hdr).status_code == 401

        # 7. Platform Owner retains unrestricted access
        boot = bootstrap_owner.provision_platform_owner(email="owner.iso@city.gov")
        owner_login = client.post(
            "/api/operations/auth/login",
            json={"email": "owner.iso@city.gov", "password": boot["temporary_password"]},
        )
        assert owner_login.status_code == 200
        owner_hdr = {"Authorization": f"Bearer {owner_login.json()['token']}"}
        assert client.get(f"/api/operations/complaints/{dsny_comp['reference_no']}", headers=owner_hdr).status_code == 200
        assert client.get(f"/api/operations/complaints/{dot_comp['reference_no']}", headers=owner_hdr).status_code == 200
        assert client.get("/api/operations/analytics/overview", headers=owner_hdr).status_code == 200
        assert client.get("/api/operations/owner/overview", headers=owner_hdr).status_code == 200

        print("ALL ROLE-BASED ACCESS & ISOLATION TESTS PASSED (100%)")
    finally:
        db.DB_PATH = orig_db_path
        shutil.rmtree(tmp_dir, ignore_errors=True)


if __name__ == "__main__":
    run_tests()

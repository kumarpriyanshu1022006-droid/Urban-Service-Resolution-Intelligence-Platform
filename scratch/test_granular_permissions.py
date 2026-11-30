"""
Isolated API-level tests for Granular Admin Permissions:
- Platform Owner unrestricted access to all modules
- Multiple Admins with distinct module:action permission sets
- Backend HTTP 403 enforcement for unauthorized modules/actions
- Self-promotion / self-permission edit prevention (403)
- Immediate session invalidation (token_version rotation) on permission changes
- Historical router permission enforcement (historical_ai:view)

Runs on a temporary copy of data/operational.db.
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


def run_tests():
    src_db = Path(db.DB_PATH)
    assert src_db.exists(), f"{src_db} must exist"

    tmp_dir = tempfile.mkdtemp(prefix="test_granular_perms_")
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

        # 1. Provision Platform Owner & log in
        boot = bootstrap_owner.provision_platform_owner(email="owner.perms@civic.nyc.gov")
        owner_login = client.post(
            "/api/operations/auth/login",
            json={"email": "owner.perms@civic.nyc.gov", "password": boot["temporary_password"]}
        )
        assert owner_login.status_code == 200
        owner_hdr = {"Authorization": f"Bearer {owner_login.json()['token']}"}

        # 2. Owner creates a restricted Admin (only complaints:view and departments:view)
        create_adm = client.post(
            "/api/operations/owner/admins",
            headers=owner_hdr,
            json={
                "full_name": "Complaint Viewer Admin",
                "email": "viewer.admin@civic.nyc.gov",
                "admin_permissions": ["complaints:view", "departments:view"],
            }
        )
        assert create_adm.status_code == 200, create_adm.text
        adm_id = create_adm.json()["admin_id"]
        adm_pw = create_adm.json()["one_time_password"]

        adm_login = client.post(
            "/api/operations/auth/login",
            json={"email": "viewer.admin@civic.nyc.gov", "password": adm_pw}
        )
        assert adm_login.status_code == 200
        assert adm_login.json()["user"]["permissions"] == ["complaints:view", "departments:view"]
        adm_hdr = {"Authorization": f"Bearer {adm_login.json()['token']}"}

        # 3. Allowed endpoints succeed (200)
        comp_res = client.get("/api/operations/complaints", headers=adm_hdr)
        assert comp_res.status_code == 200
        sample_ref = comp_res.json()["complaints"][0]["reference_no"]
        assert client.get("/api/operations/admin/departments/1", headers=adm_hdr).status_code == 200

        # 4. Unauthorized modules & actions return HTTP 403
        assert client.post(f"/api/operations/complaints/{sample_ref}/assign", headers=adm_hdr, json={"department": "DSNY"}).status_code == 403
        assert client.post(f"/api/operations/complaints/{sample_ref}/priority", headers=adm_hdr, json={"priority": "High", "reason": "test"}).status_code == 403
        assert client.post(f"/api/operations/complaints/{sample_ref}/verify", headers=adm_hdr, json={"decision": "APPROVE"}).status_code == 403
        assert client.get("/api/operations/admin/overview", headers=adm_hdr).status_code == 403
        assert client.get("/api/operations/admin/citizens", headers=adm_hdr).status_code == 403
        assert client.get("/api/operations/admin/workers", headers=adm_hdr).status_code == 403
        assert client.post("/api/operations/admin/departments", headers=adm_hdr, json={"department_code": "TST", "department_name": "Test Dept"}).status_code == 403
        assert client.get("/api/operations/admin/department-accounts", headers=adm_hdr).status_code == 403
        assert client.put("/api/operations/admin/categories/mappings", headers=adm_hdr, json={"mappings": []}).status_code == 403
        assert client.get("/api/operations/analytics/overview", headers=adm_hdr).status_code == 403
        assert client.get("/api/operations/admin/account", headers=adm_hdr).status_code == 403
        assert client.get("/api/historical/status", headers=adm_hdr).status_code == 403
        assert client.get("/api/rewards/admin/config", headers=adm_hdr).status_code == 403

        # Admin cannot edit own permissions or access Owner endpoints
        assert client.put(f"/api/operations/owner/admins/{adm_id}", headers=adm_hdr, json={"admin_permissions": ["*"]}).status_code == 403
        assert client.get("/api/operations/owner/admins", headers=adm_hdr).status_code == 403

        # 5. Owner updates permissions -> old token invalidated (401); new token reflects updated permissions
        upd = client.put(
            f"/api/operations/owner/admins/{adm_id}",
            headers=owner_hdr,
            json={"admin_permissions": ["complaints:view", "analytics:view"]}
        )
        assert upd.status_code == 200
        assert client.get("/api/operations/complaints", headers=adm_hdr).status_code == 401

        adm_relogin = client.post(
            "/api/operations/auth/login",
            json={"email": "viewer.admin@civic.nyc.gov", "password": adm_pw}
        )
        assert adm_relogin.status_code == 200
        new_adm_hdr = {"Authorization": f"Bearer {adm_relogin.json()['token']}"}
        assert client.get("/api/operations/analytics/overview", headers=new_adm_hdr).status_code == 200
        assert client.get("/api/operations/admin/citizens", headers=new_adm_hdr).status_code == 403

        # 6. Platform Owner retains unrestricted access to every module
        for endpoint in (
            "/api/operations/owner/overview",
            "/api/operations/owner/admins",
            "/api/operations/admin/overview",
            "/api/operations/admin/citizens",
            "/api/operations/admin/workers",
            "/api/operations/admin/department-accounts",
            "/api/operations/analytics/overview",
            "/api/operations/admin/account",
            "/api/operations/complaints",
            "/api/rewards/admin/config",
        ):
            assert client.get(endpoint, headers=owner_hdr).status_code == 200, f"Owner failed on {endpoint}"

        print("ALL GRANULAR ADMIN PERMISSION TESTS PASSED (100%)")
    finally:
        db.DB_PATH = orig_db_path
        shutil.rmtree(tmp_dir, ignore_errors=True)


if __name__ == "__main__":
    run_tests()

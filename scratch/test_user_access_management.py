"""
Isolated test suite for Admin Overview, Citizen Management, Staff Provisioning,
Admin Account & Security Settings, Session Revocation, and RBAC.
Runs on a temporary copy of data/operational.db.
"""
import os
import shutil
import tempfile
from fastapi import FastAPI
from fastapi.testclient import TestClient

import api.operational_db as db
import api.operational_router as opr
from api.auth import generate_token


def run_tests():
    tmp_dir = tempfile.mkdtemp(prefix="uam_test_")
    tmp_db = os.path.join(tmp_dir, "operational.db")
    shutil.copy2(str(db.DB_PATH), tmp_db)
    db.DB_PATH = tmp_db
    db.init_operational_db()

    app = FastAPI()
    app.include_router(opr.router, prefix="/api/operations")
    client = TestClient(app)

    conn = db.get_db_connection()
    admin_u = dict(conn.execute("SELECT id, email, token_version FROM users WHERE role = 'admin' LIMIT 1;").fetchone())
    staff_u = dict(conn.execute("SELECT id, email, token_version FROM users WHERE role = 'staff' LIMIT 1;").fetchone())
    cit_u = dict(conn.execute("SELECT id, email, token_version FROM users WHERE role = 'citizen' LIMIT 1;").fetchone())
    conn.close()

    adm_tok = generate_token(admin_u["id"], admin_u["email"], "admin", token_version=admin_u.get("token_version") or 1)
    adm_hdr = {"Authorization": f"Bearer {adm_tok}"}
    stf_hdr = {"Authorization": f"Bearer {generate_token(staff_u['id'], staff_u['email'], 'staff', token_version=staff_u.get('token_version') or 1)}"}
    cit_hdr = {"Authorization": f"Bearer {generate_token(cit_u['id'], cit_u['email'], 'citizen', token_version=cit_u.get('token_version') or 1)}"}

    # 1. RBAC: Unauthenticated (401) & Citizen/Staff (403) blocked from Admin User/Security endpoints
    for path in ["/api/operations/admin/overview", "/api/operations/admin/citizens", "/api/operations/admin/account"]:
        assert client.get(path).status_code == 401
        assert client.get(path, headers=cit_hdr).status_code == 403
        assert client.get(path, headers=stf_hdr).status_code == 403
    print("[PASS] Unauth (401) & Citizen/Staff (403) blocked from Admin Overview, Citizens, and Security endpoints.")

    # 2. Public registration always creates citizen
    reg = client.post(
        "/api/operations/auth/register",
        json={"full_name": "Public User", "email": "public.user@example.com", "password": "UserPass123!", "phone": "555-0199", "role": "admin"},
    )
    assert reg.status_code == 200, reg.text
    assert reg.json()["user"]["role"] == "citizen"
    new_cit_id = reg.json()["user"]["id"]
    new_cit_tok = reg.json()["token"]
    print("[PASS] Public self-registration enforced Citizen-only role.")

    # 3. Admin Overview real metrics
    ov = client.get("/api/operations/admin/overview", headers=adm_hdr)
    assert ov.status_code == 200, ov.text
    assert ov.json()["metrics"]["total_citizens"] >= 1
    assert ov.json()["metrics"]["active_departments"] >= 1
    print("[PASS] Admin Overview metrics loaded from DB.")

    # 4. Citizen Management: list (no password_hash), detail, deactivate, reactivate, reset-password
    c_list = client.get("/api/operations/admin/citizens", headers=adm_hdr).json()["citizens"]
    assert any(c["email"] == "public.user@example.com" for c in c_list)
    assert all("password_hash" not in c for c in c_list)

    c_det = client.get(f"/api/operations/admin/citizens/{new_cit_id}", headers=adm_hdr)
    assert c_det.status_code == 200
    assert c_det.json()["citizen"]["email"] == "public.user@example.com"

    # Deactivate -> login rejected (403) & existing token revoked (401)
    assert client.patch(f"/api/operations/admin/citizens/{new_cit_id}/status", headers=adm_hdr, json={"is_active": False}).status_code == 200
    assert client.post("/api/operations/auth/login", json={"email": "public.user@example.com", "password": "UserPass123!"}).status_code == 403
    assert client.get("/api/operations/auth/me", headers={"Authorization": f"Bearer {new_cit_tok}"}).status_code == 401

    # Reactivate & reset password
    assert client.patch(f"/api/operations/admin/citizens/{new_cit_id}/status", headers=adm_hdr, json={"is_active": True}).status_code == 200
    rst = client.post(f"/api/operations/admin/citizens/{new_cit_id}/reset-password", headers=adm_hdr)
    assert rst.status_code == 200
    temp_pw = rst.json()["temporary_password"]
    login_temp = client.post("/api/operations/auth/login", json={"email": "public.user@example.com", "password": temp_pw})
    assert login_temp.status_code == 200 and login_temp.json()["user"]["must_change_password"] is True
    print("[PASS] Citizen profile, deactivation/session revocation, and one-time password reset verified.")

    # 5. Staff Provisioning & Edit
    cw = client.post(
        "/api/operations/admin/workers",
        headers=adm_hdr,
        json={"full_name": "Officer Maya", "email": "maya.staff@urban.gov", "department_code": "DSNY"},
    )
    assert cw.status_code == 200, cw.text
    w_id = cw.json()["worker_id"]
    w_temp_pw = cw.json()["temporary_password"]
    w_login = client.post("/api/operations/auth/login", json={"email": "maya.staff@urban.gov", "password": w_temp_pw})
    assert w_login.status_code == 200 and w_login.json()["user"]["role"] == "staff" and w_login.json()["user"]["department"] == "DSNY"

    ew = client.put(
        f"/api/operations/admin/workers/{w_id}",
        headers=adm_hdr,
        json={"full_name": "Officer Maya Updated", "email": "maya.updated@urban.gov"},
    )
    assert ew.status_code == 200, ew.text
    print("[PASS] Staff worker provisioning, temporary password login, and edit verified.")

    # 6. Admin Account & Security Settings: change email, change password, logout-all
    # Seed known password for admin on temp DB to test current_password verification
    conn = db.get_db_connection()
    with conn:
        conn.execute("UPDATE users SET password_hash = ? WHERE id = ?;", (db.hash_password("OrigAdminPass!"), admin_u["id"]))
    conn.close()

    em_res = client.put(
        "/api/operations/admin/account/email",
        headers=adm_hdr,
        json={"current_password": "OrigAdminPass!", "new_email": "lead.admin@urban.gov"},
    )
    assert em_res.status_code == 200, em_res.text
    fresh_adm_tok = em_res.json()["token"]
    fresh_hdr = {"Authorization": f"Bearer {fresh_adm_tok}"}

    # Old token is now revoked
    assert client.get("/api/operations/admin/account", headers=adm_hdr).status_code == 401

    # Change password -> old password fails, new password succeeds
    pw_res = client.put(
        "/api/operations/admin/account/password",
        headers=fresh_hdr,
        json={"current_password": "OrigAdminPass!", "new_password": "NewStrongAdminPass99!"},
    )
    assert pw_res.status_code == 200, pw_res.text
    fresh_hdr2 = {"Authorization": f"Bearer {pw_res.json()['token']}"}

    assert client.post("/api/operations/auth/login", json={"email": "lead.admin@urban.gov", "password": "OrigAdminPass!"}).status_code == 401
    assert client.post("/api/operations/auth/login", json={"email": "lead.admin@urban.gov", "password": "NewStrongAdminPass99!"}).status_code == 200

    # Logout all sessions revokes fresh_hdr2
    assert client.post("/api/operations/admin/account/logout-all", headers=fresh_hdr2).status_code == 200
    assert client.get("/api/operations/admin/account", headers=fresh_hdr2).status_code == 401
    print("[PASS] Admin email/password update, token rotation, and logout-all verified.")
    print("ALL USER & ACCESS MANAGEMENT TESTS PASSED (100%)")


if __name__ == "__main__":
    run_tests()

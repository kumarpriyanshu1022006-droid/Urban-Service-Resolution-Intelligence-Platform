"""
Isolated test suite for Admin Department Management, Worker Department Association,
Category Mapping, and Dynamic Complaint Assignment.
Runs on a temporary copy of data/operational.db (never mutating production DB).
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
    tmp_dir = tempfile.mkdtemp(prefix="dept_mgmt_test_")
    tmp_db = os.path.join(tmp_dir, "operational.db")
    shutil.copy2(str(db.DB_PATH), tmp_db)
    db.DB_PATH = tmp_db
    db.init_operational_db()

    app = FastAPI()
    app.include_router(opr.router, prefix="/api/operations")
    client = TestClient(app)

    conn = db.get_db_connection()
    admin_u = dict(conn.execute("SELECT id, email, token_version FROM users WHERE role = 'admin' LIMIT 1;").fetchone())
    staff_u = dict(conn.execute("SELECT id, email, department, token_version FROM users WHERE role = 'staff' LIMIT 1;").fetchone())
    cit_u = dict(conn.execute("SELECT id, email, token_version FROM users WHERE role = 'citizen' LIMIT 1;").fetchone())
    sample_comp = dict(conn.execute("SELECT reference_no FROM complaints LIMIT 1;").fetchone())
    conn.close()

    adm_hdr = {"Authorization": f"Bearer {generate_token(admin_u['id'], admin_u['email'], 'admin', token_version=admin_u.get('token_version') or 1)}"}
    stf_hdr = {"Authorization": f"Bearer {generate_token(staff_u['id'], staff_u['email'], 'staff', token_version=staff_u.get('token_version') or 1)}"}
    cit_hdr = {"Authorization": f"Bearer {generate_token(cit_u['id'], cit_u['email'], 'citizen', token_version=cit_u.get('token_version') or 1)}"}

    # 1. Seeded departments & idempotency
    db.init_operational_db()
    depts_res = client.get("/api/operations/departments")
    assert depts_res.status_code == 200
    codes = [d["department_code"] for d in depts_res.json()["departments"]]
    assert len(codes) == len(set(codes)), "Duplicate seeded departments detected!"
    assert "DSNY" in codes and "DOT" in codes
    print("[PASS] Idempotent department seeding verified.")

    # 2. RBAC: Unauthenticated (401) & Citizen/Staff (403) blocked from Admin department routes
    assert client.post("/api/operations/admin/departments", json={"department_code": "X1", "department_name": "X"}).status_code == 401
    for hdr in (cit_hdr, stf_hdr):
        assert client.post("/api/operations/admin/departments", headers=hdr, json={"department_code": "X1", "department_name": "Test Dept"}).status_code == 403
        assert client.get("/api/operations/admin/workers", headers=hdr).status_code == 403
        assert client.post(f"/api/operations/admin/workers/{staff_u['id']}/department", headers=hdr, json={"department_code": "DSNY"}).status_code == 403
    print("[PASS] Department & Worker management RBAC (401 unauth, 403 citizen/staff) verified.")

    # 3. Admin creates a new department + case-insensitive duplicate rejection
    create_res = client.post(
        "/api/operations/admin/departments",
        headers=adm_hdr,
        json={
            "department_code": "WTR",
            "department_name": "Water Supply Department",
            "description": "Potable water distribution and main repairs",
            "contact_person": "Chief Engineer",
            "contact_email": "water@urban.gov",
            "contact_number": "212-555-0199",
            "supported_categories": ["Water Maintenance"],
            "status": "Active",
        },
    )
    assert create_res.status_code == 200, create_res.text
    new_dept_id = create_res.json()["id"]

    dup_code = client.post(
        "/api/operations/admin/departments",
        headers=adm_hdr,
        json={"department_code": "wtr", "department_name": "Another Water Dept"},
    )
    assert dup_code.status_code == 409, dup_code.text

    dup_name = client.post(
        "/api/operations/admin/departments",
        headers=adm_hdr,
        json={"department_code": "WTR2", "department_name": "water supply department"},
    )
    assert dup_name.status_code == 409, dup_name.text
    print("[PASS] Admin department creation & case-insensitive duplicate rejection verified.")

    # 4. Update department details & verify active_only filter
    upd_res = client.put(
        f"/api/operations/admin/departments/{new_dept_id}",
        headers=adm_hdr,
        json={
            "department_name": "Municipal Water Supply Department",
            "description": "Updated description",
            "supported_categories": ["Water Maintenance"],
        },
    )
    assert upd_res.status_code == 200, upd_res.text

    active_list = client.get("/api/operations/departments?active_only=true").json()["departments"]
    assert any(d["department_code"] == "WTR" for d in active_list)
    print("[PASS] New Active department appears dynamically in active_only list.")

    # 5. Worker assignment + cross-department rejection
    w_res = client.post(
        f"/api/operations/admin/workers/{staff_u['id']}/department",
        headers=adm_hdr,
        json={"department_code": "WTR"},
    )
    assert w_res.status_code == 200, w_res.text

    # Cross-department complaint assignment rejected (worker is now in WTR, assigning to DSNY must fail 400)
    cross_res = client.post(
        f"/api/operations/complaints/{sample_comp['reference_no']}/assign",
        headers=adm_hdr,
        json={"department": "DSNY", "staff_id": staff_u["id"]},
    )
    assert cross_res.status_code == 400, cross_res.text

    # Same-department assignment succeeds
    ok_assign = client.post(
        f"/api/operations/complaints/{sample_comp['reference_no']}/assign",
        headers=adm_hdr,
        json={"department": "WTR", "staff_id": staff_u["id"]},
    )
    assert ok_assign.status_code == 200, ok_assign.text
    print("[PASS] Worker department assignment & cross-department assignment guard verified.")

    # 6. Deactivate department -> blocked from new complaint/worker assignments, historical records intact
    deact = client.patch(
        f"/api/operations/admin/departments/{new_dept_id}/status",
        headers=adm_hdr,
        json={"status": "Inactive"},
    )
    assert deact.status_code == 200, deact.text

    active_after = client.get("/api/operations/departments?active_only=true").json()["departments"]
    assert not any(d["department_code"] == "WTR" for d in active_after)

    assert client.post(
        f"/api/operations/complaints/{sample_comp['reference_no']}/assign",
        headers=adm_hdr,
        json={"department": "WTR", "staff_id": staff_u["id"]},
    ).status_code == 400

    assert client.post(
        f"/api/operations/admin/workers/{staff_u['id']}/department",
        headers=adm_hdr,
        json={"department_code": "WTR"},
    ).status_code == 400

    # Existing historical complaint still readable
    hist_comp = client.get(f"/api/operations/complaints/{sample_comp['reference_no']}", headers=adm_hdr)
    assert hist_comp.status_code == 200
    print("[PASS] Inactive department blocking & historical record preservation verified.")

    # 7. Category mapping CRUD (rejects Inactive, accepts Active)
    assert client.put(
        "/api/operations/admin/categories/mappings",
        headers=adm_hdr,
        json={"category_name": "Water Maintenance", "department_code": "WTR"},
    ).status_code == 400

    assert client.put(
        "/api/operations/admin/categories/mappings",
        headers=adm_hdr,
        json={"category_name": "Water Maintenance", "department_code": "DEP"},
    ).status_code == 200
    print("[PASS] Category-to-department mapping verified.")
    print("ALL DEPARTMENT MANAGEMENT TESTS PASSED (100%)")


if __name__ == "__main__":
    run_tests()

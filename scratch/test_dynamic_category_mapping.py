"""
Isolated test suite for Dynamic Citizen Complaint Categories Based on Admin Department Mapping.
Tests Citizen category visibility, backend routing/validation, LightGBM canonical payload preservation,
and Admin mapping updates on a temporary copy of data/operational.db.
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
    tmp_dir = tempfile.mkdtemp(prefix="dyn_cat_test_")
    tmp_db = os.path.join(tmp_dir, "operational.db")
    shutil.copy2(str(db.DB_PATH), tmp_db)
    db.DB_PATH = tmp_db
    db.init_operational_db()

    # Capture exact payloads sent to the LightGBM predictor
    captured_ml_payloads = []
    orig_predictor = opr._predictor_fn

    def spy_predictor(payload):
        captured_ml_payloads.append(dict(payload))
        return {
            "predicted_resolution_days": 1.25,
            "predicted_resolution_hours": 30.0,
            "model": "LightGBM_L2",
        }

    opr.set_predictor(spy_predictor)

    try:
        app = FastAPI()
        app.include_router(opr.router, prefix="/api/operations")
        client = TestClient(app)

        conn = db.get_db_connection()
        admin_u = dict(conn.execute("SELECT id, email, token_version FROM users WHERE role = 'admin' LIMIT 1;").fetchone())
        cit_u = dict(conn.execute("SELECT id, email, token_version FROM users WHERE role = 'citizen' LIMIT 1;").fetchone())
        conn.close()

        adm_hdr = {"Authorization": f"Bearer {generate_token(admin_u['id'], admin_u['email'], 'admin', token_version=admin_u.get('token_version') or 1)}"}
        cit_hdr = {"Authorization": f"Bearer {generate_token(cit_u['id'], cit_u['email'], 'citizen', token_version=cit_u.get('token_version') or 1)}"}

        # 1. Unauthenticated /categories/available rejected (401)
        assert client.get("/api/operations/categories/available").status_code == 401

        # 2. Citizen sees seeded active categories with zero private PII
        res0 = client.get("/api/operations/categories/available", headers=cit_hdr)
        assert res0.status_code == 200, res0.text
        cats0 = res0.json()["categories"]
        assert len(cats0) == 6
        assert all(c["available"] is True for c in cats0)
        for c in cats0:
            assert "contact_email" not in c and "contact_number" not in c and "contact_person" not in c
        print("[PASS] Citizen /categories/available returns live DB categories without private info.")

        # 3. Admin creates new Active department WTR and maps Water Maintenance -> WTR
        c_dept = client.post(
            "/api/operations/admin/departments",
            headers=adm_hdr,
            json={
                "department_code": "WTR",
                "department_name": "Water Supply Department",
                "description": "Water mains and hydrants",
                "status": "Active",
            },
        )
        assert c_dept.status_code == 200, c_dept.text
        wtr_id = c_dept.json()["id"]

        m_res = client.put(
            "/api/operations/admin/categories/mappings",
            headers=adm_hdr,
            json={"category_name": "Water Maintenance", "department_code": "WTR"},
        )
        assert m_res.status_code == 200, m_res.text

        # Citizen refresh immediately reflects WTR
        res1 = client.get("/api/operations/categories/available", headers=cit_hdr)
        wm = next(c for c in res1.json()["categories"] if c["category"] == "Water Maintenance")
        assert wm["available"] is True
        assert wm["department_code"] == "WTR"
        assert wm["department_name"] == "Water Supply Department"
        print("[PASS] Admin mapping change immediately reflected in Citizen /categories/available.")

        # 4. Citizen submits Water Maintenance (even if client passes wrong agency='DSNY')
        # Backend must route to WTR while passing canonical Water Maintenance + DEP to LightGBM
        captured_ml_payloads.clear()
        sub_ok = client.post(
            "/api/operations/complaints",
            headers=cit_hdr,
            json={
                "problem": "Water Maintenance",
                "problem_detail": "Water Main Break",
                "agency": "DSNY",
                "agency_name": "Fake Client Override",
                "borough": "BROOKLYN",
                "incident_address": "500 Atlantic Ave",
                "description": "Burst water pipe flooding street",
            },
        )
        assert sub_ok.status_code == 200, sub_ok.text
        ref_no = sub_ok.json()["reference_no"]

        # Verify DB stored WTR while ML received canonical Water Maintenance + DEP
        det = client.get(f"/api/operations/complaints/{ref_no}", headers=adm_hdr).json()["complaint"]
        assert det["assigned_department"] == "WTR", det
        assert det["agency"] == "WTR", det
        assert det["problem"] == "Water Maintenance", det
        assert len(captured_ml_payloads) == 1
        ml_in = captured_ml_payloads[0]
        assert ml_in["Problem (formerly Complaint Type)"] == "Water Maintenance"
        assert ml_in["Agency"] == "DEP"
        print("[PASS] Backend routes to mapped WTR while preserving canonical LightGBM category/agency.")

        # 5. Admin deactivates WTR -> category becomes unavailable & submission rejected (400)
        deact = client.patch(
            f"/api/operations/admin/departments/{wtr_id}/status",
            headers=adm_hdr,
            json={"status": "Inactive"},
        )
        assert deact.status_code == 200

        res2 = client.get("/api/operations/categories/available", headers=cit_hdr)
        wm2 = next(c for c in res2.json()["categories"] if c["category"] == "Water Maintenance")
        assert wm2["available"] is False
        assert wm2["unavailable_reason"] == "INACTIVE_DEPARTMENT"
        assert wm2["department_code"] is None

        sub_inactive = client.post(
            "/api/operations/complaints",
            headers=cit_hdr,
            json={
                "problem": "Water Maintenance",
                "borough": "BROOKLYN",
                "incident_address": "502 Atlantic Ave",
                "description": "Should fail because WTR is inactive",
            },
        )
        assert sub_inactive.status_code == 400, sub_inactive.text
        print("[PASS] Inactive department hides category & rejects submission (400).")

        # 6. Admin unmaps Sidewalk Condition -> unavailable & submission rejected (400)
        unmap = client.put(
            "/api/operations/admin/categories/mappings",
            headers=adm_hdr,
            json={"category_name": "Sidewalk Condition", "department_code": None},
        )
        assert unmap.status_code == 200

        res3 = client.get("/api/operations/categories/available", headers=cit_hdr)
        sw = next(c for c in res3.json()["categories"] if c["category"] == "Sidewalk Condition")
        assert sw["available"] is False
        assert sw["unavailable_reason"] == "UNMAPPED"

        sub_unmapped = client.post(
            "/api/operations/complaints",
            headers=cit_hdr,
            json={
                "problem": "Sidewalk Condition",
                "borough": "QUEENS",
                "incident_address": "100 Queens Blvd",
                "description": "Should fail because Sidewalk Condition is unmapped",
            },
        )
        assert sub_unmapped.status_code == 400, sub_unmapped.text

        # 7. Unsupported fabricated category rejected (400)
        sub_bad = client.post(
            "/api/operations/complaints",
            headers=cit_hdr,
            json={
                "problem": "Alien Invasion",
                "borough": "MANHATTAN",
                "incident_address": "1 Broadway",
                "description": "Should fail",
            },
        )
        assert sub_bad.status_code == 400, sub_bad.text
        print("[PASS] Unmapped and unsupported categories rejected (400).")
        print("ALL DYNAMIC CATEGORY MAPPING TESTS PASSED (100%)")
    finally:
        opr.set_predictor(orig_predictor)


if __name__ == "__main__":
    run_tests()

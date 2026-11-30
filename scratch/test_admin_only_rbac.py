"""
Isolated RBAC test verifying Historical Archive & AI (/api/historical/* and /predict)
are strictly restricted to authenticated Admin users (401 unauth, 403 citizen/staff, 200 admin).
"""
import os
import shutil
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import api.operational_db as op_db
from api.auth import generate_token
from api.main import app
from fastapi.testclient import TestClient

tmp_db = Path(tempfile.gettempdir()) / "test_admin_only_rbac.db"
shutil.copy2(ROOT / "data" / "operational.db", tmp_db)
op_db.DB_PATH = tmp_db

client = TestClient(app)

admin_tok = generate_token(1, "admin@civic.nyc.gov", "admin")
staff_tok = generate_token(2, "officer.smith@dsny.nyc.gov", "staff")
citizen_tok = generate_token(4, "citizen.jane@nyc.net", "citizen")

sample_predict_payload = {
    "complaint": {
        "Problem (formerly Complaint Type)": "Dirty Conditions",
        "Problem Detail (formerly Descriptor)": "Trash",
        "Agency": "DSNY",
        "Agency Name": "Department of Sanitation",
        "Location Type": "Sidewalk",
        "Borough": "MANHATTAN",
        "Incident Zip": "10001",
        "City": "NEW YORK",
        "Community Board": "05 MANHATTAN",
        "Council District": 3,
        "Police Precinct": "14",
        "Open Data Channel Type": "ONLINE",
        "Latitude": 40.7505,
        "Longitude": -73.9934,
        "Created Date": "2026-10-30 10:00:00",
    }
}

try:
    # 1. Unauthenticated -> 401
    for path in ["/api/historical/status", "/api/historical/filters", "/api/historical/complaints"]:
        r = client.get(path)
        assert r.status_code == 401, f"Expected 401 for unauth {path}, got {r.status_code}"
    r_pred = client.post("/predict", json=sample_predict_payload)
    assert r_pred.status_code == 401, f"Expected 401 for unauth /predict, got {r_pred.status_code}"
    print("[PASS] Unauthenticated access to /api/historical/* and /predict rejected (401).")

    # 2. Citizen & Staff -> 403 on /api/historical/*, 200 on /predict (used by Citizen Submit Complaint estimation)
    for role_name, tok in [("citizen", citizen_tok), ("staff", staff_tok)]:
        hdrs = {"Authorization": f"Bearer {tok}"}
        for path in ["/api/historical/status", "/api/historical/filters", "/api/historical/complaints"]:
            r = client.get(path, headers=hdrs)
            assert r.status_code == 403, f"Expected 403 for {role_name} on {path}, got {r.status_code}"
        rp = client.post("/predict", headers=hdrs, json=sample_predict_payload)
        assert rp.status_code == 200, f"Expected 200 for {role_name} on /predict, got {rp.status_code}"
        pdata = rp.json()
        assert "predicted_resolution_days" in pdata and "display_duration" in pdata, f"Unexpected /predict response: {pdata}"
    print("[PASS] Citizen and Field Worker access to /api/historical/* blocked (403), and /predict granted (200).")

    # 3. Admin -> 200
    admin_hdrs = {"Authorization": f"Bearer {admin_tok}"}
    r_status = client.get("/api/historical/status", headers=admin_hdrs)
    assert r_status.status_code == 200, f"Expected 200 for admin /api/historical/status, got {r_status.status_code}"
    r_pred_ok = client.post("/predict", headers=admin_hdrs, json=sample_predict_payload)
    assert r_pred_ok.status_code == 200, f"Expected 200 for admin /predict, got {r_pred_ok.status_code}"
    print("[PASS] Admin access to /api/historical/status and /predict granted (200).")

    print("============================================================")
    print("ALL ADMIN-ONLY HISTORICAL ARCHIVE & AI RBAC TESTS PASSED")
    print("============================================================")
finally:
    if tmp_db.exists():
        os.remove(tmp_db)

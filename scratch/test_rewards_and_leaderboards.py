"""
Automated Test Suite: Citizen Civic Engagement, Gamified Rewards,
City & Ward Jurisdiction Validation, NULL-City Exclusion,
Opt-In Privacy Consent, Anti-Fraud Ledger, Badges, and Municipal Recognition.
Runs against an isolated copy of data/operational.db.
"""
import io
import os
import sys
import shutil
import sqlite3
from pathlib import Path
from PIL import Image

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))


def build_jpeg_bytes(color="blue") -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (100, 100), color=color).save(buf, format="JPEG")
    return buf.getvalue()


def make_multipart(fields: dict, photos: list):
    boundary = "----WebKitFormBoundaryRewardsTest"
    chunks = []
    for k, v in fields.items():
        chunks.append(f"--{boundary}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n".encode("utf-8"))
    for fname, raw in photos:
        chunks.append(
            (f"--{boundary}\r\nContent-Disposition: form-data; name=\"photos\"; filename=\"{fname}\"\r\nContent-Type: image/jpeg\r\n\r\n").encode("utf-8")
            + raw
            + b"\r\n"
        )
    chunks.append(f"--{boundary}--\r\n".encode("utf-8"))
    return b"".join(chunks), f"multipart/form-data; boundary={boundary}"


def run_tests():
    test_db = Path("data/test_rewards_isolated.db").resolve()
    test_ev = Path("data/test_rewards_evidence").resolve()
    if test_db.exists():
        test_db.unlink()
    if test_ev.exists():
        shutil.rmtree(test_ev)
    test_ev.mkdir(parents=True, exist_ok=True)
    shutil.copy2("data/operational.db", test_db)

    import api.operational_db as op_db
    import api.operational_router as op_router
    from api import rewards_service as rs
    from api import location_service as ls
    from fastapi.testclient import TestClient
    from api.main import app
    from api.auth import generate_token

    op_db.DB_PATH = test_db
    op_db.init_operational_db()
    op_router.EVIDENCE_STORAGE_DIR = test_ev

    # Seed deterministic reverse-geocode cache entry for non-NYC test coordinate (offline-safe)
    ls._REVERSE_CACHE["28.4625|77.4935"] = (
        9999999999.0,
        {
            "success": True,
            "is_nyc": False,
            "outside_service_area": True,
            "address": "APJ Abdul Kalam Road, Knowledge Park III, Greater Noida",
            "incident_address": "APJ Abdul Kalam Road",
            "borough": None,
            "incident_zip": "201310",
            "city": "Greater Noida",
            "latitude": 28.4625,
            "longitude": 77.4935,
            "source": "NOMINATIM",
        },
    )

    client = TestClient(app)

    admin_hdr = {"Authorization": f"Bearer {generate_token(1, 'admin@civic.nyc.gov', 'admin')}"}
    dsny_hdr = {"Authorization": f"Bearer {generate_token(2, 'officer.smith@dsny.nyc.gov', 'staff')}"}
    jane_hdr = {"Authorization": f"Bearer {generate_token(4, 'citizen.jane@nyc.net', 'citizen')}"}

    print("============================================================")
    print("RUNNING CIVIC REWARDS, CITY/WARD JURISDICTION & PRIVACY TESTS")
    print("============================================================")

    # 1. Verify existing users defaulted to private (consent = 0), citizen cities/wards NULL
    conn = op_db.get_db_connection()
    existing_consents = [r[0] for r in conn.execute("SELECT leaderboard_consent FROM users;").fetchall()]
    citizen_cities = [r[0] for r in conn.execute("SELECT city FROM users WHERE role = 'citizen' AND city IS NOT NULL;").fetchall()]
    existing_wards = [r[0] for r in conn.execute("SELECT ward FROM users WHERE ward IS NOT NULL;").fetchall()]
    comp_wards = [r[0] for r in conn.execute("SELECT ward FROM complaints WHERE ward IS NOT NULL;").fetchall()]
    null_coord_cities = [r[0] for r in conn.execute("SELECT city FROM complaints WHERE (latitude IS NULL OR longitude IS NULL) AND city IS NOT NULL;").fetchall()]
    conn.close()
    assert all(c == 0 for c in existing_consents)
    assert len(citizen_cities) == 0
    assert len(existing_wards) == 0 and len(comp_wards) == 0
    assert len(null_coord_cities) == 0
    print("[PASS] Migration verified: consent=0, citizen cities=NULL, wards=NULL, no fabricated NYC on null-coord complaints.")

    # 2. Newly registered citizens default to private, city=NULL, ward=NULL
    reg_bob = client.post(
        "/api/operations/auth/register",
        json={"email": "bob.new@nyc.net", "password": "Password123!", "full_name": "Bob Miller"},
    )
    assert reg_bob.status_code == 200
    bob_id = reg_bob.json()["user"]["id"]
    bob_hdr = {"Authorization": f"Bearer {reg_bob.json()['token']}"}

    reg_alice = client.post(
        "/api/operations/auth/register",
        json={"email": "alice.new@nyc.net", "password": "Password123!", "full_name": "Alice Green"},
    )
    assert reg_alice.status_code == 200
    alice_id = reg_alice.json()["user"]["id"]
    alice_hdr = {"Authorization": f"Bearer {reg_alice.json()['token']}"}

    reg_nocity = client.post(
        "/api/operations/auth/register",
        json={"email": "nocity@nyc.net", "password": "Password123!", "full_name": "No City User"},
    )
    assert reg_nocity.status_code == 200
    nocity_id = reg_nocity.json()["user"]["id"]
    nocity_hdr = {"Authorization": f"Bearer {reg_nocity.json()['token']}"}

    bob_me0 = client.get("/api/rewards/me", headers=bob_hdr).json()
    assert bob_me0["leaderboard_consent"] is False
    assert bob_me0["city"] is None and bob_me0["ward"] is None
    assert bob_me0["city_mapping_status"] == "NEEDS_VERIFICATION"
    assert bob_me0["ward_mapping_status"] == "NEEDS_VERIFICATION"
    print("[PASS] New citizen registrations default to private (consent=False) and unverified city/ward.")

    # 3. Unknown jurisdiction (no GPS) never defaults to NYC even when borough='MANHATTAN'
    sub_nocity = client.post(
        "/api/operations/complaints",
        json={
            "problem": "Dirty Conditions",
            "borough": "MANHATTAN",
            "incident_address": "100 Broadway",
            "description": "Manual entry without coordinates.",
        },
        headers=nocity_hdr,
    )
    assert sub_nocity.status_code == 200
    nc_ref = sub_nocity.json()["reference_no"]
    nc_id = sub_nocity.json()["complaint_id"]
    conn = op_db.get_db_connection()
    nc_row = conn.execute("SELECT borough, city, ward FROM complaints WHERE id = ?;", (nc_id,)).fetchone()
    conn.close()
    assert nc_row["borough"] == "MANHATTAN" and nc_row["city"] is None and nc_row["ward"] is None

    # Close unknown-city complaint -> transaction city MUST remain NULL and MUST NOT appear on NYC leaderboard!
    assert client.post(f"/api/operations/complaints/{nc_ref}/assign", json={"department": "DSNY", "staff_id": 2}, headers=admin_hdr).status_code == 200
    assert client.post(f"/api/operations/complaints/{nc_ref}/status", json={"to_status": "In Progress"}, headers=dsny_hdr).status_code == 200
    b_nc, ct_nc = make_multipart({"notes": "Cleaned up."}, [("nc1.jpg", build_jpeg_bytes()), ("nc2.jpg", build_jpeg_bytes("green"))])
    assert client.post(f"/api/operations/complaints/{nc_ref}/evidence", data=b_nc, headers={**dsny_hdr, "Content-Type": ct_nc}).status_code == 200
    assert client.post(f"/api/operations/complaints/{nc_ref}/verify", json={"action": "APPROVE"}, headers=admin_hdr).status_code == 200
    assert client.patch("/api/rewards/me/privacy", json={"leaderboard_consent": True}, headers=nocity_hdr).status_code == 200

    nyc_lb_empty = client.get("/api/rewards/leaderboards?scope=CITY&city=NEW%20YORK%20CITY", headers=jane_hdr).json()
    assert nyc_lb_empty["total"] == 0, "NULL-city transaction leaked into NEW YORK CITY leaderboard!"
    print("[PASS] Unknown jurisdiction stored city=NULL and excluded from NEW YORK CITY leaderboard.")

    # 4. NYC complaint with validated NYC coordinates -> city='NEW YORK CITY', ward=NULL, appears in NYC leaderboard
    conn = op_db.get_db_connection()
    baseline_jane_nyc_pts = conn.execute(
        "SELECT COALESCE(SUM(points), 0) FROM citizen_reward_transactions WHERE citizen_id = 4 AND status = 'APPROVED' AND UPPER(city) = 'NEW YORK CITY';"
    ).fetchone()[0]
    baseline_jane_avail = conn.execute(
        "SELECT COALESCE(SUM(points), 0) FROM citizen_reward_transactions WHERE citizen_id = 4 AND status = 'APPROVED';"
    ).fetchone()[0]
    conn.close()

    sub_nyc = client.post(
        "/api/operations/complaints",
        json={
            "problem": "Dirty Conditions",
            "borough": "MANHATTAN",
            "incident_address": "450 7th Ave",
            "description": "Overflowing sidewalk bins.",
            "latitude": 40.7505,
            "longitude": -73.9934,
            "location_source": "DEVICE_GPS",
        },
        headers=jane_hdr,
    )
    assert sub_nyc.status_code == 200
    nyc_ref = sub_nyc.json()["reference_no"]
    nyc_cid = sub_nyc.json()["complaint_id"]
    conn = op_db.get_db_connection()
    nyc_row = conn.execute("SELECT borough, city, ward FROM complaints WHERE id = ?;", (nyc_cid,)).fetchone()
    conn.close()
    assert nyc_row["borough"] == "MANHATTAN" and nyc_row["city"] == "NEW YORK CITY" and nyc_row["ward"] is None

    assert client.post(f"/api/operations/complaints/{nyc_ref}/assign", json={"department": "DSNY", "staff_id": 2}, headers=admin_hdr).status_code == 200
    assert client.post(f"/api/operations/complaints/{nyc_ref}/status", json={"to_status": "In Progress"}, headers=dsny_hdr).status_code == 200
    b_nyc, ct_nyc = make_multipart({"notes": "Cleared sidewalk."}, [("nyc1.jpg", build_jpeg_bytes()), ("nyc2.jpg", build_jpeg_bytes("green"))])
    assert client.post(f"/api/operations/complaints/{nyc_ref}/evidence", data=b_nyc, headers={**dsny_hdr, "Content-Type": ct_nyc}).status_code == 200
    assert client.post(f"/api/operations/complaints/{nyc_ref}/verify", json={"action": "APPROVE"}, headers=admin_hdr).status_code == 200
    assert client.patch("/api/rewards/me/privacy", json={"leaderboard_consent": True}, headers=jane_hdr).status_code == 200

    nyc_lb = client.get("/api/rewards/leaderboards?scope=CITY&city=NEW%20YORK%20CITY", headers=jane_hdr).json()
    assert [e["display_name"] for e in nyc_lb["entries"]] == ["Jane D."]
    assert nyc_lb["entries"][0]["points"] == baseline_jane_nyc_pts + 35
    print(f"[PASS] Validated NYC complaint awarded +35 pts (total {baseline_jane_nyc_pts + 35}) and appeared in NEW YORK CITY leaderboard.")

    # 5. Non-NYC complaint with validated non-NYC coordinates (Greater Noida) -> appears ONLY in GREATER NOIDA leaderboard
    sub_gn = client.post(
        "/api/operations/complaints",
        json={
            "problem": "Dirty Conditions",
            "borough": "MANHATTAN",
            "incident_address": "APJ Abdul Kalam Road",
            "description": "Non-NYC test complaint.",
            "latitude": 28.4625,
            "longitude": 77.4935,
            "location_source": "DEVICE_GPS",
        },
        headers=bob_hdr,
    )
    assert sub_gn.status_code == 200
    gn_ref = sub_gn.json()["reference_no"]
    gn_cid = sub_gn.json()["complaint_id"]
    conn = op_db.get_db_connection()
    gn_row = conn.execute("SELECT city, ward FROM complaints WHERE id = ?;", (gn_cid,)).fetchone()
    conn.close()
    assert gn_row["city"] == "GREATER NOIDA" and gn_row["ward"] is None

    assert client.post(f"/api/operations/complaints/{gn_ref}/assign", json={"department": "DSNY", "staff_id": 2}, headers=admin_hdr).status_code == 200
    assert client.post(f"/api/operations/complaints/{gn_ref}/status", json={"to_status": "In Progress"}, headers=dsny_hdr).status_code == 200
    b_gn, ct_gn = make_multipart({"notes": "Resolved in Greater Noida."}, [("gn1.jpg", build_jpeg_bytes()), ("gn2.jpg", build_jpeg_bytes("green"))])
    assert client.post(f"/api/operations/complaints/{gn_ref}/evidence", data=b_gn, headers={**dsny_hdr, "Content-Type": ct_gn}).status_code == 200
    assert client.post(f"/api/operations/complaints/{gn_ref}/verify", json={"action": "APPROVE"}, headers=admin_hdr).status_code == 200
    assert client.patch("/api/rewards/me/privacy", json={"leaderboard_consent": True}, headers=bob_hdr).status_code == 200

    # Bob must appear in GREATER NOIDA, NOT in NEW YORK CITY!
    gn_lb = client.get("/api/rewards/leaderboards?scope=CITY&city=GREATER%20NOIDA", headers=bob_hdr).json()
    nyc_lb2 = client.get("/api/rewards/leaderboards?scope=CITY&city=NEW%20YORK%20CITY", headers=jane_hdr).json()
    assert [e["display_name"] for e in gn_lb["entries"]] == ["Bob M."]
    assert [e["display_name"] for e in nyc_lb2["entries"]] == ["Jane D."]
    print("[PASS] Non-NYC citizen (Greater Noida) isolated from NEW YORK CITY leaderboard.")

    # 6. Borough names rejected as city/ward substitutes; admin ward assignment + ward isolation works
    assert client.patch("/api/rewards/admin/citizens/4/ward", json={"ward": "MANHATTAN"}, headers=admin_hdr).status_code == 400
    assert client.patch("/api/rewards/admin/citizens/4/ward", json={"city": "BROOKLYN", "ward": "WARD-01"}, headers=admin_hdr).status_code == 400
    assert client.patch("/api/rewards/admin/citizens/4/ward", json={"city": "NEW YORK CITY", "ward": "WARD-01"}, headers=admin_hdr).status_code == 200
    assert client.patch(f"/api/rewards/admin/citizens/{alice_id}/ward", json={"city": "NEW YORK CITY", "ward": "WARD-01"}, headers=admin_hdr).status_code == 200

    assert client.post("/api/rewards/admin/adjustments", json={"citizen_id": 4, "points": 25, "reason": "Ward-01 bonus"}, headers=admin_hdr).status_code == 200
    assert client.post("/api/rewards/admin/adjustments", json={"citizen_id": alice_id, "points": 40, "reason": "Ward-01 cleanup"}, headers=admin_hdr).status_code == 200
    assert client.patch("/api/rewards/me/privacy", json={"leaderboard_consent": True}, headers=alice_hdr).status_code == 200

    w1_lb = client.get("/api/rewards/leaderboards?scope=WARD&ward=WARD-01", headers=jane_hdr).json()
    assert [e["display_name"] for e in w1_lb["entries"]] == ["Alice G.", "Jane D."]
    assert client.get("/api/rewards/leaderboards?scope=CITY", headers=nocity_hdr).json()["city_status"] == "NEEDS_VERIFICATION"
    print("[PASS] Boroughs rejected as city/ward; admin ward assignment & NEEDS_VERIFICATION verified.")

    # 7. Idempotency, Reopen Reversal & Recognition RBAC
    conn = op_db.get_db_connection()
    with conn:
        rs.award_verified_closure_points(conn, nyc_cid, 1)
    conn.close()
    assert client.get("/api/rewards/me", headers=jane_hdr).json()["available_points"] == baseline_jane_avail + 60

    assert client.post(f"/api/operations/complaints/{nyc_ref}/status", json={"to_status": "In Progress", "comment": "Reopened"}, headers=admin_hdr).status_code == 200
    assert client.get("/api/rewards/me", headers=jane_hdr).json()["available_points"] == baseline_jane_avail + 25  # - 35

    nom_res = client.post(
        "/api/rewards/admin/recognitions",
        json={"citizen_id": alice_id, "scope": "WARD", "city": "NEW YORK CITY", "ward": "WARD-01", "period": "ALL_TIME", "certificate_type": "PLATFORM_PARTICIPATION"},
        headers=admin_hdr,
    )
    assert nom_res.status_code == 200
    award_id = nom_res.json()["award_id"]
    cert_no = nom_res.json()["certificate_no"]
    assert client.patch(f"/api/rewards/admin/recognitions/{award_id}", json={"status": "Approved"}, headers=admin_hdr).status_code == 200
    assert client.patch(f"/api/rewards/admin/recognitions/{award_id}", json={"status": "Issued"}, headers=admin_hdr).status_code == 200
    assert client.get(f"/api/rewards/certificates/{cert_no}/download", headers=jane_hdr).status_code == 403
    assert client.get(f"/api/rewards/certificates/{cert_no}/download", headers=alice_hdr).status_code == 200
    print("[PASS] Idempotency, reopen reversal, and recognition certificate RBAC verified.")

    client.close()
    op_db.DB_PATH = Path("data/operational.db").resolve()
    op_router.EVIDENCE_STORAGE_DIR = Path("data/evidence").resolve()
    if test_db.exists():
        test_db.unlink()
    if test_ev.exists():
        shutil.rmtree(test_ev)

    print("============================================================")
    print("ALL CITY JURISDICTION & REWARDS TESTS PASSED (100%)")
    print("============================================================")


if __name__ == "__main__":
    run_tests()

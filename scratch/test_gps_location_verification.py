"""
Automated Verification Suite:
Citizen & Field Worker GPS Location Capture, Address Verification & Admin Location Comparison.
Runs against an isolated copy of data/operational.db so live records are never modified.
"""
import io
import os
import sys
import shutil
import sqlite3
from datetime import datetime, timedelta, timezone
from pathlib import Path
from PIL import Image

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))


def build_jpeg_bytes(color="blue") -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (120, 120), color=color).save(buf, format="JPEG")
    return buf.getvalue()


def make_multipart(fields: dict, photos: list):
    boundary = "----WebKitFormBoundaryGpsVerifyTest"
    chunks = []
    for k, v in fields.items():
        if v is None:
            continue
        chunks.append(
            f"--{boundary}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n".encode("utf-8")
        )
    for fname, raw in photos:
        chunks.append(
            (
                f"--{boundary}\r\nContent-Disposition: form-data; name=\"photos\"; filename=\"{fname}\"\r\n"
                "Content-Type: image/jpeg\r\n\r\n"
            ).encode("utf-8")
            + raw
            + b"\r\n"
        )
    chunks.append(f"--{boundary}--\r\n".encode("utf-8"))
    return b"".join(chunks), f"multipart/form-data; boundary={boundary}"


def run_tests():
    test_db = Path("data/test_gps_verify_isolated.db").resolve()
    test_ev = Path("data/test_gps_verify_evidence").resolve()
    if test_db.exists():
        test_db.unlink()
    if test_ev.exists():
        shutil.rmtree(test_ev)
    test_ev.mkdir(parents=True, exist_ok=True)
    shutil.copy2("data/operational.db", test_db)

    import api.operational_db as op_db
    import api.operational_router as op_router
    from fastapi.testclient import TestClient
    from api.main import app
    from api.auth import generate_token
    from api.location_service import haversine_distance_meters

    op_db.DB_PATH = test_db
    op_db.init_operational_db()
    op_router.EVIDENCE_STORAGE_DIR = test_ev

    client = TestClient(app)

    admin_hdr = {"Authorization": f"Bearer {generate_token(1, 'admin@civic.nyc.gov', 'admin')}"}
    dsny_hdr = {"Authorization": f"Bearer {generate_token(2, 'officer.smith@dsny.nyc.gov', 'staff')}"}
    dot_hdr = {"Authorization": f"Bearer {generate_token(3, 'officer.chen@dot.nyc.gov', 'staff')}"}
    citizen_hdr = {"Authorization": f"Bearer {generate_token(4, 'citizen.jane@nyc.net', 'citizen')}"}

    print("============================================================")
    print("RUNNING GPS LOCATION CAPTURE & ADMIN COMPARISON TEST SUITE")
    print("============================================================")

    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    stale_iso = (datetime.now(timezone.utc) - timedelta(hours=2)).strftime("%Y-%m-%dT%H:%M:%SZ")

    # 1. Geolocation config endpoint
    cfg_res = client.get("/api/operations/config/geolocation")
    assert cfg_res.status_code == 200
    assert cfg_res.json()["verification_distance_threshold_meters"] == 50.0
    print("[PASS] Geolocation config endpoint verified (threshold = 50.0m).")

    # 2. Citizen invalid coordinates rejected
    bad_lat = client.post(
        "/api/operations/complaints",
        json={
            "problem": "Missed Collection",
            "borough": "MANHATTAN",
            "incident_address": "123 Main St",
            "description": "Invalid lat test",
            "latitude": 95.5,
            "longitude": -73.98,
        },
        headers=citizen_hdr,
    )
    assert bad_lat.status_code == 400

    partial_gps = client.post(
        "/api/operations/complaints",
        json={
            "problem": "Missed Collection",
            "borough": "MANHATTAN",
            "incident_address": "123 Main St",
            "description": "Partial GPS test",
            "latitude": 40.75,
        },
        headers=citizen_hdr,
    )
    assert partial_gps.status_code == 400

    stale_gps = client.post(
        "/api/operations/complaints",
        json={
            "problem": "Missed Collection",
            "borough": "MANHATTAN",
            "incident_address": "123 Main St",
            "description": "Stale GPS test",
            "latitude": 40.75,
            "longitude": -73.98,
            "location_captured_at": stale_iso,
        },
        headers=citizen_hdr,
    )
    assert stale_gps.status_code == 400
    print("[PASS] Citizen invalid, partial, and stale GPS readings rejected (400).")

    # 3. Citizen missing GPS handled cleanly (no fabricated coordinates)
    no_gps_res = client.post(
        "/api/operations/complaints",
        json={
            "problem": "Missed Collection",
            "borough": "BROOKLYN",
            "incident_address": "450 Flatbush Ave",
            "description": "No GPS submitted by citizen",
        },
        headers=citizen_hdr,
    )
    assert no_gps_res.status_code == 200, no_gps_res.text
    no_gps_ref = no_gps_res.json()["reference_no"]
    conn = sqlite3.connect(test_db)
    conn.row_factory = sqlite3.Row
    row_no_gps = conn.execute("SELECT * FROM complaints WHERE reference_no = ?", (no_gps_ref,)).fetchone()
    assert row_no_gps["latitude"] is None and row_no_gps["longitude"] is None
    assert row_no_gps["location_source"] == "MANUAL"
    conn.close()
    print("[PASS] Missing citizen GPS stored as strict NULLs without fabrication.")

    # 4. Citizen valid GPS + formatted address + capture timestamp saved
    c_lat, c_lon = 28.46250, 77.49350
    sub_res = client.post(
        "/api/operations/complaints",
        json={
            "problem": "Illegal Dumping",
            "problem_detail": "Sidewalk Obstruction",
            "agency": "DSNY",
            "agency_name": "Department of Sanitation",
            "borough": "MANHATTAN",
            "incident_address": "APJ Abdul Kalam Road",
            "formatted_address": "APJ Abdul Kalam Road, Knowledge Park III, Greater Noida, 201310",
            "description": "Overflowing waste pile at corner.",
            "latitude": c_lat,
            "longitude": c_lon,
            "gps_accuracy": 8.4,
            "location_source": "DEVICE_GPS",
            "location_captured_at": now_iso,
        },
        headers=citizen_hdr,
    )
    assert sub_res.status_code == 200, sub_res.text
    ref = sub_res.json()["reference_no"]

    conn = sqlite3.connect(test_db)
    conn.row_factory = sqlite3.Row
    c_row = conn.execute("SELECT * FROM complaints WHERE reference_no = ?", (ref,)).fetchone()
    assert abs(c_row["latitude"] - c_lat) < 1e-6
    assert abs(c_row["longitude"] - c_lon) < 1e-6
    assert abs(c_row["gps_accuracy"] - 8.4) < 1e-6
    assert c_row["location_source"] == "DEVICE_GPS"
    assert c_row["location_captured_at"] == now_iso
    assert "Knowledge Park III" in c_row["formatted_address"]
    assert c_row["incident_address"] == "APJ Abdul Kalam Road"
    conn.close()
    print(f"[PASS] Citizen GPS, accuracy, capture timestamp, and formatted address persisted for {ref}.")

    # Assign complaint to DSNY officer #2 and move to In Progress
    assert client.post(f"/api/operations/complaints/{ref}/assign", json={"department": "DSNY", "staff_id": 2}, headers=admin_hdr).status_code == 200
    assert client.post(f"/api/operations/complaints/{ref}/status", json={"to_status": "In Progress"}, headers=dsny_hdr).status_code == 200

    # 5. Unauthorized staff cannot submit completion location
    body_unauth, ct_unauth = make_multipart(
        {"notes": "Unauthorized attempt", "latitude": "28.46256", "longitude": "77.49358"},
        [("p1.jpg", build_jpeg_bytes()), ("p2.jpg", build_jpeg_bytes("green"))],
    )
    assert client.post(f"/api/operations/complaints/{ref}/evidence", data=body_unauth, headers={**dot_hdr, "Content-Type": ct_unauth}).status_code == 403
    assert client.post(f"/api/operations/complaints/{ref}/evidence", data=body_unauth, headers={**citizen_hdr, "Content-Type": ct_unauth}).status_code == 403
    print("[PASS] Unauthorized worker/citizen completion location submission blocked (403).")

    # 6. Stale worker GPS rejected cleanly
    body_stale, ct_stale = make_multipart(
        {"notes": "Stale GPS check", "latitude": "28.46256", "longitude": "77.49358", "location_captured_at": stale_iso},
        [("p1.jpg", build_jpeg_bytes()), ("p2.jpg", build_jpeg_bytes("green"))],
    )
    assert client.post(f"/api/operations/complaints/{ref}/evidence", data=body_stale, headers={**dsny_hdr, "Content-Type": ct_stale}).status_code == 400
    print("[PASS] Stale worker GPS reading rejected cleanly (400).")

    # 7. Worker submits completion within threshold (~10m) with reverse-geocoded address
    w_lat, w_lon = 28.46256, 77.49358
    expected_dist = haversine_distance_meters(c_lat, c_lon, w_lat, w_lon)
    assert 5.0 < expected_dist < 15.0, f"Unexpected test distance: {expected_dist}"

    body_within, ct_within = make_multipart(
        {
            "notes": "Cleared waste and washed sidewalk.",
            "latitude": str(w_lat),
            "longitude": str(w_lon),
            "gps_accuracy": "6.3",
            "location_source": "DEVICE_GPS",
            "location_captured_at": now_iso,
            "completion_address": "APJ Abdul Kalam Road, Knowledge Park III, Greater Noida",
        },
        [("done1.jpg", build_jpeg_bytes("green")), ("done2.jpg", build_jpeg_bytes("blue"))],
    )
    res_within = client.post(f"/api/operations/complaints/{ref}/evidence", data=body_within, headers={**dsny_hdr, "Content-Type": ct_within})
    assert res_within.status_code == 200, res_within.text

    # Verify citizen coordinates untouched & worker coordinates saved separately
    conn = sqlite3.connect(test_db)
    conn.row_factory = sqlite3.Row
    updated = conn.execute("SELECT * FROM complaints WHERE reference_no = ?", (ref,)).fetchone()
    assert abs(updated["latitude"] - c_lat) < 1e-6
    assert abs(updated["longitude"] - c_lon) < 1e-6
    assert abs(updated["resolution_latitude"] - w_lat) < 1e-6
    assert abs(updated["resolution_longitude"] - w_lon) < 1e-6
    assert abs(updated["resolution_gps_accuracy"] - 6.3) < 1e-6
    assert updated["resolution_location_source"] == "DEVICE_GPS"
    assert updated["resolution_location_captured_at"] == now_iso
    assert "Knowledge Park III" in updated["resolution_address"]
    conn.close()
    print("[PASS] Worker GPS + detected address saved separately; citizen coordinates immutable.")

    # Verify Admin location_comparison: WITHIN_THRESHOLD
    det_admin = client.get(f"/api/operations/complaints/{ref}", headers=admin_hdr)
    assert det_admin.status_code == 200
    cmp_within = det_admin.json()["location_comparison"]
    assert cmp_within["status"] == "WITHIN_THRESHOLD"
    assert cmp_within["within_threshold"] is True
    assert abs(cmp_within["distance_meters"] - round(expected_dist, 1)) <= 0.2
    assert cmp_within["threshold_meters"] == 50.0
    assert cmp_within["citizen"]["latitude"] == c_lat
    assert cmp_within["worker"]["latitude"] == w_lat
    print(f"[PASS] Admin WITHIN_THRESHOLD verified (distance ~{cmp_within['distance_meters']}m <= 50m).")

    # Citizen cannot see admin-only location_comparison internals
    det_cit = client.get(f"/api/operations/complaints/{ref}", headers=citizen_hdr)
    assert det_cit.status_code == 200
    assert det_cit.json()["location_comparison"] is None

    # 8. Reject for rework, then test INSUFFICIENT_ACCURACY, then OUTSIDE_THRESHOLD + Admin Approve anyway
    rej_res = client.post(
        f"/api/operations/complaints/{ref}/verify",
        json={"action": "REJECT", "rejection_reason": "Testing rework and poor accuracy GPS path."},
        headers=admin_hdr,
    )
    assert rej_res.status_code == 200

    # Poor accuracy (120m > 50m)
    body_poor, ct_poor = make_multipart(
        {
            "notes": "Rework attempt with poor GPS accuracy.",
            "latitude": str(w_lat),
            "longitude": str(w_lon),
            "gps_accuracy": "120.0",
            "location_source": "DEVICE_GPS",
            "location_captured_at": now_iso,
            "completion_address": "APJ Abdul Kalam Road, Knowledge Park III",
        },
        [("poor1.jpg", build_jpeg_bytes("yellow")), ("poor2.jpg", build_jpeg_bytes("blue"))],
    )
    assert client.post(f"/api/operations/complaints/{ref}/evidence", data=body_poor, headers={**dsny_hdr, "Content-Type": ct_poor}).status_code == 200
    cmp_poor = client.get(f"/api/operations/complaints/{ref}", headers=admin_hdr).json()["location_comparison"]
    assert cmp_poor["status"] == "INSUFFICIENT_ACCURACY"
    print("[PASS] INSUFFICIENT_ACCURACY status verified when worker GPS accuracy is ±120.0m.")

    # Reject again, then test OUTSIDE_THRESHOLD (~150m away) & verify Admin can still approve
    assert client.post(
        f"/api/operations/complaints/{ref}/verify",
        json={"action": "REJECT", "rejection_reason": "Testing outside-threshold GPS distance warning."},
        headers=admin_hdr,
    ).status_code == 200

    far_lat, far_lon = 28.46390, 77.49350  # ~155m north
    body_far, ct_far = make_multipart(
        {
            "notes": "Rework completed 155m away due to roadblock staging.",
            "latitude": str(far_lat),
            "longitude": str(far_lon),
            "gps_accuracy": "5.0",
            "location_source": "DEVICE_GPS",
            "location_captured_at": now_iso,
            "completion_address": "Staging Zone Near Knowledge Park III",
        },
        [("far1.jpg", build_jpeg_bytes("red")), ("far2.jpg", build_jpeg_bytes("blue"))],
    )
    assert client.post(f"/api/operations/complaints/{ref}/evidence", data=body_far, headers={**dsny_hdr, "Content-Type": ct_far}).status_code == 200
    cmp_far = client.get(f"/api/operations/complaints/{ref}", headers=admin_hdr).json()["location_comparison"]
    assert cmp_far["status"] == "OUTSIDE_THRESHOLD"
    assert cmp_far["within_threshold"] is False
    assert cmp_far["distance_meters"] > 100.0
    print(f"[PASS] OUTSIDE_THRESHOLD verified (distance ~{cmp_far['distance_meters']}m > 50m).")

    # Admin decides to APPROVE despite OUTSIDE_THRESHOLD (no automatic rejection!)
    appr_res = client.post(
        f"/api/operations/complaints/{ref}/verify",
        json={"action": "APPROVE", "notes": "Verified staging offset manually; approved."},
        headers=admin_hdr,
    )
    assert appr_res.status_code == 200
    assert appr_res.json()["status"] == "Closed"
    print("[PASS] Admin retained final decision authority and approved complaint cleanly.")

    # 9. Test manual completion_address without GPS is ignored (cannot masquerade as GPS-verified)
    assert client.post(f"/api/operations/complaints/{no_gps_ref}/assign", json={"department": "DSNY", "staff_id": 2}, headers=admin_hdr).status_code == 200
    assert client.post(f"/api/operations/complaints/{no_gps_ref}/status", json={"to_status": "In Progress"}, headers=dsny_hdr).status_code == 200
    body_manual, ct_manual = make_multipart(
        {"notes": "Manual text only without GPS.", "completion_address": "Fake Typed Street 999"},
        [("man1.jpg", build_jpeg_bytes("white")), ("man2.jpg", build_jpeg_bytes("gray"))],
    )
    assert client.post(f"/api/operations/complaints/{no_gps_ref}/evidence", data=body_manual, headers={**dsny_hdr, "Content-Type": ct_manual}).status_code == 200
    conn = sqlite3.connect(test_db)
    conn.row_factory = sqlite3.Row
    m_row = conn.execute("SELECT * FROM complaints WHERE reference_no = ?", (no_gps_ref,)).fetchone()
    assert m_row["resolution_latitude"] is None
    assert m_row["resolution_address"] is None
    assert m_row["resolution_location_source"] == "UNAVAILABLE"
    conn.close()
    cmp_unavail = client.get(f"/api/operations/complaints/{no_gps_ref}", headers=admin_hdr).json()["location_comparison"]
    assert cmp_unavail["status"] == "LOCATION_UNAVAILABLE"
    print("[PASS] Manual address without GPS ignored; LOCATION_UNAVAILABLE comparison verified.")

    client.close()
    op_db.DB_PATH = Path("data/operational.db").resolve()
    op_router.EVIDENCE_STORAGE_DIR = Path("data/evidence").resolve()
    if test_db.exists():
        test_db.unlink()
    if test_ev.exists():
        shutil.rmtree(test_ev)

    print("============================================================")
    print("ALL GPS LOCATION CAPTURE & COMPARISON TESTS PASSED (100%)")
    print("============================================================")


if __name__ == "__main__":
    run_tests()

"""
Isolated Test Suite: Citizen BEFORE & Field Worker AFTER Image Evidence Verification System.
Runs against an isolated copy of data/operational.db and temporary evidence storage.
"""
import io
import os
import sys
import shutil
import sqlite3
from pathlib import Path
from PIL import Image

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))


def build_image_bytes(fmt="JPEG", size=(120, 120), color="navy") -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", size, color=color).save(buf, format=fmt)
    return buf.getvalue()


def make_multipart(fields: dict, photos: list):
    boundary = "----WebKitFormBoundaryBeforeAfterTest"
    chunks = []
    for k, v in fields.items():
        chunks.append(f"--{boundary}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n".encode("utf-8"))
    for fname, ctype, raw in photos:
        chunks.append(
            f"--{boundary}\r\nContent-Disposition: form-data; name=\"photos\"; filename=\"{fname}\"\r\nContent-Type: {ctype}\r\n\r\n".encode("utf-8")
            + raw
            + b"\r\n"
        )
    chunks.append(f"--{boundary}--\r\n".encode("utf-8"))
    return b"".join(chunks), f"multipart/form-data; boundary={boundary}"


def run_tests():
    test_db = Path("data/test_before_after_isolated.db").resolve()
    test_ev = Path("data/test_before_after_evidence").resolve()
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

    op_db.DB_PATH = test_db
    op_db.init_operational_db()
    # Verify idempotent re-run of init_operational_db
    op_db.init_operational_db()
    op_router.EVIDENCE_STORAGE_DIR = test_ev

    client = TestClient(app)

    admin_hdr = {"Authorization": f"Bearer {generate_token(1, 'admin@civic.nyc.gov', 'admin')}"}
    staff_dsny_hdr = {"Authorization": f"Bearer {generate_token(2, 'officer.smith@dsny.nyc.gov', 'staff')}"}
    staff_dot_hdr = {"Authorization": f"Bearer {generate_token(3, 'inspector.lee@dot.nyc.gov', 'staff')}"}
    jane_hdr = {"Authorization": f"Bearer {generate_token(4, 'citizen.jane@nyc.net', 'citizen')}"}

    # Register a second citizen (Bob) to verify ownership & privacy isolation
    reg_bob = client.post(
        "/api/operations/auth/register",
        json={"email": "bob.evidence@nyc.net", "password": "Password123!", "full_name": "Bob Evidence"},
    )
    assert reg_bob.status_code == 200
    bob_hdr = {"Authorization": f"Bearer {reg_bob.json()['token']}"}

    print("============================================================")
    print("RUNNING BEFORE & AFTER EVIDENCE VERIFICATION TEST SUITE")
    print("============================================================")

    # 1. Verify schema migration added evidence_stage, stored_filename, uploader_role
    conn = op_db.get_db_connection()
    cols = [r["name"] for r in conn.execute("PRAGMA table_info(complaint_evidence);").fetchall()]
    conn.close()
    assert "evidence_stage" in cols and "stored_filename" in cols and "uploader_role" in cols
    print("[PASS] Schema migration verified: evidence_stage, stored_filename, uploader_role present.")

    # 2. Verify existing historical complaints remain accessible (legacy records preserved)
    conn = op_db.get_db_connection()
    legacy_row = conn.execute("SELECT reference_no FROM complaints ORDER BY id ASC LIMIT 1;").fetchone()
    conn.close()
    assert legacy_row is not None
    legacy_res = client.get(f"/api/operations/complaints/{legacy_row['reference_no']}", headers=admin_hdr)
    assert legacy_res.status_code == 200
    print(f"[PASS] Existing historical complaint remains accessible: {legacy_row['reference_no']}")

    # 2b. Atomic submit-with-evidence rejects 0, 1, and 1-valid+1-invalid WITHOUT creating any complaint row
    conn = op_db.get_db_connection()
    before_comp_count = conn.execute("SELECT COUNT(*) FROM complaints;").fetchone()[0]
    conn.close()

    import json
    from datetime import datetime, timezone
    now_iso = datetime.now(timezone.utc).isoformat()

    atomic_fields = {
        "problem": "Dirty Conditions",
        "problem_detail": "Trash / Illegal Dumping",
        "borough": "MANHATTAN",
        "incident_address": "888 Atomic Test Ave",
        "incident_zip": "10001",
        "description": "Atomic complaint submission test.",
    }
    a0_body, a0_ct = make_multipart(atomic_fields, [])
    assert client.post("/api/operations/complaints/submit-with-evidence", content=a0_body, headers={**jane_hdr, "Content-Type": a0_ct}).status_code == 400

    a1_body, a1_ct = make_multipart(atomic_fields, [("a1.jpg", "image/jpeg", build_image_bytes("JPEG", (100, 100), "blue"))])
    assert client.post("/api/operations/complaints/submit-with-evidence", content=a1_body, headers={**jane_hdr, "Content-Type": a1_ct}).status_code == 400

    amix_body, amix_ct = make_multipart(
        atomic_fields,
        [("a1.jpg", "image/jpeg", build_image_bytes("JPEG", (100, 100), "blue")), ("a2.jpg", "image/jpeg", b"BAD_IMAGE")],
    )
    assert client.post("/api/operations/complaints/submit-with-evidence", content=amix_body, headers={**jane_hdr, "Content-Type": amix_ct}).status_code == 400

    # Invalid camera GPS/timestamp in photo_metadata must be rejected with 400
    bad_meta_fields = {
        **atomic_fields,
        "photo_metadata": json.dumps([
            {"capture_source": "DEVICE_CAMERA", "latitude": 999.0, "longitude": -73.98, "device_capture_timestamp": now_iso},
            {"capture_source": "GALLERY_UPLOAD"},
        ]),
    }
    bm_body, bm_ct = make_multipart(
        bad_meta_fields,
        [
            ("c1.jpg", "image/jpeg", build_image_bytes("JPEG", (110, 110), "blue")),
            ("c2.png", "image/png", build_image_bytes("PNG", (110, 110), "green")),
        ],
    )
    assert client.post("/api/operations/complaints/submit-with-evidence", content=bm_body, headers={**jane_hdr, "Content-Type": bm_ct}).status_code == 400

    conn = op_db.get_db_connection()
    after_reject_count = conn.execute("SELECT COUNT(*) FROM complaints;").fetchone()[0]
    conn.close()
    assert after_reject_count == before_comp_count, "Failed atomic upload must NOT create an incomplete complaint!"

    # Valid mixed capture: photo 1 from DEVICE_CAMERA (watermarked + GPS), photo 2 from GALLERY_UPLOAD (no fabricated GPS)
    valid_meta_fields = {
        **atomic_fields,
        "photo_metadata": json.dumps([
            {
                "capture_source": "DEVICE_CAMERA",
                "is_watermarked": True,
                "latitude": 40.748441,
                "longitude": -73.985656,
                "gps_accuracy": 8.0,
                "device_capture_timestamp": now_iso,
            },
            {"capture_source": "GALLERY_UPLOAD", "is_watermarked": False},
        ]),
    }
    a2_body, a2_ct = make_multipart(
        valid_meta_fields,
        [
            ("a1.jpg", "image/jpeg", build_image_bytes("JPEG", (110, 110), "blue")),
            ("a2.png", "image/png", build_image_bytes("PNG", (110, 110), "green")),
        ],
    )
    a2_res = client.post("/api/operations/complaints/submit-with-evidence", content=a2_body, headers={**jane_hdr, "Content-Type": a2_ct})
    assert a2_res.status_code == 200, a2_res.text
    a2_data = a2_res.json()
    assert a2_data["uploaded_photos_count"] == 2

    # Verify capture provenance stored separately: camera has GPS+watermark, gallery has NO fabricated GPS
    ev_check = client.get(f"/api/operations/complaints/{a2_data['reference_no']}/evidence", headers=admin_hdr).json()
    cam_ev, gal_ev = ev_check["before_evidence"][0], ev_check["before_evidence"][1]
    assert cam_ev["capture_source"] == "DEVICE_CAMERA" and cam_ev["is_watermarked"] is True
    assert abs(cam_ev["latitude"] - 40.748441) < 1e-6 and cam_ev["server_received_at"] is not None
    assert gal_ev["capture_source"] == "GALLERY_UPLOAD" and gal_ev["is_watermarked"] is False
    assert gal_ev["latitude"] is None and gal_ev["gps_metadata_status"] == "GALLERY_NO_GPS"

    # Idempotent retry within 60s returns the exact same reference_no without duplicating complaint or photos
    a2_retry = client.post("/api/operations/complaints/submit-with-evidence", content=a2_body, headers={**jane_hdr, "Content-Type": a2_ct})
    assert a2_retry.status_code == 200
    assert a2_retry.json()["reference_no"] == a2_data["reference_no"]
    assert a2_retry.json()["complaint_id"] == a2_data["complaint_id"]
    print(f"[PASS] Atomic submit-with-evidence + camera/gallery provenance verified: {a2_data['reference_no']}")

    # 3. Citizen complaint requires minimum 2 BEFORE photos (0 and 1 rejected with 400)
    sub_before = client.post(
        "/api/operations/complaints",
        json={
            "problem": "Dirty Conditions",
            "problem_detail": "Trash / Illegal Dumping",
            "borough": "MANHATTAN",
            "incident_address": "350 5th Ave",
            "incident_zip": "10118",
            "description": "Overflowing waste piles blocking sidewalk.",
            "latitude": 40.748441,
            "longitude": -73.985656,
            "gps_accuracy": 12.0,
            "location_source": "DEVICE_GPS",
            "formatted_address": "350 5th Ave, New York, NY 10118",
        },
        headers=jane_hdr,
    )
    assert sub_before.status_code == 200
    ref_main = sub_before.json()["reference_no"]
    ref_no_photo = ref_main  # Reuse for invalid-format checks below

    zero_body, zero_ct = make_multipart({}, [])
    assert client.post(
        f"/api/operations/complaints/{ref_main}/citizen-evidence",
        content=zero_body,
        headers={**jane_hdr, "Content-Type": zero_ct},
    ).status_code == 400

    one_body, one_ct = make_multipart({}, [("only_one.jpg", "image/jpeg", build_image_bytes("JPEG", (100, 100), "red"))])
    assert client.post(
        f"/api/operations/complaints/{ref_main}/citizen-evidence",
        content=one_body,
        headers={**jane_hdr, "Content-Type": one_ct},
    ).status_code == 400

    # 1 valid + 1 invalid file must NOT satisfy min 2 requirement
    mixed_body, mixed_ct = make_multipart(
        {},
        [
            ("good.jpg", "image/jpeg", build_image_bytes("JPEG", (100, 100), "red")),
            ("bad.jpg", "image/jpeg", b"NOT_AN_IMAGE"),
        ],
    )
    assert client.post(
        f"/api/operations/complaints/{ref_main}/citizen-evidence",
        content=mixed_body,
        headers={**jane_hdr, "Content-Type": mixed_ct},
    ).status_code == 400
    print("[PASS] Citizen BEFORE upload rejected with 0 photos, 1 photo, and 1 valid + 1 invalid photo.")

    body, ctype = make_multipart(
        {"notes": "Sidewalk trash piles before cleanup"},
        [
            ("before_1.jpg", "image/jpeg", build_image_bytes("JPEG", (120, 120), "red")),
            ("before_2.png", "image/png", build_image_bytes("PNG", (140, 140), "orange")),
            ("before_3.webp", "image/webp", build_image_bytes("WEBP", (100, 100), "yellow")),
        ],
    )
    up_before = client.post(
        f"/api/operations/complaints/{ref_main}/citizen-evidence",
        content=body,
        headers={**jane_hdr, "Content-Type": ctype},
    )
    assert up_before.status_code == 200, up_before.text
    up_data = up_before.json()
    assert up_data["evidence_stage"] == "CITIZEN_BEFORE"
    assert up_data["uploaded_photos_count"] == 3
    before_ids = up_data["evidence_ids"]
    print(f"[PASS] Citizen uploaded 3 BEFORE photos (JPEG, PNG, WEBP) for {ref_main}.")

    # 4. Citizen cannot exceed 5 BEFORE photos limit
    body_over, ctype_over = make_multipart(
        {},
        [
            ("b4.jpg", "image/jpeg", build_image_bytes("JPEG", (80, 80), "blue")),
            ("b5.jpg", "image/jpeg", build_image_bytes("JPEG", (81, 81), "green")),
            ("b6.jpg", "image/jpeg", build_image_bytes("JPEG", (82, 82), "purple")),
        ],
    )
    over_res = client.post(
        f"/api/operations/complaints/{ref_main}/citizen-evidence",
        content=body_over,
        headers={**jane_hdr, "Content-Type": ctype_over},
    )
    assert over_res.status_code == 400
    print("[PASS] Citizen exceeding 5 BEFORE photos limit rejected (400).")

    # 5. Citizen cannot upload to another citizen's complaint (403)
    body_bob, ctype_bob = make_multipart({}, [("hack.jpg", "image/jpeg", build_image_bytes())])
    bob_up = client.post(
        f"/api/operations/complaints/{ref_main}/citizen-evidence",
        content=body_bob,
        headers={**bob_hdr, "Content-Type": ctype_bob},
    )
    assert bob_up.status_code == 403
    print("[PASS] Other citizen upload blocked (403).")

    # 6. Unsupported file type, invalid image content, oversized image (>5 MB), decompression bomb rejected
    bad_txt_body, bad_txt_ct = make_multipart({}, [("malware.txt", "text/plain", b"not an image")])
    assert client.post(
        f"/api/operations/complaints/{ref_no_photo}/citizen-evidence",
        content=bad_txt_body,
        headers={**jane_hdr, "Content-Type": bad_txt_ct},
    ).status_code == 400

    # Spoofed MIME/extension with non-image content
    spoof_body, spoof_ct = make_multipart({}, [("fake.jpg", "image/jpeg", b"<?php echo 'pwn'; ?>")])
    assert client.post(
        f"/api/operations/complaints/{ref_no_photo}/citizen-evidence",
        content=spoof_body,
        headers={**jane_hdr, "Content-Type": spoof_ct},
    ).status_code == 400

    # Oversized > 5 MB
    oversize_body, oversize_ct = make_multipart({}, [("huge.jpg", "image/jpeg", b"\xff\xd8\xff" + b"0" * (5 * 1024 * 1024 + 100))])
    assert client.post(
        f"/api/operations/complaints/{ref_no_photo}/citizen-evidence",
        content=oversize_body,
        headers={**jane_hdr, "Content-Type": oversize_ct},
    ).status_code == 400

    # Decompression bomb / oversized dimensions (> 8000x8000)
    bomb_buf = io.BytesIO()
    Image.new("RGB", (8500, 8500), color="white").save(bomb_buf, format="PNG")
    bomb_body, bomb_ct = make_multipart({}, [("bomb.png", "image/png", bomb_buf.getvalue())])
    assert client.post(
        f"/api/operations/complaints/{ref_no_photo}/citizen-evidence",
        content=bomb_body,
        headers={**jane_hdr, "Content-Type": bomb_ct},
    ).status_code == 400
    print("[PASS] Unsupported, spoofed, oversized (>5 MB), and decompression-bomb (>8000x8000) images rejected (400).")

    # 7. Assign complaint to DSNY officer #2 and start work
    assert client.post(
        f"/api/operations/complaints/{ref_main}/assign",
        json={"department": "DSNY", "assigned_staff_id": 2, "comment": "Dispatching crew"},
        headers=admin_hdr,
    ).status_code == 200
    assert client.post(
        f"/api/operations/complaints/{ref_main}/status",
        json={"to_status": "In Progress", "comment": "Crew on site"},
        headers=staff_dsny_hdr,
    ).status_code == 200

    # 8. Worker AFTER evidence security & validation
    # Citizen cannot upload worker AFTER evidence
    w_body, w_ct = make_multipart(
        {"notes": "Citizen pretending to be worker"},
        [("after.jpg", "image/jpeg", build_image_bytes())],
    )
    assert client.post(
        f"/api/operations/complaints/{ref_main}/evidence",
        content=w_body,
        headers={**jane_hdr, "Content-Type": w_ct},
    ).status_code == 403

    # Unassigned / wrong-dept worker receives 403
    assert client.post(
        f"/api/operations/complaints/{ref_main}/evidence",
        content=w_body,
        headers={**staff_dot_hdr, "Content-Type": w_ct},
    ).status_code == 403

    # Completion requires at least 2 AFTER photos (0 and 1 rejected with 400)
    empty_w_body, empty_w_ct = make_multipart({"notes": "Completed work without photo"}, [])
    assert client.post(
        f"/api/operations/complaints/{ref_main}/evidence",
        content=empty_w_body,
        headers={**staff_dsny_hdr, "Content-Type": empty_w_ct},
    ).status_code == 400

    one_w_body, one_w_ct = make_multipart(
        {"notes": "Completed work with only 1 photo"},
        [("after_only_1.jpg", "image/jpeg", build_image_bytes("JPEG", (150, 150), "green"))],
    )
    assert client.post(
        f"/api/operations/complaints/{ref_main}/evidence",
        content=one_w_body,
        headers={**staff_dsny_hdr, "Content-Type": one_w_ct},
    ).status_code == 400

    # Assigned DSNY worker uploads 2 AFTER photos with GPS
    after_body, after_ct = make_multipart(
        {
            "notes": "Cleared all sidewalk waste bags and sanitized curb.",
            "completion_details": "2 crew members, 1 truck",
            "latitude": "40.748490",
            "longitude": "-73.985610",
            "gps_accuracy": "10.0",
            "completion_address": "350 5th Ave, New York, NY 10118",
        },
        [
            ("after_1.jpg", "image/jpeg", build_image_bytes("JPEG", (150, 150), "green")),
            ("after_2.png", "image/png", build_image_bytes("PNG", (160, 160), "teal")),
        ],
    )
    up_after = client.post(
        f"/api/operations/complaints/{ref_main}/evidence",
        content=after_body,
        headers={**staff_dsny_hdr, "Content-Type": after_ct},
    )
    assert up_after.status_code == 200, up_after.text
    after_data = up_after.json()
    assert after_data["evidence_stage"] == "WORKER_AFTER"
    assert after_data["uploaded_photos_count"] == 2
    print("[PASS] Assigned worker uploaded 2 AFTER photos; unauthorized/citizen/empty-photo attempts blocked.")

    # 9. Verify Admin retrieves both separated collections & citizen GPS immutable
    admin_detail = client.get(f"/api/operations/complaints/{ref_main}", headers=admin_hdr)
    assert admin_detail.status_code == 200
    ad = admin_detail.json()
    assert ad["before_count"] == 3 and len(ad["before_evidence"]) == 3
    assert ad["after_count"] == 2 and len(ad["after_evidence"]) == 2
    assert all(e["evidence_stage"] == "CITIZEN_BEFORE" for e in ad["before_evidence"])
    assert all(e["evidence_stage"] == "WORKER_AFTER" for e in ad["after_evidence"])
    assert abs(ad["complaint"]["latitude"] - 40.748441) < 1e-6
    assert abs(ad["complaint"]["resolution_latitude"] - 40.748490) < 1e-6
    print("[PASS] Admin retrieved separated BEFORE (3) and AFTER (2) collections; citizen & worker GPS intact.")

    # 10. Privacy & Path Traversal Security
    # Public / other citizen cannot view private evidence
    pub_detail = client.get(f"/api/operations/complaints/{ref_main}")
    assert pub_detail.status_code == 200
    assert pub_detail.json()["evidence"] == [] and pub_detail.json()["before_evidence"] == []

    bob_ev_list = client.get(f"/api/operations/complaints/{ref_main}/evidence", headers=bob_hdr)
    assert bob_ev_list.status_code == 403

    first_before_id = before_ids[0]
    assert client.get(f"/api/operations/evidence/{first_before_id}/file", headers=bob_hdr).status_code == 403
    assert client.get(f"/api/operations/evidence/{first_before_id}/file").status_code == 401
    assert client.get(f"/api/operations/evidence/{first_before_id}/file", headers=jane_hdr).status_code == 200
    assert client.get(f"/api/operations/evidence/{first_before_id}/file", headers=admin_hdr).status_code == 200

    # Path traversal containment check
    conn = op_db.get_db_connection()
    with conn:
        conn.execute(
            """
            INSERT INTO complaint_evidence (
                complaint_id, uploader_id, uploader_role, file_path, stored_filename,
                original_filename, file_size, content_type, evidence_type, evidence_stage, created_at
            ) VALUES (
                (SELECT id FROM complaints WHERE reference_no = ?),
                1, 'admin', '../../etc/passwd', 'passwd', 'passwd', 100, 'image/jpeg',
                'COMPLETION', 'WORKER_AFTER', '2026-11-28 00:00:00'
            );
            """,
            (ref_main,),
        )
        bad_ev_id = conn.execute("SELECT last_insert_rowid();").fetchone()[0]
    conn.close()
    assert client.get(f"/api/operations/evidence/{bad_ev_id}/file", headers=admin_hdr).status_code == 403
    print("[PASS] Private evidence RBAC, unauthenticated denial, and path traversal containment verified.")

    # 11. Admin Approve & Close workflow works with BEFORE & AFTER evidence
    ver = client.post(
        f"/api/operations/complaints/{ref_main}/verify",
        json={"action": "APPROVE", "notes": "Before and after photos clearly show complete cleanup."},
        headers=admin_hdr,
    )
    assert ver.status_code == 200 and ver.json()["status"] == "Closed"
    print("[PASS] Admin Approve & Close workflow succeeded after Before/After comparison.")

    # Cleanup isolated test artifacts
    if test_db.exists():
        test_db.unlink()
    if test_ev.exists():
        shutil.rmtree(test_ev)

    print("============================================================")
    print("ALL BEFORE & AFTER EVIDENCE VERIFICATION TESTS PASSED (100%)")
    print("============================================================")


if __name__ == "__main__":
    run_tests()

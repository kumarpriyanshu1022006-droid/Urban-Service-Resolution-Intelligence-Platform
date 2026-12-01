"""
api/operational_router.py

FastAPI Router for Operational Complaint Lifecycle Management.
Handles:
- User authentication & role management (Citizen, Staff, Admin)
- Complaint creation with automatic LightGBM resolution-time prediction
- Role-based complaint queues (Citizen My Complaints, Staff Workspace, Admin Oversight)
- Validated state-machine transitions and immutable audit histories
- Progress notes, hold blockers, resolution evidence, and citizen feedback
- Operational analytics and SLA risk detection
"""

import os
import io
import csv
import re
import json
import base64
import email
import email.policy
import secrets
import hashlib
from datetime import datetime, timedelta
from pathlib import Path
from typing import Optional, List, Dict, Any, Union

from fastapi import APIRouter, HTTPException, Depends, Query, Request
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field
from PIL import Image

import api.operational_db as db
import api.email_service as email_svc
import api.storage_service as storage_svc
from api.location_service import (
    normalize_address,
    is_within_nyc,
    get_borough_centroid,
    geocode_autocomplete,
    reverse_geocode,
    validate_gps_payload,
    compute_location_comparison,
    get_geolocation_config
)
from api.duplicate_service import (
    find_duplicate_candidates,
    record_duplicate_candidates,
    review_duplicate_candidate
)
from api import rewards_service as rs
from api.auth import (
    generate_token,
    verify_token,
    get_current_user,
    get_optional_current_user,
    require_role,
    require_admin_permission,
    parse_admin_permissions,
    has_admin_permission,
    _resolve_user_from_payload
)

router = APIRouter()

# Pluggable ML predictor reference (injected from api.main)
_predictor_fn = None

def set_predictor(fn):
    global _predictor_fn
    _predictor_fn = fn


# --------------------------------------------------
# TRANSPARENT RULE-BASED MUNICIPAL TRIAGE RECOMMENDATION
# --------------------------------------------------

def compute_suggested_priority(problem: str, problem_detail: str, description: str, predicted_hours: float) -> tuple[str, str]:
    """
    Transparent Rule-Based Municipal Triage Priority Recommendation Engine.
    Explicitly decoupled from the LightGBM turnaround duration pipeline.
    Returns: (suggested_priority: str, triage_reason: str)
    """
    combined_text = f"{problem} {problem_detail} {description}".lower()

    # Rule 1: Imminent Public Safety or Severe Infrastructure Emergencies
    emergency_patterns = [
        "gas leak", "active gas", "cave-in", "cave in", "manhole open", "missing manhole cover",
        "structural collapse", "building collapse", "live wire", "downed power line",
        "water main break", "electrical sparking", "toxic spill", "immediate danger", "immediate hazard",
        "severe flooding", "submerged roadway"
    ]
    if any(p in combined_text for p in emergency_patterns) or (problem == "Street Condition" and "pothole emergency" in combined_text):
        return (
            "Emergency",
            "Rule-Based Triage: Imminent public safety hazard or catastrophic structural risk detected."
        )

    # Rule 2: High Operational Urgency (Blocked Emergency Access, Active Flooding, Fire Hydrants)
    high_patterns = [
        "blocked hydrant", "fire hydrant", "blocked crosswalk", "double parked",
        "no water", "low water pressure", "raw sewage", "sewage backup",
        "dumpster overflow", "overflowing commercial", "dead animal", "traffic light out",
        "flooding", "flood", "standing water", "catch basin", "storm drain", "blocked drain"
    ]
    if any(p in combined_text for p in high_patterns) or (problem in ("Illegal Parking", "Water Maintenance") and "hydrant" in combined_text):
        return (
            "High",
            "Rule-Based Triage: Critical municipal access obstruction or sanitation/health impediment identified."
        )

    # Rule 3: Routine / Low Urgency (Cosmetic, Non-Hazardous Noise)
    low_patterns = [
        "noise - residential", "loud music", "party", "barking dog",
        "commercial overnight parking", "litter basket full", "graffiti"
    ]
    if any(p in combined_text for p in low_patterns) and not any(p in combined_text for p in ["danger", "hazard", "blocked", "emergency"]):
        return (
            "Low",
            "Rule-Based Triage: Routine quality-of-life report with zero immediate safety risk."
        )

    # Default Rule: Standard Medium Priority
    return (
        "Medium",
        "Rule-Based Triage: Standard municipal service request adhering to standard operational velocity."
    )


# --------------------------------------------------
# PYDANTIC REQUEST / RESPONSE SCHEMAS
# --------------------------------------------------

class LoginRequest(BaseModel):
    email: str
    password: str
    remember_me: Optional[bool] = True

class RegisterRequest(BaseModel):
    email: str
    password: str
    full_name: str
    phone: Optional[str] = None

class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password: str = Field(..., min_length=6)

class UserStatusUpdateRequest(BaseModel):
    is_active: bool

class WorkerCreateRequest(BaseModel):
    full_name: str = Field(..., min_length=2, max_length=120)
    email: str
    phone: Optional[str] = None
    department_code: Optional[str] = None

class WorkerUpdateRequest(BaseModel):
    full_name: str = Field(..., min_length=2, max_length=120)
    email: str
    phone: Optional[str] = None

class AdminEmailUpdateRequest(BaseModel):
    current_password: str
    new_email: str

class AdminPasswordUpdateRequest(BaseModel):
    current_password: str
    new_password: str = Field(..., min_length=8)

class ComplaintCreateRequest(BaseModel):
    problem: str
    problem_detail: Optional[str] = "General"
    agency: Optional[str] = "DSNY"
    agency_name: Optional[str] = "Department of Sanitation"
    borough: str
    incident_zip: Optional[str] = ""
    incident_address: str
    location_type: Optional[str] = "Street/Sidewalk"
    description: str
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    location_source: Optional[str] = "UNVERIFIED"
    gps_accuracy: Optional[float] = None
    location_captured_at: Optional[str] = None
    formatted_address: Optional[str] = None
    evidence_url: Optional[str] = None
    # Model optional overrides if available
    community_board: Optional[str] = "01 MANHATTAN"
    council_district: Optional[int] = 1
    police_precinct: Optional[str] = "1"
    city: Optional[str] = "NEW YORK"

class AssignRequest(BaseModel):
    department: str
    staff_id: Optional[Union[int, str]] = None
    priority: Optional[str] = "Medium"
    priority_reason: Optional[str] = None
    notes: Optional[str] = None

class PriorityUpdateRequest(BaseModel):
    priority: str
    reason: str = Field(..., min_length=3, description="Mandatory justification reason for priority override or escalation")

class StatusUpdateRequest(BaseModel):
    to_status: str
    comment: Optional[str] = None
    hold_reason: Optional[str] = None
    hold_until: Optional[str] = None
    resolution_notes: Optional[str] = None
    resolution_evidence_url: Optional[str] = None
    is_public: Optional[bool] = True

class NoteCreateRequest(BaseModel):
    comment: str
    is_public: Optional[bool] = True

class FeedbackCreateRequest(BaseModel):
    rating: int = Field(..., ge=1, le=5)
    feedback_text: Optional[str] = None

class DepartmentCreateRequest(BaseModel):
    department_code: str = Field(..., min_length=2, max_length=20)
    department_name: str = Field(..., min_length=2, max_length=120)
    description: Optional[str] = ""
    contact_person: Optional[str] = None
    contact_email: Optional[str] = None
    contact_number: Optional[str] = None
    supported_categories: Optional[List[str]] = []
    status: Optional[str] = "Active"

class DepartmentUpdateRequest(BaseModel):
    department_name: str = Field(..., min_length=2, max_length=120)
    description: Optional[str] = ""
    contact_person: Optional[str] = None
    contact_email: Optional[str] = None
    contact_number: Optional[str] = None
    supported_categories: Optional[List[str]] = []

class DepartmentStatusRequest(BaseModel):
    status: str

class WorkerDepartmentAssignRequest(BaseModel):
    department_code: str = Field(..., min_length=2, max_length=20)

class CategoryMappingUpdateRequest(BaseModel):
    category_name: str = Field(..., min_length=2, max_length=120)
    department_code: Optional[str] = None

class DuplicateCheckRequest(BaseModel):
    problem: str
    problem_detail: Optional[str] = "General"
    incident_address: str
    borough: str
    incident_zip: Optional[str] = ""
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    location_source: Optional[str] = "MANUAL"

class DuplicateReviewRequest(BaseModel):
    action: str = Field(..., description="LINK or DISMISS")
    reason: str = Field(..., min_length=3, description="Mandatory audit justification")

class AdminVerificationRequest(BaseModel):
    action: str = Field(..., description="'APPROVE' or 'REJECT'")
    rejection_reason: Optional[str] = Field(None, description="Mandatory when action is REJECT")
    notes: Optional[str] = Field(None, description="Optional administrative verification notes")


# Evidence Storage Directory (Private, outside static/public web root)
EVIDENCE_STORAGE_DIR = Path("data/evidence").resolve()
os.makedirs(EVIDENCE_STORAGE_DIR, exist_ok=True)

MIN_EVIDENCE_FILES = 2
MAX_EVIDENCE_FILES = 5
MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024  # 5 MB per image limit
MAX_REQUEST_BODY_BYTES = 30 * 1024 * 1024  # 30 MB total request body limit
MAX_IMAGE_WIDTH = 8000
MAX_IMAGE_HEIGHT = 8000
MAX_IMAGE_PIXELS = 64_000_000  # 64 megapixels decompression-bomb limit
ALLOWED_IMAGE_FORMATS = {"JPEG": ".jpg", "PNG": ".png", "WEBP": ".webp"}


def parse_evidence_request_body(content_type: str, raw_body: bytes) -> tuple[Dict[str, Any], List[Dict[str, Any]]]:
    """
    Parses evidence upload payloads from either standard multipart/form-data
    (using standard library email parser, requiring zero external packages)
    or application/json (with base64 image data).
    Returns (form_fields_dict, list_of_file_dicts).
    """
    fields: Dict[str, Any] = {}
    files: List[Dict[str, Any]] = []

    ct_lower = (content_type or "").lower()

    if "multipart/form-data" in ct_lower:
        header_bytes = f"Content-Type: {content_type}\r\n\r\n".encode("utf-8")
        msg = email.message_from_bytes(header_bytes + raw_body, policy=email.policy.default)
        for part in msg.iter_parts():
            name = part.get_param('name', header='content-disposition')
            filename = part.get_filename()
            part_content_type = part.get_content_type()
            payload = part.get_payload(decode=True) or b""
            if filename:
                files.append({
                    "filename": filename,
                    "content_type": part_content_type,
                    "data": payload,
                    "size": len(payload)
                })
            elif name:
                fields[name] = payload.decode('utf-8', errors='replace')
    elif "application/x-www-form-urlencoded" in ct_lower:
        import urllib.parse
        parsed = urllib.parse.parse_qs(raw_body.decode('utf-8', errors='replace'))
        for k, v in parsed.items():
            fields[k] = v[0] if len(v) == 1 else v
    else:
        try:
            body_json = json.loads(raw_body.decode('utf-8')) if raw_body else {}
        except Exception:
            raise HTTPException(status_code=400, detail="Invalid JSON or multipart request body.")

        for k, v in body_json.items():
            if k != "photos":
                fields[k] = v

        raw_photos = body_json.get("photos", [])
        if isinstance(raw_photos, list):
            for idx, p in enumerate(raw_photos):
                if isinstance(p, dict):
                    b64_data = p.get("data_base64") or p.get("data") or ""
                    if "," in b64_data:
                        b64_data = b64_data.split(",", 1)[1]
                    try:
                        file_bytes = base64.b64decode(b64_data)
                    except Exception:
                        raise HTTPException(status_code=400, detail=f"Invalid base64 encoding for photo #{idx + 1}.")
                    files.append({
                        "filename": p.get("filename", f"photo_{idx + 1}.jpg"),
                        "content_type": p.get("content_type", "image/jpeg"),
                        "data": file_bytes,
                        "size": len(file_bytes)
                    })

    return fields, files


def validate_and_sanitize_image(file_info: Dict[str, Any]) -> tuple[bytes, str, str]:
    """
    Validates image size, dimensions, decompression-bomb limits, and binary headers using Pillow.
    Returns (data_bytes, canonical_extension, mime_type).
    """
    filename = file_info.get("filename", "unknown.jpg")
    data = file_info.get("data", b"")
    size = len(data)

    if size == 0:
        raise HTTPException(status_code=400, detail=f"Image '{filename}' is empty (0 bytes).")
    if size > MAX_FILE_SIZE_BYTES:
        raise HTTPException(
            status_code=400,
            detail=f"Image '{filename}' ({round(size / (1024 * 1024), 2)} MB) exceeds maximum allowed size of 5 MB."
        )

    # Set Pillow's internal decompression bomb ceiling
    Image.MAX_IMAGE_PIXELS = MAX_IMAGE_PIXELS

    try:
        with Image.open(io.BytesIO(data)) as img:
            format_name = (img.format or "").upper()
            if format_name == "JPG":
                format_name = "JPEG"
            if format_name not in ALLOWED_IMAGE_FORMATS:
                raise HTTPException(
                    status_code=400,
                    detail=f"Unsupported image format '{format_name}' for '{filename}'. Allowed formats: JPEG, PNG, WEBP."
                )

            # Explicit dimension and pixel area checks against decompression bombs
            width, height = img.size
            if width <= 0 or height <= 0:
                raise HTTPException(status_code=400, detail=f"Invalid image dimensions ({width}x{height}) for '{filename}'.")
            if width > MAX_IMAGE_WIDTH or height > MAX_IMAGE_HEIGHT:
                raise HTTPException(
                    status_code=400,
                    detail=f"Image '{filename}' dimensions ({width}x{height}) exceed maximum allowed limit of {MAX_IMAGE_WIDTH}x{MAX_IMAGE_HEIGHT}."
                )
            if (width * height) > MAX_IMAGE_PIXELS:
                raise HTTPException(
                    status_code=400,
                    detail=f"Image '{filename}' resolution ({width * height} pixels) exceeds maximum limit."
                )

            img.verify()
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid or corrupted image file '{filename}': {str(e)}"
        )

    ext = ALLOWED_IMAGE_FORMATS[format_name]
    mime_type = f"image/{format_name.lower()}"
    return data, ext, mime_type


async def read_validated_evidence_request(request: Request) -> tuple[Dict[str, Any], List[Dict[str, Any]]]:
    """Enforce request body size limits before and during streaming, then parse multipart/JSON."""
    cl_header = request.headers.get("content-length")
    if cl_header is not None:
        try:
            cl_val = int(cl_header.strip())
            if cl_val < 0:
                raise HTTPException(status_code=400, detail="Invalid Content-Length header: negative value.")
            if cl_val > MAX_REQUEST_BODY_BYTES:
                raise HTTPException(
                    status_code=413,
                    detail=f"Request body ({round(cl_val / (1024 * 1024), 2)} MB) exceeds maximum allowed size of 30 MB."
                )
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid Content-Length header: non-integer value.")

    chunks = []
    total_bytes = 0
    async for chunk in request.stream():
        total_bytes += len(chunk)
        if total_bytes > MAX_REQUEST_BODY_BYTES:
            raise HTTPException(
                status_code=413,
                detail="Request payload exceeds maximum allowed size of 30 MB."
            )
        chunks.append(chunk)
    raw_body = b"".join(chunks)

    content_type = request.headers.get("content-type", "")
    return parse_evidence_request_body(content_type, raw_body)


def save_validated_evidence_files(reference_no: str, validated_files: List[Dict[str, Any]]) -> tuple[List[Union[Path, str]], List[Dict[str, Any]]]:
    """Persist validated image bytes to Supabase private object storage (or local disk fallback)."""
    if storage_svc.is_object_storage_enabled():
        uploaded_keys: List[str] = []
        saved_file_records: List[Dict[str, Any]] = []
        try:
            for vf in validated_files:
                rand_token = secrets.token_hex(16)
                disk_filename = f"{rand_token}{vf['ext']}"
                object_key = storage_svc.build_evidence_object_key(reference_no, disk_filename)
                storage_svc.upload_evidence_object(object_key, vf["data"], vf["mime_type"])
                uploaded_keys.append(object_key)
                saved_file_records.append({
                    "disk_path": object_key,
                    "stored_filename": disk_filename,
                    "original_filename": vf["original_filename"],
                    "file_size": vf["size"],
                    "content_type": vf["mime_type"],
                })
        except Exception as e:
            for obj_key in uploaded_keys:
                try:
                    storage_svc.delete_evidence_object(obj_key)
                except Exception:
                    pass
            raise HTTPException(status_code=500, detail=f"Failed to save evidence file to storage: {str(e)}")
        return uploaded_keys, saved_file_records

    complaint_dir = EVIDENCE_STORAGE_DIR / "complaints" / reference_no
    complaint_dir.mkdir(parents=True, exist_ok=True)

    saved_disk_paths: List[Path] = []
    saved_file_records: List[Dict[str, Any]] = []
    try:
        for vf in validated_files:
            rand_token = secrets.token_hex(16)
            disk_filename = f"{rand_token}{vf['ext']}"
            disk_path = complaint_dir / disk_filename
            disk_path.write_bytes(vf["data"])
            saved_disk_paths.append(disk_path)
            saved_file_records.append({
                "disk_path": str(disk_path),
                "stored_filename": disk_filename,
                "original_filename": vf["original_filename"],
                "file_size": vf["size"],
                "content_type": vf["mime_type"],
            })
    except Exception as e:
        for dp in saved_disk_paths:
            try:
                if os.path.exists(dp):
                    os.remove(dp)
            except Exception:
                pass
        raise HTTPException(status_code=500, detail=f"Failed to save evidence file to storage: {str(e)}")
    return saved_disk_paths, saved_file_records


def _cleanup_saved_paths(saved_disk_paths: List[Union[Path, str]]) -> None:
    for dp in saved_disk_paths:
        try:
            if isinstance(dp, str) and dp.startswith("complaints/") and storage_svc.is_object_storage_enabled():
                storage_svc.delete_evidence_object(dp)
            elif os.path.exists(dp):
                os.remove(dp)
        except Exception:
            pass


def _format_evidence_row(row: Any, reference_no: str) -> Dict[str, Any]:
    """Normalize evidence metadata with stage, role, capture provenance, and authenticated stream URL."""
    ev = dict(row)
    stage = ev.get("evidence_stage")
    if stage not in ("CITIZEN_BEFORE", "WORKER_AFTER"):
        if ev.get("evidence_type") == "INITIAL" or ev.get("uploader_role") == "citizen":
            stage = "CITIZEN_BEFORE"
        else:
            stage = "WORKER_AFTER"
    ev["evidence_stage"] = stage
    ev["complaint_reference"] = reference_no
    ev["uploader_user_id"] = ev.get("uploader_id")
    ev["uploader_role"] = ev.get("uploader_role") or ("citizen" if stage == "CITIZEN_BEFORE" else "staff")
    ev["stored_filename"] = ev.get("stored_filename") or ""
    ev["uploaded_at"] = ev.get("created_at")
    ev["capture_source"] = ev.get("capture_source") or "GALLERY_UPLOAD"
    ev["is_watermarked"] = bool(ev.get("is_watermarked"))
    ev["server_received_at"] = ev.get("server_received_at") or ev.get("created_at")
    ev["gps_metadata_status"] = ev.get("gps_metadata_status") or (
        "ATTACHED" if (ev.get("latitude") is not None and ev.get("longitude") is not None) else "GALLERY_NO_GPS"
    )
    ev["url"] = f"/api/operations/evidence/{ev['id']}/file"
    ev.pop("file_path", None)
    return ev


def parse_and_validate_photo_metadata(
    fields: Dict[str, Any],
    count: int,
    fallback_lat: Optional[float] = None,
    fallback_lon: Optional[float] = None,
    fallback_acc: Optional[float] = None,
    fallback_ts: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """
    Parse optional per-photo capture metadata JSON and validate coordinates/timestamps.
    Gallery uploads never receive fabricated GPS metadata.
    """
    raw_meta = fields.get("photo_metadata")
    meta_list: List[Dict[str, Any]] = []
    if raw_meta:
        try:
            parsed = json.loads(raw_meta) if isinstance(raw_meta, str) else raw_meta
            if isinstance(parsed, list):
                meta_list = [m for m in parsed if isinstance(m, dict)]
        except Exception:
            raise HTTPException(status_code=400, detail="Invalid photo_metadata JSON format.")

    results: List[Dict[str, Any]] = []
    for idx in range(count):
        m = meta_list[idx] if idx < len(meta_list) else {}
        src = m.get("capture_source") or fields.get("capture_source") or "GALLERY_UPLOAD"
        if src not in ("DEVICE_CAMERA", "GALLERY_UPLOAD"):
            raise HTTPException(status_code=400, detail=f"Invalid capture_source '{src}'.")

        if src == "GALLERY_UPLOAD":
            results.append({
                "capture_source": "GALLERY_UPLOAD",
                "is_watermarked": 0,
                "latitude": None,
                "longitude": None,
                "gps_accuracy": None,
                "device_capture_timestamp": None,
                "gps_metadata_status": "GALLERY_NO_GPS",
                "location_source": "GALLERY_UPLOAD",
            })
            continue

        # DEVICE_CAMERA
        raw_lat = m.get("latitude") if m.get("latitude") is not None else fallback_lat
        raw_lon = m.get("longitude") if m.get("longitude") is not None else fallback_lon
        raw_acc = m.get("gps_accuracy") if m.get("gps_accuracy") is not None else fallback_acc
        raw_ts = m.get("device_capture_timestamp") or m.get("captured_at") or fallback_ts

        try:
            lat, lon, acc, cap_ts = validate_gps_payload(raw_lat, raw_lon, raw_acc, raw_ts)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=f"Photo #{idx + 1} metadata error: {str(exc)}")

        # Also validate device_capture_timestamp format if provided without GPS
        if cap_ts is None and raw_ts:
            try:
                parsed_dt = datetime.fromisoformat(str(raw_ts).replace("Z", "+00:00"))
                cap_ts = parsed_dt.isoformat()
            except Exception:
                raise HTTPException(status_code=400, detail=f"Photo #{idx + 1} has invalid device_capture_timestamp.")

        has_gps = lat is not None and lon is not None
        results.append({
            "capture_source": "DEVICE_CAMERA",
            "is_watermarked": 1 if m.get("is_watermarked", True) else 0,
            "latitude": lat,
            "longitude": lon,
            "gps_accuracy": acc,
            "device_capture_timestamp": cap_ts,
            "gps_metadata_status": "ATTACHED" if has_gps else "METADATA_UNAVAILABLE",
            "location_source": "DEVICE_CAMERA_GPS" if has_gps else "DEVICE_CAMERA",
        })
    return results


# --------------------------------------------------
# 1. AUTHENTICATION ENDPOINTS
# --------------------------------------------------

def _record_login_event(
    conn,
    cursor,
    email_addr: str,
    account_type: str,
    account_id: Optional[int],
    role: Optional[str],
    success: bool,
    failure_reason: Optional[str],
    http_request: Optional[Request],
):
    now_str = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")
    ip_addr = http_request.client.host if http_request and http_request.client else None
    ua = (http_request.headers.get("user-agent") or "")[:240] if http_request else None
    with conn:
        cursor.execute(
            """
            INSERT INTO login_events (email, account_type, account_id, role, success, failure_reason, ip_address, user_agent, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);
            """,
            (email_addr, account_type, account_id, role, 1 if success else 0, failure_reason, ip_addr, ua, now_str),
        )


@router.post("/auth/login")
def login(request: LoginRequest, http_request: Request):
    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        email_clean = request.email.strip()
        cursor.execute(
            "SELECT id, email, password_hash, full_name, role, department, phone, is_active, must_change_password, token_version, admin_permissions, is_owner FROM users WHERE LOWER(email) = LOWER(?);",
            (email_clean,)
        )
        user_row = cursor.fetchone()
        ttl = 86400 * 7 if request.remember_me is not False else 43200
        now_dt = datetime.utcnow()
        now_str = now_dt.strftime("%Y-%m-%d %H:%M:%S")

        if user_row:
            if not db.verify_password(request.password, user_row["password_hash"]):
                _record_login_event(conn, cursor, email_clean, "user", user_row["id"], user_row["role"], False, "invalid_password", http_request)
                raise HTTPException(status_code=401, detail="Invalid email or password.")
            if user_row["is_active"] == 0:
                _record_login_event(conn, cursor, email_clean, "user", user_row["id"], user_row["role"], False, "account_deactivated", http_request)
                raise HTTPException(status_code=403, detail="This account has been deactivated. Please contact municipal administration.")

            with conn:
                cursor.execute("UPDATE users SET last_login_at = ? WHERE id = ?;", (now_str, user_row["id"]))
            _record_login_event(conn, cursor, user_row["email"], "user", user_row["id"], user_row["role"], True, None, http_request)

            token = generate_token(
                user_row["id"],
                user_row["email"],
                user_row["role"],
                token_version=user_row["token_version"] or 1,
                ttl_seconds=ttl,
                extra_claims={"acct_type": "user"}
            )
            return {
                "token": token,
                "user": {
                    "id": user_row["id"],
                    "email": user_row["email"],
                    "full_name": user_row["full_name"],
                    "role": user_row["role"],
                    "acct_type": "user",
                    "department": user_row["department"],
                    "phone": user_row["phone"],
                    "must_change_password": bool(user_row["must_change_password"]),
                    "admin_permissions": user_row["admin_permissions"],
                    "permissions": (
                        ["*"]
                        if user_row["role"] == "super_admin"
                        else parse_admin_permissions(user_row["admin_permissions"])
                    ),
                    "is_owner": bool(user_row["is_owner"]),
                }
            }

        # Fallback: check separate department login accounts
        cursor.execute(
            """
            SELECT da.id, da.department_id, da.email AS login_email, da.password_hash,
                   da.is_active, da.must_change_password, da.temp_password_expires_at,
                   da.token_version, d.department_code AS dept_code, d.department_name AS dept_name, d.status AS dept_status
            FROM department_accounts da
            JOIN departments d ON d.id = da.department_id
            WHERE LOWER(da.email) = LOWER(?);
            """,
            (email_clean,)
        )
        dept_row = cursor.fetchone()
        if not dept_row or not db.verify_password(request.password, dept_row["password_hash"]):
            _record_login_event(
                conn, cursor, email_clean,
                "department" if dept_row else "unknown",
                dept_row["id"] if dept_row else None,
                "department" if dept_row else None,
                False, "invalid_credentials", http_request
            )
            raise HTTPException(status_code=401, detail="Invalid email or password.")
        if dept_row["is_active"] == 0 or dept_row["dept_status"] != "Active":
            _record_login_event(conn, cursor, dept_row["login_email"], "department", dept_row["id"], "department", False, "account_or_dept_inactive", http_request)
            raise HTTPException(status_code=403, detail="This department account or department has been deactivated. Please contact municipal administration.")

        if dept_row["must_change_password"] and dept_row["temp_password_expires_at"]:
            try:
                exp_dt = datetime.strptime(dept_row["temp_password_expires_at"], "%Y-%m-%d %H:%M:%S")
                if now_dt > exp_dt:
                    _record_login_event(conn, cursor, dept_row["login_email"], "department", dept_row["id"], "department", False, "temp_password_expired", http_request)
                    raise HTTPException(
                        status_code=401,
                        detail="Temporary password has expired. Please request a reset from Admin or use Forgot Password."
                    )
            except ValueError:
                pass

        with conn:
            cursor.execute("UPDATE department_accounts SET last_login_at = ?, updated_at = ? WHERE id = ?;", (now_str, now_str, dept_row["id"]))
        _record_login_event(conn, cursor, dept_row["login_email"], "department", dept_row["id"], "department", True, None, http_request)

        token = generate_token(
            dept_row["id"],
            dept_row["login_email"],
            "department",
            token_version=dept_row["token_version"] or 1,
            ttl_seconds=ttl,
            extra_claims={"acct_type": "department", "department": dept_row["dept_code"]}
        )
        return {
            "token": token,
            "user": {
                "id": dept_row["id"],
                "email": dept_row["login_email"],
                "full_name": f"{dept_row['dept_name']} ({dept_row['dept_code']})",
                "role": "department",
                "acct_type": "department",
                "department": dept_row["dept_code"],
                "department_id": dept_row["department_id"],
                "department_name": dept_row["dept_name"],
                "phone": None,
                "must_change_password": bool(dept_row["must_change_password"]),
            }
        }
    finally:
        conn.close()


@router.post("/auth/change-password")
def change_own_password(
    request: ChangePasswordRequest,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """Authenticated user or department account changes their own password and rotates session token."""
    if len(request.new_password) < 8:
        raise HTTPException(status_code=400, detail="New password must be at least 8 characters.")
    conn = db.get_db_connection()
    now_str = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")
    try:
        cursor = conn.cursor()
        if current_user.get("acct_type") == "department" or current_user.get("role") == "department":
            row = cursor.execute(
                """
                SELECT da.id, da.email AS login_email, da.password_hash, da.token_version, d.department_code AS dept_code
                FROM department_accounts da
                JOIN departments d ON d.id = da.department_id
                WHERE da.id = ?;
                """,
                (current_user["id"],)
            ).fetchone()
            if not row or not db.verify_password(request.current_password, row["password_hash"]):
                raise HTTPException(status_code=400, detail="Current password is incorrect.")

            new_hash = db.hash_password(request.new_password)
            new_tv = (row["token_version"] or 1) + 1
            with conn:
                cursor.execute(
                    """
                    UPDATE department_accounts
                    SET password_hash = ?, must_change_password = 0, temp_password_expires_at = NULL,
                        token_version = ?, updated_at = ?
                    WHERE id = ?;
                    """,
                    (new_hash, new_tv, now_str, row["id"])
                )
            new_token = generate_token(
                row["id"], row["login_email"], "department",
                token_version=new_tv,
                extra_claims={"acct_type": "department", "department": row["dept_code"]}
            )
            email_svc.send_password_changed_confirmation(row["login_email"])
            return {"success": True, "token": new_token, "message": "Password updated successfully."}

        row = cursor.execute(
            "SELECT id, email, role, password_hash, token_version FROM users WHERE id = ?;",
            (current_user["id"],)
        ).fetchone()
        if not row or not db.verify_password(request.current_password, row["password_hash"]):
            raise HTTPException(status_code=400, detail="Current password is incorrect.")

        new_hash = db.hash_password(request.new_password)
        new_tv = (row["token_version"] or 1) + 1
        with conn:
            cursor.execute(
                "UPDATE users SET password_hash = ?, must_change_password = 0, token_version = ? WHERE id = ?;",
                (new_hash, new_tv, row["id"])
            )
        new_token = generate_token(
            row["id"], row["email"], row["role"],
            token_version=new_tv,
            extra_claims={"acct_type": "user"}
        )
        if row["role"] in ("admin", "super_admin"):
            email_svc.send_password_changed_confirmation(row["email"])
        return {"success": True, "token": new_token, "message": "Password updated successfully."}
    finally:
        conn.close()


@router.post("/auth/logout-all")
def logout_all_sessions(current_user: Dict[str, Any] = Depends(get_current_user)):
    """Revoke all active session tokens for the current user by rotating token_version."""
    conn = db.get_db_connection()
    try:
        with conn:
            if current_user.get("acct_type") == "department" or current_user.get("role") == "department":
                conn.execute(
                    "UPDATE department_accounts SET token_version = COALESCE(token_version, 1) + 1 WHERE id = ?;",
                    (current_user["id"],)
                )
            else:
                conn.execute(
                    "UPDATE users SET token_version = COALESCE(token_version, 1) + 1 WHERE id = ?;",
                    (current_user["id"],)
                )
        return {"success": True, "message": "All active sessions have been signed out."}
    finally:
        conn.close()


@router.post("/auth/register")
def register(request: RegisterRequest):
    email = request.email.strip().lower()
    if "@" not in email:
        raise HTTPException(status_code=400, detail="Invalid email address.")
    if len(request.password) < 6:
        raise HTTPException(status_code=400, detail="Password must be at least 6 characters.")

    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT id FROM users WHERE email = ?;", (email,))
        if cursor.fetchone():
            raise HTTPException(status_code=400, detail="An account with this email already exists.")

        now_str = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")
        hashed_pw = db.hash_password(request.password)
        user_id = db.insert_returning_id(cursor, """
        INSERT INTO users (email, password_hash, full_name, role, phone, city, ward, leaderboard_consent, created_at)
        VALUES (?, ?, ?, 'citizen', ?, NULL, NULL, 0, ?);
        """, (email, hashed_pw, request.full_name.strip(), request.phone, now_str))
        conn.commit()

        token = generate_token(user_id, email, "citizen")
        return {
            "token": token,
            "user": {
                "id": user_id,
                "email": email,
                "full_name": request.full_name.strip(),
                "role": "citizen",
                "department": None,
                "phone": request.phone
            }
        }
    finally:
        conn.close()


@router.get("/auth/me")
def get_current_profile(current_user: Dict[str, Any] = Depends(get_current_user)):
    return {"user": current_user}


# ==============================================================================
# OTP FORGOT PASSWORD (ADMIN & DEPARTMENT ACCOUNTS)
# ==============================================================================

class ForgotPasswordRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=255)


class VerifyOtpRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=255)
    otp: str = Field(..., min_length=4, max_length=12)


class ResetPasswordOtpRequest(BaseModel):
    reset_token: str = Field(..., min_length=10)
    new_password: str = Field(..., min_length=8, max_length=128)


def _hash_otp(otp: str) -> str:
    return hashlib.sha256(otp.strip().encode("utf-8")).hexdigest()


def _find_resettable_account(cursor, email_clean: str):
    """Find an active user (Admin, Citizen, Staff) or active Department account eligible for OTP reset."""
    user_row = cursor.execute(
        "SELECT id, email, role, is_active, token_version FROM users WHERE LOWER(email) = LOWER(?);",
        (email_clean,)
    ).fetchone()
    if user_row and user_row["is_active"] == 1:
        return ("user", dict(user_row))

    dept_row = cursor.execute(
        """
        SELECT da.id, da.email AS email, da.is_active, da.token_version, d.status AS dept_status
        FROM department_accounts da
        JOIN departments d ON d.id = da.department_id
        WHERE LOWER(da.email) = LOWER(?);
        """,
        (email_clean,)
    ).fetchone()
    if dept_row and dept_row["is_active"] == 1 and dept_row["dept_status"] == "Active":
        return ("department", dict(dept_row))

    return None


@router.post("/auth/forgot-password/request")
def request_forgot_password_otp(request: ForgotPasswordRequest):
    """Send a 5-minute 6-digit OTP to an eligible Admin or Department account email."""
    email_clean = request.email.strip().lower()
    if "@" not in email_clean:
        raise HTTPException(status_code=400, detail="Please enter a valid email address.")

    conn = db.get_db_connection()
    now_dt = datetime.utcnow()
    now_str = now_dt.strftime("%Y-%m-%d %H:%M:%S")
    try:
        cursor = conn.cursor()

        # Cooldown (60s) & hourly rate limit (max 5/hr per email)
        latest = cursor.execute(
            "SELECT created_at FROM otp_resets WHERE LOWER(email) = LOWER(?) ORDER BY id DESC LIMIT 1;",
            (email_clean,)
        ).fetchone()
        if latest and latest["created_at"]:
            try:
                last_dt = datetime.strptime(latest["created_at"], "%Y-%m-%d %H:%M:%S")
                if (now_dt - last_dt).total_seconds() < 60:
                    raise HTTPException(status_code=429, detail="Please wait 60 seconds before requesting another OTP.")
            except ValueError:
                pass

        hour_ago_str = (now_dt - timedelta(hours=1)).strftime("%Y-%m-%d %H:%M:%S")
        recent_count = cursor.execute(
            "SELECT count(*) FROM otp_resets WHERE LOWER(email) = LOWER(?) AND created_at >= ?;",
            (email_clean, hour_ago_str)
        ).fetchone()[0]
        if recent_count >= 5:
            raise HTTPException(status_code=429, detail="Too many OTP requests. Please try again in an hour.")

        found = _find_resettable_account(cursor, email_clean)
        if not found:
            if not email_svc.is_smtp_configured():
                raise HTTPException(
                    status_code=503,
                    detail="Email delivery (SMTP) is not configured on the server. Contact your administrator."
                )
            return {
                "success": True,
                "message": "If an eligible Admin or Department account exists for this email, a 6-digit OTP has been sent."
            }

        acct_type, acct = found
        otp_code = f"{secrets.randbelow(1000000):06d}"
        otp_hash = _hash_otp(otp_code)
        expires_str = (now_dt + timedelta(minutes=5)).strftime("%Y-%m-%d %H:%M:%S")

        with conn:
            cursor.execute(
                "UPDATE otp_resets SET used_at = ? WHERE LOWER(email) = LOWER(?) AND used_at IS NULL;",
                (now_str, email_clean)
            )
            cursor.execute(
                """
                INSERT INTO otp_resets (email, account_type, account_id, otp_hash, expires_at, attempts, max_attempts, created_at)
                VALUES (?, ?, ?, ?, ?, 0, 5, ?);
                """,
                (acct["email"], acct_type, acct["id"], otp_hash, expires_str, now_str)
            )

        delivery = email_svc.send_otp_email(acct["email"], otp_code, expires_minutes=5)
        if not delivery.get("sent"):
            raise HTTPException(
                status_code=503,
                detail=delivery.get("message") or "Unable to send OTP email because SMTP delivery failed."
            )

        return {
            "success": True,
            "message": "If an eligible Admin or Department account exists for this email, a 6-digit OTP has been sent."
        }
    finally:
        conn.close()


@router.post("/auth/forgot-password/verify")
def verify_forgot_password_otp(request: VerifyOtpRequest):
    """Verify a 6-digit OTP (max 5 attempts) and issue a short-lived single-purpose reset token."""
    email_clean = request.email.strip().lower()
    otp_clean = request.otp.strip()
    if not otp_clean.isdigit() or len(otp_clean) != 6:
        raise HTTPException(status_code=400, detail="Please enter the 6-digit numeric OTP.")

    conn = db.get_db_connection()
    now_dt = datetime.utcnow()
    now_str = now_dt.strftime("%Y-%m-%d %H:%M:%S")
    try:
        cursor = conn.cursor()
        row = cursor.execute(
            """
            SELECT id, email, account_type, account_id, otp_hash, expires_at, attempts, max_attempts
            FROM otp_resets
            WHERE LOWER(email) = LOWER(?) AND used_at IS NULL
            ORDER BY id DESC LIMIT 1;
            """,
            (email_clean,)
        ).fetchone()
        if not row:
            raise HTTPException(status_code=400, detail="Invalid or expired OTP.")

        try:
            exp_dt = datetime.strptime(row["expires_at"], "%Y-%m-%d %H:%M:%S")
        except ValueError:
            exp_dt = now_dt - timedelta(seconds=1)

        if now_dt > exp_dt:
            with conn:
                cursor.execute("UPDATE otp_resets SET used_at = ? WHERE id = ?;", (now_str, row["id"]))
            raise HTTPException(status_code=400, detail="OTP has expired. Please request a new one.")

        if (row["attempts"] or 0) >= (row["max_attempts"] or 5):
            raise HTTPException(status_code=429, detail="Maximum OTP verification attempts exceeded. Please request a new OTP.")

        if not secrets.compare_digest(_hash_otp(otp_clean), row["otp_hash"]):
            new_attempts = (row["attempts"] or 0) + 1
            with conn:
                cursor.execute("UPDATE otp_resets SET attempts = ? WHERE id = ?;", (new_attempts, row["id"]))
            remaining = max(0, (row["max_attempts"] or 5) - new_attempts)
            raise HTTPException(
                status_code=400,
                detail=f"Invalid OTP code. {remaining} attempt(s) remaining."
            )

        with conn:
            cursor.execute("UPDATE otp_resets SET used_at = ? WHERE id = ?;", (now_str, row["id"]))

        role_for_token = "department" if row["account_type"] == "department" else "admin"
        reset_token = generate_token(
            row["account_id"],
            row["email"],
            role_for_token,
            token_version=1,
            ttl_seconds=600,
            extra_claims={
                "purpose": "otp_reset",
                "acct_type": row["account_type"],
                "reset_id": row["id"],
            }
        )
        return {
            "success": True,
            "reset_token": reset_token,
            "expires_in_seconds": 600,
            "message": "OTP verified. You may now set a new password."
        }
    finally:
        conn.close()


@router.post("/auth/forgot-password/reset")
def reset_password_with_otp(request: ResetPasswordOtpRequest):
    """Complete password reset using a verified OTP reset token."""
    if len(request.new_password) < 8:
        raise HTTPException(status_code=400, detail="New password must be at least 8 characters.")

    payload = verify_token(request.reset_token)
    if not payload or payload.get("purpose") != "otp_reset":
        raise HTTPException(status_code=401, detail="Invalid or expired password reset session.")

    acct_type = payload.get("acct_type")
    acct_id = payload.get("sub")
    acct_email = payload.get("email")
    new_hash = db.hash_password(request.new_password)
    now_str = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")

    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        with conn:
            if acct_type == "department":
                cursor.execute(
                    """
                    UPDATE department_accounts
                    SET password_hash = ?, must_change_password = 0, temp_password_expires_at = NULL,
                        token_version = COALESCE(token_version, 1) + 1, updated_at = ?
                    WHERE id = ?;
                    """,
                    (new_hash, now_str, acct_id)
                )
            else:
                cursor.execute(
                    """
                    UPDATE users
                    SET password_hash = ?, must_change_password = 0, token_version = COALESCE(token_version, 1) + 1
                    WHERE id = ?;
                    """,
                    (new_hash, acct_id)
                )
            if cursor.rowcount == 0:
                raise HTTPException(status_code=404, detail="Target account not found.")

        email_svc.send_password_changed_confirmation(acct_email)
        return {"success": True, "message": "Password reset successfully. You can now sign in with your new password."}
    finally:
        conn.close()


# ==============================================================================
# ADMIN DEPARTMENT ACCOUNT & CREDENTIAL MANAGEMENT
# ==============================================================================

class DepartmentAccountCreateRequest(BaseModel):
    department_id: int
    login_email: str = Field(..., min_length=3, max_length=255)


class DepartmentAccountEmailRequest(BaseModel):
    login_email: str = Field(..., min_length=3, max_length=255)


class DepartmentAccountStatusRequest(BaseModel):
    is_active: bool


def _generate_temp_password() -> str:
    return secrets.token_urlsafe(9)


def _check_email_available(cursor, email_clean: str, exclude_dept_account_id: Optional[int] = None):
    if "@" not in email_clean or "." not in email_clean.split("@")[-1]:
        raise HTTPException(status_code=400, detail="Please enter a valid email address.")
    u_conflict = cursor.execute("SELECT id FROM users WHERE LOWER(email) = LOWER(?);", (email_clean,)).fetchone()
    if u_conflict:
        raise HTTPException(status_code=409, detail="This email address is already used by a user account.")
    if exclude_dept_account_id is not None:
        da_conflict = cursor.execute(
            "SELECT id FROM department_accounts WHERE LOWER(email) = LOWER(?) AND id != ?;",
            (email_clean, exclude_dept_account_id)
        ).fetchone()
    else:
        da_conflict = cursor.execute(
            "SELECT id FROM department_accounts WHERE LOWER(email) = LOWER(?);",
            (email_clean,)
        ).fetchone()
    if da_conflict:
        raise HTTPException(status_code=409, detail="This email address is already assigned to another department account.")


@router.get("/admin/department-accounts")
def list_department_accounts(current_user: Dict[str, Any] = Depends(require_admin_permission("department_accounts", "view"))):
    """Admin-only: List all departments alongside their login account & email delivery status."""
    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        rows = cursor.execute(
            """
            SELECT d.id AS department_id, d.department_name AS department_name, d.department_code AS department_code, d.status AS department_status,
                   da.id AS account_id, da.email AS login_email, da.is_active, da.must_change_password,
                   da.temp_password_expires_at, da.last_login_at,
                   da.delivery_status AS last_email_status, da.last_delivery_error AS last_email_error,
                   da.updated_at AS last_email_sent_at, da.created_at, da.updated_at
            FROM departments d
            LEFT JOIN department_accounts da ON da.department_id = d.id
            ORDER BY CASE WHEN d.status = 'Active' THEN 0 ELSE 1 END, d.department_name ASC;
            """
        ).fetchall()
        accounts = []
        for r in rows:
            item = dict(r)
            item["has_account"] = item["account_id"] is not None
            item["is_active"] = bool(item["is_active"]) if item["account_id"] is not None else False
            item["must_change_password"] = bool(item["must_change_password"]) if item["account_id"] is not None else False
            accounts.append(item)
        return {
            "accounts": accounts,
            "smtp_configured": email_svc.is_smtp_configured()
        }
    finally:
        conn.close()


@router.post("/admin/department-accounts")
def create_department_account(
    request: DepartmentAccountCreateRequest,
    current_user: Dict[str, Any] = Depends(require_admin_permission("department_accounts", "create"))
):
    """Admin-only: Create a dedicated login account for a department and attempt email delivery."""
    email_clean = request.login_email.strip().lower()
    conn = db.get_db_connection()
    now_dt = datetime.utcnow()
    now_str = now_dt.strftime("%Y-%m-%d %H:%M:%S")
    expires_str = (now_dt + timedelta(hours=48)).strftime("%Y-%m-%d %H:%M:%S")
    try:
        cursor = conn.cursor()
        dept = cursor.execute(
            "SELECT id, department_name AS name, department_code AS code, status FROM departments WHERE id = ?;",
            (request.department_id,)
        ).fetchone()
        if not dept:
            raise HTTPException(status_code=404, detail="Department not found.")
        existing = cursor.execute(
            "SELECT id FROM department_accounts WHERE department_id = ?;",
            (request.department_id,)
        ).fetchone()
        if existing:
            raise HTTPException(status_code=409, detail="This department already has a login account. Use Reset Password or Edit Email.")

        _check_email_available(cursor, email_clean)

        temp_pw = _generate_temp_password()
        pw_hash = db.hash_password(temp_pw)

        with conn:
            account_id = db.insert_returning_id(
                cursor,
                """
                INSERT INTO department_accounts (
                    department_id, department_code, email, password_hash, is_active, must_change_password,
                    temp_password_expires_at, token_version, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, 1, 1, ?, 1, ?, ?);
                """,
                (dept["id"], dept["code"], email_clean, pw_hash, expires_str, now_str, now_str)
            )

        delivery = email_svc.send_department_credentials_email(
            to_email=email_clean,
            department_name=dept["name"],
            department_code=dept["code"],
            temp_password=temp_pw
        )
        with conn:
            cursor.execute(
                """
                UPDATE department_accounts
                SET delivery_status = ?, last_delivery_error = ?, updated_at = ?
                WHERE id = ?;
                """,
                (delivery.get("status") or "FAILED", delivery.get("error"), now_str, account_id)
            )
            _log_admin_audit(
                cursor, current_user, "create_department_account",
                target_email=email_clean,
                details=f"dept={dept['code']}, email_status={delivery.get('status')}"
            )

        return {
            "success": True,
            "account_id": account_id,
            "department_id": dept["id"],
            "department_code": dept["code"],
            "department_name": dept["name"],
            "login_email": email_clean,
            "one_time_password": temp_pw,
            "temp_password_expires_at": expires_str,
            "email_delivery": delivery,
        }
    finally:
        conn.close()


@router.put("/admin/department-accounts/{dept_id}/email")
def update_department_account_email(
    dept_id: int,
    request: DepartmentAccountEmailRequest,
    current_user: Dict[str, Any] = Depends(require_admin_permission("department_accounts", "edit"))
):
    """Admin-only: Update a department account's login email."""
    email_clean = request.login_email.strip().lower()
    conn = db.get_db_connection()
    now_str = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")
    try:
        cursor = conn.cursor()
        acct = cursor.execute(
            "SELECT id, email AS login_email FROM department_accounts WHERE department_id = ?;",
            (dept_id,)
        ).fetchone()
        if not acct:
            raise HTTPException(status_code=404, detail="Department login account not found.")
        _check_email_available(cursor, email_clean, exclude_dept_account_id=acct["id"])

        with conn:
            cursor.execute(
                "UPDATE department_accounts SET email = ?, token_version = COALESCE(token_version, 1) + 1, updated_at = ? WHERE id = ?;",
                (email_clean, now_str, acct["id"])
            )
            _log_admin_audit(
                cursor, current_user, "update_department_email",
                target_email=email_clean,
                details=f"dept_id={dept_id}, old_email={acct['login_email']}"
            )
        return {"success": True, "login_email": email_clean, "message": "Department login email updated."}
    finally:
        conn.close()


def _issue_department_temp_password(cursor, conn, current_user, dept_id: int, audit_action: str):
    now_dt = datetime.utcnow()
    now_str = now_dt.strftime("%Y-%m-%d %H:%M:%S")
    expires_str = (now_dt + timedelta(hours=48)).strftime("%Y-%m-%d %H:%M:%S")
    row = cursor.execute(
        """
        SELECT da.id, da.email AS login_email, d.department_name AS dept_name, d.department_code AS dept_code
        FROM department_accounts da
        JOIN departments d ON d.id = da.department_id
        WHERE da.department_id = ?;
        """,
        (dept_id,)
    ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Department login account not found.")

    temp_pw = _generate_temp_password()
    pw_hash = db.hash_password(temp_pw)
    with conn:
        cursor.execute(
            """
            UPDATE department_accounts
            SET password_hash = ?, must_change_password = 1, temp_password_expires_at = ?,
                token_version = COALESCE(token_version, 1) + 1, updated_at = ?
            WHERE id = ?;
            """,
            (pw_hash, expires_str, now_str, row["id"])
        )

    delivery = email_svc.send_department_credentials_email(
        to_email=row["login_email"],
        department_name=row["dept_name"],
        department_code=row["dept_code"],
        temp_password=temp_pw
    )
    with conn:
        cursor.execute(
            """
            UPDATE department_accounts
            SET delivery_status = ?, last_delivery_error = ?, updated_at = ?
            WHERE id = ?;
            """,
            (delivery.get("status") or "FAILED", delivery.get("error"), now_str, row["id"])
        )
        _log_admin_audit(
            cursor, current_user, audit_action,
            target_email=row["login_email"],
            details=f"dept={row['dept_code']}, email_status={delivery.get('status')}"
        )

    return {
        "success": True,
        "department_id": dept_id,
        "department_code": row["dept_code"],
        "department_name": row["dept_name"],
        "login_email": row["login_email"],
        "one_time_password": temp_pw,
        "temp_password_expires_at": expires_str,
        "email_delivery": delivery,
    }


@router.post("/admin/department-accounts/{dept_id}/reset-password")
def reset_department_account_password(
    dept_id: int,
    current_user: Dict[str, Any] = Depends(require_admin_permission("department_accounts", "edit"))
):
    """Admin-only: Generate a new temporary password for a department account and attempt email delivery."""
    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        return _issue_department_temp_password(cursor, conn, current_user, dept_id, "reset_department_password")
    finally:
        conn.close()


@router.post("/admin/department-accounts/{dept_id}/resend-invite")
def resend_department_account_invite(
    dept_id: int,
    current_user: Dict[str, Any] = Depends(require_admin_permission("department_accounts", "edit"))
):
    """Admin-only: Issue a fresh temporary password and resend credential invite email."""
    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        return _issue_department_temp_password(cursor, conn, current_user, dept_id, "resend_department_invite")
    finally:
        conn.close()


@router.patch("/admin/department-accounts/{dept_id}/status")
def update_department_account_status(
    dept_id: int,
    request: DepartmentAccountStatusRequest,
    current_user: Dict[str, Any] = Depends(require_admin_permission("department_accounts", "edit"))
):
    """Admin-only: Activate or deactivate a department login account."""
    conn = db.get_db_connection()
    now_str = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")
    try:
        cursor = conn.cursor()
        acct = cursor.execute(
            "SELECT id, email AS login_email FROM department_accounts WHERE department_id = ?;",
            (dept_id,)
        ).fetchone()
        if not acct:
            raise HTTPException(status_code=404, detail="Department login account not found.")
        active_int = 1 if request.is_active else 0
        with conn:
            cursor.execute(
                """
                UPDATE department_accounts
                SET is_active = ?, token_version = CASE WHEN ? = 0 THEN COALESCE(token_version, 1) + 1 ELSE token_version END,
                    updated_at = ?
                WHERE id = ?;
                """,
                (active_int, active_int, now_str, acct["id"])
            )
            _log_admin_audit(
                cursor, current_user, "toggle_department_account_status",
                target_email=acct["login_email"],
                details=f"dept_id={dept_id}, is_active={request.is_active}"
            )
        return {"success": True, "is_active": request.is_active}
    finally:
        conn.close()


# ==============================================================================
# PLATFORM OWNER / SUPER ADMIN GOVERNANCE & SECURITY CENTER
# ==============================================================================

class OwnerCreateAdminRequest(BaseModel):
    full_name: str = Field(..., min_length=2, max_length=120)
    email: str = Field(..., min_length=3, max_length=255)
    department: Optional[str] = Field(None, max_length=50)
    phone: Optional[str] = Field(None, max_length=30)
    admin_permissions: List[str] = Field(default_factory=lambda: ["complaints", "departments", "workers", "citizens", "rewards"])


class OwnerUpdateAdminRequest(BaseModel):
    full_name: Optional[str] = Field(None, min_length=2, max_length=120)
    department: Optional[str] = Field(None, max_length=50)
    phone: Optional[str] = Field(None, max_length=30)
    admin_permissions: Optional[List[str]] = None


class OwnerStatusToggleRequest(BaseModel):
    is_active: bool


@router.get("/owner/overview")
def get_owner_platform_overview(current_user: Dict[str, Any] = Depends(require_role(["super_admin"]))):
    """Super Admin only: Real-time platform-wide metrics across all roles, departments, complaints, and security."""
    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        user_stats = dict(cursor.execute("""
            SELECT
                SUM(CASE WHEN role = 'citizen' THEN 1 ELSE 0 END) AS total_citizens,
                SUM(CASE WHEN role = 'admin' THEN 1 ELSE 0 END) AS total_admins,
                SUM(CASE WHEN role = 'super_admin' THEN 1 ELSE 0 END) AS total_super_admins,
                SUM(CASE WHEN role = 'staff' THEN 1 ELSE 0 END) AS total_workers,
                SUM(CASE WHEN COALESCE(is_active, 1) = 1 THEN 1 ELSE 0 END) AS active_users,
                SUM(CASE WHEN COALESCE(is_active, 1) = 0 THEN 1 ELSE 0 END) AS inactive_users
            FROM users;
        """).fetchone())

        dept_stats = dict(cursor.execute("""
            SELECT
                COUNT(*) AS total_departments,
                SUM(CASE WHEN status = 'Active' THEN 1 ELSE 0 END) AS active_departments
            FROM departments;
        """).fetchone())

        dept_acct_stats = dict(cursor.execute("""
            SELECT
                COUNT(*) AS total_department_accounts,
                SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END) AS active_department_accounts
            FROM department_accounts;
        """).fetchone())

        comp_stats = dict(cursor.execute("""
            SELECT
                COUNT(*) AS total_complaints,
                SUM(CASE WHEN status IN ('Submitted', 'On Hold') THEN 1 ELSE 0 END) AS pending_complaints,
                SUM(CASE WHEN status IN ('Assigned', 'In Progress') THEN 1 ELSE 0 END) AS assigned_in_progress_complaints,
                SUM(CASE WHEN status IN ('Resolved', 'Closed') THEN 1 ELSE 0 END) AS resolved_complaints,
                SUM(CASE WHEN status = 'Rejected' THEN 1 ELSE 0 END) AS rejected_complaints,
                SUM(CASE WHEN status = 'Resolved' THEN 1 ELSE 0 END) AS awaiting_verification_complaints
            FROM complaints;
        """).fetchone())

        recent_audit = [dict(r) for r in cursor.execute("""
            SELECT id, actor_email, action, target_email, details, created_at
            FROM admin_audit_logs
            ORDER BY id DESC LIMIT 10;
        """).fetchall()]

        recent_logins = [dict(r) for r in cursor.execute("""
            SELECT id, email, account_type, role, success, failure_reason, ip_address, created_at
            FROM login_events
            ORDER BY id DESC LIMIT 10;
        """).fetchall()]

        return {
            "users": {k: (v or 0) for k, v in user_stats.items()},
            "departments": {k: (v or 0) for k, v in dept_stats.items()},
            "department_accounts": {k: (v or 0) for k, v in dept_acct_stats.items()},
            "complaints": {k: (v or 0) for k, v in comp_stats.items()},
            "recent_audit": recent_audit,
            "recent_logins": recent_logins,
        }
    finally:
        conn.close()


@router.get("/owner/admins")
def list_platform_admins(current_user: Dict[str, Any] = Depends(require_role(["super_admin"]))):
    """Super Admin only: List all Admin and Super Admin accounts without exposing secrets."""
    conn = db.get_db_connection()
    try:
        rows = conn.execute("""
            SELECT id, email, full_name, role, department, phone, is_active,
                   must_change_password, token_version, last_login_at,
                   admin_permissions, is_owner, created_at
            FROM users
            WHERE role IN ('admin', 'super_admin')
            ORDER BY CASE WHEN role = 'super_admin' THEN 0 ELSE 1 END, id ASC;
        """).fetchall()
        admins = []
        for r in rows:
            item = dict(r)
            item["is_active"] = bool(item.get("is_active", 1))
            item["must_change_password"] = bool(item.get("must_change_password"))
            item["is_owner"] = bool(item.get("is_owner"))
            try:
                item["admin_permissions"] = json.loads(item["admin_permissions"]) if item.get("admin_permissions") else ["*"]
            except Exception:
                item["admin_permissions"] = ["*"]
            admins.append(item)
        return {"admins": admins}
    finally:
        conn.close()


@router.post("/owner/admins")
def create_platform_admin(
    request: OwnerCreateAdminRequest,
    current_user: Dict[str, Any] = Depends(require_role(["super_admin"]))
):
    """Super Admin only: Create a new operational Admin account (never super_admin)."""
    email_clean = request.email.strip().lower()
    conn = db.get_db_connection()
    now_str = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")
    try:
        cursor = conn.cursor()
        _check_email_available(cursor, email_clean)

        temp_pw = _generate_temp_password()
        pw_hash = db.hash_password(temp_pw)
        perms_json = json.dumps(request.admin_permissions or [])

        with conn:
            admin_id = db.insert_returning_id(
                cursor,
                """
                INSERT INTO users (
                    email, password_hash, full_name, role, department, phone,
                    is_active, must_change_password, token_version, admin_permissions, is_owner, created_at
                ) VALUES (?, ?, ?, 'admin', ?, ?, 1, 1, 1, ?, 0, ?);
                """,
                (email_clean, pw_hash, request.full_name.strip(), request.department, request.phone, perms_json, now_str),
            )
            _log_admin_audit(
                cursor, current_user, "owner_create_admin",
                target_user_id=admin_id, target_email=email_clean,
                details=f"permissions={perms_json}"
            )
        return {
            "success": True,
            "admin_id": admin_id,
            "email": email_clean,
            "one_time_password": temp_pw,
            "message": "Operational Admin account created. Share the one-time password securely."
        }
    finally:
        conn.close()


@router.put("/owner/admins/{admin_id}")
def update_platform_admin(
    admin_id: int,
    request: OwnerUpdateAdminRequest,
    current_user: Dict[str, Any] = Depends(require_role(["super_admin"]))
):
    """Super Admin only: Update an Admin's permitted details and permissions."""
    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        target = cursor.execute(
            "SELECT id, email, full_name, role, department, phone, admin_permissions, is_owner, token_version FROM users WHERE id = ? AND role IN ('admin', 'super_admin');",
            (admin_id,),
        ).fetchone()
        if not target:
            raise HTTPException(status_code=404, detail="Admin account not found.")

        new_name = request.full_name.strip() if request.full_name is not None else target["full_name"]
        new_dept = request.department if request.department is not None else target["department"]
        new_phone = request.phone if request.phone is not None else target["phone"]
        perms_json = json.dumps(request.admin_permissions) if request.admin_permissions is not None else target["admin_permissions"]
        rotate_tv = 1 if (request.admin_permissions is not None and not target["is_owner"]) else 0

        with conn:
            cursor.execute(
                """
                UPDATE users
                SET full_name = ?, department = ?, phone = ?, admin_permissions = ?,
                    token_version = COALESCE(token_version, 1) + ?
                WHERE id = ?;
                """,
                (new_name, new_dept, new_phone, perms_json, rotate_tv, admin_id),
            )
            _log_admin_audit(
                cursor, current_user, "owner_update_admin",
                target_user_id=admin_id, target_email=target["email"],
                details=f"permissions_updated={request.admin_permissions is not None}"
            )
        return {"success": True, "message": "Admin account updated."}
    finally:
        conn.close()


@router.patch("/owner/admins/{admin_id}/status")
def toggle_platform_admin_status(
    admin_id: int,
    request: OwnerStatusToggleRequest,
    current_user: Dict[str, Any] = Depends(require_role(["super_admin"]))
):
    """Super Admin only: Activate or deactivate an Admin account (primary owner protected)."""
    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        target = cursor.execute(
            "SELECT id, email, role, is_owner FROM users WHERE id = ? AND role IN ('admin', 'super_admin');",
            (admin_id,),
        ).fetchone()
        if not target:
            raise HTTPException(status_code=404, detail="Admin account not found.")
        if (target["is_owner"] or target["role"] == "super_admin" or target["id"] == current_user["id"]) and not request.is_active:
            raise HTTPException(status_code=403, detail="Primary Platform Owner account cannot be deactivated.")

        active_int = 1 if request.is_active else 0
        with conn:
            cursor.execute(
                """
                UPDATE users
                SET is_active = ?,
                    token_version = CASE WHEN ? = 0 THEN COALESCE(token_version, 1) + 1 ELSE token_version END
                WHERE id = ?;
                """,
                (active_int, active_int, admin_id),
            )
            _log_admin_audit(
                cursor, current_user, "owner_toggle_admin_status",
                target_user_id=admin_id, target_email=target["email"],
                details=f"is_active={request.is_active}"
            )
        return {"success": True, "is_active": request.is_active}
    finally:
        conn.close()


@router.post("/owner/admins/{admin_id}/reset-password")
def owner_reset_admin_password(
    admin_id: int,
    current_user: Dict[str, Any] = Depends(require_role(["super_admin"]))
):
    """Super Admin only: Issue a one-time temporary password for an operational Admin and revoke sessions."""
    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        target = cursor.execute(
            "SELECT id, email, role, is_owner FROM users WHERE id = ? AND role = 'admin';",
            (admin_id,),
        ).fetchone()
        if not target:
            raise HTTPException(status_code=404, detail="Operational Admin account not found.")

        temp_pw = _generate_temp_password()
        pw_hash = db.hash_password(temp_pw)
        with conn:
            cursor.execute(
                """
                UPDATE users
                SET password_hash = ?, must_change_password = 1, token_version = COALESCE(token_version, 1) + 1
                WHERE id = ?;
                """,
                (pw_hash, admin_id),
            )
            _log_admin_audit(
                cursor, current_user, "owner_reset_admin_password",
                target_user_id=admin_id, target_email=target["email"],
                details="One-time temporary password issued; sessions invalidated"
            )
        return {
            "success": True,
            "email": target["email"],
            "one_time_password": temp_pw,
            "message": "Temporary password issued and old sessions revoked."
        }
    finally:
        conn.close()


@router.get("/owner/workers")
def list_owner_workers(
    department: Optional[str] = Query(None),
    current_user: Dict[str, Any] = Depends(require_role(["super_admin"]))
):
    """Super Admin only: View all field workers with assignment, resolution, and evidence metrics."""
    conn = db.get_db_connection()
    try:
        where_sql = "WHERE u.role = 'staff'"
        params = []
        if department and department != "ALL":
            where_sql += " AND UPPER(u.department) = UPPER(?)"
            params.append(department.strip())
        rows = conn.execute(f"""
            SELECT u.id, u.full_name, u.email, u.department, u.phone, u.is_active, u.last_login_at, u.created_at,
                   COUNT(DISTINCT c.id) AS total_assigned,
                   SUM(CASE WHEN c.status IN ('Assigned', 'In Progress', 'On Hold') THEN 1 ELSE 0 END) AS active_tickets,
                   SUM(CASE WHEN c.status IN ('Resolved', 'Closed') THEN 1 ELSE 0 END) AS resolved_tickets,
                   COUNT(DISTINCT ce.id) AS evidence_uploads
            FROM users u
            LEFT JOIN complaints c ON c.assigned_staff_id = u.id
            LEFT JOIN complaint_evidence ce ON ce.uploader_id = u.id AND ce.evidence_stage = 'WORKER_AFTER'
            {where_sql}
            GROUP BY u.id
            ORDER BY u.department ASC, u.full_name ASC;
        """, params).fetchall()
        workers = []
        for r in rows:
            item = dict(r)
            item["is_active"] = bool(item.get("is_active", 1))
            workers.append(item)
        return {"workers": workers}
    finally:
        conn.close()


@router.patch("/owner/workers/{worker_id}/status")
def toggle_owner_worker_status(
    worker_id: int,
    request: OwnerStatusToggleRequest,
    current_user: Dict[str, Any] = Depends(require_role(["super_admin"]))
):
    """Super Admin only: Activate or deactivate a field worker account."""
    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        target = cursor.execute(
            "SELECT id, email FROM users WHERE id = ? AND role = 'staff';",
            (worker_id,),
        ).fetchone()
        if not target:
            raise HTTPException(status_code=404, detail="Worker account not found.")
        active_int = 1 if request.is_active else 0
        with conn:
            cursor.execute(
                """
                UPDATE users
                SET is_active = ?,
                    token_version = CASE WHEN ? = 0 THEN COALESCE(token_version, 1) + 1 ELSE token_version END
                WHERE id = ?;
                """,
                (active_int, active_int, worker_id),
            )
            _log_admin_audit(
                cursor, current_user, "owner_toggle_worker_status",
                target_user_id=worker_id, target_email=target["email"],
                details=f"is_active={request.is_active}"
            )
        return {"success": True, "is_active": request.is_active}
    finally:
        conn.close()


@router.get("/owner/analytics")
def get_owner_analytics(current_user: Dict[str, Any] = Depends(require_role(["super_admin"]))):
    """Super Admin only: Real platform-wide analytics across departments, boroughs, categories, workers, and rewards."""
    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        if db.is_postgres():
            avg_res_expr = "ROUND((AVG(CASE WHEN resolved_at IS NOT NULL THEN EXTRACT(EPOCH FROM (resolved_at::timestamp - created_at::timestamp)) / 3600.0 END))::numeric, 2)"
            age_days_expr = "(EXTRACT(EPOCH FROM ((NOW() AT TIME ZONE 'UTC') - created_at::timestamp)) / 86400.0)"
        else:
            avg_res_expr = "ROUND(AVG(CASE WHEN resolved_at IS NOT NULL THEN (julianday(resolved_at) - julianday(created_at)) * 24.0 END), 2)"
            age_days_expr = "(julianday('now') - julianday(created_at))"

        dept_perf = [dict(r) for r in cursor.execute(f"""
            SELECT COALESCE(assigned_department, 'UNASSIGNED') AS department,
                   COUNT(*) AS total,
                   SUM(CASE WHEN status IN ('Resolved', 'Closed') THEN 1 ELSE 0 END) AS resolved,
                   SUM(CASE WHEN status NOT IN ('Resolved', 'Closed', 'Rejected') THEN 1 ELSE 0 END) AS pending,
                   {avg_res_expr} AS avg_resolution_hours
            FROM complaints
            GROUP BY COALESCE(assigned_department, 'UNASSIGNED')
            ORDER BY total DESC;
        """).fetchall()]

        borough_dist = [dict(r) for r in cursor.execute("""
            SELECT COALESCE(borough, 'UNKNOWN') AS borough,
                   COUNT(*) AS total,
                   SUM(CASE WHEN status IN ('Resolved', 'Closed') THEN 1 ELSE 0 END) AS resolved
            FROM complaints
            GROUP BY COALESCE(borough, 'UNKNOWN')
            ORDER BY total DESC;
        """).fetchall()]

        category_trends = [dict(r) for r in cursor.execute("""
            SELECT problem AS category, COUNT(*) AS total
            FROM complaints
            GROUP BY problem
            ORDER BY total DESC
            LIMIT 12;
        """).fetchall()]

        ageing = dict(cursor.execute(f"""
            SELECT
                SUM(CASE WHEN status NOT IN ('Resolved', 'Closed', 'Rejected') AND {age_days_expr} < 1 THEN 1 ELSE 0 END) AS under_24h,
                SUM(CASE WHEN status NOT IN ('Resolved', 'Closed', 'Rejected') AND {age_days_expr} >= 1 AND {age_days_expr} < 3 THEN 1 ELSE 0 END) AS days_1_to_3,
                SUM(CASE WHEN status NOT IN ('Resolved', 'Closed', 'Rejected') AND {age_days_expr} >= 3 AND {age_days_expr} < 7 THEN 1 ELSE 0 END) AS days_3_to_7,
                SUM(CASE WHEN status NOT IN ('Resolved', 'Closed', 'Rejected') AND {age_days_expr} >= 7 THEN 1 ELSE 0 END) AS over_7_days
            FROM complaints;
        """).fetchone())

        rewards_summary = dict(cursor.execute("""
            SELECT
                COUNT(*) AS total_accounts,
                COALESCE(SUM(lifetime_points), 0) AS total_points_awarded,
                COALESCE(SUM(verified_complaints_count), 0) AS verified_reports
            FROM citizen_reward_accounts;
        """).fetchone())

        return {
            "department_performance": dept_perf,
            "borough_distribution": borough_dist,
            "category_trends": category_trends,
            "pending_ageing": {k: (v or 0) for k, v in ageing.items()},
            "rewards_summary": rewards_summary,
        }
    finally:
        conn.close()


@router.get("/owner/analytics/export")
def export_owner_csv(
    report: str = Query("complaints", pattern="^(complaints|departments)$"),
    current_user: Dict[str, Any] = Depends(require_role(["super_admin"]))
):
    """Super Admin only: Export authorized operational reports as CSV."""
    conn = db.get_db_connection()
    try:
        buf = io.StringIO()
        writer = csv.writer(buf)
        if report == "departments":
            rows = conn.execute("""
                SELECT COALESCE(assigned_department, 'UNASSIGNED') AS department,
                       COUNT(*) AS total,
                       SUM(CASE WHEN status IN ('Resolved', 'Closed') THEN 1 ELSE 0 END) AS resolved,
                       SUM(CASE WHEN status NOT IN ('Resolved', 'Closed', 'Rejected') THEN 1 ELSE 0 END) AS pending
                FROM complaints
                GROUP BY COALESCE(assigned_department, 'UNASSIGNED')
                ORDER BY total DESC;
            """).fetchall()
            writer.writerow(["department", "total", "resolved", "pending"])
            for r in rows:
                writer.writerow([r["department"], r["total"], r["resolved"], r["pending"]])
            filename = "platform_department_summary.csv"
        else:
            rows = conn.execute("""
                SELECT reference_no, problem, borough, status, priority,
                       assigned_department, created_at, resolved_at
                FROM complaints
                ORDER BY created_at DESC;
            """).fetchall()
            writer.writerow(["reference_no", "category", "borough", "status", "priority", "assigned_department", "created_at", "resolved_at"])
            for r in rows:
                writer.writerow([
                    r["reference_no"], r["problem"], r["borough"], r["status"],
                    r["priority"], r["assigned_department"] or "", r["created_at"], r["resolved_at"] or ""
                ])
            filename = "platform_complaints_report.csv"

        return Response(
            content=buf.getvalue(),
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{filename}"'}
        )
    finally:
        conn.close()


@router.get("/owner/security-audit")
def get_owner_security_audit(
    limit: int = Query(50, ge=1, le=200),
    current_user: Dict[str, Any] = Depends(require_role(["super_admin"]))
):
    """Super Admin only: View login history, failed attempts, OTP reset metadata, and admin audit logs (no secrets)."""
    conn = db.get_db_connection()
    try:
        login_events = [dict(r) for r in conn.execute("""
            SELECT id, email, account_type, account_id, role, success, failure_reason, ip_address, user_agent, created_at
            FROM login_events
            ORDER BY id DESC LIMIT ?;
        """, (limit,)).fetchall()]

        audit_logs = [dict(r) for r in conn.execute("""
            SELECT id, actor_id, actor_email, action, target_user_id, target_email, details, created_at
            FROM admin_audit_logs
            ORDER BY id DESC LIMIT ?;
        """, (limit,)).fetchall()]

        otp_events = [dict(r) for r in conn.execute("""
            SELECT id, account_type, account_id, email, attempts, max_attempts, expires_at, used_at, created_at
            FROM otp_resets
            ORDER BY id DESC LIMIT ?;
        """, (limit,)).fetchall()]

        return {
            "login_events": login_events,
            "audit_logs": audit_logs,
            "otp_events": otp_events,
        }
    finally:
        conn.close()


@router.post("/owner/security-audit/revoke-sessions/{user_id}")
def owner_revoke_user_sessions(
    user_id: int,
    current_user: Dict[str, Any] = Depends(require_role(["super_admin"]))
):
    """Super Admin only: Revoke all active sessions for a user by rotating token_version."""
    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        target = cursor.execute("SELECT id, email, role FROM users WHERE id = ?;", (user_id,)).fetchone()
        if not target:
            raise HTTPException(status_code=404, detail="User account not found.")
        with conn:
            cursor.execute("UPDATE users SET token_version = COALESCE(token_version, 1) + 1 WHERE id = ?;", (user_id,))
            _log_admin_audit(
                cursor, current_user, "owner_revoke_sessions",
                target_user_id=user_id, target_email=target["email"],
                details=f"role={target['role']}"
            )
        return {"success": True, "message": f"All active sessions revoked for {target['email']}."}
    finally:
        conn.close()


def _parse_categories(raw_val: Optional[str]) -> List[str]:
    if not raw_val:
        return []
    try:
        parsed = json.loads(raw_val)
        return [str(x) for x in parsed] if isinstance(parsed, list) else []
    except Exception:
        return []


def _validate_dept_code(code: str) -> str:
    clean = (code or "").strip().upper()
    if not re.match(r"^[A-Z0-9][A-Z0-9_-]{1,19}$", clean):
        raise HTTPException(
            status_code=400,
            detail="Department code must be 2–20 characters (letters, numbers, hyphens, or underscores)."
        )
    return clean


@router.get("/departments")
def get_configured_departments(
    active_only: bool = Query(False, description="Return only Active departments"),
    status: Optional[str] = Query(None, description="Filter by status: Active, Inactive, or ALL"),
    search: Optional[str] = Query(None, description="Search by department name, code, or description")
):
    """Return municipal departments from the database with live staff counts and complaint workload."""
    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        cursor.execute("""
        SELECT UPPER(u.department) AS department, count(DISTINCT u.id) as staff_count
        FROM users u
        WHERE u.role = 'staff' AND u.department IS NOT NULL AND TRIM(u.department) != ''
        GROUP BY UPPER(u.department);
        """)
        staff_counts = {str(r["department"]).upper(): r["staff_count"] for r in cursor.fetchall()}

        cursor.execute("""
        SELECT UPPER(assigned_department) AS assigned_department,
               sum(case when status IN ('Submitted', 'Assigned', 'In Progress', 'On Hold') then 1 else 0 end) as open_ticket_count,
               sum(case when status = 'Closed' then 1 else 0 end) as closed_ticket_count,
               count(*) as total_ticket_count
        FROM complaints
        WHERE assigned_department IS NOT NULL
        GROUP BY UPPER(assigned_department);
        """)
        ticket_stats = {
            str(r["assigned_department"]).upper(): {
                "open": r["open_ticket_count"] or 0,
                "closed": r["closed_ticket_count"] or 0,
                "total": r["total_ticket_count"] or 0,
            }
            for r in cursor.fetchall()
        }

        where_clauses = []
        params: List[Any] = []
        if active_only or (status and status.strip().lower() == "active"):
            where_clauses.append("d.status = 'Active'")
        elif status and status.strip().lower() == "inactive":
            where_clauses.append("d.status = 'Inactive'")

        if search and search.strip():
            like = f"%{search.strip()}%"
            where_clauses.append("(d.department_name LIKE ? OR d.department_code LIKE ? OR d.description LIKE ?)")
            params.extend([like, like, like])

        where_sql = ("WHERE " + " AND ".join(where_clauses)) if where_clauses else ""
        cursor.execute(f"""
        SELECT d.*
        FROM departments d
        {where_sql}
        ORDER BY CASE WHEN d.status = 'Active' THEN 0 ELSE 1 END, d.department_name ASC;
        """, params)

        dept_list = []
        for r in cursor.fetchall():
            code = r["department_code"]
            code_u = code.upper()
            st = ticket_stats.get(code_u, {"open": 0, "closed": 0, "total": 0})
            dept_list.append({
                "id": r["id"],
                "code": code,
                "department_code": code,
                "name": r["department_name"],
                "department_name": r["department_name"],
                "agency_name": r["department_name"],
                "description": r["description"] or "",
                "contact_person": r["contact_person"] or "",
                "contact_email": r["contact_email"] or "",
                "contact_number": r["contact_number"] or "",
                "contact": r["contact_number"] or "",
                "supported_categories": _parse_categories(r["supported_categories"]),
                "status": r["status"],
                "staff_count": staff_counts.get(code_u, 0),
                "open_tickets": st["open"],
                "closed_complaints": st["closed"],
                "total_complaints": st["total"],
                "created_at": r["created_at"],
                "updated_at": r["updated_at"],
            })
        return {"departments": dept_list}
    finally:
        conn.close()


@router.get("/admin/departments/{department_id}")
def get_department_detail(
    department_id: int,
    current_user: Dict[str, Any] = Depends(require_admin_permission("departments", "view"))
):
    """Admin-only: Retrieve full department details, assigned workers, and complaint statistics."""
    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        dept = cursor.execute("SELECT * FROM departments WHERE id = ?;", (department_id,)).fetchone()
        if not dept:
            raise HTTPException(status_code=404, detail="Department not found.")

        code = dept["department_code"]
        workers = [dict(r) for r in cursor.execute("""
        SELECT u.id, u.full_name, u.email, u.phone, u.department,
               sum(case when c.status IN ('Assigned', 'In Progress', 'On Hold') then 1 else 0 end) as active_ticket_count,
               sum(case when c.status = 'Closed' then 1 else 0 end) as closed_ticket_count
        FROM users u
        LEFT JOIN complaints c ON c.assigned_staff_id = u.id
        WHERE u.role = 'staff' AND UPPER(u.department) = UPPER(?)
        GROUP BY u.id
        ORDER BY u.full_name ASC;
        """, (code,)).fetchall()]

        stats_row = cursor.execute("""
        SELECT count(*) as total_complaints,
               sum(case when status IN ('Submitted', 'Assigned', 'In Progress', 'On Hold') then 1 else 0 end) as open_complaints,
               sum(case when status = 'Resolved - Pending Verification' then 1 else 0 end) as pending_verification,
               sum(case when status = 'Closed' then 1 else 0 end) as closed_complaints
        FROM complaints
        WHERE UPPER(assigned_department) = UPPER(?);
        """, (code,)).fetchone()

        return {
            "department": {
                "id": dept["id"],
                "code": code,
                "department_code": code,
                "name": dept["department_name"],
                "department_name": dept["department_name"],
                "description": dept["description"] or "",
                "contact_person": dept["contact_person"] or "",
                "contact_email": dept["contact_email"] or "",
                "contact_number": dept["contact_number"] or "",
                "supported_categories": _parse_categories(dept["supported_categories"]),
                "status": dept["status"],
                "created_at": dept["created_at"],
                "updated_at": dept["updated_at"],
            },
            "workers": workers,
            "stats": {
                "total_complaints": stats_row["total_complaints"] or 0,
                "open_complaints": stats_row["open_complaints"] or 0,
                "pending_verification": stats_row["pending_verification"] or 0,
                "closed_complaints": stats_row["closed_complaints"] or 0,
            }
        }
    finally:
        conn.close()


@router.post("/admin/departments")
def create_department(
    request: DepartmentCreateRequest,
    current_user: Dict[str, Any] = Depends(require_admin_permission("departments", "create"))
):
    """Admin-only: Create a new municipal department with case-insensitive uniqueness validation."""
    clean_code = _validate_dept_code(request.department_code)
    clean_name = (request.department_name or "").strip()
    if len(clean_name) < 2:
        raise HTTPException(status_code=400, detail="Department name must be at least 2 characters.")

    clean_status = (request.status or "Active").strip()
    if clean_status not in ("Active", "Inactive"):
        raise HTTPException(status_code=400, detail="Department status must be 'Active' or 'Inactive'.")

    categories = [str(c).strip() for c in (request.supported_categories or []) if str(c).strip()]
    now_str = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")

    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        dup_code = cursor.execute(
            "SELECT id FROM departments WHERE UPPER(department_code) = UPPER(?);",
            (clean_code,)
        ).fetchone()
        if dup_code:
            raise HTTPException(status_code=409, detail=f"Department code '{clean_code}' already exists.")

        dup_name = cursor.execute(
            "SELECT id FROM departments WHERE UPPER(department_name) = UPPER(?);",
            (clean_name,)
        ).fetchone()
        if dup_name:
            raise HTTPException(status_code=409, detail=f"Department name '{clean_name}' already exists.")

        with conn:
            new_id = db.insert_returning_id(cursor, """
            INSERT INTO departments (
                department_code, department_name, description, contact_person,
                contact_email, contact_number, supported_categories, status,
                created_at, updated_at, created_by
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
            """, (
                clean_code,
                clean_name,
                (request.description or "").strip(),
                (request.contact_person or "").strip() or None,
                (request.contact_email or "").strip() or None,
                (request.contact_number or "").strip() or None,
                json.dumps(categories),
                clean_status,
                now_str,
                now_str,
                current_user["id"],
            ))
        return {
            "success": True,
            "id": new_id,
            "department_code": clean_code,
            "department_name": clean_name,
            "status": clean_status,
            "message": f"Department '{clean_name}' ({clean_code}) created."
        }
    finally:
        conn.close()


@router.put("/admin/departments/{department_id}")
def update_department(
    department_id: int,
    request: DepartmentUpdateRequest,
    current_user: Dict[str, Any] = Depends(require_admin_permission("departments", "edit"))
):
    """Admin-only: Update department metadata and supported complaint categories."""
    clean_name = (request.department_name or "").strip()
    if len(clean_name) < 2:
        raise HTTPException(status_code=400, detail="Department name must be at least 2 characters.")

    categories = [str(c).strip() for c in (request.supported_categories or []) if str(c).strip()]
    now_str = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")

    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        existing = cursor.execute("SELECT * FROM departments WHERE id = ?;", (department_id,)).fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Department not found.")

        dup_name = cursor.execute(
            "SELECT id FROM departments WHERE UPPER(department_name) = UPPER(?) AND id != ?;",
            (clean_name, department_id)
        ).fetchone()
        if dup_name:
            raise HTTPException(status_code=409, detail=f"Another department named '{clean_name}' already exists.")

        with conn:
            cursor.execute("""
            UPDATE departments
            SET department_name = ?,
                description = ?,
                contact_person = ?,
                contact_email = ?,
                contact_number = ?,
                supported_categories = ?,
                updated_at = ?
            WHERE id = ?;
            """, (
                clean_name,
                (request.description or "").strip(),
                (request.contact_person or "").strip() or None,
                (request.contact_email or "").strip() or None,
                (request.contact_number or "").strip() or None,
                json.dumps(categories),
                now_str,
                department_id,
            ))
        return {"success": True, "message": f"Department '{clean_name}' updated."}
    finally:
        conn.close()


@router.patch("/admin/departments/{department_id}/status")
def update_department_status(
    department_id: int,
    request: DepartmentStatusRequest,
    current_user: Dict[str, Any] = Depends(require_admin_permission("departments", "edit"))
):
    """Admin-only: Activate or deactivate a department without deleting historical records."""
    new_status = (request.status or "").strip()
    if new_status not in ("Active", "Inactive"):
        raise HTTPException(status_code=400, detail="Status must be 'Active' or 'Inactive'.")

    now_str = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")
    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        dept = cursor.execute("SELECT * FROM departments WHERE id = ?;", (department_id,)).fetchone()
        if not dept:
            raise HTTPException(status_code=404, detail="Department not found.")

        with conn:
            cursor.execute(
                "UPDATE departments SET status = ?, updated_at = ? WHERE id = ?;",
                (new_status, now_str, department_id)
            )
        return {
            "success": True,
            "id": department_id,
            "department_code": dept["department_code"],
            "status": new_status,
            "message": f"Department '{dept['department_name']}' is now {new_status}."
        }
    finally:
        conn.close()


@router.get("/admin/workers")
def get_admin_workers(
    department: Optional[str] = Query(None, description="Filter by department code or UNASSIGNED"),
    current_user: Dict[str, Any] = Depends(require_admin_permission("workers", "view"))
):
    """Admin-only: List all field workers with their department association and complaint workload."""
    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        depts = {
            str(r["department_code"]).upper(): dict(r)
            for r in cursor.execute("SELECT department_code, department_name, status FROM departments;").fetchall()
        }

        where_clauses = ["u.role = 'staff'"]
        params: List[Any] = []
        if department and department != "ALL":
            if department == "UNASSIGNED":
                where_clauses.append("(u.department IS NULL OR TRIM(u.department) = '')")
            else:
                where_clauses.append("UPPER(u.department) = UPPER(?)")
                params.append(department)

        where_sql = "WHERE " + " AND ".join(where_clauses)
        rows = cursor.execute(f"""
        SELECT u.id, u.full_name, u.email, u.phone, u.department, u.created_at,
               u.is_active, u.must_change_password, u.last_login_at,
               sum(case when c.status IN ('Assigned', 'In Progress', 'On Hold') then 1 else 0 end) as active_ticket_count,
               sum(case when c.status = 'Closed' then 1 else 0 end) as closed_ticket_count
        FROM users u
        LEFT JOIN complaints c ON c.assigned_staff_id = u.id
        {where_sql}
        GROUP BY u.id
        ORDER BY CASE WHEN u.department IS NULL OR TRIM(u.department) = '' THEN 1 ELSE 0 END, u.department, u.full_name;
        """, params).fetchall()

        workers = []
        unassigned_count = 0
        for r in rows:
            d_code = (r["department"] or "").strip()
            d_meta = depts.get(d_code.upper()) if d_code else None
            if not d_code:
                unassigned_count += 1
            workers.append({
                "id": r["id"],
                "full_name": r["full_name"],
                "email": r["email"],
                "phone": r["phone"],
                "department": d_code or None,
                "department_name": d_meta["department_name"] if d_meta else None,
                "department_status": d_meta["status"] if d_meta else None,
                "is_active": bool(r["is_active"]) if r["is_active"] is not None else True,
                "must_change_password": bool(r["must_change_password"]) if r["must_change_password"] is not None else False,
                "last_login_at": r["last_login_at"],
                "active_ticket_count": r["active_ticket_count"] or 0,
                "closed_ticket_count": r["closed_ticket_count"] or 0,
                "created_at": r["created_at"],
            })

        return {"workers": workers, "unassigned_count": unassigned_count}
    finally:
        conn.close()


@router.post("/admin/workers/{worker_id}/department")
def assign_worker_department(
    worker_id: int,
    request: WorkerDepartmentAssignRequest,
    current_user: Dict[str, Any] = Depends(require_admin_permission("workers", "edit"))
):
    """Admin-only: Assign or reassign a field worker to an Active department."""
    clean_code = _validate_dept_code(request.department_code)
    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        worker = cursor.execute(
            "SELECT id, full_name, role, department FROM users WHERE id = ?;",
            (worker_id,)
        ).fetchone()
        if not worker:
            raise HTTPException(status_code=404, detail="Worker account not found.")
        if worker["role"] != "staff":
            raise HTTPException(status_code=400, detail="Only field worker ('staff') accounts can be assigned to a department.")

        dept = cursor.execute(
            "SELECT department_code, department_name, status FROM departments WHERE UPPER(department_code) = UPPER(?);",
            (clean_code,)
        ).fetchone()
        if not dept:
            raise HTTPException(status_code=404, detail=f"Department '{clean_code}' does not exist.")
        if dept["status"] != "Active":
            raise HTTPException(status_code=400, detail=f"Department '{dept['department_name']}' is Inactive and cannot receive worker assignments.")

        canonical_code = dept["department_code"]
        with conn:
            cursor.execute("UPDATE users SET department = ? WHERE id = ?;", (canonical_code, worker_id))

        return {
            "success": True,
            "worker_id": worker_id,
            "department_code": canonical_code,
            "department_name": dept["department_name"],
            "message": f"Worker '{worker['full_name']}' assigned to {dept['department_name']} ({canonical_code})."
        }
    finally:
        conn.close()


def _log_admin_audit(
    cursor,
    actor: Dict[str, Any],
    action: str,
    target_user_id: Optional[int] = None,
    target_email: Optional[str] = None,
    details: Optional[str] = None
):
    now_str = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")
    cursor.execute("""
    INSERT INTO admin_audit_logs (actor_id, actor_email, action, target_user_id, target_email, details, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?);
    """, (actor["id"], actor["email"], action, target_user_id, target_email, details, now_str))


@router.get("/admin/overview")
def get_admin_overview(current_user: Dict[str, Any] = Depends(require_admin_permission("dashboard", "view"))):
    """Admin-only: Real-time operational overview across users, departments, and complaints."""
    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        user_counts = cursor.execute("""
        SELECT
            sum(case when role = 'citizen' then 1 else 0 end) as total_citizens,
            sum(case when role = 'staff' then 1 else 0 end) as total_staff,
            sum(case when role = 'citizen' and COALESCE(is_active, 1) = 1 then 1 else 0 end) as active_citizens,
            sum(case when role = 'staff' and COALESCE(is_active, 1) = 1 then 1 else 0 end) as active_staff
        FROM users;
        """).fetchone()

        active_depts = cursor.execute("SELECT count(*) FROM departments WHERE status = 'Active';").fetchone()[0]
        total_depts = cursor.execute("SELECT count(*) FROM departments;").fetchone()[0]

        comp_counts = cursor.execute("""
        SELECT
            count(*) as total_complaints,
            sum(case when status IN ('Submitted', 'Under Review') then 1 else 0 end) as pending_complaints,
            sum(case when status IN ('Assigned', 'In Progress', 'On Hold') then 1 else 0 end) as assigned_complaints,
            sum(case when status = 'Resolved - Pending Verification' then 1 else 0 end) as verification_pending,
            sum(case when status = 'Closed' then 1 else 0 end) as resolved_complaints
        FROM complaints;
        """).fetchone()

        dept_workload = [dict(r) for r in cursor.execute("""
        SELECT d.department_code, d.department_name, d.status,
               count(c.id) as total_complaints,
               sum(case when c.status IN ('Submitted', 'Assigned', 'In Progress', 'On Hold') then 1 else 0 end) as open_complaints,
               sum(case when c.status = 'Closed' then 1 else 0 end) as closed_complaints
        FROM departments d
        LEFT JOIN complaints c ON UPPER(c.assigned_department) = UPPER(d.department_code)
        GROUP BY d.id
        ORDER BY open_complaints DESC, d.department_name ASC;
        """).fetchall()]

        recent_registrations = [dict(r) for r in cursor.execute("""
        SELECT id, full_name, email, role, department, COALESCE(is_active, 1) as is_active, created_at
        FROM users
        ORDER BY created_at DESC, id DESC
        LIMIT 8;
        """).fetchall()]

        recent_complaints = [dict(r) for r in cursor.execute("""
        SELECT reference_no, problem, assigned_department, status, priority, created_at, updated_at
        FROM complaints
        ORDER BY updated_at DESC, id DESC
        LIMIT 8;
        """).fetchall()]

        return {
            "metrics": {
                "total_citizens": user_counts["total_citizens"] or 0,
                "active_citizens": user_counts["active_citizens"] or 0,
                "total_staff": user_counts["total_staff"] or 0,
                "active_staff": user_counts["active_staff"] or 0,
                "active_departments": active_depts or 0,
                "total_departments": total_depts or 0,
                "total_complaints": comp_counts["total_complaints"] or 0,
                "pending_complaints": comp_counts["pending_complaints"] or 0,
                "assigned_complaints": comp_counts["assigned_complaints"] or 0,
                "verification_pending": comp_counts["verification_pending"] or 0,
                "resolved_complaints": comp_counts["resolved_complaints"] or 0,
            },
            "department_workload": dept_workload,
            "recent_registrations": recent_registrations,
            "recent_complaints": recent_complaints,
        }
    finally:
        conn.close()


@router.get("/admin/citizens")
def list_admin_citizens(
    search: Optional[str] = Query(None),
    status: Optional[str] = Query("ALL"),
    current_user: Dict[str, Any] = Depends(require_admin_permission("citizens", "view"))
):
    """Admin-only: List registered citizen accounts with complaint and reward summaries (no password hashes)."""
    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        where_clauses = ["u.role = 'citizen'"]
        params: List[Any] = []
        if status and status.lower() == "active":
            where_clauses.append("COALESCE(u.is_active, 1) = 1")
        elif status and status.lower() == "inactive":
            where_clauses.append("COALESCE(u.is_active, 1) = 0")

        if search and search.strip():
            like = f"%{search.strip()}%"
            where_clauses.append("(u.full_name LIKE ? OR u.email LIKE ?)")
            params.extend([like, like])

        where_sql = "WHERE " + " AND ".join(where_clauses)
        rows = cursor.execute(f"""
        SELECT u.id, u.full_name, u.email, u.phone, u.city, u.ward,
               COALESCE(u.is_active, 1) as is_active,
               COALESCE(u.must_change_password, 0) as must_change_password,
               u.last_login_at, u.created_at,
               count(DISTINCT c.id) as total_complaints,
               sum(case when c.status = 'Closed' then 1 else 0 end) as resolved_complaints,
               sum(case when c.status != 'Closed' AND c.status != 'Rejected' then 1 else 0 end) as pending_complaints,
               MAX(COALESCE(ra.lifetime_points, 0)) as reward_points
        FROM users u
        LEFT JOIN complaints c ON c.citizen_id = u.id
        LEFT JOIN citizen_reward_accounts ra ON ra.citizen_id = u.id
        {where_sql}
        GROUP BY u.id
        ORDER BY u.created_at DESC, u.id DESC;
        """, params).fetchall()

        citizens = []
        for r in rows:
            citizens.append({
                "id": r["id"],
                "full_name": r["full_name"],
                "email": r["email"],
                "phone": r["phone"],
                "city": r["city"],
                "ward": r["ward"],
                "is_active": bool(r["is_active"]),
                "must_change_password": bool(r["must_change_password"]),
                "last_login_at": r["last_login_at"],
                "created_at": r["created_at"],
                "total_complaints": r["total_complaints"] or 0,
                "resolved_complaints": r["resolved_complaints"] or 0,
                "pending_complaints": r["pending_complaints"] or 0,
                "reward_points": r["reward_points"] or 0,
            })
        return {"citizens": citizens}
    finally:
        conn.close()


@router.get("/admin/citizens/{citizen_id}")
def get_admin_citizen_detail(
    citizen_id: int,
    current_user: Dict[str, Any] = Depends(require_admin_permission("citizens", "view"))
):
    """Admin-only: View full permitted citizen profile, complaint history, and rewards."""
    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        u = cursor.execute("""
        SELECT id, full_name, email, phone, city, ward,
               COALESCE(is_active, 1) as is_active,
               COALESCE(must_change_password, 0) as must_change_password,
               leaderboard_consent, last_login_at, created_at
        FROM users
        WHERE id = ? AND role = 'citizen';
        """, (citizen_id,)).fetchone()
        if not u:
            raise HTTPException(status_code=404, detail="Citizen account not found.")

        complaints = [dict(r) for r in cursor.execute("""
        SELECT reference_no, problem, problem_detail, assigned_department, location_type,
               incident_address, borough, status, priority, created_at, updated_at
        FROM complaints
        WHERE citizen_id = ?
        ORDER BY created_at DESC;
        """, (citizen_id,)).fetchall()]

        reward_row = cursor.execute(
            "SELECT lifetime_points as total_points, available_points, current_level, verified_complaints_count FROM citizen_reward_accounts WHERE citizen_id = ?;",
            (citizen_id,)
        ).fetchone()

        return {
            "citizen": {
                **dict(u),
                "is_active": bool(u["is_active"]),
                "must_change_password": bool(u["must_change_password"]),
                "leaderboard_consent": bool(u["leaderboard_consent"]),
            },
            "complaints": complaints,
            "rewards": dict(reward_row) if reward_row else {"total_points": 0, "current_streak": 0, "verified_complaints_count": 0},
        }
    finally:
        conn.close()


@router.patch("/admin/citizens/{citizen_id}/status")
def update_citizen_status(
    citizen_id: int,
    request: UserStatusUpdateRequest,
    current_user: Dict[str, Any] = Depends(require_admin_permission("citizens", "edit"))
):
    """Admin-only: Activate or deactivate a citizen account and revoke active sessions when deactivated."""
    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        u = cursor.execute("SELECT id, email, full_name, role FROM users WHERE id = ?;", (citizen_id,)).fetchone()
        if not u or u["role"] != "citizen":
            raise HTTPException(status_code=404, detail="Citizen account not found.")

        new_active = 1 if request.is_active else 0
        with conn:
            if new_active == 0:
                cursor.execute(
                    "UPDATE users SET is_active = 0, token_version = COALESCE(token_version, 1) + 1 WHERE id = ?;",
                    (citizen_id,)
                )
            else:
                cursor.execute("UPDATE users SET is_active = 1 WHERE id = ?;", (citizen_id,))
            _log_admin_audit(
                cursor,
                current_user,
                "CITIZEN_STATUS_UPDATED",
                target_user_id=citizen_id,
                target_email=u["email"],
                details=f"Set active={bool(new_active)}"
            )
        return {"success": True, "is_active": bool(new_active), "message": f"Citizen account '{u['full_name']}' is now {'Active' if new_active else 'Inactive'}."}
    finally:
        conn.close()


@router.post("/admin/citizens/{citizen_id}/reset-password")
def admin_reset_citizen_password(
    citizen_id: int,
    current_user: Dict[str, Any] = Depends(require_admin_permission("citizens", "edit"))
):
    """Admin-only: Generate a secure one-time temporary password for a citizen and invalidate prior sessions."""
    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        u = cursor.execute("SELECT id, email, full_name, role FROM users WHERE id = ?;", (citizen_id,)).fetchone()
        if not u or u["role"] != "citizen":
            raise HTTPException(status_code=404, detail="Citizen account not found.")

        temp_password = secrets.token_urlsafe(9)
        hashed = db.hash_password(temp_password)
        with conn:
            cursor.execute(
                "UPDATE users SET password_hash = ?, must_change_password = 1, token_version = COALESCE(token_version, 1) + 1 WHERE id = ?;",
                (hashed, citizen_id)
            )
            _log_admin_audit(
                cursor,
                current_user,
                "CITIZEN_PASSWORD_RESET",
                target_user_id=citizen_id,
                target_email=u["email"],
                details="Generated one-time temporary password"
            )
        return {
            "success": True,
            "temporary_password": temp_password,
            "message": f"Temporary password generated for {u['email']}. User must change password upon login."
        }
    finally:
        conn.close()


@router.post("/admin/workers")
def create_staff_worker(
    request: WorkerCreateRequest,
    current_user: Dict[str, Any] = Depends(require_admin_permission("workers", "create"))
):
    """Admin-only: Provision a new individual staff worker account with a secure one-time temporary credential."""
    clean_name = (request.full_name or "").strip()
    clean_email = (request.email or "").strip().lower()
    if len(clean_name) < 2:
        raise HTTPException(status_code=400, detail="Worker full name is required.")
    if "@" not in clean_email:
        raise HTTPException(status_code=400, detail="Valid work email address is required.")

    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        dup = cursor.execute("SELECT id FROM users WHERE LOWER(email) = LOWER(?);", (clean_email,)).fetchone()
        if dup:
            raise HTTPException(status_code=409, detail=f"An account with email '{clean_email}' already exists.")

        dept_code = None
        if request.department_code and request.department_code.strip():
            clean_code = _validate_dept_code(request.department_code)
            dept = cursor.execute(
                "SELECT department_code, status FROM departments WHERE UPPER(department_code) = UPPER(?);",
                (clean_code,)
            ).fetchone()
            if not dept:
                raise HTTPException(status_code=404, detail=f"Department '{clean_code}' does not exist.")
            if dept["status"] != "Active":
                raise HTTPException(status_code=400, detail=f"Department '{clean_code}' is Inactive.")
            dept_code = dept["department_code"]

        temp_password = secrets.token_urlsafe(9)
        hashed = db.hash_password(temp_password)
        now_str = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")
        with conn:
            new_id = db.insert_returning_id(cursor, """
            INSERT INTO users (email, password_hash, full_name, role, department, phone, is_active, must_change_password, token_version, created_at)
            VALUES (?, ?, ?, 'staff', ?, ?, 1, 1, 1, ?);
            """, (clean_email, hashed, clean_name, dept_code, (request.phone or "").strip() or None, now_str))
            _log_admin_audit(
                cursor,
                current_user,
                "STAFF_CREATED",
                target_user_id=new_id,
                target_email=clean_email,
                details=f"Department={dept_code or 'Unassigned'}"
            )
        return {
            "success": True,
            "worker_id": new_id,
            "email": clean_email,
            "department": dept_code,
            "temporary_password": temp_password,
            "message": f"Staff account created for {clean_name}."
        }
    finally:
        conn.close()


@router.put("/admin/workers/{worker_id}")
def update_staff_worker(
    worker_id: int,
    request: WorkerUpdateRequest,
    current_user: Dict[str, Any] = Depends(require_admin_permission("workers", "edit"))
):
    """Admin-only: Update worker full name, work email, and phone."""
    clean_name = (request.full_name or "").strip()
    clean_email = (request.email or "").strip().lower()
    if len(clean_name) < 2 or "@" not in clean_email:
        raise HTTPException(status_code=400, detail="Valid worker name and email are required.")

    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        w = cursor.execute("SELECT id, email, role FROM users WHERE id = ?;", (worker_id,)).fetchone()
        if not w or w["role"] != "staff":
            raise HTTPException(status_code=404, detail="Worker account not found.")

        dup = cursor.execute("SELECT id FROM users WHERE LOWER(email) = LOWER(?) AND id != ?;", (clean_email, worker_id)).fetchone()
        if dup:
            raise HTTPException(status_code=409, detail=f"Email '{clean_email}' is already used by another account.")

        with conn:
            cursor.execute(
                "UPDATE users SET full_name = ?, email = ?, phone = ? WHERE id = ?;",
                (clean_name, clean_email, (request.phone or "").strip() or None, worker_id)
            )
            _log_admin_audit(
                cursor,
                current_user,
                "STAFF_UPDATED",
                target_user_id=worker_id,
                target_email=clean_email,
                details=f"Updated name={clean_name}"
            )
        return {"success": True, "message": f"Worker '{clean_name}' updated."}
    finally:
        conn.close()


@router.patch("/admin/workers/{worker_id}/status")
def update_staff_worker_status(
    worker_id: int,
    request: UserStatusUpdateRequest,
    current_user: Dict[str, Any] = Depends(require_admin_permission("workers", "edit"))
):
    """Admin-only: Activate or deactivate a worker account."""
    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        w = cursor.execute("SELECT id, email, full_name, role FROM users WHERE id = ?;", (worker_id,)).fetchone()
        if not w or w["role"] != "staff":
            raise HTTPException(status_code=404, detail="Worker account not found.")

        new_active = 1 if request.is_active else 0
        with conn:
            if new_active == 0:
                cursor.execute(
                    "UPDATE users SET is_active = 0, token_version = COALESCE(token_version, 1) + 1 WHERE id = ?;",
                    (worker_id,)
                )
            else:
                cursor.execute("UPDATE users SET is_active = 1 WHERE id = ?;", (worker_id,))
            _log_admin_audit(
                cursor,
                current_user,
                "STAFF_STATUS_UPDATED",
                target_user_id=worker_id,
                target_email=w["email"],
                details=f"Set active={bool(new_active)}"
            )
        return {"success": True, "is_active": bool(new_active), "message": f"Worker '{w['full_name']}' is now {'Active' if new_active else 'Inactive'}."}
    finally:
        conn.close()


@router.post("/admin/workers/{worker_id}/reset-password")
def admin_reset_worker_password(
    worker_id: int,
    current_user: Dict[str, Any] = Depends(require_admin_permission("workers", "edit"))
):
    """Admin-only: Generate a secure one-time temporary password for a field worker."""
    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        w = cursor.execute("SELECT id, email, full_name, role FROM users WHERE id = ?;", (worker_id,)).fetchone()
        if not w or w["role"] != "staff":
            raise HTTPException(status_code=404, detail="Worker account not found.")

        temp_password = secrets.token_urlsafe(9)
        hashed = db.hash_password(temp_password)
        with conn:
            cursor.execute(
                "UPDATE users SET password_hash = ?, must_change_password = 1, token_version = COALESCE(token_version, 1) + 1 WHERE id = ?;",
                (hashed, worker_id)
            )
            _log_admin_audit(
                cursor,
                current_user,
                "STAFF_PASSWORD_RESET",
                target_user_id=worker_id,
                target_email=w["email"],
                details="Generated one-time temporary password"
            )
        return {
            "success": True,
            "temporary_password": temp_password,
            "message": f"Temporary password generated for {w['email']}."
        }
    finally:
        conn.close()


@router.get("/admin/account")
def get_admin_account_security(current_user: Dict[str, Any] = Depends(require_admin_permission("admin_accounts", "view"))):
    """Admin-only: Retrieve current admin profile, last login, and recent admin security audit logs."""
    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        u = cursor.execute(
            "SELECT id, email, full_name, role, last_login_at, created_at FROM users WHERE id = ?;",
            (current_user["id"],)
        ).fetchone()
        logs = [dict(r) for r in cursor.execute("""
        SELECT id, actor_email, action, target_email, details, created_at
        FROM admin_audit_logs
        ORDER BY created_at DESC, id DESC
        LIMIT 20;
        """).fetchall()]
        return {"account": dict(u) if u else current_user, "audit_logs": logs}
    finally:
        conn.close()


@router.put("/admin/account/email")
def update_admin_account_email(
    request: AdminEmailUpdateRequest,
    current_user: Dict[str, Any] = Depends(require_admin_permission("admin_accounts", "edit"))
):
    """Admin-only: Change own login email after verifying current password, rotating session tokens."""
    new_email = (request.new_email or "").strip().lower()
    if "@" not in new_email:
        raise HTTPException(status_code=400, detail="Valid new email address is required.")

    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        row = cursor.execute(
            "SELECT id, email, role, password_hash, token_version FROM users WHERE id = ?;",
            (current_user["id"],)
        ).fetchone()
        if not row or not db.verify_password(request.current_password, row["password_hash"]):
            raise HTTPException(status_code=400, detail="Current password is incorrect.")

        dup = cursor.execute("SELECT id FROM users WHERE LOWER(email) = LOWER(?) AND id != ?;", (new_email, row["id"])).fetchone()
        if dup:
            raise HTTPException(status_code=409, detail="This email address is already in use.")

        new_tv = (row["token_version"] or 1) + 1
        with conn:
            cursor.execute(
                "UPDATE users SET email = ?, token_version = ? WHERE id = ?;",
                (new_email, new_tv, row["id"])
            )
            _log_admin_audit(
                cursor,
                current_user,
                "ADMIN_EMAIL_UPDATED",
                target_user_id=row["id"],
                target_email=new_email,
                details=f"Changed from {row['email']} to {new_email}"
            )
        fresh_token = generate_token(row["id"], new_email, row["role"], token_version=new_tv)
        return {"success": True, "email": new_email, "token": fresh_token, "message": "Admin login email updated."}
    finally:
        conn.close()


@router.put("/admin/account/password")
def update_admin_account_password(
    request: AdminPasswordUpdateRequest,
    current_user: Dict[str, Any] = Depends(require_admin_permission("admin_accounts", "edit"))
):
    """Admin-only: Change own password after verifying current password, invalidating all prior tokens."""
    if len(request.new_password) < 8:
        raise HTTPException(status_code=400, detail="New Admin password must be at least 8 characters.")

    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        row = cursor.execute(
            "SELECT id, email, role, password_hash, token_version FROM users WHERE id = ?;",
            (current_user["id"],)
        ).fetchone()
        if not row or not db.verify_password(request.current_password, row["password_hash"]):
            raise HTTPException(status_code=400, detail="Current password is incorrect.")

        new_hash = db.hash_password(request.new_password)
        new_tv = (row["token_version"] or 1) + 1
        with conn:
            cursor.execute(
                "UPDATE users SET password_hash = ?, must_change_password = 0, token_version = ? WHERE id = ?;",
                (new_hash, new_tv, row["id"])
            )
            _log_admin_audit(
                cursor,
                current_user,
                "ADMIN_PASSWORD_UPDATED",
                target_user_id=row["id"],
                target_email=row["email"],
                details="Admin changed own password"
            )
        fresh_token = generate_token(row["id"], row["email"], row["role"], token_version=new_tv)
        return {"success": True, "token": fresh_token, "message": "Admin password updated successfully."}
    finally:
        conn.close()


@router.post("/admin/account/logout-all")
def admin_logout_all_sessions(current_user: Dict[str, Any] = Depends(require_admin_permission("admin_accounts", "edit"))):
    """Admin-only: Invalidate all active sessions for the current Admin account."""
    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        with conn:
            cursor.execute(
                "UPDATE users SET token_version = COALESCE(token_version, 1) + 1 WHERE id = ?;",
                (current_user["id"],)
            )
            _log_admin_audit(
                cursor,
                current_user,
                "ADMIN_LOGOUT_ALL_SESSIONS",
                target_user_id=current_user["id"],
                target_email=current_user["email"],
                details="Revoked all active sessions"
            )
        return {"success": True, "message": "All Admin sessions revoked."}
    finally:
        conn.close()


@router.get("/categories/mappings")
def get_category_department_mappings(
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """Return complaint category to department mappings with department status."""
    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        rows = cursor.execute("""
        SELECT m.id, m.category_name, m.department_code, m.updated_at,
               d.department_name, d.status as department_status
        FROM department_category_mappings m
        LEFT JOIN departments d ON UPPER(m.department_code) = UPPER(d.department_code)
        ORDER BY m.category_name ASC;
        """).fetchall()
        return {"mappings": [dict(r) for r in rows]}
    finally:
        conn.close()


LEGACY_NYC311_API_CATEGORIES = {
    "missed collection": ("Missed Collection", "DSNY", "Department of Sanitation"),
    "illegal dumping": ("Illegal Dumping", "DSNY", "Department of Sanitation"),
}


@router.get("/categories/available")
def get_available_citizen_categories(
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """
    Read-only endpoint for authenticated citizens/staff/admin returning canonical
    complaint categories with live database-backed availability and mapped Active
    department display names (exposes no contact/admin/worker PII).
    """
    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        rows = cursor.execute("""
        SELECT m.category_name, m.department_code, d.department_name, d.status as department_status
        FROM department_category_mappings m
        LEFT JOIN departments d ON UPPER(m.department_code) = UPPER(d.department_code);
        """).fetchall()
        map_by_cat = {str(r["category_name"]).strip().lower(): dict(r) for r in rows}

        categories = []
        available_count = 0
        for item in db.CANONICAL_CATEGORY_CATALOG:
            cat_key = item["category"].strip().lower()
            m = map_by_cat.get(cat_key)
            is_active = bool(m and m.get("department_code") and m.get("department_status") == "Active")
            if is_active:
                available_count += 1
                reason = None
                dept_code = m["department_code"]
                dept_name = m["department_name"]
            elif m and m.get("department_code"):
                reason = "INACTIVE_DEPARTMENT"
                dept_code = None
                dept_name = None
            else:
                reason = "UNMAPPED"
                dept_code = None
                dept_name = None

            categories.append({
                "category": item["category"],
                "details": item["details"],
                "available": is_active,
                "unavailable_reason": reason,
                "department_code": dept_code,
                "department_name": dept_name,
                "ml_agency": item["ml_agency"],
                "ml_agency_name": item["ml_agency_name"],
            })

        return {"categories": categories, "available_count": available_count}
    finally:
        conn.close()


def _resolve_category_routing(conn, raw_problem: str):
    """
    Validate submitted category against canonical taxonomy and resolve its Active
    mapped department from department_category_mappings + departments.
    Returns: (canonical_problem, mapped_dept_code, mapped_dept_name, ml_agency, ml_agency_name)
    """
    clean_prob = (raw_problem or "").strip()
    if not clean_prob:
        raise HTTPException(status_code=400, detail="Complaint category is required.")

    prob_key = clean_prob.lower()
    canonical_item = next(
        (c for c in db.CANONICAL_CATEGORY_CATALOG if c["category"].strip().lower() == prob_key),
        None
    )

    cursor = conn.cursor()
    m = cursor.execute("""
    SELECT m.category_name, m.department_code, d.department_name, d.status as department_status
    FROM department_category_mappings m
    LEFT JOIN departments d ON UPPER(m.department_code) = UPPER(d.department_code)
    WHERE UPPER(m.category_name) = UPPER(?);
    """, (clean_prob,)).fetchone()

    if canonical_item:
        canonical_name = canonical_item["category"]
        if not m or not m["department_code"]:
            raise HTTPException(
                status_code=400,
                detail=f"Complaint category '{canonical_name}' is currently unmapped and unavailable for new submissions."
            )
        if m["department_status"] != "Active":
            raise HTTPException(
                status_code=400,
                detail=f"The department mapped to '{canonical_name}' is currently inactive and not accepting new complaints."
            )
        return (
            canonical_name,
            m["department_code"],
            m["department_name"] or m["department_code"],
            canonical_item["ml_agency"],
            canonical_item["ml_agency_name"],
        )

    # Check if mapped explicitly or part of legacy NYC311 API regression fixtures
    if m and m["department_code"]:
        if m["department_status"] != "Active":
            raise HTTPException(
                status_code=400,
                detail=f"The department mapped to '{clean_prob}' is currently inactive."
            )
        return (
            m["category_name"],
            m["department_code"],
            m["department_name"] or m["department_code"],
            m["department_code"],
            m["department_name"] or m["department_code"],
        )

    if prob_key in LEGACY_NYC311_API_CATEGORIES:
        canon, ml_ag, ml_ag_name = LEGACY_NYC311_API_CATEGORIES[prob_key]
        dept_row = cursor.execute(
            "SELECT department_code, department_name, status FROM departments WHERE UPPER(department_code) = UPPER(?);",
            (ml_ag,)
        ).fetchone()
        if not dept_row or dept_row["status"] != "Active":
            raise HTTPException(
                status_code=400,
                detail=f"The department handling '{canon}' is currently inactive."
            )
        return (canon, dept_row["department_code"], dept_row["department_name"], ml_ag, ml_ag_name)

    raise HTTPException(
        status_code=400,
        detail=f"Unsupported complaint category '{clean_prob}'. Please select an available category."
    )


@router.put("/admin/categories/mappings")
def update_category_department_mapping(
    request: CategoryMappingUpdateRequest,
    current_user: Dict[str, Any] = Depends(require_admin_permission("category_mapping", "edit"))
):
    """Admin-only: Map or unmap a complaint category to an Active municipal department."""
    clean_cat = (request.category_name or "").strip()
    if len(clean_cat) < 2:
        raise HTTPException(status_code=400, detail="Category name is required.")

    now_str = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")
    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        clean_code = (request.department_code or "").strip().upper()
        if not clean_code:
            with conn:
                cursor.execute(
                    "DELETE FROM department_category_mappings WHERE UPPER(category_name) = UPPER(?);",
                    (clean_cat,)
                )
            return {"success": True, "category_name": clean_cat, "department_code": None, "message": f"Mapping cleared for '{clean_cat}'."}

        dept = cursor.execute(
            "SELECT department_code, department_name, status FROM departments WHERE UPPER(department_code) = UPPER(?);",
            (clean_code,)
        ).fetchone()
        if not dept:
            raise HTTPException(status_code=404, detail=f"Department '{clean_code}' not found.")
        if dept["status"] != "Active":
            raise HTTPException(status_code=400, detail=f"Cannot map category to Inactive department '{dept['department_name']}'.")

        canonical_code = dept["department_code"]
        with conn:
            existing = cursor.execute(
                "SELECT id FROM department_category_mappings WHERE UPPER(category_name) = UPPER(?);",
                (clean_cat,)
            ).fetchone()
            if existing:
                cursor.execute("""
                UPDATE department_category_mappings
                SET department_code = ?, updated_at = ?, updated_by = ?
                WHERE id = ?;
                """, (canonical_code, now_str, current_user["id"], existing["id"]))
            else:
                cursor.execute("""
                INSERT INTO department_category_mappings (category_name, department_code, updated_at, updated_by)
                VALUES (?, ?, ?, ?);
                """, (clean_cat, canonical_code, now_str, current_user["id"]))

        return {
            "success": True,
            "category_name": clean_cat,
            "department_code": canonical_code,
            "department_name": dept["department_name"],
            "message": f"Category '{clean_cat}' mapped to {dept['department_name']} ({canonical_code})."
        }
    finally:
        conn.close()


@router.get("/staff-list")
def get_staff_list(
    department: Optional[str] = Query(None, description="Filter staff by municipal department code"),
    current_user: Dict[str, Any] = Depends(require_role(["admin", "staff", "department"]))
):
    """Retrieve list of staff members with their departments and active ticket load, optionally filtered by department."""
    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        where_clauses = ["u.role IN ('staff', 'admin')"]
        params = []
        if current_user["role"] == "department":
            dept_code = (current_user.get("department") or "").strip().upper()
            if department and department != "ALL" and department.strip().upper() != dept_code:
                raise HTTPException(status_code=403, detail="Access denied: you can only view staff in your own department.")
            where_clauses.append("UPPER(u.department) = ?")
            params.append(dept_code)
        elif department and department != "ALL":
            where_clauses.append("u.department = ?")
            params.append(department)

        where_sql = "WHERE " + " AND ".join(where_clauses)

        cursor.execute(f"""
        SELECT u.id, u.full_name, u.email, u.department, u.role, u.phone,
               count(c.id) as active_ticket_count
        FROM users u
        LEFT JOIN complaints c ON c.assigned_staff_id = u.id AND c.status IN ('Assigned', 'In Progress', 'On Hold')
        {where_sql}
        GROUP BY u.id
        ORDER BY u.department, u.full_name;
        """, params)
        rows = [dict(r) for r in cursor.fetchall()]
        return {"staff": rows}
    finally:
        conn.close()


@router.get("/geocoding/autocomplete")
def get_address_autocomplete(
    query: str = Query(..., min_length=2, description="Search text for NYC address autocomplete"),
    borough: Optional[str] = Query(None, description="Optional borough code or name to filter suggestions")
):
    """
    Secure backend proxy for NYC address geocoding autocomplete.
    Uses NYC Planning Labs Geosearch with fallback to OpenStreetMap Nominatim.
    Protects client privacy and enforces bounds within New York City.
    """
    suggestions = geocode_autocomplete(query, borough)
    return {"suggestions": suggestions}


@router.get("/geocoding/reverse")
def get_reverse_geocoding(
    lat: float = Query(..., ge=-90.0, le=90.0, description="Latitude of detected device position"),
    lon: float = Query(..., ge=-180.0, le=180.0, description="Longitude of detected device position")
):
    """
    Secure backend proxy for NYC GPS coordinate reverse geocoding.
    Resolves latitude and longitude to a human-readable street address, borough, and ZIP code.
    Validates coordinates within NYC metropolitan boundary and caches results.
    """
    result = reverse_geocode(lat, lon)
    return result


@router.get("/config/geolocation")
def read_geolocation_config():
    """Return configurable GPS verification distance and accuracy thresholds."""
    return get_geolocation_config()


@router.post("/complaints/check-duplicate")
def check_complaint_duplicate(
    request: DuplicateCheckRequest,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """
    Privacy-preserving pre-submission duplicate detection advisory.
    Returns matching active tickets within NYC (distance <= 150m or normalized address match within 72h).
    Strictly contains ZERO citizen PII (no names, emails, phones, or user IDs).
    """
    conn = db.get_db_connection()
    try:
        candidates = find_duplicate_candidates(conn, request.dict())
        return {
            "has_duplicates": len(candidates) > 0,
            "count": len(candidates),
            "candidates": candidates
        }
    finally:
        conn.close()


# --------------------------------------------------
# 2. COMPLAINT SUBMISSION (CITIZEN -> AI -> PERSISTENCE)
# --------------------------------------------------

@router.post("/complaints")
def submit_new_complaint(
    request: ComplaintCreateRequest,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """
    Citizen submits a new complaint:
    1. Validates required attributes
    2. Runs LightGBM prediction model for resolution estimation
    3. Generates unique reference code (NYC-2026-XXXXX)
    4. Persists complaint and prediction association in operational database
    5. Records initial timeline event and sends confirmation notification
    """
    now = datetime.utcnow()
    now_str = now.strftime("%Y-%m-%d %H:%M:%S")

    # Generate unique 5-char random hex reference
    ref_token = secrets.token_hex(3).upper()[:5]
    reference_no = f"NYC-{now.year}-{ref_token}"

    # Safe address normalization and optional ZIP handling
    normalized_addr = normalize_address(request.incident_address)
    clean_zip = (request.incident_zip or "").strip()

    # Determine coordinate validity and provenance (Never invent fallback coordinates in DB!)
    db_captured_at = None
    db_formatted_addr = (request.formatted_address or "").strip() or None
    if request.latitude is not None or request.longitude is not None or request.gps_accuracy is not None:
        try:
            db_lat, db_lon, db_accuracy, db_captured_at = validate_gps_payload(
                request.latitude,
                request.longitude,
                request.gps_accuracy,
                request.location_captured_at,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

        if db_lat is not None and db_lon is not None:
            db_source = request.location_source if request.location_source in ("DEVICE_GPS", "GEOCODER", "MANUAL") else ("DEVICE_GPS" if db_accuracy is not None else "GEOCODER")
            # Decouple ML model: use genuine coordinates if within NYC; otherwise use borough centroid
            # so the NYC-trained model never receives extreme out-of-distribution coordinates
            if is_within_nyc(db_lat, db_lon):
                model_lat = db_lat
                model_lon = db_lon
            else:
                model_lat, model_lon = get_borough_centroid(request.borough)
        else:
            db_source = "MANUAL"
            model_lat, model_lon = get_borough_centroid(request.borough)
    else:
        # Coordinates unverified or omitted: store as NULL in operational database
        db_lat = None
        db_lon = None
        db_source = "MANUAL"
        db_accuracy = None
        # For ML prediction ONLY: provide borough centroid so model pipeline receives valid floats
        model_lat, model_lon = get_borough_centroid(request.borough)

    # Resolve canonical category and active department mapping on server (never trust client agency)
    route_conn = db.get_db_connection()
    try:
        canonical_problem, mapped_dept_code, mapped_dept_name, ml_agency, ml_agency_name = _resolve_category_routing(
            route_conn, request.problem
        )
    finally:
        route_conn.close()

    # Prepare model input schema (LightGBM always receives canonical NYC 311 category & agency)
    model_payload = {
        "Problem (formerly Complaint Type)": canonical_problem,
        "Problem Detail (formerly Descriptor)": request.problem_detail or "General",
        "Agency": ml_agency,
        "Agency Name": ml_agency_name,
        "Borough": request.borough.upper(),
        "Location Type": request.location_type or "Street/Sidewalk",
        "Incident Zip": clean_zip if clean_zip else "UNKNOWN",
        "City": request.city or ("NEW YORK" if request.borough.upper() == "MANHATTAN" else request.borough.upper()),
        "Community Board": request.community_board or "01 MANHATTAN",
        "Council District": request.council_district or 1,
        "Police Precinct": request.police_precinct or "1",
        "Open Data Channel Type": "ONLINE",
        "Latitude": float(model_lat),
        "Longitude": float(model_lon),
        "Created Date": now_str
    }

    # Execute LightGBM model prediction if predictor is available
    pred_days = 1.0
    pred_hours = 24.0
    model_version = "LightGBM_L2"

    if _predictor_fn:
        try:
            pred_result = _predictor_fn(model_payload)
            pred_days = float(pred_result.get("predicted_resolution_days", 1.0))
            pred_hours = float(pred_result.get("predicted_resolution_hours", 24.0))
            model_version = pred_result.get("model", "LightGBM_L2")
        except Exception as e:
            # Fall back to heuristic average while logging
            print(f"[OperationalRouter] Predictor warning: {e}. Defaulting to initial heuristic.")

    # Compute transparent rule-based municipal triage recommendation
    suggested_priority, triage_reason = compute_suggested_priority(
        request.problem,
        request.problem_detail or "General",
        request.description,
        pred_hours
    )

    # Check for idempotent duplicate submission retry within 60 seconds
    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        cursor.execute("""
        SELECT id, reference_no, predicted_duration_days, predicted_duration_hours,
               prediction_model_version, suggested_priority, priority
        FROM complaints
        WHERE citizen_id = ?
          AND problem = ?
          AND incident_address = ?
          AND incident_zip = ?
          AND created_at >= datetime(?, '-60 seconds');
        """, (current_user["id"], request.problem, request.incident_address, clean_zip, now_str))
        existing_sub = cursor.fetchone()
        if existing_sub:
            return {
                "success": True,
                "reference_no": existing_sub["reference_no"],
                "complaint_id": existing_sub["id"],
                "predicted_duration_days": existing_sub["predicted_duration_days"],
                "predicted_duration_hours": existing_sub["predicted_duration_hours"],
                "model_version": existing_sub["prediction_model_version"],
                "suggested_priority": existing_sub["suggested_priority"],
                "priority": existing_sub["priority"],
                "triage_reason": "Idempotent submission recovery (duplicate retry within 60s detected).",
                "message": "Complaint already registered. Returned existing operational tracking reference."
            }

        with conn:
            comp_city, comp_ward = rs.resolve_complaint_jurisdiction(db_lat, db_lon)
            complaint_id = db.insert_returning_id(cursor, """
            INSERT INTO complaints (
                reference_no, citizen_id, problem, problem_detail, agency, agency_name,
                borough, incident_zip, incident_address, location_type, description,
                evidence_url, latitude, longitude, location_source, gps_accuracy,
                location_captured_at, formatted_address, normalized_address,
                city, ward,
                status, suggested_priority, priority,
                priority_override_reason, assigned_department,
                predicted_duration_days, predicted_duration_hours, prediction_model_version,
                prediction_timestamp, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Submitted', ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?);
            """, (
                reference_no,
                current_user["id"],
                canonical_problem,
                request.problem_detail or "General",
                mapped_dept_code,
                mapped_dept_name,
                request.borough.upper(),
                clean_zip,
                request.incident_address,
                request.location_type or "Street/Sidewalk",
                request.description,
                request.evidence_url,
                db_lat,
                db_lon,
                db_source,
                db_accuracy,
                db_captured_at,
                db_formatted_addr,
                normalized_addr,
                comp_city,
                comp_ward,
                suggested_priority,
                suggested_priority,
                mapped_dept_code,
                pred_days,
                pred_hours,
                model_version,
                now_str,
                now_str,
                now_str
            ))

            # Record pending civic reward points on valid complaint submission
            rs.record_pending_submission_points(
                conn,
                complaint_id=complaint_id,
                citizen_id=current_user["id"],
                reference_no=reference_no,
                borough=request.borough,
                civic_category=request.problem,
                city=comp_city,
                ward=comp_ward,
            )

            # Initial audit history event
            history_comment = f"Complaint registered via citizen portal. ML turnaround estimate: {pred_hours:.1f} hrs. Triage recommendation: {suggested_priority} ({triage_reason})."
            cursor.execute("""
            INSERT INTO complaint_history (
                complaint_id, actor_id, actor_name, actor_role, from_status, to_status, action, comment, is_public, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?);
            """, (
                complaint_id,
                current_user["id"],
                current_user["full_name"],
                current_user["role"],
                "Submitted",
                "Submitted",
                "Submitted",
                history_comment,
                now_str
            ))

            # Send notification to citizen
            cursor.execute("""
            INSERT INTO notifications (user_id, complaint_id, title, message, created_at)
            VALUES (?, ?, ?, ?, ?);
            """, (
                current_user["id"],
                complaint_id,
                f"Complaint {reference_no} Received",
                f"Your request has been logged. Expected resolution estimate: ~{pred_hours:.1f} hours ({suggested_priority} priority).",
                now_str
            ))

            # Check and register cross-citizen duplicate candidates for admin oversight
            candidate_payload = {
                "incident_address": request.incident_address,
                "normalized_address": normalized_addr,
                "problem": request.problem,
                "problem_detail": request.problem_detail or "General",
                "borough": request.borough.upper(),
                "latitude": db_lat,
                "longitude": db_lon
            }
            dup_candidates = find_duplicate_candidates(conn, candidate_payload, current_complaint_id=complaint_id)
            if dup_candidates:
                record_duplicate_candidates(conn, complaint_id, dup_candidates)

        return {
            "success": True,
            "reference_no": reference_no,
            "complaint_id": complaint_id,
            "predicted_duration_days": pred_days,
            "predicted_duration_hours": pred_hours,
            "model_version": model_version,
            "suggested_priority": suggested_priority,
            "priority": suggested_priority,
            "triage_reason": triage_reason,
            "location_source": db_source,
            "latitude": db_lat,
            "longitude": db_lon,
            "normalized_address": normalized_addr,
            "duplicate_candidates_count": len(dup_candidates),
            "message": "Complaint successfully registered with operational tracking."
        }
    finally:
        conn.close()


@router.post("/complaints/submit-with-evidence")
async def submit_complaint_with_evidence(
    request: Request,
    current_user: Dict[str, Any] = Depends(require_role(["citizen"]))
):
    """
    Atomic citizen complaint submission with mandatory 2–5 BEFORE evidence photographs.
    Validates complaint fields AND all images before creating any database record,
    preventing incomplete complaints without required photos.
    Includes 60-second idempotent retry protection.
    """
    fields, raw_files = await read_validated_evidence_request(request)

    if len(raw_files) < MIN_EVIDENCE_FILES:
        raise HTTPException(
            status_code=400,
            detail=f"At least {MIN_EVIDENCE_FILES} valid problem photographs are required to submit a complaint."
        )
    if len(raw_files) > MAX_EVIDENCE_FILES:
        raise HTTPException(
            status_code=400,
            detail=f"Maximum {MAX_EVIDENCE_FILES} problem images allowed per complaint."
        )

    # Validate all image binaries and per-photo capture metadata BEFORE creating any complaint record
    validated_files = []
    for f in raw_files:
        file_data, ext, mime_type = validate_and_sanitize_image(f)
        clean_name = os.path.basename(f.get("filename") or f"photo{ext}")
        validated_files.append({
            "data": file_data,
            "size": len(file_data),
            "ext": ext,
            "mime_type": mime_type,
            "original_filename": clean_name,
        })
    photo_meta_list = parse_and_validate_photo_metadata(fields, len(validated_files))

    # Parse and validate complaint metadata using ComplaintCreateRequest
    def _opt_float(val):
        if val is None or val == "" or val == "null":
            return None
        return float(val)

    def _opt_int(val):
        if val is None or val == "" or val == "null":
            return None
        return int(val)

    try:
        comp_req = ComplaintCreateRequest(
            problem=(fields.get("problem") or "").strip(),
            problem_detail=(fields.get("problem_detail") or "General").strip() or "General",
            agency=(fields.get("agency") or "DSNY").strip() or "DSNY",
            agency_name=(fields.get("agency_name") or "Department of Sanitation").strip() or "Department of Sanitation",
            borough=(fields.get("borough") or "MANHATTAN").strip(),
            incident_zip=(fields.get("incident_zip") or "").strip(),
            incident_address=(fields.get("incident_address") or "").strip(),
            location_type=(fields.get("location_type") or "Street/Sidewalk").strip() or "Street/Sidewalk",
            description=(fields.get("description") or "").strip(),
            latitude=_opt_float(fields.get("latitude")),
            longitude=_opt_float(fields.get("longitude")),
            location_source=(fields.get("location_source") or "MANUAL").strip() or "MANUAL",
            gps_accuracy=_opt_float(fields.get("gps_accuracy")),
            location_captured_at=fields.get("location_captured_at") or None,
            formatted_address=fields.get("formatted_address") or None,
            city=fields.get("city") or None,
            community_board=fields.get("community_board") or None,
            council_district=_opt_int(fields.get("council_district")),
            police_precinct=fields.get("police_precinct") or None,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid complaint payload: {str(exc)}")

    now = datetime.utcnow()
    now_str = now.strftime("%Y-%m-%d %H:%M:%S")
    ref_token = secrets.token_hex(3).upper()[:5]
    reference_no = f"NYC-{now.year}-{ref_token}"

    normalized_addr = normalize_address(comp_req.incident_address)
    clean_zip = (comp_req.incident_zip or "").strip()

    db_captured_at = None
    db_formatted_addr = (comp_req.formatted_address or "").strip() or None
    if comp_req.latitude is not None or comp_req.longitude is not None or comp_req.gps_accuracy is not None:
        try:
            db_lat, db_lon, db_accuracy, db_captured_at = validate_gps_payload(
                comp_req.latitude,
                comp_req.longitude,
                comp_req.gps_accuracy,
                comp_req.location_captured_at,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

        if db_lat is not None and db_lon is not None:
            db_source = comp_req.location_source if comp_req.location_source in ("DEVICE_GPS", "GEOCODER", "MANUAL") else ("DEVICE_GPS" if db_accuracy is not None else "GEOCODER")
            model_lat, model_lon = (db_lat, db_lon) if is_within_nyc(db_lat, db_lon) else get_borough_centroid(comp_req.borough)
        else:
            db_source = "MANUAL"
            model_lat, model_lon = get_borough_centroid(comp_req.borough)
    else:
        db_lat = None
        db_lon = None
        db_source = "MANUAL"
        db_accuracy = None
        model_lat, model_lon = get_borough_centroid(comp_req.borough)

    route_conn = db.get_db_connection()
    try:
        canonical_problem, mapped_dept_code, mapped_dept_name, ml_agency, ml_agency_name = _resolve_category_routing(
            route_conn, comp_req.problem
        )
    finally:
        route_conn.close()

    model_payload = {
        "Problem (formerly Complaint Type)": canonical_problem,
        "Problem Detail (formerly Descriptor)": comp_req.problem_detail or "General",
        "Agency": ml_agency,
        "Agency Name": ml_agency_name,
        "Borough": comp_req.borough.upper(),
        "Location Type": comp_req.location_type or "Street/Sidewalk",
        "Incident Zip": clean_zip if clean_zip else "UNKNOWN",
        "City": comp_req.city or ("NEW YORK" if comp_req.borough.upper() == "MANHATTAN" else comp_req.borough.upper()),
        "Community Board": comp_req.community_board or "01 MANHATTAN",
        "Council District": comp_req.council_district or 1,
        "Police Precinct": comp_req.police_precinct or "1",
        "Open Data Channel Type": "ONLINE",
        "Latitude": float(model_lat),
        "Longitude": float(model_lon),
        "Created Date": now_str,
    }

    pred_days = 1.0
    pred_hours = 24.0
    model_version = "LightGBM_L2"
    if _predictor_fn:
        try:
            pred_result = _predictor_fn(model_payload)
            pred_days = float(pred_result.get("predicted_resolution_days", 1.0))
            pred_hours = float(pred_result.get("predicted_resolution_hours", 24.0))
            model_version = pred_result.get("model", "LightGBM_L2")
        except Exception as e:
            print(f"[OperationalRouter] Predictor warning: {e}. Defaulting to initial heuristic.")

    suggested_priority, triage_reason = compute_suggested_priority(
        comp_req.problem,
        comp_req.problem_detail or "General",
        comp_req.description,
        pred_hours,
    )

    conn = db.get_db_connection()
    saved_disk_paths: List[Path] = []
    try:
        cursor = conn.cursor()
        # 60-second idempotency check
        existing_sub = cursor.execute("""
        SELECT id, reference_no, predicted_duration_days, predicted_duration_hours,
               prediction_model_version, suggested_priority, priority,
               location_source, latitude, longitude, normalized_address
        FROM complaints
        WHERE citizen_id = ?
          AND problem = ?
          AND incident_address = ?
          AND incident_zip = ?
          AND created_at >= datetime(?, '-60 seconds');
        """, (current_user["id"], comp_req.problem, comp_req.incident_address, clean_zip, now_str)).fetchone()

        if existing_sub:
            existing_ev = cursor.execute(
                "SELECT id FROM complaint_evidence WHERE complaint_id = ? AND evidence_stage = 'CITIZEN_BEFORE' ORDER BY id ASC;",
                (existing_sub["id"],),
            ).fetchall()
            return {
                "success": True,
                "reference_no": existing_sub["reference_no"],
                "complaint_id": existing_sub["id"],
                "predicted_duration_days": existing_sub["predicted_duration_days"],
                "predicted_duration_hours": existing_sub["predicted_duration_hours"],
                "model_version": existing_sub["prediction_model_version"],
                "suggested_priority": existing_sub["suggested_priority"],
                "priority": existing_sub["priority"],
                "location_source": existing_sub["location_source"],
                "latitude": existing_sub["latitude"],
                "longitude": existing_sub["longitude"],
                "normalized_address": existing_sub["normalized_address"],
                "evidence_ids": [r["id"] for r in existing_ev],
                "uploaded_photos_count": len(existing_ev),
                "triage_reason": "Idempotent submission recovery (duplicate retry within 60s detected).",
                "message": "Complaint and required BEFORE photos already registered.",
            }

        saved_disk_paths, saved_file_records = save_validated_evidence_files(reference_no, validated_files)

        with conn:
            cursor = conn.cursor()
            comp_city, comp_ward = rs.resolve_complaint_jurisdiction(db_lat, db_lon)
            complaint_id = db.insert_returning_id(cursor, """
            INSERT INTO complaints (
                reference_no, citizen_id, problem, problem_detail, agency, agency_name,
                borough, incident_zip, incident_address, location_type, description,
                evidence_url, latitude, longitude, location_source, gps_accuracy,
                location_captured_at, formatted_address, normalized_address,
                city, ward,
                status, suggested_priority, priority,
                priority_override_reason, assigned_department,
                predicted_duration_days, predicted_duration_hours, prediction_model_version,
                prediction_timestamp, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Submitted', ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?);
            """, (
                reference_no,
                current_user["id"],
                canonical_problem,
                comp_req.problem_detail or "General",
                mapped_dept_code,
                mapped_dept_name,
                comp_req.borough.upper(),
                clean_zip,
                comp_req.incident_address,
                comp_req.location_type or "Street/Sidewalk",
                comp_req.description,
                db_lat,
                db_lon,
                db_source,
                db_accuracy,
                db_captured_at,
                db_formatted_addr,
                normalized_addr,
                comp_city,
                comp_ward,
                suggested_priority,
                suggested_priority,
                mapped_dept_code,
                pred_days,
                pred_hours,
                model_version,
                now_str,
                now_str,
                now_str,
            ))

            evidence_ids = []
            for idx, srec in enumerate(saved_file_records):
                pm = photo_meta_list[idx] if idx < len(photo_meta_list) else {}
                ev_id = db.insert_returning_id(cursor, """
                INSERT INTO complaint_evidence (
                    complaint_id, uploader_id, uploader_role, file_path, stored_filename,
                    original_filename, file_size, content_type, evidence_type, evidence_stage,
                    latitude, longitude, gps_accuracy, location_source,
                    capture_source, device_capture_timestamp, server_received_at, is_watermarked, gps_metadata_status,
                    notes, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'INITIAL', 'CITIZEN_BEFORE', ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?);
                """, (
                    complaint_id,
                    current_user["id"],
                    current_user.get("role", "citizen"),
                    srec["disk_path"],
                    srec["stored_filename"],
                    srec["original_filename"],
                    srec["file_size"],
                    srec["content_type"],
                    pm.get("latitude"),
                    pm.get("longitude"),
                    pm.get("gps_accuracy"),
                    pm.get("location_source", "GALLERY_UPLOAD"),
                    pm.get("capture_source", "GALLERY_UPLOAD"),
                    pm.get("device_capture_timestamp"),
                    now_str,
                    pm.get("is_watermarked", 0),
                    pm.get("gps_metadata_status", "GALLERY_NO_GPS"),
                    now_str,
                ))
                evidence_ids.append(ev_id)

            rs.record_pending_submission_points(
                conn,
                complaint_id=complaint_id,
                citizen_id=current_user["id"],
                reference_no=reference_no,
                borough=comp_req.borough,
                civic_category=comp_req.problem,
                city=comp_city,
                ward=comp_ward,
            )

            history_comment = (
                f"Complaint registered via citizen portal with {len(saved_file_records)} BEFORE photo(s). "
                f"ML turnaround estimate: {pred_hours:.1f} hrs. Triage recommendation: {suggested_priority} ({triage_reason})."
            )
            cursor.execute("""
            INSERT INTO complaint_history (
                complaint_id, actor_id, actor_name, actor_role, from_status, to_status, action, comment, is_public, created_at
            ) VALUES (?, ?, ?, ?, 'Submitted', 'Submitted', 'Submitted', ?, 1, ?);
            """, (
                complaint_id,
                current_user["id"],
                current_user["full_name"],
                current_user["role"],
                history_comment,
                now_str,
            ))

            cursor.execute("""
            INSERT INTO notifications (user_id, complaint_id, title, message, created_at)
            VALUES (?, ?, ?, ?, ?);
            """, (
                current_user["id"],
                complaint_id,
                f"Complaint {reference_no} Received",
                f"Your request and {len(saved_file_records)} problem photos have been logged. Expected resolution estimate: ~{pred_hours:.1f} hours.",
                now_str,
            ))

            candidate_payload = {
                "incident_address": comp_req.incident_address,
                "normalized_address": normalized_addr,
                "problem": comp_req.problem,
                "problem_detail": comp_req.problem_detail or "General",
                "borough": comp_req.borough.upper(),
                "latitude": db_lat,
                "longitude": db_lon,
            }
            dup_candidates = find_duplicate_candidates(conn, candidate_payload, current_complaint_id=complaint_id)
            if dup_candidates:
                record_duplicate_candidates(conn, complaint_id, dup_candidates)

        return {
            "success": True,
            "reference_no": reference_no,
            "complaint_id": complaint_id,
            "predicted_duration_days": pred_days,
            "predicted_duration_hours": pred_hours,
            "model_version": model_version,
            "suggested_priority": suggested_priority,
            "priority": suggested_priority,
            "triage_reason": triage_reason,
            "location_source": db_source,
            "latitude": db_lat,
            "longitude": db_lon,
            "normalized_address": normalized_addr,
            "duplicate_candidates_count": len(dup_candidates),
            "evidence_ids": evidence_ids,
            "uploaded_photos_count": len(saved_file_records),
            "message": "Complaint and required BEFORE photos registered successfully.",
        }
    except Exception:
        _cleanup_saved_paths(saved_disk_paths)
        raise
    finally:
        conn.close()


# --------------------------------------------------
# 3. COMPLAINTS QUEUE & DETAIL (ROLE-BASED)
# --------------------------------------------------

@router.get("/complaints")
def list_operational_complaints(
    status: Optional[str] = None,
    priority: Optional[str] = None,
    department: Optional[str] = None,
    search: Optional[str] = None,
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """
    Retrieve operational complaints according to role:
    - Citizen: views own complaints
    - Staff: views complaints assigned to them or their department
    - Admin: views all platform complaints
    """
    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        where_clauses = []
        params = []

        # Role-based scoping & granular Admin permission check
        if current_user["role"] == "admin" and not has_admin_permission(current_user, "complaints", "view"):
            raise HTTPException(status_code=403, detail="Access forbidden: missing required permission 'complaints:view'.")
        if current_user["role"] == "citizen":
            where_clauses.append("c.citizen_id = ?")
            params.append(current_user["id"])
        elif current_user["role"] == "staff":
            user_dept = current_user.get("department") or ""
            where_clauses.append("(c.assigned_staff_id = ? OR c.assigned_department = ?)")
            params.extend([current_user["id"], user_dept])
        elif current_user["role"] == "department":
            dept_code = (current_user.get("department") or "").strip().upper()
            if department and department != "ALL" and department.strip().upper() != dept_code:
                raise HTTPException(status_code=403, detail="Access denied: you can only view complaints for your own department.")
            where_clauses.append("UPPER(c.assigned_department) = ?")
            params.append(dept_code)

        # Filters
        if status and status != "ALL":
            where_clauses.append("c.status = ?")
            params.append(status)
        if priority and priority != "ALL":
            where_clauses.append("c.priority = ?")
            params.append(priority)
        if department and department != "ALL":
            where_clauses.append("c.assigned_department = ?")
            params.append(department)
        if search and search.strip():
            term = f"%{search.strip()}%"
            where_clauses.append("(c.reference_no LIKE ? OR c.problem LIKE ? OR c.incident_address LIKE ? OR c.incident_zip LIKE ?)")
            params.extend([term, term, term, term])

        where_sql = ("WHERE " + " AND ".join(where_clauses)) if where_clauses else ""

        # Count total
        count_query = f"SELECT count(*) FROM complaints c {where_sql};"
        cursor.execute(count_query, params)
        total_records = cursor.fetchone()[0]

        # Query records
        data_query = f"""
        SELECT c.*, 
               u.full_name as citizen_name,
               u.email as citizen_email,
               s.full_name as assigned_staff_name
        FROM complaints c
        LEFT JOIN users u ON c.citizen_id = u.id
        LEFT JOIN users s ON c.assigned_staff_id = s.id
        {where_sql}
        ORDER BY c.created_at DESC
        LIMIT ? OFFSET ?;
        """
        cursor.execute(data_query, params + [limit, offset])
        rows = [dict(r) for r in cursor.fetchall()]

        return {
            "total": total_records,
            "limit": limit,
            "offset": offset,
            "complaints": rows
        }
    finally:
        conn.close()


@router.get("/complaints/{reference_no}")
def get_complaint_detail(
    reference_no: str,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """
    Retrieve single complaint details and audit timeline with strict role & ownership isolation.
    - Citizen: own complaints only (403 otherwise)
    - Staff: assigned complaint or own department only (403 otherwise)
    - Department: own department only (403 otherwise)
    - Admin: requires 'complaints:view'
    - Super Admin: unrestricted
    """
    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        cursor.execute("""
        SELECT c.*,
               u.full_name as citizen_name,
               u.email as citizen_email,
               u.phone as citizen_phone,
               s.full_name as assigned_staff_name,
               s.email as assigned_staff_email
        FROM complaints c
        LEFT JOIN users u ON c.citizen_id = u.id
        LEFT JOIN users s ON c.assigned_staff_id = s.id
        WHERE c.reference_no = ?;
        """, (reference_no,))
        row = cursor.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail=f"Complaint '{reference_no}' not found.")

        complaint = dict(row)
        user_role = current_user.get("role")

        if user_role == "citizen":
            if complaint["citizen_id"] != current_user["id"]:
                raise HTTPException(status_code=403, detail="Access denied: you can only view your own complaints.")
        elif user_role == "staff":
            staff_dept = (current_user.get("department") or "").strip().upper()
            comp_dept = (complaint.get("assigned_department") or "").strip().upper()
            if complaint.get("assigned_staff_id") != current_user["id"] and (not staff_dept or comp_dept != staff_dept):
                raise HTTPException(status_code=403, detail="Access denied: complaint is outside your assigned department.")
        elif user_role == "department":
            dept_code = (current_user.get("department") or "").strip().upper()
            if (complaint.get("assigned_department") or "").strip().upper() != dept_code:
                raise HTTPException(status_code=403, detail="Access denied: complaint belongs to another department.")
        elif user_role == "admin":
            if not has_admin_permission(current_user, "complaints", "view"):
                raise HTTPException(status_code=403, detail="Access forbidden: missing required permission 'complaints:view'.")

        # Fetch history events
        is_staff_or_admin = current_user and current_user["role"] in ("staff", "department", "admin", "super_admin")
        if is_staff_or_admin:
            cursor.execute("""
            SELECT id, actor_name, actor_role, from_status, to_status, action, comment, is_public, created_at
            FROM complaint_history
            WHERE complaint_id = ?
            ORDER BY created_at ASC;
            """, (complaint["id"],))
        else:
            cursor.execute("""
            SELECT id, actor_name, actor_role, from_status, to_status, action, comment, is_public, created_at
            FROM complaint_history
            WHERE complaint_id = ? AND is_public = 1
            ORDER BY created_at ASC;
            """, (complaint["id"],))

        history = [dict(h) for h in cursor.fetchall()]

        # Fetch feedback if available
        cursor.execute("SELECT rating, feedback_text, created_at FROM complaint_feedback WHERE complaint_id = ?;", (complaint["id"],))
        fb = cursor.fetchone()
        feedback = dict(fb) if fb else None

        # Fetch evidence if staff/admin or if user is the complaint's citizen
        evidence = []
        before_evidence = []
        after_evidence = []
        can_view_evidence = is_staff_or_admin or (current_user and current_user["id"] == complaint["citizen_id"])
        if can_view_evidence:
            cursor.execute("""
            SELECT e.id, e.complaint_id, e.uploader_id, COALESCE(e.uploader_role, u.role) as uploader_role,
                   u.full_name as uploader_name, e.stored_filename, e.original_filename, e.file_size,
                   e.content_type, e.evidence_type, e.evidence_stage,
                   e.latitude, e.longitude, e.gps_accuracy, e.location_source,
                   e.capture_source, e.device_capture_timestamp, e.server_received_at, e.is_watermarked, e.gps_metadata_status,
                   e.notes, e.created_at
            FROM complaint_evidence e
            LEFT JOIN users u ON e.uploader_id = u.id
            WHERE e.complaint_id = ?
            ORDER BY e.created_at ASC, e.id ASC;
            """, (complaint["id"],))
            for row in cursor.fetchall():
                ev = _format_evidence_row(row, reference_no)
                evidence.append(ev)
                if ev["evidence_stage"] == "CITIZEN_BEFORE":
                    before_evidence.append(ev)
                else:
                    after_evidence.append(ev)

        location_comparison = compute_location_comparison(complaint) if is_staff_or_admin else None

        return {
            "complaint": complaint,
            "history": history,
            "feedback": feedback,
            "evidence": evidence,
            "before_evidence": before_evidence,
            "after_evidence": after_evidence,
            "before_count": len(before_evidence),
            "after_count": len(after_evidence),
            "location_comparison": location_comparison
        }
    finally:
        conn.close()


# --------------------------------------------------
# 4. WORKFLOW TRANSITIONS (ASSIGN, STATUS, HOLD, RESOLVE)
# --------------------------------------------------

@router.post("/complaints/{reference_no}/assign")
def assign_complaint(
    reference_no: str,
    request: AssignRequest,
    current_user: Dict[str, Any] = Depends(require_admin_permission("complaints", "assign"))
):
    """Admin assigns or reassigns complaint to an Active department and eligible officer with strict compatibility validation."""
    conn = db.get_db_connection()
    try:
        now_str = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")
        with conn:
            cursor = conn.cursor()
            dept_row = cursor.execute(
                "SELECT department_code, department_name, status FROM departments WHERE UPPER(department_code) = UPPER(?);",
                ((request.department or "").strip(),)
            ).fetchone()
            if not dept_row:
                raise HTTPException(
                    status_code=400,
                    detail=f"Invalid department '{request.department}'. Department does not exist."
                )
            if dept_row["status"] != "Active":
                raise HTTPException(
                    status_code=400,
                    detail=f"Department '{dept_row['department_name']}' ({dept_row['department_code']}) is Inactive and cannot receive new assignments."
                )
            target_dept_code = dept_row["department_code"]

            cursor.execute("SELECT id, status, priority, suggested_priority, assigned_staff_id, citizen_id FROM complaints WHERE reference_no = ?;", (reference_no,))
            comp = cursor.fetchone()
            if not comp:
                raise HTTPException(status_code=404, detail="Complaint not found.")

            complaint_id = comp["id"]
            old_status = comp["status"]
            new_status = "Assigned" if old_status in ("Submitted", "Under Review") else old_status

            clean_staff_id = None
            if request.staff_id is not None and str(request.staff_id).strip() != "":
                try:
                    val = int(request.staff_id)
                    if val > 0:
                        clean_staff_id = val
                except (ValueError, TypeError):
                    clean_staff_id = None

            staff_name = "Department Dispatch Queue (Unassigned Officer)"
            if clean_staff_id:
                cursor.execute("SELECT id, full_name, email, department, role FROM users WHERE id = ?;", (clean_staff_id,))
                st = cursor.fetchone()
                if not st:
                    raise HTTPException(status_code=400, detail=f"Staff user ID {clean_staff_id} does not exist.")
                if st["role"] not in ("staff", "admin"):
                    raise HTTPException(status_code=400, detail=f"User '{st['full_name']}' is not an authorized staff member.")
                # Verify officer belongs to the selected department
                if st["role"] == "staff" and (st["department"] or "").upper() != target_dept_code.upper():
                    raise HTTPException(
                        status_code=400,
                        detail=f"Department Mismatch: Officer '{st['full_name']}' belongs to '{st['department']}', and cannot be assigned to '{target_dept_code}' tickets."
                    )
                staff_name = st["full_name"]

            # Check if priority is being adjusted
            new_priority = request.priority or comp["priority"]
            priority_override = None
            if new_priority != comp["priority"]:
                priority_override = request.priority_reason or f"Priority adjusted to {new_priority} during dispatch assignment."

            cursor.execute("""
            UPDATE complaints
            SET assigned_department = ?,
                assigned_staff_id = ?,
                priority = ?,
                priority_override_reason = coalesce(?, priority_override_reason),
                status = ?,
                updated_at = ?
            WHERE id = ?;
            """, (target_dept_code, clean_staff_id, new_priority, priority_override, new_status, now_str, complaint_id))

            # Record audit history
            comment = f"Assigned to {target_dept_code} ({staff_name}). Operational Priority: {new_priority}."
            if request.notes:
                comment += f" Instructions: {request.notes}"
            if priority_override:
                comment += f" [Priority Override: {priority_override}]"

            cursor.execute("""
            INSERT INTO complaint_history (
                complaint_id, actor_id, actor_name, actor_role, from_status, to_status, action, comment, is_public, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, 'Assigned', ?, 1, ?);
            """, (complaint_id, current_user["id"], current_user["full_name"], current_user["role"], old_status, new_status, comment, now_str))

            # Send notification to assigned staff
            if clean_staff_id:
                cursor.execute("""
                INSERT INTO notifications (user_id, complaint_id, title, message, created_at)
                VALUES (?, ?, ?, ?, ?);
                """, (
                    clean_staff_id,
                    complaint_id,
                    f"New Assignment: {reference_no}",
                    f"You have been assigned complaint {reference_no} ({target_dept_code}) at {new_priority} priority.",
                    now_str
                ))

        return {"success": True, "message": f"Complaint {reference_no} successfully assigned to {target_dept_code} ({staff_name})."}
    finally:
        conn.close()


@router.post("/complaints/{reference_no}/priority")
def update_priority(
    reference_no: str,
    request: PriorityUpdateRequest,
    current_user: Dict[str, Any] = Depends(require_admin_permission("complaints", "edit"))
):
    """Admin updates operational priority with mandatory audit justification."""
    if request.priority not in ("Low", "Medium", "High", "Emergency"):
        raise HTTPException(status_code=400, detail="Invalid priority level.")
    if not request.reason or not request.reason.strip():
        raise HTTPException(status_code=400, detail="A mandatory justification reason is required when adjusting or overriding operational priority.")

    conn = db.get_db_connection()
    try:
        now_str = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")
        with conn:
            cursor = conn.cursor()
            cursor.execute("SELECT id, priority, suggested_priority, status, assigned_staff_id, assigned_department FROM complaints WHERE reference_no = ?;", (reference_no,))
            comp = cursor.fetchone()
            if not comp:
                raise HTTPException(status_code=404, detail="Complaint not found.")

            complaint_id = comp["id"]
            old_priority = comp["priority"]
            clean_reason = request.reason.strip()

            cursor.execute("""
            UPDATE complaints
            SET priority = ?,
                priority_override_reason = ?,
                updated_at = ?
            WHERE id = ?;
            """, (request.priority, clean_reason, now_str, complaint_id))

            # Log audit
            is_emergency = request.priority == "Emergency"
            action_label = "Priority Escalated (Emergency)" if is_emergency else "Priority Adjusted"
            comment = f"Operational priority changed from {old_priority} to {request.priority}. Justification: {clean_reason}."

            cursor.execute("""
            INSERT INTO complaint_history (
                complaint_id, actor_id, actor_name, actor_role, from_status, to_status, action, comment, is_public, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?);
            """, (complaint_id, current_user["id"], current_user["full_name"], current_user["role"], comp["status"], comp["status"], action_label, comment, now_str))

            # Notify assigned staff member of urgent priority change
            if comp["assigned_staff_id"]:
                cursor.execute("""
                INSERT INTO notifications (user_id, complaint_id, title, message, created_at)
                VALUES (?, ?, ?, ?, ?);
                """, (
                    comp["assigned_staff_id"],
                    complaint_id,
                    f"Priority Update: {reference_no} ({request.priority})",
                    f"Priority for complaint {reference_no} has been updated to {request.priority}. Reason: {clean_reason}",
                    now_str
                ))

        return {
            "success": True,
            "reference_no": reference_no,
            "old_priority": old_priority,
            "new_priority": request.priority,
            "reason": clean_reason,
            "message": f"Priority updated to {request.priority}."
        }
    finally:
        conn.close()


@router.post("/complaints/{reference_no}/status")
def update_complaint_status(
    reference_no: str,
    request: StatusUpdateRequest,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """
    Validated status-transition state machine.
    Enforces role permissions and captures blockers, completion notes, and elapsed turnaround.
    """
    conn = db.get_db_connection()
    try:
        now = datetime.utcnow()
        now_str = now.strftime("%Y-%m-%d %H:%M:%S")

        with conn:
            cursor = conn.cursor()
            cursor.execute("""
            SELECT id, status, created_at, citizen_id, assigned_staff_id, assigned_department 
            FROM complaints WHERE reference_no = ?;
            """, (reference_no,))
            comp = cursor.fetchone()
            if not comp:
                raise HTTPException(status_code=404, detail="Complaint not found.")

            complaint_id = comp["id"]
            old_status = comp["status"]
            to_status = request.to_status
            user_role = current_user["role"]

            # Role guard logic
            if user_role == "citizen":
                raise HTTPException(status_code=403, detail="Citizens cannot directly change operational status.")

            new_assigned_staff_id = comp["assigned_staff_id"]
            action_name = "Status Changed"

            if user_role == "staff":
                # Guard 1: Department match
                if comp["assigned_department"] != current_user.get("department"):
                    raise HTTPException(
                        status_code=403,
                        detail=f"Department Mismatch: This complaint belongs to '{comp['assigned_department']}'. You are registered under '{current_user.get('department')}'."
                    )

                # Guard 2: Officer ownership
                if comp["assigned_staff_id"] is not None and comp["assigned_staff_id"] != current_user["id"]:
                    raise HTTPException(
                        status_code=403,
                        detail="This complaint is assigned to another officer. Only the assigned officer or an administrator may update this ticket."
                    )

                # Guard 3: Permitted transitions
                if comp["assigned_staff_id"] is None:
                    # Unassigned department queue ticket
                    if to_status != "In Progress" or old_status not in ("Submitted", "Under Review", "Assigned"):
                        raise HTTPException(
                            status_code=400,
                            detail="Department queue complaints must be claimed by starting work ('In Progress') before other transitions."
                        )
                    # Automatically claim the complaint for this officer!
                    new_assigned_staff_id = current_user["id"]
                    action_name = "Work Started (Claimed from Department Queue)"
                else:
                    # Assigned to this officer
                    allowed_staff_moves = {
                        "Assigned": ["In Progress"],
                        "In Progress": ["On Hold", "Resolved - Pending Verification"],
                        "On Hold": ["In Progress"]
                    }
                    if to_status not in allowed_staff_moves.get(old_status, []):
                        raise HTTPException(
                            status_code=400,
                            detail=f"Staff cannot transition status from '{old_status}' to '{to_status}'."
                        )
                    if old_status == "On Hold" and to_status == "In Progress":
                        action_name = "Work Resumed"
                    elif to_status == "On Hold":
                        action_name = "Placed On Hold"
                    elif to_status == "Resolved - Pending Verification":
                        action_name = "Work Completed"
                    elif to_status == "In Progress":
                        action_name = "Work Started"

            if user_role in ("admin", "super_admin"):
                if user_role == "admin":
                    req_action = "approve_reject" if to_status in ("Closed", "Rejected", "Under Review") else "edit"
                    if not has_admin_permission(current_user, "complaints", req_action):
                        raise HTTPException(status_code=403, detail=f"Access forbidden: missing required permission 'complaints:{req_action}'.")
                # Admin can verify, close, reject, or reopen
                allowed_admin_moves = {
                    "Submitted": ["Under Review", "Assigned", "Rejected"],
                    "Under Review": ["Assigned", "Rejected"],
                    "Assigned": ["In Progress", "Rejected"],
                    "In Progress": ["On Hold", "Resolved - Pending Verification", "Closed"],
                    "On Hold": ["In Progress", "Closed"],
                    "Resolved - Pending Verification": ["Closed", "In Progress"],
                    "Closed": ["In Progress"],
                    "Rejected": ["Under Review"]
                }
                if to_status not in allowed_admin_moves.get(old_status, []):
                    raise HTTPException(
                        status_code=400,
                        detail=f"Invalid transition from '{old_status}' to '{to_status}'."
                    )
                if to_status == "Closed":
                    action_name = "Verified & Closed"
                elif old_status == "Closed" and to_status == "In Progress":
                    action_name = "Case Reopened"
                elif old_status == "Resolved - Pending Verification" and to_status == "In Progress":
                    action_name = "Resolution Rejected"
                    if not request.comment or len(request.comment.strip()) < 5:
                        raise HTTPException(
                            status_code=400,
                            detail="A mandatory rejection reason (minimum 5 characters) is required when rejecting completion evidence."
                        )

            # Specific requirements by target status
            hold_reason = None
            hold_until = None
            resolution_notes = None
            resolved_at = None
            closed_at = None
            actual_res_hours = None

            if to_status == "On Hold":
                if not request.hold_reason or not request.hold_reason.strip():
                    raise HTTPException(status_code=400, detail="A reason is required when putting a complaint on hold.")
                hold_reason = request.hold_reason.strip()
                hold_until = request.hold_until

            elif to_status == "Resolved - Pending Verification":
                if not request.resolution_notes or not request.resolution_notes.strip():
                    raise HTTPException(status_code=400, detail="Resolution notes are required when reporting completion.")
                resolution_notes = request.resolution_notes.strip()
                resolved_at = now_str

            elif to_status == "Closed":
                closed_at = now_str
                # Compute actual resolution duration in hours
                try:
                    c_time = datetime.strptime(comp["created_at"], "%Y-%m-%d %H:%M:%S")
                    actual_res_hours = round((now - c_time).total_seconds() / 3600.0, 2)
                except Exception:
                    actual_res_hours = 0.0

            # Execute update
            clear_hold = (old_status == "On Hold" and to_status == "In Progress")

            cursor.execute("""
            UPDATE complaints
            SET status = ?,
                assigned_staff_id = coalesce(?, assigned_staff_id),
                hold_reason = CASE WHEN ? = 1 THEN NULL ELSE coalesce(?, hold_reason) END,
                hold_until = CASE WHEN ? = 1 THEN NULL ELSE coalesce(?, hold_until) END,
                resolution_notes = coalesce(?, resolution_notes),
                resolved_at = coalesce(?, resolved_at),
                closed_at = coalesce(?, closed_at),
                actual_resolution_hours = coalesce(?, actual_resolution_hours),
                updated_at = ?
            WHERE id = ?;
            """, (
                to_status,
                new_assigned_staff_id,
                1 if clear_hold else 0,
                hold_reason,
                1 if clear_hold else 0,
                hold_until,
                resolution_notes,
                resolved_at,
                closed_at,
                actual_res_hours,
                now_str,
                complaint_id
            ))

            # Record audit history
            comment = request.comment or ""
            if comp["assigned_staff_id"] is None and new_assigned_staff_id == current_user["id"]:
                comment = f"Claimed from {comp['assigned_department']} Dispatch Queue by {current_user['full_name']}. " + comment
            elif hold_reason:
                comment = f"Hold Reason: {hold_reason}. " + comment
            elif resolution_notes:
                comment = f"Work Completed: {resolution_notes}. " + comment
            elif to_status == "Closed":
                comment = f"Verified and closed by operations. Total elapsed: {actual_res_hours} hrs. " + comment

            cursor.execute("""
            INSERT INTO complaint_history (
                complaint_id, actor_id, actor_name, actor_role, from_status, to_status, action, comment, is_public, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
            """, (
                complaint_id,
                current_user["id"],
                current_user["full_name"],
                current_user["role"],
                old_status,
                to_status,
                action_name,
                comment.strip(),
                1 if request.is_public else 0,
                now_str
            ))

            # Send notification to citizen
            cursor.execute("""
            INSERT INTO notifications (user_id, complaint_id, title, message, created_at)
            VALUES (?, ?, ?, ?, ?);
            """, (
                comp["citizen_id"],
                complaint_id,
                f"Complaint {reference_no} Status: {to_status}",
                f"Your complaint has been updated to '{to_status}'.",
                now_str
            ))

            # If resolution was rejected, also notify assigned officer
            if action_name == "Resolution Rejected" and comp["assigned_staff_id"]:
                cursor.execute("""
                INSERT INTO notifications (user_id, complaint_id, title, message, created_at)
                VALUES (?, ?, ?, ?, ?);
                """, (
                    comp["assigned_staff_id"],
                    complaint_id,
                    f"Resolution Rejected: {reference_no}",
                    f"Field completion for complaint {reference_no} was rejected by Admin. Reason: {request.comment.strip()}. Status has reverted to In Progress for rework.",
                    now_str
                ))

            # Rewards lifecycle hooks on administrative transitions
            if to_status == "Closed":
                rs.award_verified_closure_points(conn, complaint_id, current_user["id"])
            elif to_status == "Rejected":
                rs.void_pending_points_for_complaint(
                    conn,
                    complaint_id,
                    current_user["id"],
                    reason=request.comment or "Complaint rejected by administration.",
                    event_type="REJECTED_VOID",
                )
            elif old_status == "Closed" and to_status == "In Progress":
                rs.reverse_awarded_points_for_reopen(
                    conn,
                    complaint_id,
                    current_user["id"],
                    reason=request.comment or "Case reopened from Closed.",
                )

        return {
            "success": True,
            "reference_no": reference_no,
            "from_status": old_status,
            "to_status": to_status,
            "message": f"Complaint status updated to {to_status}."
        }
    finally:
        conn.close()


@router.post("/complaints/{reference_no}/notes")
def add_complaint_note(
    reference_no: str,
    request: NoteCreateRequest,
    current_user: Dict[str, Any] = Depends(require_admin_permission("complaints", "edit", allow_roles=["staff"]))
):
    """Staff or Admin adds an operational note (public or internal)."""
    if not request.comment or not request.comment.strip():
        raise HTTPException(status_code=400, detail="Note comment cannot be empty.")

    conn = db.get_db_connection()
    try:
        now_str = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")
        with conn:
            cursor = conn.cursor()
            cursor.execute("SELECT id, status, assigned_staff_id, assigned_department FROM complaints WHERE reference_no = ?;", (reference_no,))
            comp = cursor.fetchone()
            if not comp:
                raise HTTPException(status_code=404, detail="Complaint not found.")
            if current_user.get("role") == "staff":
                staff_dept = (current_user.get("department") or "").strip().upper()
                comp_dept = (comp["assigned_department"] or "").strip().upper()
                if comp["assigned_staff_id"] != current_user["id"] and (not staff_dept or comp_dept != staff_dept):
                    raise HTTPException(status_code=403, detail="Access denied: complaint belongs to another department.")

            cursor.execute("""
            INSERT INTO complaint_history (
                complaint_id, actor_id, actor_name, actor_role, from_status, to_status, action, comment, is_public, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, 'Progress Note', ?, ?, ?);
            """, (
                comp["id"],
                current_user["id"],
                current_user["full_name"],
                current_user["role"],
                comp["status"],
                comp["status"],
                request.comment.strip(),
                1 if request.is_public else 0,
                now_str
            ))

        return {"success": True, "message": "Note recorded."}
    finally:
        conn.close()


@router.post("/complaints/{reference_no}/feedback")
def submit_citizen_feedback(
    reference_no: str,
    request: FeedbackCreateRequest,
    current_user: Dict[str, Any] = Depends(require_role(["citizen"]))
):
    """Citizen submits rating and review for a resolved or closed complaint."""
    conn = db.get_db_connection()
    try:
        now_str = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")
        with conn:
            cursor = conn.cursor()
            cursor.execute("SELECT id, status, citizen_id FROM complaints WHERE reference_no = ?;", (reference_no,))
            comp = cursor.fetchone()
            if not comp:
                raise HTTPException(status_code=404, detail="Complaint not found.")

            if comp["citizen_id"] != current_user["id"]:
                raise HTTPException(status_code=403, detail="You can only submit feedback for your own complaints.")

            if comp["status"] not in ("Resolved - Pending Verification", "Closed"):
                raise HTTPException(status_code=400, detail="Feedback can only be submitted after resolution.")

            cursor.execute("""
            INSERT INTO complaint_feedback (complaint_id, citizen_id, rating, feedback_text, created_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(complaint_id) DO UPDATE SET
                rating = excluded.rating,
                feedback_text = excluded.feedback_text,
                created_at = excluded.created_at;
            """, (comp["id"], current_user["id"], request.rating, request.feedback_text, now_str))

        return {"success": True, "message": "Thank you for your feedback!"}
    finally:
        conn.close()


# --------------------------------------------------
# 5. NOTIFICATIONS
# --------------------------------------------------

@router.get("/notifications")
def get_user_notifications(current_user: Dict[str, Any] = Depends(get_current_user)):
    """Fetch unread and recent notifications for the logged in user."""
    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        cursor.execute("""
        SELECT n.*, c.reference_no
        FROM notifications n
        LEFT JOIN complaints c ON n.complaint_id = c.id
        WHERE n.user_id = ?
        ORDER BY n.created_at DESC
        LIMIT 20;
        """, (current_user["id"],))
        rows = [dict(r) for r in cursor.fetchall()]
        unread_count = sum(1 for r in rows if not r["is_read"])
        return {"unread_count": unread_count, "notifications": rows}
    finally:
        conn.close()


@router.post("/notifications/{notification_id}/read")
def mark_notification_read(
    notification_id: int,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    conn = db.get_db_connection()
    try:
        with conn:
            cursor = conn.cursor()
            cursor.execute("UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?;", (notification_id, current_user["id"]))
        return {"success": True}
    finally:
        conn.close()


# --------------------------------------------------
# 6. OPERATIONAL ANALYTICS (LIVE PLATFORM KPIS)
# --------------------------------------------------

@router.get("/analytics/overview")
def get_operational_analytics_overview(current_user: Dict[str, Any] = Depends(require_admin_permission("analytics", "view"))):
    """
    Live operational dashboard analytics:
    - Status tallies (Submitted, In Progress, On Hold, Pending Verification, Closed)
    - At-risk and overdue counts based on AI prediction vs elapsed duration
    - Department backlog breakdown
    - Prediction vs Actual duration comparison
    """
    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        now = datetime.utcnow()

        # Status counts
        cursor.execute("""
        SELECT status, count(*) as count
        FROM complaints
        GROUP BY status;
        """)
        status_map = {row["status"]: row["count"] for row in cursor.fetchall()}

        total_active = sum(status_map.get(s, 0) for s in ("Submitted", "Under Review", "Assigned", "In Progress", "On Hold"))
        unassigned_count = status_map.get("Submitted", 0) + status_map.get("Under Review", 0)
        in_progress_count = status_map.get("In Progress", 0)
        on_hold_count = status_map.get("On Hold", 0)
        pending_verification_count = status_map.get("Resolved - Pending Verification", 0)
        closed_count = status_map.get("Closed", 0)

        # Department breakdown
        cursor.execute("""
        SELECT assigned_department as department,
               count(*) as total_cases,
               count(CASE WHEN status IN ('Submitted', 'Assigned', 'In Progress', 'On Hold') THEN 1 END) as active_backlog,
               count(CASE WHEN status = 'Closed' THEN 1 END) as closed_cases
        FROM complaints
        GROUP BY assigned_department;
        """)
        dept_stats = [dict(r) for r in cursor.fetchall()]

        # Overdue / At-Risk Detection: active cases where elapsed hours > predicted_duration_hours
        cursor.execute("""
        SELECT id, reference_no, problem, borough, assigned_department, priority, status,
               created_at, predicted_duration_hours
        FROM complaints
        WHERE status IN ('Submitted', 'Assigned', 'In Progress', 'On Hold');
        """)
        active_rows = cursor.fetchall()

        overdue_cases = []
        for r in active_rows:
            try:
                c_time = datetime.strptime(r["created_at"], "%Y-%m-%d %H:%M:%S")
                elapsed_hrs = (now - c_time).total_seconds() / 3600.0
                pred_hrs = float(r["predicted_duration_hours"] or 24.0)
                if elapsed_hrs > pred_hrs:
                    case_dict = dict(r)
                    case_dict["elapsed_hours"] = round(elapsed_hrs, 1)
                    case_dict["overdue_hours"] = round(elapsed_hrs - pred_hrs, 1)
                    overdue_cases.append(case_dict)
            except Exception:
                pass

        # Predicted vs Actual resolution comparison on closed tickets
        cursor.execute("""
        SELECT reference_no, problem, predicted_duration_hours, actual_resolution_hours
        FROM complaints
        WHERE status = 'Closed' AND actual_resolution_hours IS NOT NULL;
        """)
        closed_rows = [dict(r) for r in cursor.fetchall()]

        return {
            "total_complaints": sum(status_map.values()),
            "total_active": total_active,
            "unassigned_count": unassigned_count,
            "in_progress_count": in_progress_count,
            "on_hold_count": on_hold_count,
            "pending_verification_count": pending_verification_count,
            "closed_count": closed_count,
            "overdue_count": len(overdue_cases),
            "overdue_cases": overdue_cases[:10],
            "department_stats": dept_stats,
            "closed_duration_comparisons": closed_rows
        }
    finally:
        conn.close()


# --------------------------------------------------
# 10. DUPLICATE INTELLIGENCE & ADMIN LINKING QUEUE
# --------------------------------------------------

@router.get("/duplicates")
def get_duplicate_review_queue(
    status: Optional[str] = Query("PENDING", description="Filter status: PENDING, LINKED, DISMISSED, ALL"),
    current_user: Dict[str, Any] = Depends(require_admin_permission("complaints", "view"))
):
    """
    Administrative review queue for cross-citizen duplicate candidates.
    Provides side-by-side comparison between original complaint and candidate duplicate.
    """
    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        where_sql = ""
        params = []
        if status and status.upper() != "ALL":
            where_sql = "WHERE cd.review_status = ?"
            params.append(status.upper())

        query = f"""
        SELECT 
            cd.id,
            cd.original_complaint_id,
            cd.duplicate_complaint_id,
            cd.match_tier,
            cd.match_reason,
            cd.distance_meters,
            cd.review_status,
            cd.reviewed_by,
            cd.reviewed_at,
            cd.review_notes,
            cd.created_at,
            u_rev.full_name as reviewer_name,
            c1.reference_no as orig_reference_no,
            c1.problem as orig_problem,
            c1.problem_detail as orig_problem_detail,
            c1.incident_address as orig_incident_address,
            c1.borough as orig_borough,
            c1.location_type as orig_location_type,
            c1.description as orig_description,
            c1.status as orig_status,
            c1.priority as orig_priority,
            c1.assigned_department as orig_assigned_department,
            c1.created_at as orig_created_at,
            c2.reference_no as dup_reference_no,
            c2.problem as dup_problem,
            c2.problem_detail as dup_problem_detail,
            c2.incident_address as dup_incident_address,
            c2.borough as dup_borough,
            c2.location_type as dup_location_type,
            c2.description as dup_description,
            c2.status as dup_status,
            c2.priority as dup_priority,
            c2.assigned_department as dup_assigned_department,
            c2.created_at as dup_created_at
        FROM complaint_duplicates cd
        JOIN complaints c1 ON cd.original_complaint_id = c1.id
        JOIN complaints c2 ON cd.duplicate_complaint_id = c2.id
        LEFT JOIN users u_rev ON cd.reviewed_by = u_rev.id
        {where_sql}
        ORDER BY cd.created_at DESC;
        """
        cursor.execute(query, params)
        rows = cursor.fetchall()

        results = []
        for r in rows:
            results.append({
                "id": r["id"],
                "match_tier": r["match_tier"],
                "match_reason": r["match_reason"],
                "distance_meters": r["distance_meters"],
                "review_status": r["review_status"],
                "reviewed_by": r["reviewed_by"],
                "reviewer_name": r["reviewer_name"],
                "reviewed_at": r["reviewed_at"],
                "review_notes": r["review_notes"],
                "created_at": r["created_at"],
                "original": {
                    "id": r["original_complaint_id"],
                    "reference_no": r["orig_reference_no"],
                    "problem": r["orig_problem"],
                    "problem_detail": r["orig_problem_detail"],
                    "incident_address": r["orig_incident_address"],
                    "borough": r["orig_borough"],
                    "location_type": r["orig_location_type"],
                    "description": r["orig_description"],
                    "status": r["orig_status"],
                    "priority": r["orig_priority"],
                    "assigned_department": r["orig_assigned_department"],
                    "created_at": r["orig_created_at"]
                },
                "duplicate": {
                    "id": r["duplicate_complaint_id"],
                    "reference_no": r["dup_reference_no"],
                    "problem": r["dup_problem"],
                    "problem_detail": r["dup_problem_detail"],
                    "incident_address": r["dup_incident_address"],
                    "borough": r["dup_borough"],
                    "location_type": r["dup_location_type"],
                    "description": r["dup_description"],
                    "status": r["dup_status"],
                    "priority": r["dup_priority"],
                    "assigned_department": r["dup_assigned_department"],
                    "created_at": r["dup_created_at"]
                }
            })
        return {"duplicates": results}
    finally:
        conn.close()


@router.post("/duplicates/{id}/review")
def review_duplicate_ticket(
    id: int,
    request: DuplicateReviewRequest,
    current_user: Dict[str, Any] = Depends(require_admin_permission("complaints", "edit"))
):
    """
    Administrative linking or dismissal of duplicate candidate pairs.
    Transactional, cycle-preventing, and appends audit timeline history.
    """
    conn = db.get_db_connection()
    try:
        with conn:
            result = review_duplicate_candidate(
                conn=conn,
                duplicate_record_id=id,
                action=request.action,
                admin_id=current_user["id"],
                admin_name=current_user["full_name"],
                admin_role=current_user["role"],
                reason=request.reason
            )
        return result
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except LookupError as e:
        raise HTTPException(status_code=404, detail=str(e))
    finally:
        conn.close()


# --------------------------------------------------
# 8. PHASE 3: STAFF EVIDENCE UPLOAD & ADMIN VERIFICATION
# --------------------------------------------------

@router.post("/complaints/{reference_no}/citizen-evidence")
async def upload_citizen_evidence(
    reference_no: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(require_role(["citizen"]))
):
    """
    Citizen uploads BEFORE evidence photographs for their own complaint.
    Supports JPEG, PNG, WEBP up to 5 MB each and up to 5 BEFORE photos per complaint.
    """
    fields, raw_files = await read_validated_evidence_request(request)

    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        cursor.execute("""
        SELECT id, citizen_id, status, latitude, longitude, gps_accuracy, location_source
        FROM complaints WHERE reference_no = ?;
        """, (reference_no,))
        comp = cursor.fetchone()
        if not comp:
            raise HTTPException(status_code=404, detail="Complaint not found.")

        if comp["citizen_id"] != current_user["id"]:
            raise HTTPException(
                status_code=403,
                detail="Forbidden: You can only upload problem photos to your own complaint."
            )

        if len(raw_files) == 0:
            raise HTTPException(
                status_code=400,
                detail=f"At least {MIN_EVIDENCE_FILES} problem photographs are required."
            )
        if len(raw_files) > MAX_EVIDENCE_FILES:
            raise HTTPException(
                status_code=400,
                detail=f"Maximum {MAX_EVIDENCE_FILES} problem images allowed per complaint."
            )

        existing_before_count = cursor.execute("""
        SELECT COUNT(*) FROM complaint_evidence
        WHERE complaint_id = ? AND evidence_stage = 'CITIZEN_BEFORE';
        """, (comp["id"],)).fetchone()[0]

        if existing_before_count + len(raw_files) < MIN_EVIDENCE_FILES:
            raise HTTPException(
                status_code=400,
                detail=f"At least {MIN_EVIDENCE_FILES} valid problem photographs are required."
            )

        # Idempotent retry guard: check recent identical filenames/sizes uploaded in last 60s
        now = datetime.utcnow()
        now_str = now.strftime("%Y-%m-%d %H:%M:%S")
        validated_files = []
        reused_ids = []
        for f in raw_files:
            file_data, ext, mime_type = validate_and_sanitize_image(f)
            clean_name = os.path.basename(f.get("filename") or f"photo{ext}")
            dup_row = cursor.execute("""
            SELECT id FROM complaint_evidence
            WHERE complaint_id = ?
              AND evidence_stage = 'CITIZEN_BEFORE'
              AND original_filename = ?
              AND file_size = ?
              AND created_at >= datetime(?, '-60 seconds')
            ORDER BY id DESC LIMIT 1;
            """, (comp["id"], clean_name, len(file_data), now_str)).fetchone()
            if dup_row:
                reused_ids.append(dup_row["id"])
                continue
            validated_files.append({
                "data": file_data,
                "size": len(file_data),
                "ext": ext,
                "mime_type": mime_type,
                "original_filename": clean_name
            })

        if existing_before_count + len(validated_files) > MAX_EVIDENCE_FILES:
            raise HTTPException(
                status_code=400,
                detail=f"Maximum {MAX_EVIDENCE_FILES} BEFORE evidence images allowed per complaint (currently {existing_before_count} uploaded)."
            )

        if not validated_files and reused_ids:
            return {
                "success": True,
                "reference_no": reference_no,
                "evidence_stage": "CITIZEN_BEFORE",
                "evidence_ids": reused_ids,
                "uploaded_photos_count": 0,
                "total_before_count": existing_before_count,
                "message": "Duplicate retry detected; existing BEFORE evidence preserved."
            }

        photo_meta_list = parse_and_validate_photo_metadata(fields, len(validated_files))
        saved_disk_paths, saved_file_records = save_validated_evidence_files(reference_no, validated_files)
        notes = (fields.get("notes") or "").strip() or None

        try:
            with conn:
                cursor = conn.cursor()
                evidence_ids = list(reused_ids)
                for idx, srec in enumerate(saved_file_records):
                    pm = photo_meta_list[idx] if idx < len(photo_meta_list) else {}
                    ev_id = db.insert_returning_id(cursor, """
                    INSERT INTO complaint_evidence (
                        complaint_id, uploader_id, uploader_role, file_path, stored_filename,
                        original_filename, file_size, content_type, evidence_type, evidence_stage,
                        latitude, longitude, gps_accuracy, location_source,
                        capture_source, device_capture_timestamp, server_received_at, is_watermarked, gps_metadata_status,
                        notes, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'INITIAL', 'CITIZEN_BEFORE', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
                    """, (
                        comp["id"],
                        current_user["id"],
                        current_user.get("role", "citizen"),
                        srec["disk_path"],
                        srec["stored_filename"],
                        srec["original_filename"],
                        srec["file_size"],
                        srec["content_type"],
                        pm.get("latitude"),
                        pm.get("longitude"),
                        pm.get("gps_accuracy"),
                        pm.get("location_source", "GALLERY_UPLOAD"),
                        pm.get("capture_source", "GALLERY_UPLOAD"),
                        pm.get("device_capture_timestamp"),
                        now_str,
                        pm.get("is_watermarked", 0),
                        pm.get("gps_metadata_status", "GALLERY_NO_GPS"),
                        notes,
                        now_str
                    ))
                    evidence_ids.append(ev_id)

                cursor.execute("""
                INSERT INTO complaint_history (
                    complaint_id, actor_id, actor_name, actor_role, from_status, to_status, action, comment, is_public, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, 'Citizen Problem Photos Uploaded', ?, 1, ?);
                """, (
                    comp["id"],
                    current_user["id"],
                    current_user["full_name"],
                    current_user["role"],
                    comp["status"],
                    comp["status"],
                    f"Citizen uploaded {len(saved_file_records)} BEFORE evidence photo(s).",
                    now_str
                ))

            return {
                "success": True,
                "reference_no": reference_no,
                "evidence_stage": "CITIZEN_BEFORE",
                "evidence_ids": evidence_ids,
                "uploaded_photos_count": len(saved_file_records),
                "total_before_count": existing_before_count + len(saved_file_records),
                "message": f"Uploaded {len(saved_file_records)} problem photo(s) as BEFORE evidence."
            }
        except Exception:
            _cleanup_saved_paths(saved_disk_paths)
            raise
    finally:
        conn.close()


@router.post("/complaints/{reference_no}/evidence")
async def upload_completion_evidence(
    reference_no: str,
    request: Request,
    current_user: Dict[str, Any] = Depends(require_role(["staff"]))
):
    """
    Staff uploads completion evidence (photos, work notes, completion details, and optional GPS).
    Atomically transitions complaint from 'In Progress' to 'Resolved - Pending Verification'.
    Strictly restricted to the assigned officer in the assigned department.
    """
    fields, raw_files = await read_validated_evidence_request(request)

    # 1. Verify complaint existence, department, officer assignment, and status
    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        cursor.execute("""
        SELECT id, status, assigned_department, assigned_staff_id, citizen_id
        FROM complaints WHERE reference_no = ?;
        """, (reference_no,))
        comp = cursor.fetchone()
        if not comp:
            raise HTTPException(status_code=404, detail="Complaint not found.")

        # Guard: Department match
        if comp["assigned_department"] != current_user.get("department"):
            raise HTTPException(
                status_code=403,
                detail=f"Department Mismatch: This complaint belongs to '{comp['assigned_department']}'. You are registered under '{current_user.get('department')}'."
            )

        # Guard: Assigned officer match
        if comp["assigned_staff_id"] is None:
            raise HTTPException(
                status_code=400,
                detail="Complaint is unassigned. Please start work ('In Progress') to claim it before reporting resolution."
            )
        if comp["assigned_staff_id"] != current_user["id"]:
            raise HTTPException(
                status_code=403,
                detail="Forbidden: You are not the assigned officer for this complaint."
            )

        # Guard: Status must be In Progress
        if comp["status"] != "In Progress":
            raise HTTPException(
                status_code=400,
                detail=f"Cannot report completion when complaint status is '{comp['status']}'. It must be 'In Progress'."
            )

        # 2. Validate work notes
        notes = (fields.get("notes") or fields.get("resolution_notes") or fields.get("work_notes") or "").strip()
        if not notes or len(notes) < 5:
            raise HTTPException(
                status_code=400,
                detail="Work completion notes are required (minimum 5 characters)."
            )

        completion_details = (fields.get("completion_details") or "").strip() or None

        # 3. Validate photos count (minimum 2, maximum 5)
        if len(raw_files) < MIN_EVIDENCE_FILES:
            raise HTTPException(
                status_code=400,
                detail=f"At least {MIN_EVIDENCE_FILES} completion evidence photographs are required."
            )
        if len(raw_files) > MAX_EVIDENCE_FILES:
            raise HTTPException(
                status_code=400,
                detail=f"Maximum {MAX_EVIDENCE_FILES} evidence images allowed per submission."
            )

        # 4. Validate coordinates, accuracy, capture timestamp, and reverse-geocoded address (if provided)
        lat_field = fields.get("latitude") if fields.get("latitude") is not None else fields.get("resolution_latitude")
        lon_field = fields.get("longitude") if fields.get("longitude") is not None else fields.get("resolution_longitude")
        acc_field = fields.get("gps_accuracy") if fields.get("gps_accuracy") is not None else fields.get("resolution_gps_accuracy")
        cap_field = fields.get("location_captured_at") if fields.get("location_captured_at") is not None else fields.get("resolution_location_captured_at")

        try:
            lat, lon, acc, cap_ts = validate_gps_payload(lat_field, lon_field, acc_field, cap_field)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

        raw_addr = (fields.get("completion_address") or fields.get("resolution_address") or "").strip() or None
        if lat is not None and lon is not None:
            loc_source = "DEVICE_GPS"
            if not raw_addr:
                # Server-side reverse-geocode enrichment when GPS coords are provided without address
                try:
                    rg = reverse_geocode(lat, lon)
                    if rg.get("success"):
                        raw_addr = rg.get("address") or rg.get("incident_address")
                except Exception:
                    pass
            res_address = raw_addr
        else:
            # Never allow manual address text to be stored as GPS-verified completion address
            loc_source = "UNAVAILABLE"
            res_address = None
            cap_ts = None

        # 5. Validate image binary integrity and file size
        validated_files = []
        for f in raw_files:
            file_data, ext, mime_type = validate_and_sanitize_image(f)
            clean_name = os.path.basename(f.get("filename") or f"photo{ext}")
            validated_files.append({
                "data": file_data,
                "size": len(file_data),
                "ext": ext,
                "mime_type": mime_type,
                "original_filename": clean_name
            })

        photo_meta_list = parse_and_validate_photo_metadata(
            fields,
            len(validated_files),
            fallback_lat=lat,
            fallback_lon=lon,
            fallback_acc=acc,
            fallback_ts=cap_ts,
        )

        # 6. Save validated files to private disk storage
        saved_disk_paths, saved_file_records = save_validated_evidence_files(reference_no, validated_files)

        # 7. Atomic DB Transaction
        try:
            with conn:
                cursor = conn.cursor()
                now = datetime.utcnow()
                now_str = now.strftime("%Y-%m-%d %H:%M:%S")

                # Update complaint (never overwrites citizen latitude/longitude/address)
                cursor.execute("""
                UPDATE complaints
                SET status = 'Resolved - Pending Verification',
                    resolution_notes = ?,
                    completion_details = ?,
                    resolution_latitude = ?,
                    resolution_longitude = ?,
                    resolution_gps_accuracy = ?,
                    resolution_location_source = ?,
                    resolution_location_captured_at = ?,
                    resolution_address = ?,
                    resolved_at = ?,
                    updated_at = ?
                WHERE id = ?;
                """, (
                    notes,
                    completion_details,
                    lat,
                    lon,
                    acc,
                    loc_source,
                    cap_ts,
                    res_address,
                    now_str,
                    now_str,
                    comp["id"]
                ))

                # Insert complaint_evidence rows as WORKER_AFTER
                evidence_ids = []
                for idx, srec in enumerate(saved_file_records):
                    pm = photo_meta_list[idx] if idx < len(photo_meta_list) else {}
                    ev_id = db.insert_returning_id(cursor, """
                    INSERT INTO complaint_evidence (
                        complaint_id, uploader_id, uploader_role, file_path, stored_filename,
                        original_filename, file_size, content_type, evidence_type, evidence_stage,
                        latitude, longitude, gps_accuracy, location_source,
                        capture_source, device_capture_timestamp, server_received_at, is_watermarked, gps_metadata_status,
                        notes, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'COMPLETION', 'WORKER_AFTER', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
                    """, (
                        comp["id"],
                        current_user["id"],
                        current_user.get("role", "staff"),
                        srec["disk_path"],
                        srec["stored_filename"],
                        srec["original_filename"],
                        srec["file_size"],
                        srec["content_type"],
                        pm.get("latitude"),
                        pm.get("longitude"),
                        pm.get("gps_accuracy"),
                        pm.get("location_source", loc_source),
                        pm.get("capture_source", "GALLERY_UPLOAD"),
                        pm.get("device_capture_timestamp"),
                        now_str,
                        pm.get("is_watermarked", 0),
                        pm.get("gps_metadata_status", "GALLERY_NO_GPS"),
                        notes,
                        now_str
                    ))
                    evidence_ids.append(ev_id)

                # History audit event
                hist_comment = f"Work Completed: {notes} ({len(saved_file_records)} photo(s) submitted for verification)."
                cursor.execute("""
                INSERT INTO complaint_history (
                    complaint_id, actor_id, actor_name, actor_role, from_status, to_status, action, comment, is_public, created_at
                ) VALUES (?, ?, ?, ?, 'In Progress', 'Resolved - Pending Verification', 'Work Completed — Queued for Verification', ?, 1, ?);
                """, (
                    comp["id"],
                    current_user["id"],
                    current_user["full_name"],
                    current_user["role"],
                    hist_comment,
                    now_str
                ))

                # Citizen notification
                cursor.execute("""
                INSERT INTO notifications (user_id, complaint_id, title, message, created_at)
                VALUES (?, ?, ?, ?, ?);
                """, (
                    comp["citizen_id"],
                    comp["id"],
                    f"Complaint {reference_no} Work Completed",
                    f"Field officer {current_user['full_name']} has completed field work with resolution evidence. Case is now queued for administrative verification.",
                    now_str
                ))

            return {
                "success": True,
                "reference_no": reference_no,
                "status": "Resolved - Pending Verification",
                "evidence_stage": "WORKER_AFTER",
                "message": f"Successfully recorded completion notes and {len(saved_file_records)} evidence photos. Queued for admin verification.",
                "evidence_ids": evidence_ids,
                "uploaded_photos_count": len(saved_file_records)
            }
        except Exception:
            _cleanup_saved_paths(saved_disk_paths)
            raise
    finally:
        conn.close()


@router.get("/complaints/{reference_no}/evidence")
def list_complaint_evidence(
    reference_no: str,
    current_user: Dict[str, Any] = Depends(get_current_user)
):
    """
    List metadata for all evidence files uploaded for a complaint, separated by BEFORE/AFTER stage.
    Authorized for the complaint's citizen, department staff, and admin.
    """
    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT id, citizen_id, assigned_staff_id, assigned_department FROM complaints WHERE reference_no = ?;", (reference_no,))
        comp = cursor.fetchone()
        if not comp:
            raise HTTPException(status_code=404, detail="Complaint not found.")

        # RBAC Check
        user_role = current_user.get("role")
        if user_role == "citizen" and comp["citizen_id"] != current_user["id"]:
            raise HTTPException(status_code=403, detail="Forbidden: You do not have permission to view evidence for this complaint.")
        elif user_role == "staff":
            staff_dept = (current_user.get("department") or "").strip().upper()
            comp_dept = (comp["assigned_department"] or "").strip().upper()
            if comp["assigned_staff_id"] != current_user["id"] and (not staff_dept or comp_dept != staff_dept):
                raise HTTPException(status_code=403, detail="Forbidden: Complaint does not belong to your department.")
        elif user_role == "department":
            dept_code = (current_user.get("department") or "").strip().upper()
            if (comp["assigned_department"] or "").strip().upper() != dept_code:
                raise HTTPException(status_code=403, detail="Forbidden: Complaint belongs to another department.")
        elif user_role == "admin" and not has_admin_permission(current_user, "complaints", "view"):
            raise HTTPException(status_code=403, detail="Forbidden: missing required permission 'complaints:view'.")

        cursor.execute("""
        SELECT e.id, e.complaint_id, e.uploader_id, COALESCE(e.uploader_role, u.role) as uploader_role,
               u.full_name as uploader_name, e.stored_filename, e.original_filename, e.file_size,
               e.content_type, e.evidence_type, e.evidence_stage,
               e.latitude, e.longitude, e.gps_accuracy, e.location_source,
               e.capture_source, e.device_capture_timestamp, e.server_received_at, e.is_watermarked, e.gps_metadata_status,
               e.notes, e.created_at
        FROM complaint_evidence e
        LEFT JOIN users u ON e.uploader_id = u.id
        WHERE e.complaint_id = ?
        ORDER BY e.created_at ASC, e.id ASC;
        """, (comp["id"],))

        evidence = []
        before_evidence = []
        after_evidence = []
        for row in cursor.fetchall():
            item = _format_evidence_row(row, reference_no)
            evidence.append(item)
            if item["evidence_stage"] == "CITIZEN_BEFORE":
                before_evidence.append(item)
            else:
                after_evidence.append(item)

        return {
            "success": True,
            "reference_no": reference_no,
            "count": len(evidence),
            "before_count": len(before_evidence),
            "after_count": len(after_evidence),
            "evidence": evidence,
            "before_evidence": before_evidence,
            "after_evidence": after_evidence,
        }
    finally:
        conn.close()


@router.get("/evidence/{evidence_id}/file")
def get_evidence_file(
    evidence_id: int,
    token: Optional[str] = Query(None),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_current_user)
):
    """
    Secure authenticated streaming endpoint for private evidence images.
    Supports Authorization Bearer header as well as query token for HTML img tags.
    """
    user = current_user
    if not user and token:
        payload = verify_token(token)
        if payload and not payload.get("purpose"):
            user = _resolve_user_from_payload(payload, raise_on_error=False)

    if not user:
        raise HTTPException(status_code=401, detail="Authentication required to view evidence files.")

    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        cursor.execute("""
        SELECT e.*, c.citizen_id, c.assigned_staff_id, c.assigned_department, c.reference_no
        FROM complaint_evidence e
        JOIN complaints c ON e.complaint_id = c.id
        WHERE e.id = ?;
        """, (evidence_id,))
        row = cursor.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Evidence file record not found.")

        # RBAC Check
        user_role = user.get("role")
        if user_role == "citizen" and row["citizen_id"] != user["id"]:
            raise HTTPException(status_code=403, detail="Forbidden: You do not have permission to view this evidence.")
        elif user_role == "staff":
            staff_dept = (user.get("department") or "").strip().upper()
            comp_dept = (row["assigned_department"] or "").strip().upper()
            if row["assigned_staff_id"] != user["id"] and (not staff_dept or comp_dept != staff_dept):
                raise HTTPException(status_code=403, detail="Forbidden: File belongs to another department's complaint.")
        elif user_role == "department":
            dept_code = (user.get("department") or "").strip().upper()
            if (row["assigned_department"] or "").strip().upper() != dept_code:
                raise HTTPException(status_code=403, detail="Forbidden: File belongs to another department.")
        elif user_role == "admin" and not has_admin_permission(user, "complaints", "view"):
            raise HTTPException(status_code=403, detail="Forbidden: missing required permission 'complaints:view'.")

        if storage_svc.is_object_storage_enabled():
            object_key = storage_svc.derive_object_key_from_row(dict(row))
            if not object_key:
                raise HTTPException(status_code=403, detail="Forbidden: Invalid evidence storage path.")
            try:
                asset_bytes = storage_svc.download_evidence_object(object_key)
            except storage_svc.StorageError as exc:
                if exc.status_code in (400, 404):
                    raise HTTPException(status_code=404, detail="Evidence asset not found on storage server.") from exc
                raise HTTPException(status_code=502, detail="Failed to retrieve evidence asset from storage.") from exc

            safe_orig_name = os.path.basename(str(row["original_filename"] or "evidence")).replace('"', "")
            return Response(
                content=asset_bytes,
                media_type=row["content_type"],
                headers={
                    "Content-Disposition": f'inline; filename="{safe_orig_name}"',
                    "Cache-Control": "private, no-store, must-revalidate",
                    "Referrer-Policy": "no-referrer",
                },
            )

        # Path resolution and containment verification (prevents directory traversal)
        storage_root = EVIDENCE_STORAGE_DIR.resolve()
        try:
            raw_fp = str(row["file_path"] or "")
            if raw_fp.replace("\\", "/").startswith("complaints/"):
                file_path = (storage_root / raw_fp.replace("\\", "/")).resolve()
            else:
                file_path = Path(raw_fp).resolve()
            if not file_path.is_relative_to(storage_root):
                raise HTTPException(status_code=403, detail="Forbidden: Evidence file resides outside permitted storage directory.")
        except (ValueError, RuntimeError):
            raise HTTPException(status_code=403, detail="Forbidden: Invalid evidence storage path.")

        if not file_path.is_file():
            raise HTTPException(status_code=404, detail="Evidence asset not found on storage server.")

        return FileResponse(
            path=str(file_path),
            media_type=row["content_type"],
            filename=row["original_filename"],
            content_disposition_type="inline",
            headers={
                "Cache-Control": "private, no-store, must-revalidate",
                "Referrer-Policy": "no-referrer"
            }
        )
    finally:
        conn.close()


@router.post("/complaints/{reference_no}/verify")
def verify_complaint_resolution(
    reference_no: str,
    request: AdminVerificationRequest,
    current_user: Dict[str, Any] = Depends(require_admin_permission("complaints", "approve_reject"))
):
    """
    Admin verification endpoint:
    - APPROVE: Transitions complaint to 'Closed', records closed_at and actual_resolution_hours.
    - REJECT: Reverts complaint to 'In Progress' for rework, requires mandatory rejection reason.
    Evidence is preserved in both cases.
    """
    action = request.action.upper().strip()
    if action not in ("APPROVE", "REJECT"):
        raise HTTPException(status_code=400, detail="Invalid action. Must be 'APPROVE' or 'REJECT'.")

    conn = db.get_db_connection()
    try:
        now = datetime.utcnow()
        now_str = now.strftime("%Y-%m-%d %H:%M:%S")

        with conn:
            cursor = conn.cursor()
            cursor.execute("""
            SELECT id, status, created_at, citizen_id, assigned_staff_id, assigned_department, resolution_notes
            FROM complaints WHERE reference_no = ?;
            """, (reference_no,))
            comp = cursor.fetchone()
            if not comp:
                raise HTTPException(status_code=404, detail="Complaint not found.")

            if comp["status"] != "Resolved - Pending Verification":
                raise HTTPException(
                    status_code=400,
                    detail=f"Cannot verify complaint with status '{comp['status']}'. It must be 'Resolved - Pending Verification'."
                )

            if action == "APPROVE":
                # Compute actual resolution duration in hours
                try:
                    c_time = datetime.strptime(comp["created_at"], "%Y-%m-%d %H:%M:%S")
                    actual_res_hours = round((now - c_time).total_seconds() / 3600.0, 2)
                except Exception:
                    actual_res_hours = 0.0

                cursor.execute("""
                UPDATE complaints
                SET status = 'Closed',
                    closed_at = ?,
                    actual_resolution_hours = ?,
                    updated_at = ?
                WHERE id = ?;
                """, (now_str, actual_res_hours, now_str, comp["id"]))

                admin_comment = (request.notes or "").strip()
                hist_comment = f"Verified and closed by {current_user['full_name']}. Total elapsed: {actual_res_hours} hrs."
                if admin_comment:
                    hist_comment += f" Notes: {admin_comment}"

                cursor.execute("""
                INSERT INTO complaint_history (
                    complaint_id, actor_id, actor_name, actor_role, from_status, to_status, action, comment, is_public, created_at
                ) VALUES (?, ?, ?, ?, 'Resolved - Pending Verification', 'Closed', 'Verified & Closed', ?, 1, ?);
                """, (comp["id"], current_user["id"], current_user["full_name"], current_user["role"], hist_comment, now_str))

                cursor.execute("""
                INSERT INTO notifications (user_id, complaint_id, title, message, created_at)
                VALUES (?, ?, ?, ?, ?);
                """, (
                    comp["citizen_id"],
                    comp["id"],
                    f"Complaint {reference_no} Verified & Closed",
                    f"Your complaint has been verified and officially closed by operations administration. Total turnaround: {actual_res_hours} hours.",
                    now_str
                ))

                # Award verified civic reward points & evaluate achievement badges
                rs.award_verified_closure_points(conn, comp["id"], current_user["id"])

                return {
                    "success": True,
                    "reference_no": reference_no,
                    "action": "APPROVE",
                    "status": "Closed",
                    "actual_resolution_hours": actual_res_hours,
                    "message": f"Complaint {reference_no} verified and closed successfully."
                }

            else:  # REJECT
                rejection_reason = (request.rejection_reason or "").strip()
                if not rejection_reason or len(rejection_reason) < 5:
                    raise HTTPException(
                        status_code=400,
                        detail="A mandatory rejection reason (minimum 5 characters) is required when rejecting completion evidence."
                    )

                cursor.execute("""
                UPDATE complaints
                SET status = 'In Progress',
                    updated_at = ?
                WHERE id = ?;
                """, (now_str, comp["id"]))

                hist_comment = f"Resolution rejected by {current_user['full_name']}. Reason: {rejection_reason}."

                cursor.execute("""
                INSERT INTO complaint_history (
                    complaint_id, actor_id, actor_name, actor_role, from_status, to_status, action, comment, is_public, created_at
                ) VALUES (?, ?, ?, ?, 'Resolved - Pending Verification', 'In Progress', 'Resolution Rejected', ?, 1, ?);
                """, (comp["id"], current_user["id"], current_user["full_name"], current_user["role"], hist_comment, now_str))

                # Notify assigned staff officer
                if comp["assigned_staff_id"]:
                    cursor.execute("""
                    INSERT INTO notifications (user_id, complaint_id, title, message, created_at)
                    VALUES (?, ?, ?, ?, ?);
                    """, (
                        comp["assigned_staff_id"],
                        comp["id"],
                        f"Resolution Rejected: {reference_no}",
                        f"Field completion for complaint {reference_no} was rejected by Admin. Reason: {rejection_reason}. Status has reverted to In Progress for rework.",
                        now_str
                    ))

                return {
                    "success": True,
                    "reference_no": reference_no,
                    "action": "REJECT",
                    "status": "In Progress",
                    "message": f"Complaint {reference_no} resolution rejected. Ticket reverted to In Progress for staff rework."
                }
    finally:
        conn.close()


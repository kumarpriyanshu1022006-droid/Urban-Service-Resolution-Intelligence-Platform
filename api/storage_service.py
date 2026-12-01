"""
api/storage_service.py

Supabase Private Object Storage client for complaint evidence assets.
Uses Python standard library urllib.request (zero external dependencies).

Environment variables (backend-only, never exposed to frontend):
- SUPABASE_URL: Base Supabase project URL (e.g. https://<ref>.supabase.co)
- SUPABASE_SERVICE_ROLE_KEY: Service-role key for private bucket access
- SUPABASE_STORAGE_BUCKET: Private bucket name (default: "complaint-evidence")

When SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is unset, is_object_storage_enabled()
returns False and callers fall back to local disk storage.
"""

import os
import posixpath
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Dict, Optional


class StorageError(RuntimeError):
    """Raised when an object storage operation fails."""

    def __init__(self, message: str, status_code: Optional[int] = None):
        super().__init__(message)
        self.status_code = status_code


def _get_config() -> Dict[str, str]:
    return {
        "url": os.environ.get("SUPABASE_URL", "").strip().rstrip("/"),
        "key": os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "").strip(),
        "bucket": os.environ.get("SUPABASE_STORAGE_BUCKET", "complaint-evidence").strip() or "complaint-evidence",
    }


def is_object_storage_enabled() -> bool:
    """Return True when Supabase Storage credentials are configured."""
    cfg = _get_config()
    return bool(cfg["url"] and cfg["key"])


def _sanitize_segment(value: str, label: str) -> str:
    clean = (value or "").strip().replace("\\", "/")
    if not clean or "/" in clean or clean in (".", "..") or ".." in clean:
        raise ValueError(f"Invalid {label} for object storage key.")
    return clean


def build_evidence_object_key(reference_no: str, stored_filename: str) -> str:
    """Build a normalized, traversal-safe object key: complaints/<ref>/<filename>."""
    ref = _sanitize_segment(reference_no, "reference_no")
    fname = _sanitize_segment(stored_filename, "stored_filename")
    return f"complaints/{ref}/{fname}"


def derive_object_key_from_row(row: Dict[str, Any]) -> Optional[str]:
    """
    Safely derive the object storage key from a complaint_evidence DB row.
    Supports both normalized relative keys ('complaints/NYC-.../abc.jpg')
    and legacy Windows/local absolute paths ('C:\\...\\complaints\\NYC-...\\abc.jpg').
    """
    raw_path = str(row.get("file_path") or "").strip().replace("\\", "/")
    if raw_path.startswith("complaints/"):
        norm = posixpath.normpath(raw_path)
        parts = norm.split("/")
        if len(parts) == 3 and parts[0] == "complaints" and ".." not in parts:
            return norm

    ref_no = str(row.get("reference_no") or "").strip()
    stored_name = str(row.get("stored_filename") or "").strip()
    if not stored_name and raw_path:
        stored_name = posixpath.basename(raw_path)

    if ref_no and stored_name:
        try:
            return build_evidence_object_key(ref_no, stored_name)
        except ValueError:
            return None
    return None


def _object_endpoint(object_key: str) -> tuple[str, str]:
    cfg = _get_config()
    if not cfg["url"] or not cfg["key"]:
        raise StorageError("Supabase object storage is not configured.")
    quoted_bucket = urllib.parse.quote(cfg["bucket"], safe="")
    quoted_key = urllib.parse.quote(object_key.lstrip("/"), safe="/")
    url = f"{cfg['url']}/storage/v1/object/{quoted_bucket}/{quoted_key}"
    return url, cfg["key"]


def upload_evidence_object(object_key: str, data: bytes, content_type: str, timeout: float = 20.0) -> None:
    """Upload evidence bytes into the private Supabase Storage bucket."""
    url, key = _object_endpoint(object_key)
    req = urllib.request.Request(
        url,
        data=data,
        method="POST",
        headers={
            "Authorization": f"Bearer {key}",
            "apikey": key,
            "Content-Type": content_type or "application/octet-stream",
            "x-upsert": "true",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            if resp.status not in (200, 201):
                raise StorageError(f"Unexpected storage upload status: {resp.status}", status_code=resp.status)
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="ignore")[:300]
        raise StorageError(f"Storage upload failed ({exc.code}): {body}", status_code=exc.code) from exc
    except urllib.error.URLError as exc:
        raise StorageError(f"Storage upload network error: {exc.reason}") from exc


def download_evidence_object(object_key: str, timeout: float = 20.0) -> bytes:
    """Download evidence bytes from the private Supabase Storage bucket."""
    url, key = _object_endpoint(object_key)
    req = urllib.request.Request(
        url,
        method="GET",
        headers={
            "Authorization": f"Bearer {key}",
            "apikey": key,
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.read()
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="ignore")[:300]
        raise StorageError(f"Storage download failed ({exc.code}): {body}", status_code=exc.code) from exc
    except urllib.error.URLError as exc:
        raise StorageError(f"Storage download network error: {exc.reason}") from exc


def delete_evidence_object(object_key: str, timeout: float = 15.0) -> None:
    """Best-effort deletion of an object from the private Supabase Storage bucket."""
    url, key = _object_endpoint(object_key)
    req = urllib.request.Request(
        url,
        method="DELETE",
        headers={
            "Authorization": f"Bearer {key}",
            "apikey": key,
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout):
            return
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            return
        body = exc.read().decode("utf-8", errors="ignore")[:300]
        raise StorageError(f"Storage delete failed ({exc.code}): {body}", status_code=exc.code) from exc
    except urllib.error.URLError as exc:
        raise StorageError(f"Storage delete network error: {exc.reason}") from exc

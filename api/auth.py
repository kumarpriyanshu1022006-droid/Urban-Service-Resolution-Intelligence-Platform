"""
api/auth.py

Authentication and Role-Based Access Control (RBAC) Module.
Uses standard library hmac, hashlib, secrets, and base64 for secure signed tokens.
Provides FastAPI dependencies for user authentication and role enforcement.
"""

import hmac
import hashlib
import base64
import json
import time
import os
from typing import Optional, Dict, Any, List, Union
from fastapi import HTTPException, Security, Depends
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
import api.operational_db as db

# Secret key for token signing (in production from environment, fallback to stable secret)
JWT_SECRET = os.environ.get("CIVIC_SECRET_KEY", "civic-urban-intelligence-secret-key-2026-v1")
TOKEN_TTL_SECONDS = 86400 * 7  # 7 days validity

security_bearer = HTTPBearer(auto_error=False)


def generate_token(
    user_id: int,
    email: str,
    role: str,
    token_version: int = 1,
    ttl_seconds: int = TOKEN_TTL_SECONDS,
    extra_claims: Optional[Dict[str, Any]] = None,
) -> str:
    """Generate a cryptographically signed session token."""
    payload = {
        "sub": user_id,
        "email": email,
        "role": role,
        "tv": token_version,
        "exp": int(time.time()) + ttl_seconds,
        "iat": int(time.time())
    }
    if extra_claims:
        payload.update(extra_claims)
    payload_json = json.dumps(payload, separators=(',', ':'))
    payload_b64 = base64.urlsafe_b64encode(payload_json.encode('utf-8')).decode('utf-8')
    signature = hmac.new(
        JWT_SECRET.encode('utf-8'),
        payload_b64.encode('utf-8'),
        hashlib.sha256
    ).hexdigest()
    return f"{payload_b64}.{signature}"


def verify_token(token: str) -> Optional[Dict[str, Any]]:
    """Verify signed token integrity and expiration."""
    try:
        parts = token.split('.')
        if len(parts) != 2:
            return None
        payload_b64, signature = parts
        expected_sig = hmac.new(
            JWT_SECRET.encode('utf-8'),
            payload_b64.encode('utf-8'),
            hashlib.sha256
        ).hexdigest()
        if not hmac.compare_digest(signature, expected_sig):
            return None
        
        # Decode and verify expiration
        payload_bytes = base64.urlsafe_b64decode(payload_b64.encode('utf-8'))
        payload = json.loads(payload_bytes.decode('utf-8'))
        if payload.get("exp", 0) < time.time():
            return None
        return payload
    except Exception:
        return None


def _resolve_user_from_payload(payload: Dict[str, Any], raise_on_error: bool = True) -> Optional[Dict[str, Any]]:
    user_id = payload.get("sub")
    acct_type = payload.get("acct_type", "user")
    conn = db.get_db_connection()
    try:
        cursor = conn.cursor()
        if acct_type == "department":
            row = cursor.execute("""
            SELECT da.id, da.email as email, d.department_name as full_name,
                   d.department_name as department_name, d.department_code as department,
                   da.is_active, da.must_change_password, da.token_version, da.last_login_at,
                   d.status as department_status, da.department_id
            FROM department_accounts da
            JOIN departments d ON da.department_id = d.id
            WHERE da.id = ?;
            """, (user_id,)).fetchone()
            if not row:
                if raise_on_error:
                    raise HTTPException(status_code=401, detail="Department account no longer exists.")
                return None
            u = dict(row)
            if u.get("is_active", 1) == 0 or u.get("department_status") != "Active":
                if raise_on_error:
                    raise HTTPException(status_code=401, detail="Department access is deactivated.")
                return None
            if "tv" in payload and payload.get("tv") != u.get("token_version", 1):
                if raise_on_error:
                    raise HTTPException(status_code=401, detail="Session has been revoked or expired. Please log in again.")
                return None
            u["role"] = "department"
            u["acct_type"] = "department"
            u["phone"] = None
            u["must_change_password"] = bool(u.get("must_change_password"))
            return u

        user = cursor.execute(
            "SELECT id, email, full_name, role, department, phone, is_active, must_change_password, token_version, last_login_at, admin_permissions, is_owner FROM users WHERE id = ?;",
            (user_id,)
        ).fetchone()
        if not user:
            if raise_on_error:
                raise HTTPException(status_code=401, detail="User account no longer exists.")
            return None
        user_dict = dict(user)
        if user_dict.get("is_active", 1) == 0:
            if raise_on_error:
                raise HTTPException(status_code=401, detail="Account is deactivated. Please contact administration.")
            return None
        if "tv" in payload and payload.get("tv") != user_dict.get("token_version", 1):
            if raise_on_error:
                raise HTTPException(status_code=401, detail="Session has been revoked or expired. Please log in again.")
            return None
        user_dict["acct_type"] = "user"
        user_dict["must_change_password"] = bool(user_dict.get("must_change_password"))
        user_dict["is_owner"] = bool(user_dict.get("is_owner"))
        user_dict["permissions"] = (
            ["*"]
            if user_dict.get("role") == "super_admin"
            else parse_admin_permissions(user_dict.get("admin_permissions"))
        )
        return user_dict
    finally:
        conn.close()


def get_current_user(credentials: Optional[HTTPAuthorizationCredentials] = Security(security_bearer)) -> Dict[str, Any]:
    """FastAPI dependency to retrieve authenticated user from Authorization header."""
    if not credentials or not credentials.credentials:
        raise HTTPException(
            status_code=401,
            detail="Authentication required. Please log in or provide a valid Bearer token."
        )
    payload = verify_token(credentials.credentials)
    if not payload or payload.get("purpose"):
        raise HTTPException(
            status_code=401,
            detail="Session expired or invalid token. Please log in again."
        )
    return _resolve_user_from_payload(payload, raise_on_error=True)


def get_optional_current_user(credentials: Optional[HTTPAuthorizationCredentials] = Security(security_bearer)) -> Optional[Dict[str, Any]]:
    """FastAPI dependency to optionally retrieve authenticated user without raising 401."""
    if not credentials or not credentials.credentials:
        return None
    payload = verify_token(credentials.credentials)
    if not payload or payload.get("purpose"):
        return None
    return _resolve_user_from_payload(payload, raise_on_error=False)


def parse_admin_permissions(raw_perms: Any) -> List[str]:
    """Parse stored admin_permissions JSON or list into normalized permission strings."""
    if isinstance(raw_perms, list):
        return [str(p).strip() for p in raw_perms if str(p).strip()]
    if isinstance(raw_perms, str) and raw_perms.strip():
        try:
            parsed = json.loads(raw_perms)
            if isinstance(parsed, list):
                return [str(p).strip() for p in parsed if str(p).strip()]
        except Exception:
            return []
    return []


def has_admin_permission(user: Dict[str, Any], module: str, action: str = "view") -> bool:
    """Check whether an authenticated user has a specific module:action permission."""
    role = user.get("role")
    if role == "super_admin":
        return True
    if role != "admin":
        return False
    perms = user.get("permissions")
    if perms is None:
        perms = parse_admin_permissions(user.get("admin_permissions"))
    if "*" in perms or module in perms or f"{module}:{action}" in perms:
        return True
    return False


def require_role(allowed_roles: Union[List[str], str]):
    """Role-based access guard dependency. super_admin inherits all 'admin' permissions."""
    roles = [allowed_roles] if isinstance(allowed_roles, str) else list(allowed_roles)

    def role_checker(current_user: Dict[str, Any] = Depends(get_current_user)) -> Dict[str, Any]:
        user_role = current_user.get("role")
        if user_role == "super_admin" and ("admin" in roles or "super_admin" in roles):
            return current_user
        if user_role not in roles:
            raise HTTPException(
                status_code=403,
                detail=f"Access forbidden: requires one of the following roles: {roles}."
            )
        return current_user
    return role_checker


def require_admin_permission(module: str, action: str = "view", allow_roles: Optional[List[str]] = None):
    """Granular Admin module:action guard. super_admin always passes; allow_roles pass for their own scoped roles."""
    allowed_non_admin = set(allow_roles or [])

    def perm_checker(current_user: Dict[str, Any] = Depends(get_current_user)) -> Dict[str, Any]:
        user_role = current_user.get("role")
        if user_role == "super_admin":
            return current_user
        if user_role in allowed_non_admin:
            return current_user
        if user_role == "admin" and has_admin_permission(current_user, module, action):
            return current_user
        raise HTTPException(
            status_code=403,
            detail=f"Access forbidden: missing required permission '{module}:{action}'."
        )
    return perm_checker

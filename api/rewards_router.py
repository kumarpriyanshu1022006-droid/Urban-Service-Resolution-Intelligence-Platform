"""
api/rewards_router.py

FastAPI Router for Citizen Civic Engagement, Gamified Rewards,
Dual Leaderboards (City & Ward), Admin Rewards Configuration, and Municipal Recognition.
"""

import secrets
from typing import Optional, Dict, Any
from fastapi import APIRouter, HTTPException, Depends, Query
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, Field

import api.operational_db as db
from api.auth import get_current_user, get_optional_current_user, require_role, require_admin_permission
from api import rewards_service as rs

router = APIRouter(prefix="/api/rewards", tags=["Rewards & Recognition"])


# --------------------------------------------------
# REQUEST SCHEMAS
# --------------------------------------------------

class PrivacySettingsRequest(BaseModel):
    leaderboard_consent: bool
    public_alias: Optional[str] = Field(None, max_length=40)


class RewardConfigUpdateRequest(BaseModel):
    pending_submission_points: Optional[int] = Field(None, ge=0, le=1000)
    verified_closure_points: Optional[int] = Field(None, ge=0, le=5000)
    useful_evidence_points: Optional[int] = Field(None, ge=0, le=1000)
    unique_issue_bonus_points: Optional[int] = Field(None, ge=0, le=1000)
    duplicate_points: Optional[int] = Field(None, ge=0, le=100)
    rejected_points: Optional[int] = Field(None, ge=0, le=100)
    bronze_min: Optional[int] = Field(None, ge=0)
    silver_min: Optional[int] = Field(None, ge=1)
    gold_min: Optional[int] = Field(None, ge=1)
    platinum_min: Optional[int] = Field(None, ge=1)
    diamond_min: Optional[int] = Field(None, ge=1)
    city_leaderboard_enabled: Optional[bool] = None
    ward_leaderboard_enabled: Optional[bool] = None


class ManualAdjustmentRequest(BaseModel):
    citizen_id: int
    points: int = Field(..., ge=-10000, le=10000)
    reason: str = Field(..., min_length=5, max_length=500)


class BadgeUpdateRequest(BaseModel):
    is_enabled: Optional[bool] = None
    required_verified_count: Optional[int] = Field(None, ge=1, le=100)


class CitizenWardAssignRequest(BaseModel):
    ward: Optional[str] = Field(None, max_length=50)
    city: Optional[str] = Field(None, max_length=80)


class RecognitionCreateRequest(BaseModel):
    citizen_id: int
    scope: str = Field(..., pattern="^(CITY|WARD)$")
    city: Optional[str] = None
    ward: Optional[str] = None
    period: str = "ALL_TIME"
    certificate_type: str = Field("PLATFORM_PARTICIPATION", pattern="^(PLATFORM_PARTICIPATION|OFFICIAL_MUNICIPAL)$")
    issuing_authority: Optional[str] = "Urban Service Resolution Platform"
    decision_notes: Optional[str] = None


class RecognitionStatusUpdateRequest(BaseModel):
    status: str
    certificate_type: Optional[str] = Field(None, pattern="^(PLATFORM_PARTICIPATION|OFFICIAL_MUNICIPAL)$")
    issuing_authority: Optional[str] = None
    decision_notes: Optional[str] = None


# --------------------------------------------------
# 1. CITIZEN REWARDS ACCOUNT & PRIVACY
# --------------------------------------------------

@router.get("/me")
def get_my_reward_account(current_user: Dict[str, Any] = Depends(require_role(["citizen"]))):
    """Return authenticated citizen's reward summary, ranks, badges, and recent ledger."""
    conn = db.get_db_connection()
    try:
        citizen_id = current_user["id"]
        with conn:
            summary = rs.recompute_account_balances(conn, citizen_id)

        user_row = conn.execute(
            "SELECT full_name, city, ward, public_alias, leaderboard_consent FROM users WHERE id = ?;",
            (citizen_id,),
        ).fetchone()
        user_city = user_row["city"] if user_row else None
        user_ward = user_row["ward"] if user_row else None

        city_lb = (
            rs.get_leaderboard(
                conn, scope="CITY", period="ALL_TIME", city=user_city, page=1, limit=5, current_user_id=citizen_id
            )
            if user_city
            else {"my_rank": None, "city_status": "NEEDS_VERIFICATION"}
        )
        ward_lb = (
            rs.get_leaderboard(
                conn, scope="WARD", period="ALL_TIME", city=user_city, ward=user_ward, page=1, limit=5, current_user_id=citizen_id
            )
            if user_ward
            else {"my_rank": None, "ward_status": "NEEDS_VERIFICATION"}
        )

        badges = conn.execute("""
        SELECT b.id, b.code, b.name, b.description, b.required_verified_count,
               ba.awarded_at, CASE WHEN ba.id IS NOT NULL THEN 1 ELSE 0 END AS earned
        FROM citizen_badges b
        LEFT JOIN citizen_badge_awards ba ON ba.badge_id = b.id AND ba.citizen_id = ?
        WHERE b.is_enabled = 1
        ORDER BY earned DESC, b.required_verified_count ASC;
        """, (citizen_id,)).fetchall()

        recent_tx = conn.execute("""
        SELECT transaction_ref, complaint_reference, event_type, points, status,
               reason, description, city, ward, civic_category, created_at, approved_at
        FROM citizen_reward_transactions
        WHERE citizen_id = ?
        ORDER BY id DESC
        LIMIT 10;
        """, (citizen_id,)).fetchall()

        return {
            **summary,
            "display_name": rs.get_public_alias(user_row["full_name"], user_row["public_alias"]) if user_row else "Citizen",
            "public_alias": user_row["public_alias"] if user_row else None,
            "leaderboard_consent": bool(user_row["leaderboard_consent"]) if user_row else False,
            "city": user_city,
            "ward": user_ward,
            "city_rank": city_lb["my_rank"]["rank"] if city_lb.get("my_rank") else None,
            "ward_rank": ward_lb["my_rank"]["rank"] if ward_lb.get("my_rank") else None,
            "city_mapping_status": "VERIFIED" if user_city else "NEEDS_VERIFICATION",
            "ward_mapping_status": "VERIFIED" if user_ward else "NEEDS_VERIFICATION",
            "badges": [dict(b) for b in badges],
            "recent_transactions": [dict(t) for t in recent_tx],
        }
    finally:
        conn.close()


@router.patch("/me/privacy")
def update_my_privacy_settings(
    request: PrivacySettingsRequest,
    current_user: Dict[str, Any] = Depends(require_role(["citizen"])),
):
    """Allow citizen to opt-in/out of public leaderboards and set a privacy-safe display alias."""
    conn = db.get_db_connection()
    try:
        alias = request.public_alias.strip() if request.public_alias else None
        with conn:
            conn.execute("""
            UPDATE users
            SET leaderboard_consent = ?,
                public_alias = ?
            WHERE id = ?;
            """, (1 if request.leaderboard_consent else 0, alias, current_user["id"]))
        return {
            "success": True,
            "leaderboard_consent": request.leaderboard_consent,
            "public_alias": alias,
        }
    finally:
        conn.close()


@router.get("/me/history")
def get_my_points_history(
    status: Optional[str] = Query(None, pattern="^(PENDING|APPROVED|REVERSED)$"),
    page: int = Query(1, ge=1),
    limit: int = Query(20, ge=1, le=50),
    current_user: Dict[str, Any] = Depends(require_role(["citizen"])),
):
    """Paginated immutable points ledger history for the authenticated citizen."""
    conn = db.get_db_connection()
    try:
        where = ["citizen_id = ?"]
        params = [current_user["id"]]
        if status:
            where.append("status = ?")
            params.append(status)
        where_sql = " AND ".join(where)

        total = conn.execute(
            f"SELECT COUNT(*) FROM citizen_reward_transactions WHERE {where_sql};", params
        ).fetchone()[0]
        offset = (page - 1) * limit
        rows = conn.execute(f"""
        SELECT transaction_ref, complaint_reference, event_type, points, status,
               reason, description, city, ward, civic_category, created_at, approved_at
        FROM citizen_reward_transactions
        WHERE {where_sql}
        ORDER BY id DESC
        LIMIT ? OFFSET ?;
        """, params + [limit, offset]).fetchall()
        return {"total": total, "page": page, "limit": limit, "transactions": [dict(r) for r in rows]}
    finally:
        conn.close()


@router.get("/me/badges")
def get_my_badges(current_user: Dict[str, Any] = Depends(require_role(["citizen"]))):
    """Return enabled civic badges and whether the citizen has earned each."""
    conn = db.get_db_connection()
    try:
        rows = conn.execute("""
        SELECT b.id, b.code, b.name, b.description, b.required_verified_count,
               ba.awarded_at, CASE WHEN ba.id IS NOT NULL THEN 1 ELSE 0 END AS earned
        FROM citizen_badges b
        LEFT JOIN citizen_badge_awards ba ON ba.badge_id = b.id AND ba.citizen_id = ?
        WHERE b.is_enabled = 1
        ORDER BY earned DESC, b.required_verified_count ASC;
        """, (current_user["id"],)).fetchall()
        return {"badges": [dict(r) for r in rows]}
    finally:
        conn.close()


@router.get("/me/recognitions")
def get_my_recognitions(current_user: Dict[str, Any] = Depends(require_role(["citizen"]))):
    """Return municipal recognition nominations and issued certificates for the citizen."""
    conn = db.get_db_connection()
    try:
        rows = conn.execute("""
        SELECT certificate_no, scope, city, ward, period_key, rank_at_nomination,
               points_at_nomination, status, certificate_type, issuing_authority,
               decision_notes, issued_at, created_at, updated_at
        FROM citizen_recognition_awards
        WHERE citizen_id = ?
        ORDER BY id DESC;
        """, (current_user["id"],)).fetchall()
        return {"recognitions": [dict(r) for r in rows]}
    finally:
        conn.close()


# --------------------------------------------------
# 2. DUAL LEADERBOARDS (CITY-WISE & WARD-WISE)
# --------------------------------------------------

@router.get("/leaderboards/periods")
def get_leaderboard_periods():
    """Return supported leaderboard periods, validated NYC wards, and civic categories."""
    conn = db.get_db_connection()
    try:
        cats = [
            r[0]
            for r in conn.execute(
                "SELECT DISTINCT problem FROM complaints WHERE status = 'Closed' ORDER BY problem ASC;"
            ).fetchall()
        ]
        verified_wards = [
            r[0]
            for r in conn.execute("""
                SELECT DISTINCT ward FROM users WHERE ward IS NOT NULL
                UNION
                SELECT DISTINCT ward FROM complaints WHERE ward IS NOT NULL
                ORDER BY ward ASC;
            """).fetchall()
        ]
        verified_cities = [
            r[0]
            for r in conn.execute("""
                SELECT DISTINCT city FROM citizen_reward_transactions WHERE city IS NOT NULL AND status = 'APPROVED'
                UNION
                SELECT DISTINCT city FROM users WHERE city IS NOT NULL
                ORDER BY city ASC;
            """).fetchall()
        ]
        return {
            "periods": ["WEEKLY", "MONTHLY", "QUARTERLY", "YEARLY", "ALL_TIME"],
            "cities": verified_cities,
            "wards": verified_wards,
            "categories": cats,
        }
    finally:
        conn.close()


@router.get("/leaderboards")
def get_dual_leaderboard(
    scope: str = Query("CITY", pattern="^(CITY|WARD)$"),
    period: str = Query("ALL_TIME"),
    city: Optional[str] = Query(None),
    ward: Optional[str] = Query(None),
    category: Optional[str] = Query(None),
    page: int = Query(1, ge=1),
    limit: int = Query(20, ge=1, le=50),
    current_user: Optional[Dict[str, Any]] = Depends(get_optional_current_user),
):
    """
    Retrieve privacy-safe City-wise or Ward-wise leaderboard.
    Excludes pending, reversed, and unverified-jurisdiction points; enforces consent.
    """
    conn = db.get_db_connection()
    try:
        effective_city = city
        effective_ward = ward
        if current_user:
            u_row = conn.execute("SELECT city, ward FROM users WHERE id = ?;", (current_user["id"],)).fetchone()
            if scope == "CITY" and not effective_city:
                effective_city = u_row["city"] if u_row else None
            if scope == "WARD" and not effective_ward:
                effective_ward = u_row["ward"] if u_row else None

        return rs.get_leaderboard(
            conn,
            scope=scope,
            period=period,
            city=effective_city,
            ward=effective_ward,
            category=category,
            page=page,
            limit=limit,
            current_user_id=current_user["id"] if current_user else None,
            include_unconsented_for_admin=False,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    finally:
        conn.close()


# --------------------------------------------------
# 3. ADMIN REWARDS MANAGEMENT & RECOGNITION
# --------------------------------------------------

@router.get("/admin/config")
def admin_get_reward_config(current_user: Dict[str, Any] = Depends(require_admin_permission("citizens", "view"))):
    conn = db.get_db_connection()
    try:
        return rs.get_reward_config(conn)
    finally:
        conn.close()


@router.put("/admin/config")
def admin_update_reward_config(
    request: RewardConfigUpdateRequest,
    current_user: Dict[str, Any] = Depends(require_admin_permission("citizens", "edit")),
):
    conn = db.get_db_connection()
    try:
        with conn:
            updated = rs.update_reward_config(conn, current_user["id"], request.model_dump())
        return {"success": True, "config": updated}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    finally:
        conn.close()


@router.get("/admin/transactions")
def admin_list_transactions(
    citizen_id: Optional[int] = Query(None),
    status: Optional[str] = Query(None, pattern="^(PENDING|APPROVED|REVERSED)$"),
    event_type: Optional[str] = Query(None),
    page: int = Query(1, ge=1),
    limit: int = Query(25, ge=1, le=100),
    current_user: Dict[str, Any] = Depends(require_admin_permission("citizens", "view")),
):
    conn = db.get_db_connection()
    try:
        where = ["1=1"]
        params = []
        if citizen_id is not None:
            where.append("t.citizen_id = ?")
            params.append(citizen_id)
        if status:
            where.append("t.status = ?")
            params.append(status)
        if event_type:
            where.append("t.event_type = ?")
            params.append(event_type)
        where_sql = " AND ".join(where)

        total = conn.execute(
            f"SELECT COUNT(*) FROM citizen_reward_transactions t WHERE {where_sql};", params
        ).fetchone()[0]
        offset = (page - 1) * limit
        rows = conn.execute(f"""
        SELECT t.*, u.full_name AS citizen_name, a.full_name AS actor_name
        FROM citizen_reward_transactions t
        JOIN users u ON u.id = t.citizen_id
        LEFT JOIN users a ON a.id = t.actor_id
        WHERE {where_sql}
        ORDER BY t.id DESC
        LIMIT ? OFFSET ?;
        """, params + [limit, offset]).fetchall()
        return {"total": total, "page": page, "limit": limit, "transactions": [dict(r) for r in rows]}
    finally:
        conn.close()


@router.post("/admin/adjustments")
def admin_manual_adjustment(
    request: ManualAdjustmentRequest,
    current_user: Dict[str, Any] = Depends(require_admin_permission("citizens", "edit")),
):
    conn = db.get_db_connection()
    try:
        with conn:
            res = rs.make_manual_adjustment(
                conn,
                citizen_id=request.citizen_id,
                points=request.points,
                reason=request.reason,
                admin_id=current_user["id"],
            )
        return {"success": True, **res}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    finally:
        conn.close()


@router.patch("/admin/citizens/{citizen_id}/ward")
def admin_assign_citizen_ward(
    citizen_id: int,
    request: CitizenWardAssignRequest,
    current_user: Dict[str, Any] = Depends(require_admin_permission("citizens", "edit")),
):
    """Authoritative admin ward/city assignment (rejects raw borough names)."""
    conn = db.get_db_connection()
    try:
        with conn:
            res = rs.assign_citizen_ward(conn, citizen_id, request.ward, current_user["id"], city=request.city)
        return {"success": True, **res}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    finally:
        conn.close()


@router.get("/admin/suspicious")
def admin_list_suspicious_accounts(current_user: Dict[str, Any] = Depends(require_admin_permission("citizens", "view"))):
    conn = db.get_db_connection()
    try:
        rows = conn.execute("""
        SELECT a.*, u.full_name, u.city, u.ward,
               (SELECT COUNT(*) FROM citizen_reward_transactions t WHERE t.citizen_id = a.citizen_id AND t.status = 'REVERSED') AS reversed_count
        FROM citizen_reward_accounts a
        JOIN users u ON u.id = a.citizen_id
        WHERE a.is_flagged_suspicious = 1
        ORDER BY a.updated_at DESC;
        """).fetchall()
        return {"accounts": [dict(r) for r in rows]}
    finally:
        conn.close()


@router.post("/admin/suspicious/{citizen_id}/resolve")
def admin_resolve_suspicious_flag(
    citizen_id: int,
    note: Optional[str] = Query("Reviewed by administrator"),
    current_user: Dict[str, Any] = Depends(require_admin_permission("citizens", "edit")),
):
    conn = db.get_db_connection()
    try:
        with conn:
            conn.execute("""
            UPDATE citizen_reward_accounts
            SET is_flagged_suspicious = 0,
                suspicious_reason = ?,
                updated_at = ?
            WHERE citizen_id = ?;
            """, (f"Cleared by admin #{current_user['id']}: {note}", rs._now_str(), citizen_id))
        return {"success": True}
    finally:
        conn.close()


@router.get("/admin/badges")
def admin_list_badges(current_user: Dict[str, Any] = Depends(require_admin_permission("citizens", "view"))):
    conn = db.get_db_connection()
    try:
        rows = conn.execute("""
        SELECT b.*,
               (SELECT COUNT(*) FROM citizen_badge_awards ba WHERE ba.badge_id = b.id) AS awarded_count
        FROM citizen_badges b
        ORDER BY b.required_verified_count ASC;
        """).fetchall()
        return {"badges": [dict(r) for r in rows]}
    finally:
        conn.close()


@router.patch("/admin/badges/{badge_id}")
def admin_update_badge(
    badge_id: int,
    request: BadgeUpdateRequest,
    current_user: Dict[str, Any] = Depends(require_admin_permission("citizens", "edit")),
):
    conn = db.get_db_connection()
    try:
        row = conn.execute("SELECT * FROM citizen_badges WHERE id = ?;", (badge_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Badge not found.")
        new_enabled = row["is_enabled"] if request.is_enabled is None else (1 if request.is_enabled else 0)
        new_req = request.required_verified_count if request.required_verified_count is not None else row["required_verified_count"]
        with conn:
            conn.execute(
                "UPDATE citizen_badges SET is_enabled = ?, required_verified_count = ? WHERE id = ?;",
                (new_enabled, new_req, badge_id),
            )
        return {"success": True}
    finally:
        conn.close()


@router.get("/admin/insights")
def admin_leaderboard_insights(
    period: str = Query("ALL_TIME"),
    current_user: Dict[str, Any] = Depends(require_admin_permission("citizens", "view")),
):
    """City-wise and ward-wise contribution summaries + top contributors for Admin."""
    conn = db.get_db_connection()
    try:
        start_ts, period_key = rs.get_period_start_utc(period)
        date_filter = "AND t.approved_at >= ?" if start_ts else ""
        params = [start_ts] if start_ts else []

        ward_summary = conn.execute(f"""
        SELECT COALESCE(t.ward, 'UNVERIFIED') AS ward,
               COUNT(DISTINCT t.citizen_id) AS contributors,
               SUM(t.points) AS total_points,
               MAX(0, SUM(CASE WHEN t.event_type = 'VERIFIED_CLOSURE' THEN 1
                               WHEN t.event_type = 'REOPEN_REVERSAL' THEN -1
                               ELSE 0 END)) AS verified_contributions
        FROM citizen_reward_transactions t
        WHERE t.status = 'APPROVED' {date_filter}
        GROUP BY COALESCE(t.ward, 'UNVERIFIED')
        ORDER BY total_points DESC;
        """, params).fetchall()

        top_city = rs.get_leaderboard(
            conn, scope="CITY", period=period, city="NEW YORK CITY", page=1, limit=10, include_unconsented_for_admin=True
        )
        return {
            "period": period.upper(),
            "period_key": period_key,
            "ward_summary": [dict(w) for w in ward_summary],
            "top_city_contributors": top_city["entries"],
        }
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    finally:
        conn.close()


@router.get("/admin/recognitions")
def admin_list_recognitions(
    status: Optional[str] = Query(None),
    current_user: Dict[str, Any] = Depends(require_admin_permission("citizens", "view")),
):
    conn = db.get_db_connection()
    try:
        where = "WHERE r.status = ?" if status else ""
        params = [status] if status else []
        rows = conn.execute(f"""
        SELECT r.*, u.full_name, u.public_alias
        FROM citizen_recognition_awards r
        JOIN users u ON u.id = r.citizen_id
        {where}
        ORDER BY r.id DESC;
        """, params).fetchall()
        results = []
        for r in rows:
            d = dict(r)
            d["display_name"] = rs.get_public_alias(d["full_name"], d["public_alias"])
            results.append(d)
        return {"recognitions": results}
    finally:
        conn.close()


@router.post("/admin/recognitions")
def admin_create_recognition(
    request: RecognitionCreateRequest,
    current_user: Dict[str, Any] = Depends(require_admin_permission("citizens", "edit")),
):
    conn = db.get_db_connection()
    try:
        user_row = conn.execute(
            "SELECT id, full_name, role, city, ward FROM users WHERE id = ?;",
            (request.citizen_id,),
        ).fetchone()
        if not user_row or user_row["role"] != "citizen":
            raise HTTPException(status_code=404, detail="Citizen account not found.")

        _, period_key = rs.get_period_start_utc(request.period)
        target_city = (request.city or user_row["city"] or "").strip().upper()
        if not target_city:
            raise HTTPException(status_code=400, detail="Verified city is required for recognition.")
        target_ward = (request.ward.strip().upper() if request.ward else user_row["ward"]) if request.scope == "WARD" else None
        if request.scope == "WARD" and not target_ward:
            raise HTTPException(status_code=400, detail="Ward is required for WARD scope recognition.")

        lb = rs.get_leaderboard(
            conn,
            scope=request.scope,
            period=request.period,
            city=target_city,
            ward=target_ward,
            page=1,
            limit=50,
            current_user_id=request.citizen_id,
            include_unconsented_for_admin=True,
        )
        rank_val = lb["my_rank"]["rank"] if lb.get("my_rank") else None
        pts_val = lb["my_rank"]["points"] if lb.get("my_rank") else 0
        if pts_val <= 0:
            raise HTTPException(status_code=400, detail="Citizen has 0 verified points in the selected scope/period.")

        cert_no = f"CERT-{rs._now_utc().year}-{secrets.token_hex(4).upper()}"
        now_s = rs._now_str()
        with conn:
            cur = conn.cursor()
            award_id = db.insert_returning_id(cur, """
            INSERT INTO citizen_recognition_awards (
                certificate_no, citizen_id, scope, city, ward, period_key,
                rank_at_nomination, points_at_nomination, status, certificate_type,
                issuing_authority, decision_notes, nominated_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Shortlisted', ?, ?, ?, ?, ?, ?);
            """, (
                cert_no,
                request.citizen_id,
                request.scope,
                target_city,
                target_ward,
                period_key,
                rank_val,
                pts_val,
                request.certificate_type,
                request.issuing_authority or "Urban Service Resolution Platform",
                request.decision_notes,
                current_user["id"],
                now_s,
                now_s,
            ))
        return {"success": True, "award_id": award_id, "certificate_no": cert_no, "status": "Shortlisted"}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        if db.is_unique_violation(exc):
            raise HTTPException(status_code=400, detail="A recognition record already exists for this citizen, scope, and period.")
        raise
    finally:
        conn.close()


@router.patch("/admin/recognitions/{award_id}")
def admin_update_recognition_status(
    award_id: int,
    request: RecognitionStatusUpdateRequest,
    current_user: Dict[str, Any] = Depends(require_admin_permission("citizens", "edit")),
):
    if request.status not in rs.VALID_RECOGNITION_STATUSES:
        raise HTTPException(status_code=400, detail="Invalid recognition status.")

    conn = db.get_db_connection()
    try:
        award = conn.execute("SELECT * FROM citizen_recognition_awards WHERE id = ?;", (award_id,)).fetchone()
        if not award:
            raise HTTPException(status_code=404, detail="Recognition record not found.")

        # Enforce explicit approval before issuing certificate
        if request.status == "Issued" and award["status"] not in ("Approved", "Issued"):
            raise HTTPException(
                status_code=400,
                detail="Recognition must be explicitly Approved before a certificate can be Issued.",
            )

        now_s = rs._now_str()
        cert_type = request.certificate_type or award["certificate_type"]
        authority = request.issuing_authority or award["issuing_authority"]
        notes = request.decision_notes if request.decision_notes is not None else award["decision_notes"]
        approved_by = current_user["id"] if request.status in ("Approved", "Issued") else award["approved_by"]
        issued_at = now_s if request.status == "Issued" else award["issued_at"]

        with conn:
            conn.execute("""
            UPDATE citizen_recognition_awards
            SET status = ?,
                certificate_type = ?,
                issuing_authority = ?,
                decision_notes = ?,
                approved_by = ?,
                issued_at = ?,
                updated_at = ?
            WHERE id = ?;
            """, (request.status, cert_type, authority, notes, approved_by, issued_at, now_s, award_id))
        return {"success": True, "status": request.status, "certificate_no": award["certificate_no"]}
    finally:
        conn.close()


@router.get("/certificates/{certificate_no}/download")
def download_recognition_certificate(
    certificate_no: str,
    current_user: Dict[str, Any] = Depends(get_current_user),
):
    """Download printable certificate for an Issued award (admin or owning citizen only)."""
    conn = db.get_db_connection()
    try:
        row = conn.execute("""
        SELECT r.*, u.full_name, u.public_alias
        FROM citizen_recognition_awards r
        JOIN users u ON u.id = r.citizen_id
        WHERE r.certificate_no = ?;
        """, (certificate_no,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Certificate not found.")

        is_admin = current_user["role"] == "admin"
        is_owner = current_user["id"] == row["citizen_id"]
        if not is_admin and not is_owner:
            raise HTTPException(status_code=403, detail="Forbidden: You are not authorized to access this certificate.")
        if row["status"] != "Issued":
            raise HTTPException(status_code=400, detail="Certificate has not been officially issued yet.")

        award = dict(row)
        html = rs.render_certificate_html(award, rs.get_public_alias(award["full_name"], award["public_alias"]))
        return HTMLResponse(
            content=html,
            headers={"Content-Disposition": f'attachment; filename="{certificate_no}.html"'},
        )
    finally:
        conn.close()

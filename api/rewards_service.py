"""
api/rewards_service.py

Citizen Civic Engagement, Gamified Rewards, Dual Leaderboards (City & Ward),
Anti-Fraud Ledger, Badges, and Municipal Recognition Engine.
"""

import secrets
import sqlite3
from datetime import datetime, timezone, timedelta
from typing import Optional, Dict, Any, List, Tuple

from api.location_service import is_within_nyc, reverse_geocode

NYC_BOROUGHS = {"MANHATTAN", "BROOKLYN", "QUEENS", "BRONX", "STATEN ISLAND"}

VALID_PERIODS = {"WEEKLY", "MONTHLY", "QUARTERLY", "YEARLY", "ALL_TIME"}
VALID_RECOGNITION_STATUSES = {"Eligible", "Shortlisted", "Under Review", "Approved", "Rejected", "Issued"}
VALID_CERT_TYPES = {"PLATFORM_PARTICIPATION", "OFFICIAL_MUNICIPAL"}


def _now_utc() -> datetime:
    return datetime.now(timezone.utc)


def _now_str() -> str:
    return _now_utc().strftime("%Y-%m-%d %H:%M:%S")


def resolve_complaint_jurisdiction(
    latitude: Optional[float] = None,
    longitude: Optional[float] = None,
) -> Tuple[Optional[str], Optional[str]]:
    """
    Determine validated (city, ward) strictly from validated coordinate geometry/geocoding.
    Never infers city or ward from borough names alone, and never defaults unknown locations to NYC.
    """
    if latitude is not None and longitude is not None:
        if is_within_nyc(latitude, longitude):
            return "NEW YORK CITY", None
        try:
            rg = reverse_geocode(latitude, longitude)
            if rg.get("success") and rg.get("city"):
                return str(rg["city"]).strip().upper(), None
        except Exception:
            pass
    return None, None


def assign_citizen_ward(
    conn: sqlite3.Connection,
    citizen_id: int,
    ward: Optional[str],
    admin_id: int,
    city: Optional[str] = None,
) -> Dict[str, Any]:
    """Allow an authorized admin to assign or clear a validated citizen ward/city (rejecting raw borough names)."""
    user_row = conn.execute("SELECT id, role, city FROM users WHERE id = ?;", (citizen_id,)).fetchone()
    if not user_row or user_row["role"] != "citizen":
        raise ValueError("Target user must be an existing citizen account.")

    clean_ward = ward.strip().upper() if ward and ward.strip() else None
    if clean_ward and clean_ward in NYC_BOROUGHS:
        raise ValueError("Borough names cannot be assigned as wards; provide an authoritative ward identifier.")

    clean_city = city.strip().upper() if city and city.strip() else user_row["city"]
    if clean_city and clean_city in NYC_BOROUGHS:
        raise ValueError("Borough names cannot be assigned as cities; provide an authoritative city name.")

    conn.execute("UPDATE users SET ward = ?, city = ? WHERE id = ?;", (clean_ward, clean_city, citizen_id))
    return {"citizen_id": citizen_id, "city": clean_city, "ward": clean_ward, "updated_by": admin_id}


def get_public_alias(full_name: Optional[str], public_alias: Optional[str] = None) -> str:
    """Return a privacy-safe public display name (e.g., 'Jane D.') without PII."""
    if public_alias and public_alias.strip():
        return public_alias.strip()[:40]
    name = (full_name or "Civic Contributor").strip()
    parts = [p for p in name.split() if p]
    if len(parts) >= 2:
        return f"{parts[0]} {parts[-1][0].upper()}."
    return parts[0] if parts else "Civic Contributor"


def get_reward_config(conn: sqlite3.Connection) -> Dict[str, Any]:
    """Fetch current reward scoring rules and level thresholds."""
    row = conn.execute("SELECT * FROM reward_config WHERE id = 1;").fetchone()
    if not row:
        now_s = _now_str()
        conn.execute("INSERT OR IGNORE INTO reward_config (id, updated_at) VALUES (1, ?);", (now_s,))
        row = conn.execute("SELECT * FROM reward_config WHERE id = 1;").fetchone()
    return dict(row)


def update_reward_config(conn: sqlite3.Connection, admin_id: int, updates: Dict[str, Any]) -> Dict[str, Any]:
    """Validate and update reward scoring rules and level thresholds."""
    current = get_reward_config(conn)
    merged = {**current, **{k: v for k, v in updates.items() if v is not None}}

    score_fields = [
        "pending_submission_points",
        "verified_closure_points",
        "useful_evidence_points",
        "unique_issue_bonus_points",
        "duplicate_points",
        "rejected_points",
    ]
    for f in score_fields:
        if int(merged[f]) < 0:
            raise ValueError(f"{f} cannot be negative.")

    mins = [
        int(merged["bronze_min"]),
        int(merged["silver_min"]),
        int(merged["gold_min"]),
        int(merged["platinum_min"]),
        int(merged["diamond_min"]),
    ]
    if mins[0] < 0 or mins != sorted(mins) or len(set(mins)) != len(mins):
        raise ValueError("Level thresholds must be non-negative and strictly increasing (Bronze < Silver < Gold < Platinum < Diamond).")

    now_s = _now_str()
    conn.execute("""
    UPDATE reward_config
    SET pending_submission_points = ?,
        verified_closure_points = ?,
        useful_evidence_points = ?,
        unique_issue_bonus_points = ?,
        duplicate_points = ?,
        rejected_points = ?,
        bronze_min = ?,
        silver_min = ?,
        gold_min = ?,
        platinum_min = ?,
        diamond_min = ?,
        city_leaderboard_enabled = ?,
        ward_leaderboard_enabled = ?,
        updated_at = ?,
        updated_by = ?
    WHERE id = 1;
    """, (
        int(merged["pending_submission_points"]),
        int(merged["verified_closure_points"]),
        int(merged["useful_evidence_points"]),
        int(merged["unique_issue_bonus_points"]),
        int(merged["duplicate_points"]),
        int(merged["rejected_points"]),
        int(merged["bronze_min"]),
        int(merged["silver_min"]),
        int(merged["gold_min"]),
        int(merged["platinum_min"]),
        int(merged["diamond_min"]),
        1 if merged["city_leaderboard_enabled"] else 0,
        1 if merged["ward_leaderboard_enabled"] else 0,
        now_s,
        admin_id,
    ))
    return get_reward_config(conn)


def compute_level_info(lifetime_points: int, cfg: Dict[str, Any]) -> Dict[str, Any]:
    """Compute current citizen level and progress toward next level."""
    levels = [
        ("Bronze Citizen", int(cfg["bronze_min"])),
        ("Silver Citizen", int(cfg["silver_min"])),
        ("Gold Citizen", int(cfg["gold_min"])),
        ("Platinum Citizen", int(cfg["platinum_min"])),
        ("Diamond Citizen", int(cfg["diamond_min"])),
    ]
    pts = max(0, int(lifetime_points))
    current_idx = 0
    for idx, (_, min_pts) in enumerate(levels):
        if pts >= min_pts:
            current_idx = idx

    current_name, current_min = levels[current_idx]
    if current_idx < len(levels) - 1:
        next_name, next_min = levels[current_idx + 1]
        span = max(1, next_min - current_min)
        progress_pct = min(100, max(0, round(((pts - current_min) / span) * 100)))
        points_to_next = max(0, next_min - pts)
    else:
        next_name = None
        next_min = None
        progress_pct = 100
        points_to_next = 0

    return {
        "current_level": current_name,
        "next_level": next_name,
        "next_level_min": next_min,
        "points_to_next_level": points_to_next,
        "progress_percent": progress_pct,
    }


def ensure_reward_account(conn: sqlite3.Connection, citizen_id: int) -> None:
    """Create citizen_reward_accounts row if it does not exist."""
    conn.execute("""
    INSERT OR IGNORE INTO citizen_reward_accounts (citizen_id, updated_at)
    VALUES (?, ?);
    """, (citizen_id, _now_str()))


def recompute_account_balances(conn: sqlite3.Connection, citizen_id: int) -> Dict[str, Any]:
    """
    Recompute materialized balances on citizen_reward_accounts strictly from the immutable ledger.
    Approved transactions (including approved compensating REOPEN_REVERSAL debits) sum cleanly.
    """
    ensure_reward_account(conn, citizen_id)
    cfg = get_reward_config(conn)

    row = conn.execute("""
    SELECT
        COALESCE(SUM(CASE WHEN status = 'APPROVED' THEN points ELSE 0 END), 0) AS net_approved,
        COALESCE(SUM(CASE WHEN status = 'PENDING' THEN points ELSE 0 END), 0) AS net_pending,
        COALESCE(SUM(CASE WHEN status = 'APPROVED' AND event_type = 'VERIFIED_CLOSURE' THEN 1
                          WHEN status = 'APPROVED' AND event_type = 'REOPEN_REVERSAL' THEN -1
                          ELSE 0 END), 0) AS net_verified_count,
        COALESCE(SUM(CASE WHEN status = 'APPROVED' AND event_type = 'UNIQUE_ISSUE_BONUS' THEN 1
                          WHEN status = 'APPROVED' AND event_type = 'REOPEN_REVERSAL' THEN -1
                          ELSE 0 END), 0) AS net_unique_count
    FROM citizen_reward_transactions
    WHERE citizen_id = ?;
    """, (citizen_id,)).fetchone()

    available_points = max(0, int(row["net_approved"]))
    pending_points = max(0, int(row["net_pending"]))
    lifetime_points = available_points
    verified_count = max(0, int(row["net_verified_count"]))
    unique_count = max(0, int(row["net_unique_count"]))
    level_info = compute_level_info(lifetime_points, cfg)
    now_s = _now_str()

    conn.execute("""
    UPDATE citizen_reward_accounts
    SET available_points = ?,
        pending_points = ?,
        lifetime_points = ?,
        current_level = ?,
        verified_complaints_count = ?,
        unique_issues_count = ?,
        updated_at = ?
    WHERE citizen_id = ?;
    """, (
        available_points,
        pending_points,
        lifetime_points,
        level_info["current_level"],
        verified_count,
        unique_count,
        now_s,
        citizen_id,
    ))
    return {
        "citizen_id": citizen_id,
        "available_points": available_points,
        "pending_points": pending_points,
        "lifetime_points": lifetime_points,
        "verified_complaints_count": verified_count,
        "unique_issues_count": unique_count,
        **level_info,
    }


def _insert_ledger_tx(
    conn: sqlite3.Connection,
    *,
    idempotency_key: str,
    citizen_id: int,
    complaint_id: Optional[int],
    complaint_reference: Optional[str],
    event_type: str,
    points: int,
    status: str,
    reason: str,
    description: Optional[str],
    city: Optional[str],
    ward: Optional[str],
    civic_category: Optional[str],
    actor_id: Optional[int] = None,
    related_transaction_id: Optional[int] = None,
    approved_at: Optional[str] = None,
) -> Optional[int]:
    """Insert a ledger transaction idempotently. Returns row ID if inserted, None if already existed."""
    existing = conn.execute(
        "SELECT id FROM citizen_reward_transactions WHERE idempotency_key = ?;",
        (idempotency_key,),
    ).fetchone()
    if existing:
        return None

    tx_ref = f"TXN-{_now_utc().year}-{secrets.token_hex(4).upper()}"
    now_s = _now_str()
    cursor = conn.execute("""
    INSERT INTO citizen_reward_transactions (
        transaction_ref, idempotency_key, citizen_id, complaint_id, complaint_reference,
        event_type, points, status, reason, description, city, ward, civic_category,
        actor_id, related_transaction_id, created_at, approved_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
    """, (
        tx_ref,
        idempotency_key,
        citizen_id,
        complaint_id,
        complaint_reference,
        event_type,
        int(points),
        status,
        reason,
        description,
        city,
        ward,
        civic_category,
        actor_id,
        related_transaction_id,
        now_s,
        approved_at,
    ))
    return cursor.lastrowid


def _check_suspicious_activity(conn: sqlite3.Connection, citizen_id: int) -> None:
    """
    Flag unusual contribution patterns for manual admin review without auto-penalizing
    or accusing citizens who report legitimate, distinct civic issues.
    """
    ensure_reward_account(conn, citizen_id)
    cutoff_24h = (_now_utc() - timedelta(hours=24)).strftime("%Y-%m-%d %H:%M:%S")
    recent_count = conn.execute(
        "SELECT COUNT(*) FROM complaints WHERE citizen_id = ? AND created_at >= ?;",
        (citizen_id, cutoff_24h),
    ).fetchone()[0]
    dup_count = conn.execute(
        "SELECT COUNT(*) FROM complaints WHERE citizen_id = ? AND duplicate_status = 'DUPLICATE';",
        (citizen_id,),
    ).fetchone()[0]
    rej_count = conn.execute(
        "SELECT COUNT(*) FROM complaints WHERE citizen_id = ? AND status = 'Rejected';",
        (citizen_id,),
    ).fetchone()[0]

    reasons = []
    if recent_count >= 5:
        reasons.append(f"{recent_count} complaints submitted in last 24h")
    if dup_count >= 3:
        reasons.append(f"{dup_count} confirmed duplicate complaints")
    if rej_count >= 2:
        reasons.append(f"{rej_count} rejected complaints")

    if reasons:
        conn.execute("""
        UPDATE citizen_reward_accounts
        SET is_flagged_suspicious = 1,
            suspicious_reason = ?,
            updated_at = ?
        WHERE citizen_id = ?;
        """, ("; ".join(reasons), _now_str(), citizen_id))


def record_pending_submission_points(
    conn: sqlite3.Connection,
    complaint_id: int,
    citizen_id: int,
    reference_no: str,
    borough: Optional[str],
    civic_category: Optional[str],
    city: Optional[str] = None,
    ward: Optional[str] = None,
) -> None:
    """Award pending points when a valid complaint is submitted (held until admin closure)."""
    cfg = get_reward_config(conn)
    pts = int(cfg["pending_submission_points"])
    ensure_reward_account(conn, citizen_id)

    if pts > 0:
        _insert_ledger_tx(
            conn,
            idempotency_key=f"SUBMISSION_PENDING:{complaint_id}",
            citizen_id=citizen_id,
            complaint_id=complaint_id,
            complaint_reference=reference_no,
            event_type="SUBMISSION_PENDING",
            points=pts,
            status="PENDING",
            reason="Valid complaint submitted (pending administrative verification)",
            description=f"Pending +{pts} pts for complaint {reference_no}. Released after verified resolution.",
            city=city,
            ward=ward,
            civic_category=civic_category,
            actor_id=citizen_id,
        )

    _check_suspicious_activity(conn, citizen_id)
    recompute_account_balances(conn, citizen_id)


def _current_closure_cycle(conn: sqlite3.Connection, complaint_id: int) -> int:
    """Count prior reopen reversals so re-verified reopened complaints get a fresh idempotency cycle."""
    row = conn.execute(
        "SELECT COUNT(*) FROM citizen_reward_transactions WHERE complaint_id = ? AND event_type = 'REOPEN_REVERSAL';",
        (complaint_id,),
    ).fetchone()
    return int(row[0]) if row else 0


def award_verified_closure_points(
    conn: sqlite3.Connection,
    complaint_id: int,
    admin_id: int,
) -> Dict[str, Any]:
    """
    Award verified civic reward points when an admin officially verifies and closes a complaint.
    Idempotent per closure cycle; excludes confirmed duplicates.
    """
    comp = conn.execute("""
    SELECT id, reference_no, citizen_id, borough, city, ward, problem, duplicate_status, status
    FROM complaints WHERE id = ?;
    """, (complaint_id,)).fetchone()
    if not comp:
        return {"awarded": False, "reason": "Complaint not found"}

    citizen_id = comp["citizen_id"]
    ensure_reward_account(conn, citizen_id)
    cfg = get_reward_config(conn)
    user_juris = conn.execute("SELECT city, ward FROM users WHERE id = ?;", (citizen_id,)).fetchone()
    verified_user_city = user_juris["city"] if (user_juris and user_juris["city"] and user_juris["city"].upper() not in NYC_BOROUGHS) else None
    verified_user_ward = user_juris["ward"] if (user_juris and user_juris["ward"] and user_juris["ward"].upper() not in NYC_BOROUGHS) else None
    city = comp["city"] if (comp["city"] and comp["city"].upper() not in NYC_BOROUGHS) else verified_user_city
    ward = comp["ward"] if (comp["ward"] and comp["ward"].upper() not in NYC_BOROUGHS) else verified_user_ward
    category = comp["problem"]
    now_s = _now_str()

    # Confirmed duplicates earn zero additional points
    if comp["duplicate_status"] == "DUPLICATE":
        void_pending_points_for_complaint(conn, complaint_id, admin_id, "Confirmed duplicate complaint; no reward points awarded.")
        return {"awarded": False, "reason": "Confirmed duplicate complaint"}

    cycle = _current_closure_cycle(conn, complaint_id)

    # 1. Release any pending submission points to APPROVED
    pending_rows = conn.execute("""
    SELECT id FROM citizen_reward_transactions
    WHERE complaint_id = ? AND citizen_id = ? AND status = 'PENDING';
    """, (complaint_id, citizen_id)).fetchall()
    for pr in pending_rows:
        conn.execute("""
        UPDATE citizen_reward_transactions
        SET status = 'APPROVED', approved_at = ?, actor_id = COALESCE(actor_id, ?)
        WHERE id = ? AND status = 'PENDING';
        """, (now_s, admin_id, pr["id"]))

    # 2. Official verified closure bonus
    closure_pts = int(cfg["verified_closure_points"])
    if closure_pts > 0:
        _insert_ledger_tx(
            conn,
            idempotency_key=f"VERIFIED_CLOSURE:{complaint_id}:{cycle}",
            citizen_id=citizen_id,
            complaint_id=complaint_id,
            complaint_reference=comp["reference_no"],
            event_type="VERIFIED_CLOSURE",
            points=closure_pts,
            status="APPROVED",
            reason="Complaint officially verified and closed by administration",
            description=f"+{closure_pts} pts awarded upon verified closure of {comp['reference_no']}.",
            city=city,
            ward=ward,
            civic_category=category,
            actor_id=admin_id,
            approved_at=now_s,
        )

    # 3. Useful evidence accepted bonus (if completion evidence exists)
    ev_count = conn.execute(
        "SELECT COUNT(*) FROM complaint_evidence WHERE complaint_id = ?;",
        (complaint_id,),
    ).fetchone()[0]
    ev_pts = int(cfg["useful_evidence_points"])
    if ev_count > 0 and ev_pts > 0:
        _insert_ledger_tx(
            conn,
            idempotency_key=f"USEFUL_EVIDENCE:{complaint_id}:{cycle}",
            citizen_id=citizen_id,
            complaint_id=complaint_id,
            complaint_reference=comp["reference_no"],
            event_type="USEFUL_EVIDENCE",
            points=ev_pts,
            status="APPROVED",
            reason="Verified resolution evidence accepted by administrator",
            description=f"+{ev_pts} pts for verified evidence on {comp['reference_no']}.",
            city=city,
            ward=ward,
            civic_category=category,
            actor_id=admin_id,
            approved_at=now_s,
        )

    # 4. Verified unique issue bonus (non-duplicate)
    uniq_pts = int(cfg["unique_issue_bonus_points"])
    if uniq_pts > 0:
        _insert_ledger_tx(
            conn,
            idempotency_key=f"UNIQUE_ISSUE_BONUS:{complaint_id}:{cycle}",
            citizen_id=citizen_id,
            complaint_id=complaint_id,
            complaint_reference=comp["reference_no"],
            event_type="UNIQUE_ISSUE_BONUS",
            points=uniq_pts,
            status="APPROVED",
            reason="Verified unique civic issue bonus",
            description=f"+{uniq_pts} pts unique issue contribution bonus for {comp['reference_no']}.",
            city=city,
            ward=ward,
            civic_category=category,
            actor_id=admin_id,
            approved_at=now_s,
        )

    summary = recompute_account_balances(conn, citizen_id)
    new_badges = evaluate_and_award_badges(conn, citizen_id, trigger_complaint_id=complaint_id)
    return {"awarded": True, "summary": summary, "new_badges": new_badges}


def void_pending_points_for_complaint(
    conn: sqlite3.Connection,
    complaint_id: int,
    actor_id: Optional[int],
    reason: str,
    event_type: str = "REJECTED_VOID",
) -> None:
    """Void pending points (e.g. rejected or duplicate complaint) without deleting history."""
    pending = conn.execute(
        "SELECT id, citizen_id FROM citizen_reward_transactions WHERE complaint_id = ? AND status = 'PENDING';",
        (complaint_id,),
    ).fetchall()
    if not pending:
        return
    citizen_ids = set()
    for row in pending:
        citizen_ids.add(row["citizen_id"])
        conn.execute("""
        UPDATE citizen_reward_transactions
        SET status = 'REVERSED',
            reason = ?,
            actor_id = COALESCE(?, actor_id)
        WHERE id = ? AND status = 'PENDING';
        """, (reason, actor_id, row["id"]))

    if event_type in ("DUPLICATE_VOID", "REJECTED_VOID"):
        _check_suspicious_activity(conn, next(iter(citizen_ids)))

    for cid in citizen_ids:
        recompute_account_balances(conn, cid)


def reverse_awarded_points_for_reopen(
    conn: sqlite3.Connection,
    complaint_id: int,
    admin_id: int,
    reason: str,
) -> None:
    """
    Record a compensating REOPEN_REVERSAL ledger transaction when a closed,
    rewarded complaint is reopened, preserving all historical transactions.
    """
    comp = conn.execute("""
    SELECT id, reference_no, citizen_id, borough, city, ward, problem
    FROM complaints WHERE id = ?;
    """, (complaint_id,)).fetchone()
    if not comp:
        return

    citizen_id = comp["citizen_id"]
    net_row = conn.execute("""
    SELECT COALESCE(SUM(points), 0) AS net_pts
    FROM citizen_reward_transactions
    WHERE complaint_id = ? AND citizen_id = ? AND status = 'APPROVED';
    """, (complaint_id, citizen_id)).fetchone()
    net_pts = int(net_row["net_pts"]) if net_row else 0
    if net_pts <= 0:
        return

    cycle = _current_closure_cycle(conn, complaint_id)
    city = comp["city"] if (comp["city"] and comp["city"].upper() not in NYC_BOROUGHS) else None
    ward = comp["ward"] if (comp["ward"] and comp["ward"].upper() not in NYC_BOROUGHS) else None

    _insert_ledger_tx(
        conn,
        idempotency_key=f"REOPEN_REVERSAL:{complaint_id}:{cycle}",
        citizen_id=citizen_id,
        complaint_id=complaint_id,
        complaint_reference=comp["reference_no"],
        event_type="REOPEN_REVERSAL",
        points=-net_pts,
        status="APPROVED",
        reason=f"Compensating reversal on case reopen: {reason}",
        description=f"Reversed {net_pts} pts because {comp['reference_no']} was reopened from Closed.",
        city=city,
        ward=ward,
        civic_category=comp["problem"],
        actor_id=admin_id,
        approved_at=_now_str(),
    )
    recompute_account_balances(conn, citizen_id)


def make_manual_adjustment(
    conn: sqlite3.Connection,
    citizen_id: int,
    points: int,
    reason: str,
    admin_id: int,
) -> Dict[str, Any]:
    """Audited manual reward points adjustment by authorized admin."""
    if not reason or len(reason.strip()) < 5:
        raise ValueError("A detailed justification reason (minimum 5 characters) is required for manual point adjustments.")
    if points == 0:
        raise ValueError("Adjustment points must be non-zero.")

    user_row = conn.execute("SELECT id, role, city, ward FROM users WHERE id = ?;", (citizen_id,)).fetchone()
    if not user_row or user_row["role"] != "citizen":
        raise ValueError("Target user must be an existing citizen account.")

    ensure_reward_account(conn, citizen_id)
    key = f"MANUAL_ADJUSTMENT:{citizen_id}:{secrets.token_hex(6)}"
    tx_id = _insert_ledger_tx(
        conn,
        idempotency_key=key,
        citizen_id=citizen_id,
        complaint_id=None,
        complaint_reference=None,
        event_type="MANUAL_ADJUSTMENT",
        points=int(points),
        status="APPROVED",
        reason=reason.strip(),
        description=f"Administrative manual adjustment ({points:+d} pts) by admin #{admin_id}.",
        city=user_row["city"],
        ward=user_row["ward"],
        civic_category=None,
        actor_id=admin_id,
        approved_at=_now_str(),
    )
    summary = recompute_account_balances(conn, citizen_id)
    return {"transaction_id": tx_id, "summary": summary}


def evaluate_and_award_badges(
    conn: sqlite3.Connection,
    citizen_id: int,
    trigger_complaint_id: Optional[int] = None,
) -> List[Dict[str, Any]]:
    """Evaluate enabled badge criteria against verified, non-duplicate closed complaints."""
    badges = conn.execute("SELECT * FROM citizen_badges WHERE is_enabled = 1;").fetchall()
    verified_rows = conn.execute("""
    SELECT id, agency, problem, problem_detail
    FROM complaints
    WHERE citizen_id = ?
      AND status = 'Closed'
      AND COALESCE(duplicate_status, 'NONE') != 'DUPLICATE';
    """, (citizen_id,)).fetchall()

    total_verified = len(verified_rows)
    newly_awarded = []
    now_s = _now_str()

    for b in badges:
        cat_filter = b["category_filter"]
        req_count = int(b["required_verified_count"])
        if not cat_filter:
            qualifies = total_verified >= req_count
        else:
            keywords = [k.strip().lower() for k in cat_filter.split("|") if k.strip()]
            matched = 0
            for vr in verified_rows:
                haystack = f"{vr['agency']} {vr['problem']} {vr['problem_detail']}".lower()
                if any(kw in haystack for kw in keywords):
                    matched += 1
            qualifies = matched >= req_count

        if qualifies:
            cur = conn.execute("""
            INSERT OR IGNORE INTO citizen_badge_awards (citizen_id, badge_id, awarded_at, trigger_complaint_id)
            VALUES (?, ?, ?, ?);
            """, (citizen_id, b["id"], now_s, trigger_complaint_id))
            if cur.rowcount > 0:
                newly_awarded.append({"code": b["code"], "name": b["name"], "awarded_at": now_s})

    return newly_awarded


def get_period_start_utc(period: str) -> Tuple[Optional[str], str]:
    """
    Compute consistent UTC period start timestamp and canonical period_key.
    """
    p = (period or "ALL_TIME").upper().strip()
    if p not in VALID_PERIODS:
        raise ValueError(f"Invalid period '{period}'. Allowed: {', '.join(sorted(VALID_PERIODS))}.")

    now = _now_utc()
    if p == "WEEKLY":
        start = (now - timedelta(days=now.weekday())).replace(hour=0, minute=0, second=0, microsecond=0)
        iso_year, iso_week, _ = now.isocalendar()
        return start.strftime("%Y-%m-%d %H:%M:%S"), f"WEEKLY:{iso_year}-W{iso_week:02d}"
    if p == "MONTHLY":
        start = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
        return start.strftime("%Y-%m-%d %H:%M:%S"), f"MONTHLY:{now.strftime('%Y-%m')}"
    if p == "QUARTERLY":
        q_month = ((now.month - 1) // 3) * 3 + 1
        q_num = ((now.month - 1) // 3) + 1
        start = now.replace(month=q_month, day=1, hour=0, minute=0, second=0, microsecond=0)
        return start.strftime("%Y-%m-%d %H:%M:%S"), f"QUARTERLY:{now.year}-Q{q_num}"
    if p == "YEARLY":
        start = now.replace(month=1, day=1, hour=0, minute=0, second=0, microsecond=0)
        return start.strftime("%Y-%m-%d %H:%M:%S"), f"YEARLY:{now.year}"
    return None, "ALL_TIME"


def get_leaderboard(
    conn: sqlite3.Connection,
    *,
    scope: str = "CITY",
    period: str = "ALL_TIME",
    city: Optional[str] = None,
    ward: Optional[str] = None,
    category: Optional[str] = None,
    page: int = 1,
    limit: int = 20,
    current_user_id: Optional[int] = None,
    include_unconsented_for_admin: bool = False,
) -> Dict[str, Any]:
    """
    Compute City-wise or Ward-wise citizen leaderboard from approved reward ledger entries.
    Excludes PENDING and REVERSED transactions. Enforces consent and zero-PII output.
    """
    scope_u = (scope or "CITY").upper().strip()
    if scope_u not in ("CITY", "WARD"):
        raise ValueError("Leaderboard scope must be 'CITY' or 'WARD'.")

    cfg = get_reward_config(conn)
    if scope_u == "CITY" and not cfg["city_leaderboard_enabled"] and not include_unconsented_for_admin:
        return {"enabled": False, "scope": "CITY", "entries": [], "total": 0, "my_rank": None, "nearby": []}
    if scope_u == "WARD" and not cfg["ward_leaderboard_enabled"] and not include_unconsented_for_admin:
        return {"enabled": False, "scope": "WARD", "entries": [], "total": 0, "my_rank": None, "nearby": []}

    start_ts, period_key = get_period_start_utc(period)
    target_city = city.strip().upper() if city and city.strip() else None
    target_ward = ward.strip().upper() if ward and ward.strip() else None

    if scope_u == "CITY" and (not target_city or target_city in NYC_BOROUGHS):
        return {
            "enabled": True,
            "scope": "CITY",
            "period": period.upper(),
            "period_key": period_key,
            "city": None,
            "city_status": "NEEDS_VERIFICATION",
            "message": "Verified city jurisdiction is required for the city-wise leaderboard.",
            "entries": [],
            "total": 0,
            "my_rank": None,
            "nearby": [],
        }

    if scope_u == "WARD" and (not target_ward or target_ward in NYC_BOROUGHS):
        return {
            "enabled": True,
            "scope": "WARD",
            "period": period.upper(),
            "period_key": period_key,
            "city": target_city,
            "ward": None,
            "ward_status": "NEEDS_VERIFICATION",
            "message": "Verified ward mapping is unavailable. Borough names cannot be used as wards.",
            "entries": [],
            "total": 0,
            "my_rank": None,
            "nearby": [],
        }

    where = ["u.role = 'citizen'", "t.status = 'APPROVED'"]
    params: List[Any] = []

    if target_city:
        where.append("t.city IS NOT NULL AND UPPER(t.city) = ?")
        params.append(target_city)

    if not include_unconsented_for_admin:
        where.append("u.leaderboard_consent = 1")

    if scope_u == "WARD":
        where.append("t.ward IS NOT NULL AND UPPER(t.ward) = ?")
        params.append(target_ward)

    if start_ts:
        where.append("t.approved_at >= ?")
        params.append(start_ts)

    if category and category.strip() and category.strip().upper() != "ALL":
        where.append("t.civic_category = ?")
        params.append(category.strip())

    where_sql = " AND ".join(where)

    sql = f"""
    SELECT
        t.citizen_id,
        u.full_name,
        u.public_alias,
        u.city AS user_city,
        u.ward AS user_ward,
        u.leaderboard_consent,
        COALESCE(a.current_level, 'Bronze Citizen') AS level,
        SUM(t.points) AS period_points,
        MAX(0, SUM(CASE WHEN t.event_type = 'VERIFIED_CLOSURE' THEN 1
                        WHEN t.event_type = 'REOPEN_REVERSAL' THEN -1
                        ELSE 0 END)) AS verified_count,
        MIN(t.approved_at) AS earliest_approved_at,
        (SELECT COUNT(*) FROM citizen_badge_awards ba WHERE ba.citizen_id = t.citizen_id) AS badge_count
    FROM citizen_reward_transactions t
    JOIN users u ON u.id = t.citizen_id
    LEFT JOIN citizen_reward_accounts a ON a.citizen_id = t.citizen_id
    WHERE {where_sql}
    GROUP BY t.citizen_id
    HAVING period_points > 0
    ORDER BY period_points DESC, verified_count DESC, earliest_approved_at ASC, t.citizen_id ASC;
    """
    rows = conn.execute(sql, params).fetchall()

    ranked_all = []
    my_entry = None
    for idx, r in enumerate(rows, start=1):
        entry = {
            "rank": idx,
            "display_name": get_public_alias(r["full_name"], r["public_alias"]),
            "points": int(r["period_points"]),
            "verified_contributions": int(r["verified_count"]),
            "level": r["level"],
            "badge_count": int(r["badge_count"]),
            "city": r["user_city"] or target_city,
            "ward": r["user_ward"] or target_ward,
            "is_current_user": (current_user_id is not None and r["citizen_id"] == current_user_id),
        }
        if include_unconsented_for_admin:
            entry["citizen_id"] = r["citizen_id"]
            entry["leaderboard_consent"] = bool(r["leaderboard_consent"])
        ranked_all.append(entry)
        if entry["is_current_user"]:
            my_entry = entry

    safe_page = max(1, int(page))
    safe_limit = min(50, max(1, int(limit)))
    offset = (safe_page - 1) * safe_limit
    paged_entries = ranked_all[offset : offset + safe_limit]

    nearby = []
    if my_entry:
        my_idx = my_entry["rank"] - 1
        nearby = ranked_all[max(0, my_idx - 2) : min(len(ranked_all), my_idx + 3)]

    return {
        "enabled": True,
        "scope": scope_u,
        "period": period.upper(),
        "period_key": period_key,
        "city": target_city,
        "ward": target_ward,
        "category": category or "ALL",
        "tie_breaking_policy": "Points DESC, Verified Contributions DESC, Earliest Approval ASC",
        "total": len(ranked_all),
        "page": safe_page,
        "limit": safe_limit,
        "entries": paged_entries,
        "my_rank": my_entry,
        "nearby": nearby,
    }


def render_certificate_html(award: Dict[str, Any], citizen_display: str) -> str:
    """Generate a self-contained printable HTML certificate with clear authority distinction."""
    is_official = award["certificate_type"] == "OFFICIAL_MUNICIPAL"
    badge_title = "Official Municipal Civic Recognition" if is_official else "Platform Participation Recognition"
    disclaimer = (
        "Officially authorized by the designated municipal body."
        if is_official
        else "Platform-generated participation recognition. Does not constitute an official government endorsement or monetary award."
    )
    scope_line = f"{award['city']} — {award['ward']} Ward" if award.get("ward") else award["city"]
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Certificate {award['certificate_no']}</title>
<style>
  body {{ font-family: Georgia, serif; background: #F5F3ED; color: #252C29; padding: 32px; }}
  .cert {{ max-width: 760px; margin: 0 auto; background: #fff; border: 6px double #254A40; padding: 48px; text-align: center; }}
  .tag {{ font-family: sans-serif; font-size: 11px; letter-spacing: 2px; text-transform: uppercase; color: #8F6A2A; font-weight: bold; }}
  h1 {{ font-size: 30px; margin: 12px 0; color: #254A40; }}
  .name {{ font-size: 28px; font-weight: bold; margin: 20px 0; border-bottom: 1px solid #DCDDD4; display: inline-block; padding: 0 24px 8px; }}
  .meta {{ font-family: sans-serif; font-size: 13px; color: #68716A; margin-top: 24px; line-height: 1.7; }}
  .disclaimer {{ font-family: sans-serif; font-size: 11px; color: #68716A; margin-top: 32px; padding-top: 16px; border-top: 1px solid #ECEAE2; }}
</style>
</head>
<body>
  <div class="cert">
    <div class="tag">{badge_title}</div>
    <h1>Certificate of Civic Contribution</h1>
    <p>Presented to</p>
    <div class="name">{citizen_display}</div>
    <p>In recognition of verified civic contributions in <strong>{scope_line}</strong> during period <strong>{award['period_key']}</strong> ({award['points_at_nomination']} verified points).</p>
    <div class="meta">
      <div><strong>Certificate No:</strong> {award['certificate_no']}</div>
      <div><strong>Issuing Authority:</strong> {award['issuing_authority']}</div>
      <div><strong>Issued Date:</strong> {award.get('issued_at') or award['updated_at']}</div>
      <div><strong>Status:</strong> {award['status']}</div>
    </div>
    <div class="disclaimer">{disclaimer}</div>
  </div>
</body>
</html>"""

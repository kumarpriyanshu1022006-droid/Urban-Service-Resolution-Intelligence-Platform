"""
api/email_service.py

Real SMTP email delivery service using Python standard library smtplib.
Reads configuration exclusively from environment variables:
- SMTP_HOST
- SMTP_PORT (default 587)
- SMTP_USERNAME
- SMTP_PASSWORD
- SMTP_FROM_EMAIL
- SMTP_FROM_NAME (default "Urban Service Resolution Platform")
- SMTP_USE_TLS (default "true")

Never logs plain-text passwords, OTPs, or SMTP credentials.
"""

import os
import smtplib
from email.message import EmailMessage
from typing import Dict, Any, Optional


def get_frontend_login_url() -> str:
    """Resolve the frontend login URL from FRONTEND_URL, preserving local dev default."""
    base_url = os.environ.get("FRONTEND_URL", "http://localhost:5173").strip().rstrip("/")
    if not base_url:
        base_url = "http://localhost:5173"
    return f"{base_url}/#/login"


def is_smtp_configured() -> bool:
    return bool(os.environ.get("SMTP_HOST", "").strip() and os.environ.get("SMTP_FROM_EMAIL", "").strip())


def send_email(to_email: str, subject: str, body_text: str) -> Dict[str, Any]:
    """
    Attempt real SMTP delivery. Returns honest delivery status:
    - {"sent": True, "status": "DELIVERED", "error": None} only on SMTP server acceptance.
    - {"sent": False, "status": "SMTP_NOT_CONFIGURED", "error": ...} if env vars are missing.
    - {"sent": False, "status": "FAILED", "error": ...} on SMTP error.
    """
    host = os.environ.get("SMTP_HOST", "").strip()
    from_email = os.environ.get("SMTP_FROM_EMAIL", "").strip()
    if not host or not from_email:
        return {
            "sent": False,
            "status": "SMTP_NOT_CONFIGURED",
            "error": "SMTP_HOST and SMTP_FROM_EMAIL environment variables are not configured.",
        }

    port = int(os.environ.get("SMTP_PORT", "587"))
    username = os.environ.get("SMTP_USERNAME", "").strip()
    password = os.environ.get("SMTP_PASSWORD", "")
    from_name = os.environ.get("SMTP_FROM_NAME", "Urban Service Resolution Platform").strip()
    use_tls = os.environ.get("SMTP_USE_TLS", "true").strip().lower() != "false"

    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = f"{from_name} <{from_email}>" if from_name else from_email
    msg["To"] = to_email
    msg.set_content(body_text)

    try:
        with smtplib.SMTP(host, port, timeout=15) as server:
            if use_tls:
                server.starttls()
            if username and password:
                server.login(username, password)
            server.send_message(msg)
        return {"sent": True, "status": "DELIVERED", "error": None}
    except Exception as exc:
        return {"sent": False, "status": "FAILED", "error": f"{type(exc).__name__}: {exc}"}


def send_department_credentials_email(
    to_email: str,
    department_name: str,
    department_code: str,
    temp_password: str,
    login_url: Optional[str] = None,
) -> Dict[str, Any]:
    resolved_login_url = login_url or get_frontend_login_url()
    subject = f"Urban Service Platform — Department Access Credentials ({department_code})"
    body = (
        f"Urban Service Resolution Intelligence Platform\n\n"
        f"An official Department Access account has been provisioned for:\n"
        f"Department: {department_name} ({department_code})\n"
        f"Login Email: {to_email}\n"
        f"One-Time Temporary Password: {temp_password}\n"
        f"Login Portal: {resolved_login_url}\n\n"
        f"IMPORTANT SECURITY INSTRUCTIONS:\n"
        f"1. You must change this temporary password immediately upon your first login.\n"
        f"2. This temporary password expires in 24 hours.\n"
        f"3. Do not share these credentials with unauthorized individuals.\n"
        f"4. If you forget your password later, use the Forgot Password OTP flow on the login screen.\n"
    )
    return send_email(to_email, subject, body)


def send_otp_email(to_email: str, otp_code: str, expires_minutes: int = 5) -> Dict[str, Any]:
    subject = "Urban Service Platform — Password Reset Verification Code (OTP)"
    body = (
        f"Urban Service Resolution Intelligence Platform\n\n"
        f"Your one-time password reset verification code is: {otp_code}\n\n"
        f"This code expires in {expires_minutes} minutes and can only be used once.\n"
        f"If you did not request a password reset, please ignore this email and contact administration.\n"
    )
    return send_email(to_email, subject, body)


def send_password_changed_confirmation(to_email: str) -> Dict[str, Any]:
    subject = "Urban Service Platform — Password Changed Successfully"
    body = (
        f"Urban Service Resolution Intelligence Platform\n\n"
        f"Your account password was recently changed and all previous sessions were signed out.\n"
        f"If you did not perform this change, contact your platform administrator immediately.\n"
    )
    return send_email(to_email, subject, body)

from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
import hashlib
import hmac
import html
import os
import re
import secrets
import smtplib

from bson import ObjectId
from bson.errors import InvalidId
from dotenv import load_dotenv
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
import jwt
from pymongo.errors import DuplicateKeyError

from database import (
    budgets_collection,
    ensure_indexes,
    expenses_collection,
    password_resets_collection,
    users_collection,
)

load_dotenv()

JWT_SECRET = os.getenv(
    "JWT_SECRET",
    "ai-expense-tracker-local-jwt-secret-key-2026",
)
JWT_ALGORITHM = "HS256"
TOKEN_EXPIRE_DAYS = 7
SUPPORTED_CURRENCIES = frozenset({"INR", "USD", "EUR", "GBP"})
DEFAULT_CURRENCY = "INR"

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_bearer_scheme = HTTPBearer(auto_error=False)


def hash_password(password: str) -> str:
    """Hash a password with a random 16-byte salt using scrypt."""
    salt = os.urandom(16)
    derived = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=16384,
        r=8,
        p=1,
    )
    return f"scrypt${salt.hex()}${derived.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    """Verify a password against a stored scrypt hash in constant time."""
    try:
        scheme, salt_hex, hash_hex = stored_hash.split("$", 2)
        if scheme != "scrypt":
            return False
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(hash_hex)
    except ValueError:
        return False

    derived = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt,
        n=16384,
        r=8,
        p=1,
    )
    return hmac.compare_digest(derived, expected)


def create_access_token(user_id: str, email: str, name: str) -> str:
    """Create a signed JWT access token for an authenticated user."""
    now = datetime.now(timezone.utc)
    payload = {
        "sub": user_id,
        "email": email,
        "name": name,
        "iat": now,
        "exp": now + timedelta(days=TOKEN_EXPIRE_DAYS),
    }
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGORITHM)


def register_user(name: str, email: str, password: str) -> dict:
    """Validate, create, and return a new user account with a JWT token."""
    ensure_indexes()

    clean_name = name.strip()
    clean_email = email.strip().lower()

    if len(clean_name) < 2:
        raise ValueError("Name must be at least 2 characters.")

    if not _EMAIL_RE.match(clean_email):
        raise ValueError("Please enter a valid email address.")

    if len(password) < 6:
        raise ValueError("Password must be at least 6 characters.")

    user_doc = {
        "name": clean_name,
        "email": clean_email,
        "password_hash": hash_password(password),
        "currency": DEFAULT_CURRENCY,
        "created_at": datetime.now(timezone.utc),
    }

    try:
        result = users_collection.insert_one(user_doc)
    except DuplicateKeyError:
        raise ValueError("An account with this email already exists.")

    user_id = str(result.inserted_id)
    token = create_access_token(user_id, clean_email, clean_name)

    return {
        "token": token,
        "user": {
            "id": user_id,
            "name": clean_name,
            "email": clean_email,
            "currency": DEFAULT_CURRENCY,
        },
    }


def authenticate_user(email: str, password: str) -> dict:
    """Authenticate an existing user by email and password."""
    ensure_indexes()

    clean_email = email.strip().lower()
    if not clean_email or not password:
        raise ValueError("Email and password are required.")

    user = users_collection.find_one(
        {"email": clean_email},
        {"name": 1, "email": 1, "password_hash": 1, "currency": 1},
    )

    if not user or not verify_password(password, user.get("password_hash", "")):
        raise ValueError("Invalid email or password.")

    user_id = str(user["_id"])
    token = create_access_token(user_id, user["email"], user["name"])
    currency = user.get("currency", DEFAULT_CURRENCY)

    return {
        "token": token,
        "user": {
            "id": user_id,
            "name": user["name"],
            "email": user["email"],
            "currency": currency,
        },
    }


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
) -> dict:
    """FastAPI dependency that validates the Bearer JWT and loads the current user."""
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
        )

    try:
        payload = jwt.decode(
            credentials.credentials,
            JWT_SECRET,
            algorithms=[JWT_ALGORITHM],
        )
        user_id = payload.get("sub")
        if not user_id:
            raise ValueError("Missing subject claim.")
        object_id = ObjectId(user_id)
    except (jwt.PyJWTError, InvalidId, TypeError, ValueError):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired session. Please log in again.",
        )

    user = users_collection.find_one(
        {"_id": object_id},
        {"name": 1, "email": 1, "currency": 1},
    )
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User account not found.",
        )

    return {
        "id": str(user["_id"]),
        "name": user["name"],
        "email": user["email"],
        "currency": user.get("currency", DEFAULT_CURRENCY),
    }


def get_user_profile_summary(user_id: str) -> dict:
    """Return user details and account activity summary stats for a user."""
    ensure_indexes()

    try:
        object_id = ObjectId(user_id)
    except (InvalidId, TypeError):
        raise ValueError("Invalid user ID.")

    user = users_collection.find_one(
        {"_id": object_id},
        {"name": 1, "email": 1, "currency": 1, "created_at": 1},
    )
    if not user:
        raise ValueError("User account not found.")

    expense_stats = list(expenses_collection.aggregate([
        {"$match": {"user_id": user_id}},
        {
            "$group": {
                "_id": None,
                "count": {"$sum": 1},
                "total": {"$sum": "$amount"},
                "latest_date": {"$max": "$date"},
            }
        },
    ]))

    stat_row = expense_stats[0] if expense_stats else {}
    budgets_count = budgets_collection.count_documents({"user_id": user_id})

    created_at = user.get("created_at")
    created_at_str = (
        created_at.strftime("%Y-%m-%d")
        if hasattr(created_at, "strftime")
        else ""
    )

    return {
        "user": {
            "id": user_id,
            "name": user["name"],
            "email": user["email"],
            "currency": user.get("currency", DEFAULT_CURRENCY),
            "created_at": created_at_str,
        },
        "stats": {
            "total_expenses_count": int(stat_row.get("count", 0)),
            "total_expenses_amount": float(stat_row.get("total", 0.0)),
            "total_budgets_count": int(budgets_count),
            "latest_expense_date": stat_row.get("latest_date") or "N/A",
        },
    }


def update_user_profile(
    user_id: str,
    name: str,
    currency: str | None = None,
) -> dict:
    """Update a user's display name and preferred currency, returning a refreshed JWT token."""
    ensure_indexes()

    clean_name = name.strip()
    if len(clean_name) < 2:
        raise ValueError("Name must be at least 2 characters.")

    clean_currency: str | None = None
    if currency is not None:
        clean_currency = currency.strip().upper()
        if clean_currency not in SUPPORTED_CURRENCIES:
            raise ValueError(
                f"Unsupported currency. Choose from: {', '.join(sorted(SUPPORTED_CURRENCIES))}."
            )

    try:
        object_id = ObjectId(user_id)
    except (InvalidId, TypeError):
        raise ValueError("Invalid user ID.")

    user = users_collection.find_one(
        {"_id": object_id},
        {"email": 1, "currency": 1},
    )
    if not user:
        raise ValueError("User account not found.")

    final_currency = clean_currency or user.get("currency", DEFAULT_CURRENCY)

    users_collection.update_one(
        {"_id": object_id},
        {"$set": {"name": clean_name, "currency": final_currency}},
    )

    token = create_access_token(user_id, user["email"], clean_name)

    return {
        "token": token,
        "user": {
            "id": user_id,
            "name": clean_name,
            "email": user["email"],
            "currency": final_currency,
        },
    }


def change_user_password(
    user_id: str,
    current_password: str,
    new_password: str,
) -> None:
    """Verify current password and update the stored scrypt password hash."""
    ensure_indexes()

    if not current_password or not new_password:
        raise ValueError("Current and new passwords are required.")

    if len(new_password) < 6:
        raise ValueError("New password must be at least 6 characters.")

    if current_password == new_password:
        raise ValueError("New password must be different from current password.")

    try:
        object_id = ObjectId(user_id)
    except (InvalidId, TypeError):
        raise ValueError("Invalid user ID.")

    user = users_collection.find_one(
        {"_id": object_id},
        {"password_hash": 1},
    )
    if not user:
        raise ValueError("User account not found.")

    if not verify_password(current_password, user.get("password_hash", "")):
        raise ValueError("Current password is incorrect.")

    users_collection.update_one(
        {"_id": object_id},
        {"$set": {"password_hash": hash_password(new_password)}},
    )


RESET_OTP_EXPIRE_MINUTES = 10
MAX_OTP_ATTEMPTS = 5


def _hash_reset_otp(email: str, otp: str) -> str:
    payload = f"{email.strip().lower()}:{otp.strip()}"
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def _get_smtp_config() -> tuple[str, int, str, str, str]:
    smtp_host = os.getenv("SMTP_HOST", "").strip()
    smtp_user = os.getenv("SMTP_USER", "").strip()
    smtp_pass = os.getenv("SMTP_PASS", "").strip().replace(" ", "")
    smtp_from = os.getenv("SMTP_FROM", smtp_user).strip()
    smtp_port_raw = os.getenv("SMTP_PORT", "587").strip()

    if not (smtp_host and smtp_user and smtp_pass and smtp_from):
        load_dotenv(override=True)
        smtp_host = os.getenv("SMTP_HOST", "").strip()
        smtp_user = os.getenv("SMTP_USER", "").strip()
        smtp_pass = os.getenv("SMTP_PASS", "").strip().replace(" ", "")
        smtp_from = os.getenv("SMTP_FROM", smtp_user).strip()
        smtp_port_raw = os.getenv("SMTP_PORT", "587").strip()

    if not (smtp_host and smtp_user and smtp_pass and smtp_from):
        raise RuntimeError(
            "Email service is not configured. Add SMTP_HOST, SMTP_USER, and SMTP_PASS to .env to send OTP emails."
        )

    try:
        smtp_port = int(smtp_port_raw)
    except ValueError:
        smtp_port = 587

    return smtp_host, smtp_port, smtp_user, smtp_pass, smtp_from


def _send_reset_otp_email(to_email: str, user_name: str, otp: str) -> bool:
    smtp_host, smtp_port, smtp_user, smtp_pass, smtp_from = _get_smtp_config()

    msg = EmailMessage()
    msg["Subject"] = f"ExpenseAI Password Reset OTP: {otp}"
    msg["From"] = smtp_from
    msg["To"] = to_email
    msg.set_content(
        f"Hi {user_name},\n\n"
        f"Your ExpenseAI password reset OTP is:\n\n"
        f"    {otp}\n\n"
        f"This code expires in {RESET_OTP_EXPIRE_MINUTES} minutes and can only be used once.\n"
        f"If you did not request a password reset, you can safely ignore this email.\n"
    )
    msg.add_alternative(
        f"""
        <div style="font-family: Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px; border: 1px solid #e5e7eb; border-radius: 12px;">
          <h2 style="margin: 0 0 12px; color: #1f2937;">ExpenseAI Password Reset</h2>
          <p style="color: #4b5563; font-size: 14px;">Hi {html.escape(user_name)},</p>
          <p style="color: #4b5563; font-size: 14px;">Use the 6-digit OTP below to reset your password. This code expires in <strong>{RESET_OTP_EXPIRE_MINUTES} minutes</strong>.</p>
          <div style="margin: 20px 0; padding: 14px; background: #eff6ff; border-radius: 8px; text-align: center; font-size: 28px; font-weight: bold; letter-spacing: 6px; color: #1d4ed8;">
            {otp}
          </div>
          <p style="color: #6b7280; font-size: 12px;">If you did not request this, you can safely ignore this email.</p>
        </div>
        """,
        subtype="html",
    )

    try:
        if smtp_port == 465:
            with smtplib.SMTP_SSL(smtp_host, smtp_port, timeout=15) as server:
                server.login(smtp_user, smtp_pass)
                server.send_message(msg)
        else:
            with smtplib.SMTP(smtp_host, smtp_port, timeout=15) as server:
                server.starttls()
                server.login(smtp_user, smtp_pass)
                server.send_message(msg)
        return True
    except Exception as exc:
        raise RuntimeError(
            "Unable to deliver OTP email. Please verify SMTP_HOST, SMTP_USER, and Gmail App Password in .env."
        ) from exc


def request_password_reset(email: str) -> dict:
    """Create a 10-minute single-use 6-digit OTP and send it via SMTP email."""
    ensure_indexes()

    clean_email = (email or "").strip().lower()
    if not _EMAIL_RE.match(clean_email):
        raise ValueError("Please enter a valid email address.")

    user = users_collection.find_one(
        {"email": clean_email},
        {"name": 1, "email": 1},
    )
    if not user:
        return {"email_sent": True}

    user_id = str(user["_id"])
    now = datetime.now(timezone.utc)
    otp = f"{secrets.randbelow(1_000_000):06d}"
    otp_hash = _hash_reset_otp(clean_email, otp)

    password_resets_collection.delete_many({"user_id": user_id, "used": False})
    password_resets_collection.insert_one({
        "user_id": user_id,
        "email": clean_email,
        "token_hash": otp_hash,
        "attempts": 0,
        "used": False,
        "created_at": now,
        "expires_at": now + timedelta(minutes=RESET_OTP_EXPIRE_MINUTES),
    })

    try:
        _send_reset_otp_email(clean_email, user.get("name", "there"), otp)
    except Exception:
        password_resets_collection.delete_many({"token_hash": otp_hash})
        raise

    return {"email_sent": True}


def reset_password_with_otp(email: str, otp: str, new_password: str) -> None:
    """Verify a 6-digit OTP (with attempt limit) and update the user's scrypt password hash."""
    ensure_indexes()

    clean_email = (email or "").strip().lower()
    clean_otp = (otp or "").strip()

    if not _EMAIL_RE.match(clean_email):
        raise ValueError("Please enter a valid email address.")

    if not re.fullmatch(r"\d{6}", clean_otp):
        raise ValueError("Please enter the 6-digit OTP sent to your email.")

    if not new_password or len(new_password) < 6:
        raise ValueError("New password must be at least 6 characters.")

    now = datetime.now(timezone.utc)
    active_record = password_resets_collection.find_one({
        "email": clean_email,
        "used": False,
        "expires_at": {"$gt": now},
    })
    if not active_record:
        raise ValueError("OTP is invalid or expired. Please request a new OTP.")

    if int(active_record.get("attempts", 0)) >= MAX_OTP_ATTEMPTS:
        password_resets_collection.update_one(
            {"_id": active_record["_id"]},
            {"$set": {"used": True}},
        )
        raise ValueError("Too many incorrect OTP attempts. Please request a new OTP.")

    expected_hash = _hash_reset_otp(clean_email, clean_otp)
    if not hmac.compare_digest(active_record.get("token_hash", ""), expected_hash):
        updated = password_resets_collection.find_one_and_update(
            {"_id": active_record["_id"], "used": False},
            {"$inc": {"attempts": 1}},
            return_document=True,
        )
        attempts_used = int(updated.get("attempts", 1)) if updated else MAX_OTP_ATTEMPTS
        if attempts_used >= MAX_OTP_ATTEMPTS:
            password_resets_collection.update_one(
                {"_id": active_record["_id"]},
                {"$set": {"used": True}},
            )
            raise ValueError("Too many incorrect OTP attempts. Please request a new OTP.")
        remaining = MAX_OTP_ATTEMPTS - attempts_used
        raise ValueError(f"Incorrect OTP. {remaining} attempt(s) remaining.")

    consumed = password_resets_collection.find_one_and_update(
        {
            "_id": active_record["_id"],
            "token_hash": expected_hash,
            "used": False,
            "expires_at": {"$gt": now},
        },
        {
            "$set": {
                "used": True,
                "used_at": now,
            }
        },
    )
    if not consumed:
        raise ValueError("OTP is invalid or expired. Please request a new OTP.")

    try:
        object_id = ObjectId(consumed["user_id"])
    except (InvalidId, TypeError) as exc:
        raise ValueError("Associated account could not be found.") from exc

    result = users_collection.update_one(
        {"_id": object_id},
        {"$set": {"password_hash": hash_password(new_password)}},
    )
    if result.matched_count == 0:
        raise ValueError("User account not found.")

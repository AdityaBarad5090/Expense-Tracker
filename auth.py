from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import os
import re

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

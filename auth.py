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

from database import ensure_indexes, users_collection

load_dotenv()

JWT_SECRET = os.getenv(
    "JWT_SECRET",
    "ai-expense-tracker-local-jwt-secret-key-2026",
)
JWT_ALGORITHM = "HS256"
TOKEN_EXPIRE_DAYS = 7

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
        {"name": 1, "email": 1, "password_hash": 1},
    )

    if not user or not verify_password(password, user.get("password_hash", "")):
        raise ValueError("Invalid email or password.")

    user_id = str(user["_id"])
    token = create_access_token(user_id, user["email"], user["name"])

    return {
        "token": token,
        "user": {
            "id": user_id,
            "name": user["name"],
            "email": user["email"],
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
        {"name": 1, "email": 1},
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
    }

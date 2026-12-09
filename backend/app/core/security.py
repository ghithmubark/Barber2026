"""تجزئة كلمات المرور ورموز الجلسة."""

import base64
import hashlib
import hmac
import os
import re
from datetime import datetime, timedelta, timezone

import jwt

from app.core.config import settings

ALGORITHM = "HS256"

_DEVICE_RE = re.compile(r"^[A-Za-z0-9_-]{8,128}$")


def hash_password(password: str) -> str:
    salt = os.urandom(16)
    digest = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=2**14, r=8, p=1)
    return "scrypt$16384$8$1$%s$%s" % (
        base64.urlsafe_b64encode(salt).decode().rstrip("="),
        base64.urlsafe_b64encode(digest).decode().rstrip("="),
    )


def verify_password(password: str, stored: str) -> bool:
    try:
        parts = stored.split("$")
        if len(parts) != 6 or parts[0] != "scrypt":
            return False
        n, r, p = (min(int(parts[1]), 2**16), min(int(parts[2]), 16), min(int(parts[3]), 4))
        salt = base64.urlsafe_b64decode(parts[4] + "=" * (-len(parts[4]) % 4))
        expected = base64.urlsafe_b64decode(parts[5] + "=" * (-len(parts[5]) % 4))
        actual = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=n, r=r, p=p)
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False


def create_token(
    subject: str,
    token_type: str,
    expires_delta: timedelta,
    token_version: int = 0,
    device_id: str | None = None,
    jti: str | None = None,
) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": subject,
        "type": token_type,
        "tv": int(token_version or 0),
        "iat": now,
        "exp": now + expires_delta,
    }
    if device_id:
        payload["did"] = device_id
    if jti:
        payload["jti"] = jti
    return jwt.encode(payload, settings.secret_key, algorithm=ALGORITHM)


def create_access_token(user_id: str, token_version: int = 0, device_id: str | None = None) -> str:
    return create_token(
        user_id,
        "access",
        timedelta(minutes=settings.access_token_expire_minutes),
        token_version,
        device_id,
    )


def create_refresh_token(
    user_id: str,
    token_version: int = 0,
    device_id: str | None = None,
    jti: str | None = None,
) -> str:
    return create_token(
        user_id,
        "refresh",
        timedelta(days=settings.refresh_token_expire_days),
        token_version,
        device_id,
        jti,
    )


def decode_token(token: str) -> dict:
    return jwt.decode(token, settings.secret_key, algorithms=[ALGORITHM])


def normalize_device_id(value: str | None) -> str | None:
    if not value:
        return None
    value = value.strip()
    return value if _DEVICE_RE.match(value) else None


def client_ip(request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded:
        # آخر قيمة هي التي أضافها الخادم الموثوق (proxy) ولا يمكن التلاعب بها.
        return forwarded.split(",")[-1].strip()[:128]
    return (request.client.host if request.client else "unknown")[:128]

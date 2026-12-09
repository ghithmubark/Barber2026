"""تبعيات الحماية: المستخدم الحالي، الأدوار، والصلاحيات."""

import hmac
import time
from collections import defaultdict, deque

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core import totp
from app.core.database import get_db
from app.core.security import client_ip, decode_token, normalize_device_id
from app.models.models import Company, User, UserRole

bearer = HTTPBearer(auto_error=False)

ALLOWED_UNLESS_CHANGED = {
    "/api/auth/change-password",
    "/api/auth/me",
    "/api/auth/logout",
    "/api/auth/csrf",
}


# ----- تحديد معدل الطلبات (ذاكرة محلية خفيفة) -----
_buckets: dict[str, deque[float]] = defaultdict(deque)


def rate_limit(key: str, limit: int, window: int) -> None:
    now = time.monotonic()
    bucket = _buckets[key]
    while bucket and bucket[0] <= now - window:
        bucket.popleft()
    if len(bucket) >= limit:
        raise HTTPException(
            status_code=429,
            detail="عدد المحاولات كثير جداً، يرجى الانتظار قليلاً والمحاولة مرة أخرى.",
        )
    bucket.append(now)
    if len(_buckets) > 20000:
        for old in list(_buckets)[:2000]:
            _buckets.pop(old, None)


def reset_rate_limit(key: str) -> None:
    _buckets.pop(key, None)


def get_current_user(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: Session = Depends(get_db),
) -> User:
    token = None
    if credentials and credentials.credentials:
        token = credentials.credentials
    if not token:
        token = request.cookies.get("access_token")
    if not token:
        raise HTTPException(status_code=401, detail="يرجى تسجيل الدخول أولاً.")

    try:
        payload = decode_token(token)
    except Exception:
        raise HTTPException(status_code=401, detail="انتهت الجلسة، يرجى تسجيل الدخول مجدداً.")

    if payload.get("type") != "access" or not payload.get("sub"):
        raise HTTPException(status_code=401, detail="رمز الجلسة غير صالح.")

    expected_device = payload.get("did")
    if expected_device:
        supplied = normalize_device_id(request.headers.get("x-device-id"))
        if not supplied or not hmac.compare_digest(str(expected_device), str(supplied)):
            raise HTTPException(status_code=401, detail="هذا الرمز مرتبط بجهاز آخر.")

    # حماية مزدوجة للملفات الشخصية عند المصادقة عبر الكوكيز.
    unsafe = request.method not in ("GET", "HEAD", "OPTIONS")
    if not credentials and unsafe:
        csrf_cookie = request.cookies.get("csrf_token", "")
        csrf_header = request.headers.get("x-csrf-token", "")
        if not csrf_header or not hmac.compare_digest(csrf_cookie, csrf_header):
            raise HTTPException(status_code=403, detail="تعذّر التحقق من الطلب (CSRF).")

    user = db.scalar(select(User).where(User.id == payload["sub"], User.is_active.is_(True)))
    if not user:
        raise HTTPException(status_code=401, detail="الحساب غير موجود أو معطّل.")

    if int(payload.get("tv", 0) or 0) != int(user.token_version or 0):
        raise HTTPException(status_code=401, detail="انتهت الجلسة، يرجى تسجيل الدخول مجدداً.")

    if user.must_change_password and request.url.path not in ALLOWED_UNLESS_CHANGED:
        raise HTTPException(
            status_code=403,
            detail="يجب تغيير كلمة المرور قبل المتابعة.",
            headers={"X-Must-Change-Password": "true"},
        )

    user.company_name = db.scalar(
        select(Company.name).where(Company.code == user.company_code)
    )
    return user


def require_roles(*roles: UserRole):
    def checker(user: User = Depends(get_current_user)) -> User:
        if user.role not in roles:
            raise HTTPException(status_code=403, detail="ليس لديك صلاحية لتنفيذ هذه العملية.")
        return user

    return checker


ACTION_BY_METHOD = {
    "GET": "view",
    "HEAD": "view",
    "OPTIONS": "view",
    "POST": "add",
    "PUT": "edit",
    "PATCH": "edit",
    "DELETE": "delete",
}

ROLE_DEFAULTS = {
    "admin": {"view": True, "add": True, "edit": True, "delete": True},
    "supervisor": {"view": True, "add": True, "edit": True, "delete": False},
    "viewer": {"view": True, "add": False, "edit": False, "delete": False},
    "barber": {"view": False, "add": False, "edit": False, "delete": False},
}


def has_permission(user: User, action: str) -> bool:
    role = user.role.value if hasattr(user.role, "value") else str(user.role)
    if role == "admin":
        return True
    defaults = ROLE_DEFAULTS.get(role, {}).get(action, False)
    custom = (user.permissions or {}).get(action) if user.permissions else None
    return bool(custom) if custom is not None else defaults


def require_permission(action: str):
    def checker(user: User = Depends(get_current_user)) -> User:
        if not has_permission(user, action):
            raise HTTPException(status_code=403, detail="ليس لديك صلاحية لتنفيذ هذه العملية.")
        return user

    return checker


def require_permission_by_method(
    request: Request, user: User = Depends(get_current_user)
) -> User:
    action = ACTION_BY_METHOD.get(request.method, "view")
    if not has_permission(user, action):
        raise HTTPException(status_code=403, detail="ليس لديك صلاحية لتنفيذ هذه العملية.")
    return user


def verify_totp_value(secret: str | None, code: str | None, last_step: int | None) -> bool:
    if not secret or not code:
        return False
    step = totp.match_totp(secret, code)
    if step is None or (last_step is not None and step <= last_step):
        return False
    return True

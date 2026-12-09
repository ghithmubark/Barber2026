"""المصادقة: تسجيل الدخول، التحديث، الخروج، كلمة المرور، والتحقق بخطوتين."""

import hashlib
import hmac
import secrets
from datetime import timedelta
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.core import totp
from app.core.config import settings
from app.core.database import get_db
from app.core.deps import (
    client_ip,
    get_current_user,
    rate_limit,
    reset_rate_limit,
    verify_totp_value,
)
from app.core.secretbox import decrypt_secret, encrypt_secret
from app.core.security import (
    create_access_token,
    create_refresh_token,
    decode_token,
    hash_password,
    normalize_device_id,
    verify_password,
)
from app.models.models import RefreshToken, User, UserRole, utcnow
from app.schemas.schemas import (
    AdminRecoveryRequest,
    ChangePasswordRequest,
    LoginRequest,
    RefreshRequest,
    TokenResponse,
    UserOut,
)
from app.services.records import log_action

router = APIRouter(prefix="/api/auth", tags=["auth"])

_DUMMY_HASH = hash_password("dummy-password-for-timing-equalizer")
_TWO_FACTOR_ROLES = {UserRole.admin, UserRole.supervisor}


def _user_out(user: User) -> UserOut:
    return UserOut(
        id=user.id,
        username=user.username,
        full_name=user.full_name,
        role=user.role.value if hasattr(user.role, "value") else str(user.role),
        barber_code=user.barber_code,
        company_code=user.company_code,
        company_name=getattr(user, "company_name", None),
        must_change_password=bool(user.must_change_password),
        permissions=user.permissions,
        is_active=bool(user.is_active),
        totp_enabled=bool(user.totp_enabled),
    )


def _is_web_client(request: Request) -> bool:
    origin = request.headers.get("origin", "")
    if not origin:
        site = request.headers.get("sec-fetch-site", "")
        return site in ("same-origin", "same-site", "")
    try:
        origin_host = urlparse(origin).hostname
        host = request.headers.get("host", "").split(":")[0]
        return bool(origin_host and host and origin_host.lower() == host.lower())
    except Exception:
        return False


def _set_auth_cookies(
    response: Response,
    access: str,
    refresh: str,
    csrf: str,
    request: Request,
) -> None:
    native = not _is_web_client(request)
    samesite = "none" if native and settings.is_production else "lax"
    response.set_cookie(
        "access_token", access, httponly=True, samesite=samesite,
        secure=settings.is_production, path="/",
        max_age=settings.access_token_expire_minutes * 60,
    )
    response.set_cookie(
        "refresh_token", refresh, httponly=True, samesite=samesite,
        secure=settings.is_production, path="/api/auth",
        max_age=settings.refresh_token_expire_days * 86400,
    )
    response.set_cookie(
        "csrf_token", csrf, httponly=False, samesite=samesite,
        secure=settings.is_production, path="/",
        max_age=settings.refresh_token_expire_days * 86400,
    )


def _clear_auth_cookies(response: Response) -> None:
    for name, path in (
        ("access_token", "/"),
        ("refresh_token", "/api/auth"),
        ("csrf_token", "/"),
    ):
        response.delete_cookie(name, path=path)


def _issue_tokens(
    db: Session,
    user: User,
    request: Request,
    response: Response,
    device_id: str | None,
    include_body: bool,
) -> TokenResponse:
    jti = secrets.token_urlsafe(32)
    access = create_access_token(user.id, user.token_version or 0, device_id)
    refresh = create_refresh_token(user.id, user.token_version or 0, device_id, jti)
    csrf = secrets.token_urlsafe(32)
    db.add(
        RefreshToken(
            user_id=user.id,
            jti_hash=hashlib.sha256(jti.encode("utf-8")).hexdigest(),
            device_id=device_id,
            expires_at=utcnow() + timedelta(days=settings.refresh_token_expire_days),
        )
    )
    db.commit()
    _set_auth_cookies(response, access, refresh, csrf, request)
    web = _is_web_client(request)
    # يُعاد رمز CSRF دائماً (حتى للجوال): التطبيق يخزّنه ويرسله مع الطلبات
    # التي تعتمد على الكوكيز بعد انتهاء رمز الوصول، وإلا رُفضت بـ 403.
    return TokenResponse(
        access_token=None if web or not include_body else access,
        refresh_token=None if web or not include_body else refresh,
        token_type="bearer",
        user=_user_out(user),
        csrf_token=csrf,
    )


def _password_ok(stored_hash: str, recovery: list | None, password: str) -> tuple[bool, list | None]:
    remaining = list(recovery or [])
    for index, hashed in enumerate(remaining):
        if verify_password(password, str(hashed)):
            remaining.pop(index)
            return True, remaining
    return False, None


@router.post("/login", response_model=TokenResponse)
def login(payload: LoginRequest, request: Request, response: Response, db: Session = Depends(get_db)):
    ip = client_ip(request)
    name = payload.username.strip().lower()
    rate_limit(f"login-ip:{ip}", 60, 300)
    rate_limit(f"login-name:{name}", 30, 900)
    rate_limit(f"login-user:{ip}:{name}", 10, 300)
    rate_limit(f"login-totp:{ip}", 10, 900)

    user = db.scalar(select(User).where(User.username == payload.username.strip()))
    stored = user.password_hash if user else _DUMMY_HASH
    if not verify_password(payload.password, stored) or not user or not user.is_active:
        raise HTTPException(status_code=401, detail="اسم المستخدم أو كلمة المرور غير صحيحة.")

    role = user.role
    needs_2fa = role in _TWO_FACTOR_ROLES and (
        settings.two_factor_required or bool(user.totp_enabled)
    )
    if needs_2fa:
        secret = decrypt_secret(user.totp_secret)
        if not secret:
            secret = totp.generate_secret()
            user.totp_secret = encrypt_secret(secret)
            codes = totp.generate_recovery_codes()
            user.totp_recovery = [hash_password(code) for code in codes]
            db.commit()
            return TokenResponse(
                totp_setup_required=True,
                totp_secret=secret,
                totp_uri=totp.provisioning_uri(secret, user.username),
                totp_recovery_codes=codes,
            )

        if not payload.totp_code:
            return TokenResponse(totp_required=True)

        used_step = totp.match_totp(secret, payload.totp_code)
        if used_step is not None and (
            user.totp_last_step is None or used_step > user.totp_last_step
        ):
            user.totp_last_step = used_step
            user.totp_enabled = True
            db.commit()
        else:
            ok, remaining = _password_ok(user.totp_recovery, user.totp_recovery, payload.totp_code)
            if ok:
                user.totp_recovery = remaining
                db.commit()
            else:
                raise HTTPException(status_code=401, detail="رمز التحقق غير صالح أو مستخدم مسبقاً.")

    reset_rate_limit(f"login-user:{ip}:{name}")
    device = normalize_device_id(request.headers.get("x-device-id"))
    return _issue_tokens(db, user, request, response, device, include_body=True)


@router.post("/refresh", response_model=TokenResponse)
def refresh(
    payload: RefreshRequest, request: Request, response: Response, db: Session = Depends(get_db)
):
    rate_limit(f"refresh-ip:{client_ip(request)}", 30, 60)
    token = (payload.refresh_token or "").strip() or request.cookies.get("refresh_token", "")
    if not token:
        raise HTTPException(status_code=401, detail="لا يوجد رمز تجديد.")

    try:
        decoded = decode_token(token)
    except Exception:
        raise HTTPException(status_code=401, detail="رمز التجديد غير صالح.")

    if decoded.get("type") != "refresh" or not decoded.get("sub"):
        raise HTTPException(status_code=401, detail="رمز التجديد غير صالح.")

    expected_device = decoded.get("did")
    if expected_device:
        supplied = normalize_device_id(request.headers.get("x-device-id"))
        if not supplied or not hmac.compare_digest(str(expected_device), str(supplied)):
            raise HTTPException(status_code=401, detail="الجلسة مرتبطة بجهاز آخر.")

    user = db.scalar(select(User).where(User.id == decoded["sub"]))
    if not user or not user.is_active:
        raise HTTPException(status_code=401, detail="الحساب غير نشط.")
    if int(decoded.get("tv", 0) or 0) != int(user.token_version or 0):
        raise HTTPException(status_code=401, detail="انتهت الجلسة، سجّل الدخول مجدداً.")

    jti = decoded.get("jti")
    if not jti:
        raise HTTPException(status_code=401, detail="رمز التجديد غير صالح.")
    jti_hash = hashlib.sha256(str(jti).encode("utf-8")).hexdigest()
    row = db.scalar(select(RefreshToken).where(RefreshToken.jti_hash == jti_hash))
    if row is None:
        raise HTTPException(status_code=401, detail="رمز التجديد غير معروف.")
    if row.revoked_at is not None:
        user.token_version = (user.token_version or 0) + 1
        db.execute(delete(RefreshToken).where(RefreshToken.user_id == user.id))
        db.commit()
        raise HTTPException(status_code=401, detail="تم اكتشاف إعادة استخدام رمز التجديد.")

    row.revoked_at = utcnow()
    db.commit()
    device = normalize_device_id(request.headers.get("x-device-id"))
    return _issue_tokens(db, user, request, response, device, include_body=True)


@router.get("/csrf")
def csrf(request: Request, response: Response):
    token = secrets.token_urlsafe(32)
    native = not _is_web_client(request)
    response.set_cookie(
        "csrf_token", token, httponly=False,
        samesite="none" if native and settings.is_production else "lax",
        secure=settings.is_production, path="/",
    )
    return {"csrf_token": token}


@router.get("/me", response_model=UserOut)
def me(user: User = Depends(get_current_user)):
    return _user_out(user)


@router.post("/logout")
def logout(
    request: Request,
    response: Response,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    user.token_version = (user.token_version or 0) + 1
    db.execute(delete(RefreshToken).where(RefreshToken.user_id == user.id))
    log_action(db, user.id, "logout", "user", user.id)
    db.commit()
    _clear_auth_cookies(response)
    return {"ok": True}


@router.post("/change-password", response_model=UserOut)
def change_password(
    payload: ChangePasswordRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rate_limit(f"password:{user.id}", 10, 900)
    if not verify_password(payload.current_password, user.password_hash):
        raise HTTPException(status_code=400, detail="كلمة المرور الحالية غير صحيحة.")
    if verify_password(payload.new_password, user.password_hash):
        raise HTTPException(status_code=400, detail="كلمة المرور الجديدة مطابقة للحالية.")
    user.password_hash = hash_password(payload.new_password)
    user.must_change_password = False
    user.token_version = (user.token_version or 0) + 1
    db.execute(delete(RefreshToken).where(RefreshToken.user_id == user.id))
    log_action(db, user.id, "password_changed", "user", user.id)
    db.commit()
    return _user_out(user)


@router.post("/recover")
def recover(
    payload: AdminRecoveryRequest, request: Request, db: Session = Depends(get_db)
):
    configured = __import__("os").environ.get("RECOVERY_KEY", "").strip()
    allowed = __import__("os").environ.get("ALLOW_RECOVERY", "").strip().lower() in (
        "1", "true", "yes",
    )
    if not configured or not allowed or len(configured) < 24:
        raise HTTPException(status_code=404, detail="غير متاح.")
    rate_limit(f"recover-ip:{client_ip(request)}", 10, 900)
    if not hmac.compare_digest(payload.recovery_key, configured):
        raise HTTPException(status_code=401, detail="مفتاح الاستعادة غير صحيح.")
    user = db.scalar(select(User).where(User.username == payload.username.strip()))
    if not user:
        raise HTTPException(status_code=404, detail="المستخدم غير موجود.")
    user.password_hash = hash_password(payload.new_password)
    user.is_active = True
    user.must_change_password = True
    user.token_version = (user.token_version or 0) + 1
    user.totp_secret = None
    user.totp_enabled = False
    user.totp_last_step = None
    user.totp_recovery = None
    db.execute(delete(RefreshToken).where(RefreshToken.user_id == user.id))
    log_action(db, None, "account_recovered", "user", user.id, {"username": user.username})
    db.commit()
    return {"ok": True, "username": user.username, "role": user.role.value}

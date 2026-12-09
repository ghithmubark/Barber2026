"""نقطة دخول Backend نظام صالون الحلاقة."""

import logging
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

from app import seed
from app.api import admin, app_updates, auth, barber, reports, sync
from app.core.config import settings
from app.core.database import Base, SessionLocal, engine, migrate_schema

APP_VERSION = "1.0.0"
logger = logging.getLogger("uvicorn.error")


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["Cross-Origin-Resource-Policy"] = "same-origin"
        response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=(), payment=()"
        if request.url.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        if settings.is_production and request.url.scheme == "https":
            response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
        return response


class BodySizeLimitMiddleware:
    """حد أقصى لحجم الطلبات لحماية الخادم من الحمولات الكبيرة."""

    def __init__(self, app, max_json: int = 512 * 1024, max_multipart: int = 5 * 1024 * 1024):
        self.app = app
        self.max_json = max_json
        self.max_multipart = max_multipart

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        headers = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope.get("headers", [])}
        content_type = headers.get("content-type", "")
        limit = self.max_multipart if "multipart/form-data" in content_type else self.max_json
        declared = headers.get("content-length")
        if declared and declared.isdigit() and int(declared) > limit:
            response = JSONResponse(status_code=413, content={"detail": "حجم الطلب كبير جداً."})
            await response(scope, receive, send)
            return

        body = bytearray()
        more = True
        while more:
            message = await receive()
            if message["type"] == "http.request":
                body.extend(message.get("body", b""))
                more = message.get("more_body", False)
                if len(body) > limit:
                    response = JSONResponse(status_code=413, content={"detail": "حجم الطلب كبير جداً."})
                    await response(scope, receive, send)
                    return
            else:
                break

        first = True

        async def replay_receive():
            nonlocal first
            if first:
                first = False
                return {"type": "http.request", "body": bytes(body), "more_body": False}
            return await receive()

        await self.app(scope, replay_receive, send)


if settings.is_production:
    app = FastAPI(
        title=settings.app_name, version=APP_VERSION,
        docs_url=None, redoc_url=None, openapi_url=None,
    )
else:
    app = FastAPI(title=settings.app_name, version=APP_VERSION, docs_url="/docs", redoc_url="/redoc")

app.add_middleware(BodySizeLimitMiddleware)
app.add_middleware(SecurityHeadersMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[o for o in settings.cors_list if o and o != "*"],
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Device-Id", "X-CSRF-Token"],
    expose_headers=["X-Must-Change-Password", "X-Total-Count"],
    max_age=600,
)

app.include_router(auth.router)
app.include_router(barber.router)
app.include_router(admin.router)
app.include_router(reports.router)
app.include_router(sync.router)
app.include_router(app_updates.router)


@app.on_event("startup")
def startup():
    errors = settings.runtime_errors()
    if errors:
        raise RuntimeError(" | ".join(errors))
    Base.metadata.create_all(bind=engine)
    migrate_schema()
    db = SessionLocal()
    try:
        if seed.seed_if_empty(db):
            logger.warning("تم إنشاء بيانات أولية جديدة لقاعدة البيانات (بدون طباعة كلمات المرور).")
        seed.ensure_salon_companies(db)
        if settings.is_production:
            seed.force_demo_password_changes(db)
        seed.reset_admin_2fa_once(db)
    except Exception as exc:
        if isinstance(exc, RuntimeError):
            raise
        logger.error("تعذّر تجهيز قاعدة البيانات: %s", exc)
    finally:
        db.close()
    for warning in settings.runtime_warnings():
        logger.warning(warning)


@app.get("/health", include_in_schema=False)
@app.head("/health", include_in_schema=False)
def health():
    return {"status": "ok"}


DIST_DIR = Path(__file__).resolve().parents[2] / "frontend" / "dist"


@app.get("/", include_in_schema=False)
@app.head("/", include_in_schema=False)
def index():
    candidate = DIST_DIR / "index.html"
    if candidate.is_file():
        return FileResponse(candidate)
    return {
        "name": settings.app_name,
        "health": "ok",
        "version": APP_VERSION,
        "docs": None if settings.is_production else "/docs",
        "note": "واجهة الويب غير مبنية بعد — شغّل npm run dev في frontend.",
    }


@app.get("/{path:path}", include_in_schema=False)
def spa(path: str):
    if path == "api" or path.startswith("api/"):
        return JSONResponse(status_code=404, content={"detail": "غير موجود"})
    if not DIST_DIR.is_dir():
        return JSONResponse(status_code=404, content={"detail": "واجهة الويب غير مبنية"})
    root = DIST_DIR.resolve()
    target = (DIST_DIR / path).resolve()
    try:
        relative = target.relative_to(root)
    except ValueError:
        return JSONResponse(status_code=403, content={"detail": "مسار غير مسموح"})
    if "data" in relative.parts:
        return JSONResponse(status_code=403, content={"detail": "مسار غير مسموح"})
    if target.is_file():
        return FileResponse(target)
    fallback = DIST_DIR / "index.html"
    if fallback.is_file():
        return FileResponse(fallback)
    return JSONResponse(status_code=404, content={"detail": "غير موجود"})

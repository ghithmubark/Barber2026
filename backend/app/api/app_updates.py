"""تحديثات تطبيق الجوال (OTA) — حزم الويب التي يحمّلها التطبيق تلقائياً.

إضافة CapacitorUpdater ترسل POST إلى ``/api/app/updates`` فترد هذه الوحدة
ببيان النسخة الأحدث، والملفات تُخدَّم من ``/api/app/bundle/{name}``.

عقد الاستجابة: تحديث متاح ⇒ ``{"version","url","checksum",...}`` بلا ``kind``؛
لا تحديث ⇒ ``{"kind":"up_to_date","version":<نسخة الجهاز>}``.
"""

from __future__ import annotations

import json
import logging
import re
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Body, HTTPException, Request
from fastapi.responses import FileResponse

logger = logging.getLogger("app.updates")

router = APIRouter(prefix="/api/app", tags=["app-updates"])

UPDATES_DIR = Path(__file__).resolve().parents[2] / "updates"
MANIFEST_NAME = "latest.json"
_SAFE_NAME = re.compile(r"^[A-Za-z0-9._-]+$")


def _load_manifest() -> dict[str, Any] | None:
    path = UPDATES_DIR / MANIFEST_NAME
    if not path.is_file():
        return None
    try:
        data = json.loads(path.read_text("utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(data, dict) or not data.get("version") or not data.get("file"):
        return None
    return data


def _version_key(value: str) -> tuple[int, ...]:
    parts = re.findall(r"\d+", str(value or ""))
    return tuple(int(p) for p in parts[:4]) or (0,)


def _client_version(info: dict[str, Any]) -> str:
    for key in ("version_name", "version_build"):
        value = str(info.get(key) or "").strip()
        if value and value.lower() != "builtin":
            return value
    return ""


def _public_base(request: Request) -> str:
    """عنوان الخادم كما يراه التطبيق — https في الإنتاج."""
    base = str(request.base_url).rstrip("/")
    host = request.url.hostname or ""
    if base.startswith("http://") and host not in ("127.0.0.1", "localhost", "::1", "[::1]"):
        forwarded = request.headers.get("x-forwarded-proto", "").strip()
        if forwarded == "https" or request.url.port in (None, 80):
            base = "https://" + base[len("http://") :]
    return base


@router.post("/updates")
def check_update(request: Request, info: dict[str, Any] = Body(default_factory=dict)):
    current = _client_version(info)
    manifest = _load_manifest()
    if not manifest:
        return {"kind": "up_to_date", "version": current, "message": "لا توجد حزم تحديث منشورة"}

    latest = str(manifest["version"])
    if current and _version_key(latest) <= _version_key(current):
        return {"kind": "up_to_date", "version": current, "message": "أحدث نسخة مثبتة"}

    filename = str(manifest["file"])
    if not _SAFE_NAME.match(filename):
        logger.error("OTA check: invalid manifest file name %r", filename)
        return {"kind": "failed", "error": "bad_manifest", "version": current, "message": "بيان تحديث غير صالح"}

    payload = {
        "version": latest,
        "url": f"{_public_base(request)}/api/app/bundle/{filename}",
        "checksum": str(manifest.get("checksum") or ""),
        "size": manifest.get("size"),
        "message": manifest.get("notes") or "",
    }
    if manifest.get("sessionKey"):
        payload["sessionKey"] = str(manifest["sessionKey"])
    logger.info("OTA check: client=%s, latest=%s → offering %s", current or "unknown", latest, filename)
    return payload


@router.get("/bundle/{filename}")
def get_bundle(filename: str):
    if not _SAFE_NAME.match(filename) or not filename.lower().endswith(".zip"):
        raise HTTPException(404, "غير موجود")
    path = UPDATES_DIR / filename
    if not path.is_file():
        raise HTTPException(404, "غير موجود")
    return FileResponse(
        path,
        media_type="application/zip",
        filename=filename,
        headers={"Cache-Control": "public, max-age=300"},
    )


@router.get("/latest")
def latest_bundle():
    manifest = _load_manifest()
    if not manifest:
        raise HTTPException(404, "لا توجد حزم تحديث منشورة")
    return manifest

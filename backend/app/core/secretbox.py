"""تشفير أسرار التحقق بخطوتين في قاعدة البيانات (AES-GCM)."""

import base64
import hashlib
import os

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app.core.config import settings

_AAD = b"salon-system:totp-secret:v1"


def _key() -> bytes:
    return hashlib.sha256(b"totp-secret-key|" + settings.secret_key.encode("utf-8")).digest()


def is_encrypted(value: str | None) -> bool:
    return bool(value and value.startswith("enc:v1:"))


def encrypt_secret(value: str) -> str:
    if not value or is_encrypted(value):
        return value
    nonce = os.urandom(12)
    cipher = AESGCM(_key()).encrypt(nonce, value.encode("utf-8"), _AAD)
    return "enc:v1:" + base64.urlsafe_b64encode(nonce + cipher).decode().rstrip("=")


def decrypt_secret(value: str | None) -> str:
    if not value:
        return ""
    if not is_encrypted(value):
        return value  # توافق مع البيانات القديمة
    try:
        raw = base64.urlsafe_b64decode(value[len("enc:v1:") :] + "=" * (-len(value[len("enc:v1:") :]) % 4))
        return AESGCM(_key()).decrypt(raw[:12], raw[12:], _AAD).decode("utf-8")
    except Exception:
        return ""

"""تحقق بخطوتين (RFC 6238) بدون مكتبات خارجية."""

import base64
import hashlib
import hmac
import os
import secrets
import struct

DIGITS = 6
PERIOD = 30
WINDOW = 1
_ARabic_Digits = str.maketrans("٠١٢٣٤٥٦٧٨٩", "0123456789")


def normalize_code(value: str) -> str:
    return "".join(ch for ch in (value or "").translate(_ARabic_Digits) if ch.isdigit())


def generate_secret() -> str:
    return base64.b32encode(os.urandom(20)).decode("ascii").rstrip("=")


def _hotp(secret: str, counter: int) -> str:
    padded = secret + "=" * (-len(secret) % 8)
    key = base64.b32decode(padded, casefold=True)
    digest = hmac.new(key, struct.pack(">Q", counter), hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    value = struct.unpack(">I", digest[offset : offset + 4])[0] & 0x7FFFFFFF
    return str(value % (10**DIGITS)).zfill(DIGITS)


def totp_code(secret: str, step: int | None = None) -> str:
    if step is None:
        step = int(__import__("time").time()) // PERIOD
    return _hotp(secret, step)


def match_totp(secret: str, code: str) -> int | None:
    code = normalize_code(code)
    if len(code) != DIGITS:
        return None
    current = int(__import__("time").time()) // PERIOD
    for delta in range(-WINDOW, WINDOW + 1):
        step = current + delta
        if hmac.compare_digest(_hotp(secret, step), code):
            return step
    return None


def provisioning_uri(secret: str, username: str, issuer: str = "صالون الحلاقة") -> str:
    from urllib.parse import quote

    label = quote(f"{issuer}:{username}")
    return (
        f"otpauth://totp/{label}?secret={secret}"
        f"&issuer={quote(issuer)}&algorithm=SHA1&digits=6&period=30"
    )


def generate_recovery_codes(count: int = 8) -> list[str]:
    return [secrets.token_hex(5).upper() for _ in range(count)]

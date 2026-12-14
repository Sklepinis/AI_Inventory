"""Two-factor sign-in with an authenticator app (TOTP, RFC 6238: HMAC-SHA1, 30 s steps, 6 digits).

Works with Google Authenticator, Microsoft Authenticator, 1Password, Authy ... Recovery codes are
one-time codes for when the phone is lost; only their SHA-256 hashes are stored.
"""

import base64
import hashlib
import hmac
import secrets
import struct
import time
from urllib.parse import quote

STEP, DIGITS = 30, 6


def new_secret() -> str:
    return base64.b32encode(secrets.token_bytes(20)).decode().rstrip("=")


def _code(secret: str, counter: int) -> str:
    key = base64.b32decode(secret + "=" * (-len(secret) % 8), casefold=True)
    mac = hmac.new(key, struct.pack(">Q", counter), hashlib.sha1).digest()
    o = mac[-1] & 0x0F
    n = (struct.unpack(">I", mac[o : o + 4])[0] & 0x7FFFFFFF) % 10**DIGITS
    return str(n).zfill(DIGITS)


def now_code(secret: str, at: float | None = None) -> str:
    return _code(secret, int((at or time.time()) // STEP))


def verify(secret: str | None, code: str, at: float | None = None, window: int = 1) -> bool:
    """Accepts the current code and its neighbours (clock drift of +-30 s)."""
    code = (code or "").strip().replace(" ", "")
    if not secret or len(code) != DIGITS or not code.isdigit():
        return False
    t = int((at or time.time()) // STEP)
    return any(hmac.compare_digest(_code(secret, t + d), code) for d in range(-window, window + 1))


def uri(secret: str, email: str, issuer: str = "AI Inventory") -> str:
    """otpauth:// link (shown as a QR code) that authenticator apps understand."""
    return (
        f"otpauth://totp/{quote(issuer)}:{quote(email)}?secret={secret}&issuer={quote(issuer)}"
        f"&algorithm=SHA1&digits={DIGITS}&period={STEP}"
    )


def _hash(code: str) -> str:
    return hashlib.sha256(code.strip().upper().replace("-", "").encode()).hexdigest()


def new_recovery_codes(n: int = 10) -> tuple[list[str], list[str]]:
    """(codes to show once, hashes to store)."""
    codes = [f"{secrets.token_hex(3).upper()}-{secrets.token_hex(3).upper()}" for _ in range(n)]
    return codes, [_hash(c) for c in codes]


def use_recovery_code(hashes: list[str] | None, code: str) -> list[str] | None:
    """The remaining hashes when the code was valid (it is used up), else None."""
    h = _hash(code)
    if not hashes or h not in hashes:
        return None
    return [x for x in hashes if x != h]

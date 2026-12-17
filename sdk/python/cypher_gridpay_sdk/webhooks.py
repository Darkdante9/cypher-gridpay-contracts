from __future__ import annotations

import hashlib
import hmac
import time
from collections.abc import Sequence


class WebhookVerificationError(ValueError):
    """Raised when a webhook signature or timestamp fails verification."""


def _to_bytes(value: bytes | str) -> bytes:
    if isinstance(value, bytes):
        return value
    if isinstance(value, str):
        return value.encode("utf-8")
    raise TypeError(f"Expected bytes or str, got {type(value).__name__}")


def compute_webhook_signature(
    payload: bytes | str,
    secret: bytes | str,
    timestamp: int | str,
) -> str:
    """Compute an HMAC-SHA256 hex signature over ``"{timestamp}.{payload}"``."""
    ts_int = int(timestamp)
    secret_bytes = _to_bytes(secret)
    if not secret_bytes:
        raise ValueError("Webhook signing secret must not be empty")
    signed_payload = f"{ts_int}.".encode("utf-8") + _to_bytes(payload)
    return hmac.new(secret_bytes, signed_payload, hashlib.sha256).hexdigest()


def _parse_signature_header(
    signature: str,
    explicit_timestamp: int | str | None,
) -> tuple[int, list[str]]:
    if not isinstance(signature, str) or not signature.strip():
        raise WebhookVerificationError("Missing webhook signature")

    parsed_ts: int | None = None
    candidates: list[str] = []
    stripped = signature.strip()

    if "=" in stripped:
        for part in stripped.split(","):
            part = part.strip()
            if "=" not in part:
                continue
            key, val = part.split("=", 1)
            key = key.strip().lower()
            val = val.strip()
            if key == "t":
                try:
                    parsed_ts = int(val)
                except ValueError as exc:
                    raise WebhookVerificationError("Invalid webhook timestamp in signature header") from exc
            elif key in ("v1", "sha256") and val:
                candidates.append(val.lower())
    else:
        candidates.append(stripped.lower())

    if explicit_timestamp is not None:
        try:
            ts = int(explicit_timestamp)
        except (TypeError, ValueError) as exc:
            raise WebhookVerificationError("Invalid webhook timestamp") from exc
    elif parsed_ts is not None:
        ts = parsed_ts
    else:
        raise WebhookVerificationError("Missing webhook timestamp")

    if not candidates:
        raise WebhookVerificationError("Malformed webhook signature header")

    return ts, candidates


def verify_webhook_signature(
    payload: bytes | str,
    signature: str,
    secret: bytes | str | Sequence[bytes | str],
    *,
    timestamp: int | str | None = None,
    tolerance_seconds: int = 300,
    now: int | None = None,
) -> bool:
    """Verify an HMAC-SHA256 webhook signature with replay-timestamp protection.

    Supports both single secrets and a sequence of secrets (for key rotation
    windows), as well as ``t=<ts>,v1=<hex>`` headers or raw hex signatures with
    an explicit ``timestamp``.

    Raises ``WebhookVerificationError`` on expired, future-skewed, malformed,
    or invalid signatures.
    """
    if tolerance_seconds < 0:
        raise ValueError("tolerance_seconds must be non-negative")

    ts, candidate_sigs = _parse_signature_header(signature, timestamp)
    current_ts = int(time.time()) if now is None else int(now)

    if abs(current_ts - ts) > tolerance_seconds:
        raise WebhookVerificationError(
            f"Webhook timestamp {ts} is outside the {tolerance_seconds}s tolerance window"
        )

    if isinstance(secret, (bytes, str)):
        secrets_list: Sequence[bytes | str] = (secret,)
    else:
        secrets_list = secret

    payload_bytes = _to_bytes(payload)
    signed_payload = f"{ts}.".encode("utf-8") + payload_bytes

    matched = False
    for candidate_secret in secrets_list:
        secret_bytes = _to_bytes(candidate_secret)
        if not secret_bytes:
            continue
        expected = hmac.new(secret_bytes, signed_payload, hashlib.sha256).hexdigest()
        for sig in candidate_sigs:
            if hmac.compare_digest(expected, sig):
                matched = True

    if not matched:
        raise WebhookVerificationError("Invalid webhook signature")

    return True


def is_valid_webhook_signature(
    payload: bytes | str,
    signature: str,
    secret: bytes | str | Sequence[bytes | str],
    *,
    timestamp: int | str | None = None,
    tolerance_seconds: int = 300,
    now: int | None = None,
) -> bool:
    """Non-raising wrapper around ``verify_webhook_signature``."""
    try:
        return verify_webhook_signature(
            payload,
            signature,
            secret,
            timestamp=timestamp,
            tolerance_seconds=tolerance_seconds,
            now=now,
        )
    except WebhookVerificationError:
        return False

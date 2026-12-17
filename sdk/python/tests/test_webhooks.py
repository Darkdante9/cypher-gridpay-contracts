from __future__ import annotations

import asyncio
from typing import Any
from unittest.mock import AsyncMock

import pytest
from stellar_sdk import Keypair, StrKey

from cypher_gridpay_sdk import (
    AdminClient,
    BuyerProtectionConfig,
    EscrowClient,
    Payment,
    PaymentClient,
    RefundClient,
    RetainerEscrow,
    SorobanContractAsyncClient,
    SystemStatus,
    WebhookVerificationError,
    compute_webhook_signature,
    is_valid_webhook_signature,
    verify_webhook_signature,
)


def test_webhook_signature_valid_header_and_raw_hex() -> None:
    payload = b'{"event":"payment.completed","payment_id":42}'
    secret = "whsec_primary_secret"
    now = 1_700_000_000

    sig_hex = compute_webhook_signature(payload, secret, now)
    header = f"t={now},v1={sig_hex}"

    assert verify_webhook_signature(payload, header, secret, now=now + 10) is True
    assert (
        verify_webhook_signature(
            payload,
            sig_hex,
            secret,
            timestamp=now,
            now=now + 10,
        )
        is True
    )
    assert is_valid_webhook_signature(payload, header, secret, now=now + 10) is True


def test_webhook_signature_rejects_expired_and_future_timestamps() -> None:
    payload = '{"id": 1}'
    secret = "whsec_test"
    ts = 1_700_000_000
    sig = compute_webhook_signature(payload, secret, ts)
    header = f"t={ts},v1={sig}"

    with pytest.raises(WebhookVerificationError, match="tolerance"):
        verify_webhook_signature(payload, header, secret, tolerance_seconds=300, now=ts + 301)

    with pytest.raises(WebhookVerificationError, match="tolerance"):
        verify_webhook_signature(payload, header, secret, tolerance_seconds=300, now=ts - 301)

    assert is_valid_webhook_signature(payload, header, secret, tolerance_seconds=300, now=ts + 301) is False


def test_webhook_signature_rejects_tampered_body_and_wrong_secret() -> None:
    payload = b'{"amount":1000}'
    secret = "whsec_real"
    ts = 1_700_000_000
    header = f"t={ts},v1={compute_webhook_signature(payload, secret, ts)}"

    with pytest.raises(WebhookVerificationError, match="Invalid webhook signature"):
        verify_webhook_signature(b'{"amount":9999}', header, secret, now=ts)

    with pytest.raises(WebhookVerificationError, match="Invalid webhook signature"):
        verify_webhook_signature(payload, header, "whsec_wrong", now=ts)


def test_webhook_signature_supports_key_rotation_window() -> None:
    payload = b'{"event":"refund.approved"}'
    old_secret = "whsec_old"
    new_secret = "whsec_new"
    ts = 1_700_000_000

    old_sig = compute_webhook_signature(payload, old_secret, ts)
    new_sig = compute_webhook_signature(payload, new_secret, ts)

    assert (
        verify_webhook_signature(
            payload,
            f"t={ts},v1={old_sig}",
            [new_secret, old_secret],
            now=ts + 5,
        )
        is True
    )
    assert (
        verify_webhook_signature(
            payload,
            f"t={ts},v1={new_sig}",
            [new_secret, old_secret],
            now=ts + 5,
        )
        is True
    )


def test_domain_clients_delegate_to_async_client() -> None:
    async def _run() -> None:
        acct1 = Keypair.random().public_key
        acct2 = Keypair.random().public_key
        token = StrKey.encode_contract(b"\x03" * 32)

        mock_raw = AsyncMock(spec=SorobanContractAsyncClient)
        mock_raw.domain = None

        payment_client = PaymentClient(mock_raw)
        assert mock_raw.domain == "payment"
        sample_payment = Payment(
            id=1,
            customer=acct1,
            merchant=acct2,
            amount=500,
            token=token,
            currency="USDC",
            status="Completed",
            created_at=100,
            expires_at=200,
            metadata="",
            notes="",
            refunded_amount=0,
        )
        mock_raw.call.return_value = sample_payment
        res = await payment_client.get_payment(1)
        assert res == sample_payment
        mock_raw.call.assert_awaited_with("get_payment", 1, result_model=Payment)

        mock_raw_escrow = AsyncMock(spec=SorobanContractAsyncClient)
        mock_raw_escrow.domain = None
        escrow_client = EscrowClient(mock_raw_escrow)
        sample_retainer = RetainerEscrow(
            id=2,
            client=acct1,
            vendor=acct2,
            token=token,
            total_deposited=1000,
            total_drawn=0,
            period_seconds=3600,
            max_draw_per_period=250,
            rollover_unused=True,
            started_at=100,
            terminated_at=None,
        )
        mock_raw_escrow.call.return_value = sample_retainer
        assert await escrow_client.get_retainer_escrow(2) == sample_retainer

        mock_raw_refund = AsyncMock(spec=SorobanContractAsyncClient)
        mock_raw_refund.domain = None
        refund_client = RefundClient(mock_raw_refund)
        sample_bp = BuyerProtectionConfig(
            enabled=True,
            max_payout_per_claim=1000,
            max_payout_per_merchant=5000,
            fee_allocation_bps=100,
        )
        mock_raw_refund.call.return_value = sample_bp
        assert await refund_client.get_buyer_protection_config() == sample_bp

        mock_raw_admin = AsyncMock(spec=SorobanContractAsyncClient)
        mock_raw_admin.domain = None
        admin_client = AdminClient(mock_raw_admin)
        mock_raw_admin.call.side_effect = [
            {"globally_paused": False, "paused_functions": []},
            {"tripped": True, "trip_count": 2},
        ]
        status: Any = await admin_client.get_system_status()
        assert isinstance(status, SystemStatus)
        assert status.circuit_breaker_tripped is True
        assert status.circuit_breaker_trip_count == 2

    asyncio.run(_run())

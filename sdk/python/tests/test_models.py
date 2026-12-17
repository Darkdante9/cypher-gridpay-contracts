from __future__ import annotations

import pytest
from pydantic import TypeAdapter, ValidationError
from stellar_sdk import Keypair, StrKey, scval

from cypher_gridpay_sdk import (
    BpsRate,
    BuyerProtectionConfig,
    FeeHarvestReport,
    GovernanceProposal,
    PaymentChannel,
    PrepaidVault,
    RefundVoucher,
    RetainerEscrow,
    RmaRequirement,
    StellarAccountId,
    StellarContractId,
    StorefrontConfig,
    StreamingChannel,
    StroopAmount,
    TariffBand,
    TariffSchedule,
    UpgradeProposal,
)
from cypher_gridpay_sdk.async_client import _decode_result

ACCOUNT_1 = Keypair.random().public_key
ACCOUNT_2 = Keypair.random().public_key
CONTRACT_1 = StrKey.encode_contract(b"\x01" * 32)
CONTRACT_2 = StrKey.encode_contract(b"\x02" * 32)
HASH_32 = b"\xab" * 32


def test_annotated_validators_accept_valid_and_reject_invalid() -> None:
    account_adapter = TypeAdapter(StellarAccountId)
    contract_adapter = TypeAdapter(StellarContractId)
    stroop_adapter = TypeAdapter(StroopAmount)
    bps_adapter = TypeAdapter(BpsRate)

    assert account_adapter.validate_python(ACCOUNT_1) == ACCOUNT_1
    assert contract_adapter.validate_python(CONTRACT_1) == CONTRACT_1
    assert stroop_adapter.validate_python(0) == 0
    assert stroop_adapter.validate_python(10_000_000) == 10_000_000
    assert bps_adapter.validate_python(0) == 0
    assert bps_adapter.validate_python(10_000) == 10_000

    with pytest.raises(ValidationError):
        account_adapter.validate_python(CONTRACT_1)
    with pytest.raises(ValidationError):
        account_adapter.validate_python("not-a-stellar-account")

    with pytest.raises(ValidationError):
        contract_adapter.validate_python(ACCOUNT_1)
    with pytest.raises(ValidationError):
        contract_adapter.validate_python("CINVALID")

    for bad_amount in (-1, 1.5, True, "12.34", "not-an-int"):
        with pytest.raises(ValidationError):
            stroop_adapter.validate_python(bad_amount)

    for bad_bps in (-1, 10_001, 250.5, False):
        with pytest.raises(ValidationError):
            bps_adapter.validate_python(bad_bps)


def test_all_v2_models_json_round_trip_and_immutability() -> None:
    models = [
        StreamingChannel(
            channel_id=1,
            customer=ACCOUNT_1,
            merchant=ACCOUNT_2,
            token=CONTRACT_1,
            deposited=1_000_000,
            claimed=250_000,
            flow_rate_per_sec=100,
            start_ts=1_700_000_000,
            stop_ts=1_700_010_000,
            open=True,
        ),
        RetainerEscrow(
            id=2,
            client=ACCOUNT_1,
            vendor=ACCOUNT_2,
            token=CONTRACT_1,
            total_deposited=5_000_000,
            total_drawn=1_000_000,
            period_seconds=86_400,
            max_draw_per_period=500_000,
            rollover_unused=True,
            started_at=1_700_000_000,
            terminated_at=None,
        ),
        PrepaidVault(
            vault_id=3,
            owner=ACCOUNT_1,
            merchant=ACCOUNT_2,
            token=CONTRACT_1,
            balance=750_000,
            expires_at=1_800_000_000,
            transferable=False,
        ),
        PaymentChannel(
            channel_id=4,
            customer=ACCOUNT_1,
            merchant=ACCOUNT_2,
            token=CONTRACT_1,
            deposited=2_000_000,
            settled=500_000,
            settled_nonce=3,
            open=True,
            expires_at=1_800_000_000,
        ),
        StorefrontConfig(
            storefront_id="flagship",
            parent_merchant=ACCOUNT_1,
            payout_destination=ACCOUNT_2,
            active=True,
        ),
        TariffSchedule(
            schedule_id=5,
            bands=[
                TariffBand(
                    start_minute_utc=0,
                    end_minute_utc=480,
                    rate_per_unit=1000,
                    weekend_discount_bps=500,
                )
            ],
            effective_from=1_700_000_000,
        ),
        RmaRequirement(
            tracking_commitment=b"tracking-hash-32-bytes-000000000",
            carrier_oracle=CONTRACT_2,
            return_deadline=1_700_500_000,
            delivered=False,
            delivered_at=None,
        ),
        BuyerProtectionConfig(
            enabled=True,
            max_payout_per_claim=1_000_000,
            max_payout_per_merchant=10_000_000,
            fee_allocation_bps=250,
        ),
        RefundVoucher(
            voucher_id=6,
            refund_id=7,
            customer=ACCOUNT_1,
            merchant=ACCOUNT_2,
            amount=300_000,
            token=CONTRACT_1,
            issued_at=1_700_000_000,
            expires_at=1_705_000_000,
            redeemed=False,
            remaining_balance=300_000,
        ),
        UpgradeProposal(
            contract_address=CONTRACT_2,
            new_wasm_hash=b"wasm-hash-32-bytes-0000000000000",
            proposed_at=1_700_000_000,
            timelock_period=86_400,
            approvals=[ACCOUNT_1, ACCOUNT_2],
            executed=False,
            expected_post_schema_version=2,
            expected_wasm_hash=b"wasm-hash-32-bytes-0000000000000",
            run_migration_target=2,
            expires_at=1_700_600_000,
        ),
        GovernanceProposal(
            proposal_id=8,
            proposer=ACCOUNT_1,
            action_symbol="set_fee",
            payload_hash=b"payload-hash-32-bytes-0000000000",
            eta_ledger=123_456,
            status="Pending",
        ),
        FeeHarvestReport(
            token=CONTRACT_1,
            from_payment=100,
            from_escrow=200,
            from_refund=300,
            total=600,
            insurance_pool=150,
            arbitrator_incentive=150,
            protocol_treasury=200,
            operations=100,
        ),
    ]

    for model in models:
        dumped = model.model_dump_json()
        restored = type(model).model_validate_json(dumped)
        assert restored == model
        with pytest.raises(ValidationError):
            setattr(model, next(iter(type(model).model_fields)), None)


def test_strict_models_reject_extra_fields_and_invalid_values() -> None:
    with pytest.raises(ValidationError):
        BuyerProtectionConfig(
            enabled=True,
            max_payout_per_claim=100,
            max_payout_per_merchant=200,
            fee_allocation_bps=10_001,
        )

    with pytest.raises(ValidationError):
        FeeHarvestReport(
            token=ACCOUNT_1,  # Must be C... contract id
            from_payment=1,
            from_escrow=1,
            from_refund=1,
            total=3,
            insurance_pool=1,
            arbitrator_incentive=1,
            protocol_treasury=1,
            operations=0,
        )

    with pytest.raises(ValidationError):
        StorefrontConfig(
            storefront_id="shop",
            parent_merchant=ACCOUNT_1,
            payout_destination=ACCOUNT_2,
            active=True,
            unexpected_field="boom",  # type: ignore[call-arg]
        )


def test_soroban_scval_struct_deserialization() -> None:
    sc_struct = scval.to_struct(
        {
            "channel_id": scval.to_uint64(42),
            "customer": scval.to_address(ACCOUNT_1),
            "merchant": scval.to_address(ACCOUNT_2),
            "token": scval.to_address(CONTRACT_1),
            "deposited": scval.to_int128(5_000_000),
            "claimed": scval.to_int128(1_000_000),
            "flow_rate_per_sec": scval.to_int128(50),
            "start_ts": scval.to_uint64(1_700_000_000),
            "stop_ts": scval.to_uint64(1_700_100_000),
            "open": scval.to_bool(True),
        }
    )
    decoded = _decode_result(sc_struct, StreamingChannel)
    assert isinstance(decoded, StreamingChannel)
    assert decoded.channel_id == 42
    assert decoded.customer == ACCOUNT_1
    assert decoded.token == CONTRACT_1
    assert decoded.deposited == 5_000_000
    assert decoded.open is True

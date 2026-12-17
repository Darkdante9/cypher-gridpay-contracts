from __future__ import annotations

from typing import Annotated, Any

from pydantic import AfterValidator, BaseModel, BeforeValidator, ConfigDict, Field
from stellar_sdk import StrKey


def _validate_stellar_account_id(value: str) -> str:
    if not isinstance(value, str) or not StrKey.is_valid_ed25519_public_key(value):
        raise ValueError(f"Invalid Stellar account ID (expected G...): {value!r}")
    return value


def _validate_stellar_contract_id(value: str) -> str:
    if not isinstance(value, str) or not StrKey.is_valid_contract(value):
        raise ValueError(f"Invalid Stellar contract ID (expected C...): {value!r}")
    return value


def _validate_stellar_address(value: str) -> str:
    if not isinstance(value, str) or not (
        StrKey.is_valid_ed25519_public_key(value) or StrKey.is_valid_contract(value)
    ):
        raise ValueError(f"Invalid Stellar address (expected G... or C...): {value!r}")
    return value


def _validate_exact_int(value: Any, *, field_label: str) -> int:
    if isinstance(value, bool) or isinstance(value, float):
        raise ValueError(f"{field_label} must be an exact integer, not {type(value).__name__}")
    if isinstance(value, str):
        stripped = value.strip()
        if not stripped or (stripped[0] in "+-" and not stripped[1:].isdigit()) or (
            stripped[0] not in "+-" and not stripped.isdigit()
        ):
            raise ValueError(f"{field_label} must be an integer, got {value!r}")
        value = int(stripped, 10)
    if not isinstance(value, int):
        raise ValueError(f"{field_label} must be an integer, got {type(value).__name__}")
    return value


def _validate_stroop_amount(value: Any) -> int:
    amount = _validate_exact_int(value, field_label="StroopAmount")
    if amount < 0:
        raise ValueError(f"StroopAmount must be non-negative (>= 0), got {amount}")
    return amount


def _validate_bps_rate(value: Any) -> int:
    bps = _validate_exact_int(value, field_label="BpsRate")
    if not (0 <= bps <= 10_000):
        raise ValueError(f"BpsRate must be between 0 and 10000 inclusive, got {bps}")
    return bps


StellarAccountId = Annotated[str, AfterValidator(_validate_stellar_account_id)]
StellarContractId = Annotated[str, AfterValidator(_validate_stellar_contract_id)]
StellarAddress = Annotated[str, AfterValidator(_validate_stellar_address)]
StroopAmount = Annotated[int, BeforeValidator(_validate_stroop_amount)]
BpsRate = Annotated[int, BeforeValidator(_validate_bps_rate)]


class ContractModel(BaseModel):
    """Base model for legacy v1 Soroban contract structs."""

    model_config = ConfigDict(extra="ignore", populate_by_name=True)


class StrictContractModel(ContractModel):
    """Strict immutable base model for v2 Soroban contract structs."""

    model_config = ConfigDict(frozen=True, extra="forbid", populate_by_name=True)


class Payment(ContractModel):
    id: int
    customer: str
    merchant: str
    amount: int
    token: str
    currency: str
    status: str
    created_at: int
    expires_at: int
    metadata: str
    notes: str
    refunded_amount: int


class Escrow(ContractModel):
    id: int
    customer: str
    merchant: str
    amount: int
    token: str
    status: str
    created_at: int
    release_timestamp: int
    dispute_started_at: int
    last_activity_at: int
    escalation_level: int
    hold_period_until: int
    fee_bps: int
    expiry_timestamp: int
    auto_refund_on_expiry: bool
    escalated_at: int | None
    escalation_timeout: int
    auto_resolve_in_favor_of: str
    evidence_deadline: int | None


class Refund(ContractModel):
    id: int
    payment_id: int
    merchant: str
    customer: str
    amount: int
    original_payment_amount: int
    token: str
    original_token: str
    status: str
    requested_at: int
    reason: str
    reason_code: str
    approved_at: int | None
    rejected_at: int | None
    processed_at: int | None
    rejected_by: str | None
    appeal_deadline: int | None
    expires_at: int | None


class SystemStatus(ContractModel):
    globally_paused: bool = False
    paused_functions: list[str] = Field(default_factory=list)
    paused_at: int = 0
    paused_by: str | None = None
    pause_reason: str = ""
    circuit_breaker_tripped: bool = False
    circuit_breaker_tripped_at: int | None = None
    circuit_breaker_resets_at: int | None = None
    circuit_breaker_trip_count: int = 0

    @classmethod
    def from_contract_states(
        cls,
        pause_state: dict[str, object],
        circuit_breaker_state: dict[str, object] | None = None,
    ) -> "SystemStatus":
        breaker = circuit_breaker_state or {}
        return cls(
            **pause_state,
            circuit_breaker_tripped=bool(breaker.get("tripped", False)),
            circuit_breaker_tripped_at=breaker.get("tripped_at"),
            circuit_breaker_resets_at=breaker.get("resets_at"),
            circuit_breaker_trip_count=int(breaker.get("trip_count", 0)),
        )


class StreamingChannel(StrictContractModel):
    """Linear streaming payment channel (`StreamingPaymentChannel` on-chain)."""

    channel_id: int = Field(ge=0)
    customer: StellarAddress
    merchant: StellarAddress
    token: StellarContractId
    deposited: StroopAmount
    claimed: StroopAmount
    flow_rate_per_sec: StroopAmount
    start_ts: int = Field(ge=0)
    stop_ts: int = Field(ge=0)
    open: bool


class RetainerEscrow(StrictContractModel):
    """Periodic draw-down retainer escrow (`RetainerEscrow` on-chain)."""

    id: int = Field(ge=0)
    client: StellarAddress
    vendor: StellarAddress
    token: StellarContractId
    total_deposited: StroopAmount
    total_drawn: StroopAmount
    period_seconds: int = Field(ge=0)
    max_draw_per_period: StroopAmount
    rollover_unused: bool
    started_at: int = Field(ge=0)
    terminated_at: int | None = Field(default=None, ge=0)


class PrepaidVault(StrictContractModel):
    """Prepaid customer balance vault (`PrepaidVault` on-chain)."""

    vault_id: int = Field(ge=0)
    owner: StellarAddress
    merchant: StellarAddress | None = None
    token: StellarContractId
    balance: StroopAmount
    expires_at: int | None = Field(default=None, ge=0)
    transferable: bool


class PaymentChannel(StrictContractModel):
    """Off-chain signed voucher payment channel (`PaymentChannel` on-chain)."""

    channel_id: int = Field(ge=0)
    customer: StellarAddress
    merchant: StellarAddress
    token: StellarContractId
    deposited: StroopAmount
    settled: StroopAmount
    settled_nonce: int = Field(ge=0)
    open: bool
    expires_at: int = Field(ge=0)


class StorefrontConfig(StrictContractModel):
    """Sub-merchant storefront routing configuration (`StorefrontConfig` on-chain)."""

    storefront_id: str = Field(min_length=1)
    parent_merchant: StellarAddress
    payout_destination: StellarAddress
    active: bool


class StorefrontPaymentRoute(StrictContractModel):
    """Route metadata for a storefront payment (`StorefrontPaymentRoute` on-chain)."""

    parent_merchant: StellarAddress
    storefront_id: str = Field(min_length=1)


class TariffBand(StrictContractModel):
    """Time-of-use tariff band (`TariffBand` on-chain)."""

    start_minute_utc: int = Field(ge=0, le=1440)
    end_minute_utc: int = Field(ge=0, le=1440)
    rate_per_unit: StroopAmount
    weekend_discount_bps: BpsRate


class TariffSchedule(StrictContractModel):
    """Time-of-use tariff schedule (`TariffSchedule` on-chain)."""

    schedule_id: int = Field(ge=0)
    bands: list[TariffBand]
    effective_from: int = Field(ge=0)


class RmaRequirement(StrictContractModel):
    """Return Merchandise Authorization requirement (`RmaRequirement` on-chain)."""

    tracking_commitment: bytes | None = None
    carrier_oracle: StellarAddress
    return_deadline: int = Field(ge=0)
    delivered: bool
    delivered_at: int | None = Field(default=None, ge=0)


class BuyerProtectionConfig(StrictContractModel):
    """Buyer protection pool configuration (`BuyerProtectionConfig` on-chain)."""

    enabled: bool
    max_payout_per_claim: StroopAmount
    max_payout_per_merchant: StroopAmount
    fee_allocation_bps: BpsRate


class RefundVoucher(StrictContractModel):
    """Merchant-issued store-credit refund voucher (`RefundVoucher` on-chain)."""

    voucher_id: int = Field(ge=0)
    refund_id: int = Field(ge=0)
    customer: StellarAddress
    merchant: StellarAddress
    amount: StroopAmount
    token: StellarContractId
    issued_at: int = Field(ge=0)
    expires_at: int = Field(ge=0)
    redeemed: bool
    remaining_balance: StroopAmount


class UpgradeProposal(StrictContractModel):
    """Timelocked WASM upgrade proposal (`UpgradeProposal` on-chain)."""

    contract_address: StellarContractId
    new_wasm_hash: bytes
    proposed_at: int = Field(ge=0)
    timelock_period: int = Field(ge=0)
    approvals: list[StellarAddress] = Field(default_factory=list)
    executed: bool
    expected_post_schema_version: int | None = Field(default=None, ge=0)
    expected_wasm_hash: bytes | None = None
    run_migration_target: int | None = Field(default=None, ge=0)
    expires_at: int | None = Field(default=None, ge=0)


class GovernanceProposal(StrictContractModel):
    """Timelocked governance action proposal (`GovernanceProposal` on-chain)."""

    proposal_id: int = Field(ge=0)
    proposer: StellarAddress
    action_symbol: str = Field(min_length=1)
    payload_hash: bytes
    eta_ledger: int = Field(ge=0)
    status: str


class FeeHarvestReport(StrictContractModel):
    """Protocol-wide fee harvest accounting report (`FeeHarvestReport` on-chain)."""

    token: StellarContractId
    from_payment: StroopAmount
    from_escrow: StroopAmount
    from_refund: StroopAmount
    total: StroopAmount
    insurance_pool: StroopAmount
    arbitrator_incentive: StroopAmount
    protocol_treasury: StroopAmount
    operations: StroopAmount

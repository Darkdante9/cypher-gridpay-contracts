from __future__ import annotations

from typing import Any, ClassVar

from stellar_sdk import Keypair

from .async_client import IdempotencyStore, SorobanContractAsyncClient
from .errors import GridPayContractType
from .models import (
    BuyerProtectionConfig,
    Escrow,
    FeeHarvestReport,
    GovernanceProposal,
    Payment,
    PrepaidVault,
    Refund,
    RefundVoucher,
    RetainerEscrow,
    RmaRequirement,
    StorefrontConfig,
    StreamingChannel,
    SystemStatus,
    UpgradeProposal,
)


class _BaseDomainClient:
    """Typed async facade over ``SorobanContractAsyncClient`` for a contract domain."""

    domain: ClassVar[GridPayContractType]

    def __init__(
        self,
        contract_id: str | SorobanContractAsyncClient,
        rpc_url: str | None = None,
        network_passphrase: str | None = None,
        *,
        signer: Keypair | None = None,
        idempotency_store: IdempotencyStore | None = None,
    ) -> None:
        if isinstance(contract_id, SorobanContractAsyncClient):
            self._client = contract_id
            if self._client.domain is None:
                self._client.domain = self.domain
            self._owns_client = False
        else:
            if rpc_url is None or network_passphrase is None:
                raise ValueError(
                    "rpc_url and network_passphrase are required when contract_id is a string"
                )
            self._client = SorobanContractAsyncClient(
                contract_id=contract_id,
                rpc_url=rpc_url,
                network_passphrase=network_passphrase,
                signer=signer,
                idempotency_store=idempotency_store,
                domain=self.domain,
            )
            self._owns_client = True

    @property
    def raw(self) -> SorobanContractAsyncClient:
        return self._client

    async def __aenter__(self) -> Any:
        return self

    async def __aexit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        if self._owns_client:
            await self.close()

    async def close(self) -> None:
        await self._client.close()


class PaymentClient(_BaseDomainClient):
    """Typed client for the GridPay Payment Soroban contract."""

    domain: ClassVar[GridPayContractType] = "payment"

    async def get_payment(self, payment_id: int) -> Payment:
        return await self._client.call("get_payment", payment_id, result_model=Payment)

    async def create_payment(
        self,
        customer: str,
        merchant: str,
        amount: int,
        token: str,
        currency: str,
        expiration_duration: int,
        metadata: str = "",
        *,
        idempotency_key: str,
    ) -> Any:
        return await self._client.submit(
            "create_payment",
            customer,
            merchant,
            amount,
            token,
            currency,
            expiration_duration,
            metadata,
            idempotency_key=idempotency_key,
        )

    async def complete_payment(
        self,
        admin: str,
        payment_id: int,
        *,
        idempotency_key: str,
    ) -> Any:
        return await self._client.submit(
            "complete_payment",
            admin,
            payment_id,
            idempotency_key=idempotency_key,
        )

    async def create_private_payment(
        self,
        customer: str,
        ephemeral_invoice_commitment: bytes,
        amount: int,
        token: str,
        currency: str,
        expiration_duration: int,
        metadata: str = "",
        *,
        idempotency_key: str,
    ) -> Any:
        return await self._client.submit(
            "create_private_payment",
            customer,
            ephemeral_invoice_commitment,
            amount,
            token,
            currency,
            expiration_duration,
            metadata,
            idempotency_key=idempotency_key,
        )

    async def complete_private_payment(
        self,
        vault: str,
        secret: bytes,
        payment_id: int,
        *,
        idempotency_key: str,
    ) -> Any:
        return await self._client.submit(
            "complete_private_payment",
            vault,
            secret,
            payment_id,
            idempotency_key=idempotency_key,
        )

    async def open_streaming_channel(
        self,
        customer: str,
        merchant: str,
        token: str,
        deposit: int,
        flow_rate_per_sec: int,
        start_ts: int,
        stop_ts: int,
        *,
        idempotency_key: str,
    ) -> Any:
        return await self._client.submit(
            "open_streaming_channel",
            customer,
            merchant,
            token,
            deposit,
            flow_rate_per_sec,
            start_ts,
            stop_ts,
            idempotency_key=idempotency_key,
        )

    async def get_streaming_channel(self, channel_id: int) -> StreamingChannel:
        return await self._client.call(
            "get_streaming_channel", channel_id, result_model=StreamingChannel
        )

    async def get_streaming_claimable(self, channel_id: int) -> int:
        return await self._client.call("get_streaming_claimable", channel_id)

    async def claim_streaming_channel(
        self,
        merchant: str,
        channel_id: int,
        *,
        idempotency_key: str,
    ) -> Any:
        return await self._client.submit(
            "claim_streaming_channel",
            merchant,
            channel_id,
            idempotency_key=idempotency_key,
        )

    async def close_streaming_channel(
        self,
        customer: str,
        channel_id: int,
        *,
        idempotency_key: str,
    ) -> Any:
        return await self._client.submit(
            "close_streaming_channel",
            customer,
            channel_id,
            idempotency_key=idempotency_key,
        )

    async def get_prepaid_vault(self, vault_id: int) -> PrepaidVault:
        return await self._client.call(
            "get_prepaid_vault", vault_id, result_model=PrepaidVault
        )

    async def get_storefront_config(self, storefront_id: str) -> StorefrontConfig:
        return await self._client.call(
            "get_storefront_config", storefront_id, result_model=StorefrontConfig
        )

    async def get_pause_state(self) -> dict[str, Any]:
        return await self._client.call("get_pause_state")


class EscrowClient(_BaseDomainClient):
    """Typed client for the GridPay Escrow Soroban contract."""

    domain: ClassVar[GridPayContractType] = "escrow"

    async def get_escrow(self, escrow_id: int) -> Escrow:
        return await self._client.call("get_escrow", escrow_id, result_model=Escrow)

    async def create_escrow(
        self,
        customer: str,
        merchant: str,
        amount: int,
        token: str,
        release_timestamp: int,
        min_hold_period: int,
        expiry_timestamp: int,
        auto_refund_on_expiry: bool = True,
        *,
        idempotency_key: str,
    ) -> Any:
        return await self._client.submit(
            "create_escrow",
            customer,
            merchant,
            amount,
            token,
            release_timestamp,
            min_hold_period,
            expiry_timestamp,
            auto_refund_on_expiry,
            idempotency_key=idempotency_key,
        )

    async def release_escrow(
        self,
        caller: str,
        escrow_id: int,
        *,
        idempotency_key: str,
    ) -> Any:
        return await self._client.submit(
            "release_escrow",
            caller,
            escrow_id,
            idempotency_key=idempotency_key,
        )

    async def dispute_escrow(
        self,
        caller: str,
        escrow_id: int,
        *,
        idempotency_key: str,
    ) -> Any:
        return await self._client.submit(
            "dispute_escrow",
            caller,
            escrow_id,
            idempotency_key=idempotency_key,
        )

    async def get_retainer_escrow(self, retainer_id: int) -> RetainerEscrow:
        return await self._client.call(
            "get_retainer_escrow", retainer_id, result_model=RetainerEscrow
        )

    async def create_retainer_escrow(
        self,
        client: str,
        vendor: str,
        token: str,
        total_deposited: int,
        period_seconds: int,
        max_draw_per_period: int,
        rollover_unused: bool = False,
        *,
        idempotency_key: str,
    ) -> Any:
        return await self._client.submit(
            "create_retainer_escrow",
            client,
            vendor,
            token,
            total_deposited,
            period_seconds,
            max_draw_per_period,
            rollover_unused,
            idempotency_key=idempotency_key,
        )


class RefundClient(_BaseDomainClient):
    """Typed client for the GridPay Refund Soroban contract."""

    domain: ClassVar[GridPayContractType] = "refund"

    async def get_refund(self, refund_id: int) -> Refund:
        return await self._client.call("get_refund", refund_id, result_model=Refund)

    async def request_refund(
        self,
        merchant: str,
        payment_id: int,
        customer: str,
        amount: int,
        original_payment_amount: int,
        token: str,
        reason: str,
        reason_code: str,
        payment_created_at: int,
        *,
        idempotency_key: str,
    ) -> Any:
        return await self._client.submit(
            "request_refund",
            merchant,
            payment_id,
            customer,
            amount,
            original_payment_amount,
            token,
            reason,
            reason_code,
            payment_created_at,
            idempotency_key=idempotency_key,
        )

    async def approve_refund(
        self,
        merchant: str,
        refund_id: int,
        *,
        idempotency_key: str,
    ) -> Any:
        return await self._client.submit(
            "approve_refund",
            merchant,
            refund_id,
            idempotency_key=idempotency_key,
        )

    async def reject_refund(
        self,
        merchant: str,
        refund_id: int,
        reason: str = "",
        *,
        idempotency_key: str,
    ) -> Any:
        return await self._client.submit(
            "reject_refund",
            merchant,
            refund_id,
            reason,
            idempotency_key=idempotency_key,
        )

    async def get_rma_requirement(self, refund_id: int) -> RmaRequirement:
        return await self._client.call(
            "get_rma_requirement", refund_id, result_model=RmaRequirement
        )

    async def get_buyer_protection_config(self) -> BuyerProtectionConfig:
        return await self._client.call(
            "get_buyer_protection_config", result_model=BuyerProtectionConfig
        )

    async def get_refund_voucher(self, voucher_id: int) -> RefundVoucher:
        return await self._client.call(
            "get_refund_voucher", voucher_id, result_model=RefundVoucher
        )


class AdminClient(_BaseDomainClient):
    """Typed client for the GridPay Admin Orchestrator Soroban contract."""

    domain: ClassVar[GridPayContractType] = "admin"

    async def get_pause_state(self) -> dict[str, Any]:
        return await self._client.call("get_pause_state")

    async def get_circuit_breaker_state(self) -> dict[str, Any]:
        return await self._client.call("get_circuit_breaker_state")

    async def get_system_status(self) -> SystemStatus:
        pause_state = await self.get_pause_state()
        breaker_state = await self.get_circuit_breaker_state()
        return SystemStatus.from_contract_states(pause_state, breaker_state)

    async def get_upgrade_proposal(self, proposal_id: int) -> UpgradeProposal:
        return await self._client.call(
            "get_upgrade_proposal", proposal_id, result_model=UpgradeProposal
        )

    async def get_governance_proposal(self, proposal_id: int) -> GovernanceProposal:
        return await self._client.call(
            "get_governance_proposal", proposal_id, result_model=GovernanceProposal
        )

    async def harvest_all_protocol_fees(
        self,
        caller: str,
        tokens: list[str],
        *,
        idempotency_key: str,
    ) -> list[FeeHarvestReport]:
        raw_reports = await self._client.submit(
            "harvest_all_protocol_fees",
            caller,
            tokens,
            idempotency_key=idempotency_key,
        )
        return [FeeHarvestReport.model_validate(item) for item in raw_reports]

    async def pause(
        self,
        pauser: str,
        reason: str = "",
        *,
        idempotency_key: str,
    ) -> Any:
        return await self._client.submit(
            "pause",
            pauser,
            reason,
            idempotency_key=idempotency_key,
        )

    async def unpause(
        self,
        pauser: str,
        *,
        idempotency_key: str,
    ) -> Any:
        return await self._client.submit(
            "unpause",
            pauser,
            idempotency_key=idempotency_key,
        )

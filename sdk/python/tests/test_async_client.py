from __future__ import annotations

from types import SimpleNamespace
from typing import Any

import pytest
from stellar_sdk import (
    Account,
    FeeBumpTransactionEnvelope,
    Keypair,
    Network,
    TransactionBuilder,
    scval,
    xdr,
)

from cypher_gridpay_sdk.async_client import (
    RestoreFootprintFailedError,
    RestoreFootprintFeeLimitError,
    RestoreFootprintRequiredError,
    SorobanContractAsyncClient,
    build_fee_bump_transaction,
)


def _sample_soroban_data_xdr() -> str:
    data = xdr.SorobanTransactionData(
        ext=xdr.SorobanTransactionDataExt(v=0),
        resources=xdr.SorobanResources(
            footprint=xdr.LedgerFootprint(read_only=[], read_write=[]),
            instructions=0,
            disk_read_bytes=0,
            write_bytes=0,
        ),
        resource_fee=xdr.Int64(50_000),
    )
    return data.to_xdr()


class _FakeAssembled:
    def __init__(self, result_val: xdr.SCVal, restore_preamble: Any = None) -> None:
        self._result = result_val
        self.simulation = SimpleNamespace(restore_preamble=restore_preamble)
        self.signed = False
        self.submitted = False

    def sign(self, force: bool = False) -> None:
        self.signed = True

    async def submit(self) -> xdr.SCVal:
        self.submitted = True
        return self._result

    def result(self) -> xdr.SCVal:
        return self._result


class _FakeContract:
    def __init__(self, responses: list[_FakeAssembled]) -> None:
        self._responses = list(responses)
        self.invoke_calls: list[tuple[str, list[xdr.SCVal]]] = []

    async def invoke(
        self,
        function_name: str,
        arguments: list[xdr.SCVal],
        source: str,
        signer: Keypair | None = None,
    ) -> _FakeAssembled:
        self.invoke_calls.append((function_name, arguments))
        return self._responses.pop(0)


class _FakeServer:
    def __init__(self, *, poll_statuses: list[str] | None = None) -> None:
        self.sent_transactions: list[Any] = []
        self._poll_statuses = list(poll_statuses or ["SUCCESS"])

    async def load_account(self, account_id: str) -> Account:
        return Account(account=account_id, sequence=100)

    async def send_transaction(self, tx: Any) -> SimpleNamespace:
        self.sent_transactions.append(tx)
        return SimpleNamespace(status="PENDING", hash="a" * 64)

    async def get_transaction(self, tx_hash: str) -> SimpleNamespace:
        status = self._poll_statuses.pop(0) if self._poll_statuses else "SUCCESS"
        return SimpleNamespace(status=status)

    async def close(self) -> None:
        return None


def _make_client(
    responses: list[_FakeAssembled],
    *,
    auto_restore: bool = True,
    max_restore_fee_stroops: int = 1_000_000,
    poll_statuses: list[str] | None = None,
) -> tuple[SorobanContractAsyncClient, _FakeContract, _FakeServer]:
    signer = Keypair.random()
    client = SorobanContractAsyncClient(
        contract_id="C" + "A" * 55,
        rpc_url="http://127.0.0.1:8001",
        network_passphrase=Network.TESTNET_NETWORK_PASSPHRASE,
        signer=signer,
        auto_restore=auto_restore,
        max_restore_fee_stroops=max_restore_fee_stroops,
        restore_poll_interval_secs=0.0,
    )
    fake_contract = _FakeContract(responses)
    fake_server = _FakeServer(poll_statuses=poll_statuses)
    client.contract = fake_contract  # type: ignore[assignment]
    client.server = fake_server  # type: ignore[assignment]
    return client, fake_contract, fake_server


@pytest.mark.asyncio
async def test_submit_auto_restores_archived_footprint_then_succeeds() -> None:
    preamble = SimpleNamespace(
        min_resource_fee=250_000,
        transaction_data=_sample_soroban_data_xdr(),
    )
    first = _FakeAssembled(scval.to_uint64(42), restore_preamble=preamble)
    second = _FakeAssembled(scval.to_uint64(42), restore_preamble=None)
    client, fake_contract, fake_server = _make_client(
        [first, second],
        auto_restore=True,
        poll_statuses=["NOT_FOUND", "SUCCESS"],
    )

    result = await client.submit("complete_payment", 42, idempotency_key="restore-ok-1")

    assert result == 42
    assert len(fake_server.sent_transactions) == 1
    assert len(fake_contract.invoke_calls) == 2
    assert second.signed is True
    assert second.submitted is True


@pytest.mark.asyncio
async def test_submit_auto_restore_disabled_raises_structured_error() -> None:
    tx_data = _sample_soroban_data_xdr()
    preamble = SimpleNamespace(min_resource_fee=180_000, transaction_data=tx_data)
    first = _FakeAssembled(scval.to_uint64(7), restore_preamble=preamble)
    client, fake_contract, fake_server = _make_client([first], auto_restore=False)

    with pytest.raises(RestoreFootprintRequiredError) as exc_info:
        await client.submit("complete_payment", 7, idempotency_key="restore-off-1")

    assert exc_info.value.min_resource_fee == 180_000
    assert exc_info.value.transaction_data == tx_data
    assert len(fake_server.sent_transactions) == 0
    assert len(fake_contract.invoke_calls) == 1


@pytest.mark.asyncio
async def test_submit_restore_exceeding_max_fee_limit_raises_error() -> None:
    preamble = SimpleNamespace(
        min_resource_fee=5_000_000,
        transaction_data=_sample_soroban_data_xdr(),
    )
    first = _FakeAssembled(scval.to_uint64(9), restore_preamble=preamble)
    client, _, fake_server = _make_client(
        [first],
        auto_restore=True,
        max_restore_fee_stroops=1_000_000,
    )

    with pytest.raises(RestoreFootprintFeeLimitError) as exc_info:
        await client.submit("complete_payment", 9, idempotency_key="restore-fee-cap-1")

    assert exc_info.value.required_fee == 5_000_000
    assert exc_info.value.max_fee == 1_000_000
    assert len(fake_server.sent_transactions) == 0


@pytest.mark.asyncio
async def test_submit_enforces_maximum_one_restore_attempt() -> None:
    preamble = SimpleNamespace(
        min_resource_fee=100_000,
        transaction_data=_sample_soroban_data_xdr(),
    )
    first = _FakeAssembled(scval.to_uint64(11), restore_preamble=preamble)
    still_archived = _FakeAssembled(scval.to_uint64(11), restore_preamble=preamble)
    client, fake_contract, fake_server = _make_client(
        [first, still_archived],
        auto_restore=True,
    )

    with pytest.raises(RestoreFootprintFailedError, match="maximum 1 restore attempt"):
        await client.submit("complete_payment", 11, idempotency_key="restore-max-1")

    assert len(fake_server.sent_transactions) == 1
    assert len(fake_contract.invoke_calls) == 2


def test_build_fee_bump_transaction_wraps_and_signs_inner_envelope() -> None:
    user = Keypair.random()
    sponsor = Keypair.random()
    inner = (
        TransactionBuilder(
            source_account=Account(account=user.public_key, sequence=1),
            network_passphrase=Network.TESTNET_NETWORK_PASSPHRASE,
            base_fee=100,
        )
        .append_manage_data_op(data_name="k", data_value=b"v")
        .set_timeout(30)
        .build()
    )
    inner.sign(user)

    bumped_xdr = build_fee_bump_transaction(
        inner.to_xdr(),
        sponsor,
        max_fee=500,
        network_passphrase=Network.TESTNET_NETWORK_PASSPHRASE,
    )
    envelope = FeeBumpTransactionEnvelope.from_xdr(
        bumped_xdr, network_passphrase=Network.TESTNET_NETWORK_PASSPHRASE
    )

    assert envelope.transaction.fee_source.account_id == sponsor.public_key
    assert envelope.transaction.base_fee == 500
    assert len(envelope.signatures) == 1


def test_build_fee_bump_transaction_rejects_invalid_max_fee() -> None:
    user = Keypair.random()
    sponsor = Keypair.random()
    inner = (
        TransactionBuilder(
            source_account=Account(account=user.public_key, sequence=1),
            network_passphrase=Network.TESTNET_NETWORK_PASSPHRASE,
            base_fee=250,
        )
        .append_manage_data_op(data_name="k", data_value=b"v")
        .set_timeout(30)
        .build()
    )
    inner.sign(user)

    with pytest.raises(ValueError, match="positive"):
        build_fee_bump_transaction(inner.to_xdr(), sponsor, max_fee=0)

    with pytest.raises(ValueError, match="inner transaction fee"):
        build_fee_bump_transaction(inner.to_xdr(), sponsor, max_fee=200)

from __future__ import annotations

import asyncio
import re
from pathlib import Path

import pytest

from cypher_gridpay_sdk import (
    ADMIN_ERRORS,
    ESCROW_ERRORS,
    PAYMENT_ERRORS,
    REFUND_ERRORS,
    ErrorCategory,
    GridPayContractError,
    SorobanContractAsyncClient,
    UnknownContractError,
    decode_gridpay_error,
    extract_error_code,
    format_diagnostic_error,
    is_contract_error,
    is_retryable_error,
)


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("HostError: Error(Contract, #100)", 100),
        ("Transaction simulation failed: Error(Contract, 42)", 42),
        ('{"code": 103, "message": "failed"}', 103),
        ("contract error: 17", 17),
        ("error code #29", 29),
        ("200", 200),
        (100, 100),
        ({"code": 11}, 11),
        ({"result": {"error": "Error(Contract, #9)"}}, 9),
        (RuntimeError("Error(Contract, #105)"), 105),
    ],
)
def test_extract_error_code_variants(raw: object, expected: int) -> None:
    assert extract_error_code(raw) == expected
    assert is_contract_error(raw) is True


def test_decode_gridpay_error_domains() -> None:
    err = decode_gridpay_error("payment", "HostError: Error(Contract, #100)")
    assert isinstance(err, GridPayContractError)
    assert not isinstance(err, UnknownContractError)
    assert err.contract == "payment"
    assert err.code == 100
    assert err.name == "Unauthorized"
    assert err.category == ErrorCategory.PROTOCOL_AUTH.value
    assert err.retryable is False

    admin_err = decode_gridpay_error("admin", 5)
    assert admin_err.contract == "admin"
    assert admin_err.name == "RotationTimelockActive"
    assert admin_err.category == ErrorCategory.ADMIN_EMERGENCY.value

    refund_err = decode_gridpay_error("refund", "Error(Contract, #26)")
    assert refund_err.contract == "refund"
    assert refund_err.name == "RefundRateLimitExceeded"
    assert refund_err.retryable is True
    assert is_retryable_error("Error(Contract, #26)", "refund") is True

    escrow_err = decode_gridpay_error("escrow", 103)
    assert escrow_err.contract == "escrow"
    assert escrow_err.name == "ContractPaused"
    assert "ContractPaused" in format_diagnostic_error("Error(Contract, #103)", "escrow")


def test_unknown_contract_error_never_raises_key_error() -> None:
    unknown = decode_gridpay_error("payment", "Error(Contract, #999999)")
    assert isinstance(unknown, UnknownContractError)
    assert isinstance(unknown, GridPayContractError)
    assert unknown.code == 999999
    assert unknown.contract == "payment"
    assert unknown.category == ErrorCategory.UNMAPPED.value
    assert "999999" in str(unknown)


def test_parity_with_typescript_error_catalog() -> None:
    ts_path = Path(__file__).resolve().parents[2] / "typescript" / "src" / "errors.ts"
    ts_text = ts_path.read_text(encoding="utf-8")

    section_re = re.compile(
        r"export const (PAYMENT_ERRORS|ESCROW_ERRORS|REFUND_ERRORS|ADMIN_ERRORS)[^=]*=\s*withActions\(\[(.*?)\]\);",
        re.S,
    )
    entry_re = re.compile(
        r"\{\s*code:\s*(\d+),\s*name:\s*\"([^\"]+)\",\s*contract:\s*\"([^\"]+)\",\s*"
        r"enumName:\s*\"([^\"]+)\",\s*category:\s*\"([^\"]+)\"",
        re.S,
    )

    py_maps = {
        "PAYMENT_ERRORS": PAYMENT_ERRORS,
        "ESCROW_ERRORS": ESCROW_ERRORS,
        "REFUND_ERRORS": REFUND_ERRORS,
        "ADMIN_ERRORS": ADMIN_ERRORS,
    }

    for match in section_re.finditer(ts_text):
        sec_name, body = match.group(1), match.group(2)
        ts_entries = entry_re.findall(body)
        py_map = py_maps[sec_name]
        assert len(py_map) == len(ts_entries)
        for code_str, name, contract, enum_name, category in ts_entries:
            code = int(code_str)
            assert code in py_map
            desc = py_map[code]
            assert desc.name == name
            assert desc.contract == contract
            assert desc.enum_name == enum_name
            assert desc.category == category


def test_async_client_decodes_simulation_error(monkeypatch: pytest.MonkeyPatch) -> None:
    from unittest.mock import AsyncMock, MagicMock

    class _FakeContractClient:
        def __init__(self, *args: object, **kwargs: object) -> None:
            self.server = MagicMock()
            self.server.close = AsyncMock()

        async def invoke(self, *args: object, **kwargs: object) -> object:
            raise RuntimeError("Simulation failed: HostError: Error(Contract, #100)")

    monkeypatch.setattr(
        "cypher_gridpay_sdk.async_client.ContractClientAsync",
        _FakeContractClient,
    )

    async def _run() -> None:
        client = SorobanContractAsyncClient(
            contract_id="C" + "A" * 55,
            rpc_url="https://soroban-testnet.stellar.org",
            network_passphrase="Test SDF Network ; September 2015",
            domain="payment",
        )

        with pytest.raises(GridPayContractError) as exc_info:
            await client.call("get_payment", 1)

        assert exc_info.value.contract == "payment"
        assert exc_info.value.code == 100
        assert exc_info.value.name == "Unauthorized"
        await client.close()

    asyncio.run(_run())

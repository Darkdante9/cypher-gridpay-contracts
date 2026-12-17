"""Unit tests for typed contract error decoding and host-error fallback."""

from __future__ import annotations

import pytest

from cypher_gridpay_sdk import errors as errors_module
from cypher_gridpay_sdk.errors import (
    ContractError,
    CypherGridPayError,
    HostError,
    decode_contract_error,
)


def test_contract_error_is_cypher_gridpay_error():
    err = ContractError(code=1, message="boom")
    assert isinstance(err, CypherGridPayError)
    assert err.code == 1
    assert err.message == "boom"


def test_host_error_is_cypher_gridpay_error():
    err = HostError(message="rpc down")
    assert isinstance(err, CypherGridPayError)
    assert err.message == "rpc down"


def test_decode_contract_error_typed():
    # Simulate a Soroban RPC error payload carrying a typed contract error.
    payload = {
        "code": 42,
        "message": "insufficient balance",
        "data": {"contractError": {"code": 42, "message": "insufficient balance"}},
    }
    decoded = decode_contract_error(payload)
    assert isinstance(decoded, ContractError)
    assert decoded.code == 42
    assert "insufficient balance" in decoded.message


def test_decode_contract_error_host_fallback():
    # Payload without a typed contract error should fall back to HostError.
    payload = {"code": -32000, "message": "host failure"}
    decoded = decode_contract_error(payload)
    assert isinstance(decoded, HostError)
    assert "host failure" in decoded.message


def test_decode_contract_error_unknown_shape_falls_back():
    decoded = decode_contract_error({"unexpected": True})
    assert isinstance(decoded, HostError)


def test_decode_contract_error_accepts_exception():
    exc = RuntimeError("transport exploded")
    decoded = decode_contract_error(exc)
    assert isinstance(decoded, HostError)
    assert "transport exploded" in decoded.message


@pytest.mark.parametrize(
    "payload",
    [
        None,
        {},
        {"message": "only message"},
        {"code": 7},
    ],
)
def test_decode_contract_error_handles_sparse_payloads(payload):
    decoded = decode_contract_error(payload)
    assert isinstance(decoded, CypherGridPayError)


def test_errors_module_exposes_expected_symbols():
    for name in (
        "CypherGridPayError",
        "ContractError",
        "HostError",
        "decode_contract_error",
    ):
        assert hasattr(errors_module, name)

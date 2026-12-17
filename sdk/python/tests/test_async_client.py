"""Offline unit tests for the async Soroban RPC client."""

from __future__ import annotations

import asyncio
import json
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import pytest

from cypher_gridpay_sdk import async_client as async_client_module
from cypher_gridpay_sdk.async_client import (
    _FUNCTION_ARGUMENT_NAMES,
    AsyncCypherGridPayClient,
)


class _FakeResponse:
    def __init__(self, status_code: int, payload: Any = None, text: str | None = None):
        self.status_code = status_code
        self._payload = payload
        self.text = text if text is not None else json.dumps(payload or {})

    def json(self) -> Any:
        if self._payload is None:
            raise ValueError("no json")
        return self._payload

    def raise_for_status(self) -> None:
        if self.status_code >= 400:
            raise httpx.HTTPStatusError(
                f"HTTP {self.status_code}",
                request=httpx.Request("POST", "https://rpc.example"),
                response=httpx.Response(self.status_code),
            )


def _make_client(**kwargs: Any) -> AsyncCypherGridPayClient:
    defaults = {
        "rpc_url": "https://rpc.example",
        "network_passphrase": "Test SDF Network ; September 2015",
        "contract_id": "C" + "A" * 55,
    }
    defaults.update(kwargs)
    return AsyncCypherGridPayClient(**defaults)


def test_function_argument_names_mapping() -> None:
    assert isinstance(_FUNCTION_ARGUMENT_NAMES, dict)
    assert _FUNCTION_ARGUMENT_NAMES, "expected at least one mapped contract function"
    for fn_name, arg_names in _FUNCTION_ARGUMENT_NAMES.items():
        assert isinstance(fn_name, str) and fn_name
        assert isinstance(arg_names, (list, tuple))
        assert all(isinstance(a, str) and a for a in arg_names)


@pytest.mark.asyncio
async def test_simulate_transaction_success() -> None:
    client = _make_client()
    rpc_result = {
        "jsonrpc": "2.0",
        "id": 1,
        "result": {
            "results": [
                {
                    "xdr": "AAAA",
                    "auth": [],
                    "footprint": "AAAA",
                }
            ],
            "latestLedger": 123,
        },
    }
    fake_post = AsyncMock(return_value=_FakeResponse(200, rpc_result))
    with patch.object(client, "_post", fake_post):
        result = await client._simulate_transaction("AAAA")
    assert result["latestLedger"] == 123
    fake_post.assert_awaited_once()


@pytest.mark.asyncio
async def test_retry_on_transient_429_and_503() -> None:
    client = _make_client(max_retries=3, retry_backoff=0.0)
    responses = [
        _FakeResponse(429, {"error": "rate limited"}),
        _FakeResponse(503, {"error": "unavailable"}),
        _FakeResponse(200, {"jsonrpc": "2.0", "id": 1, "result": {"ok": True}}),
    ]
    call_count = 0

    async def fake_post(*args: Any, **kwargs: Any) -> _FakeResponse:
        nonlocal call_count
        resp = responses[call_count]
        call_count += 1
        return resp

    with patch.object(client, "_post", side_effect=fake_post):
        result = await client._request_with_retry("simulateTransaction", {"transaction": "AAAA"})
    assert call_count == 3
    assert result["result"]["ok"] is True


@pytest.mark.asyncio
async def test_retry_exhausted_raises() -> None:
    client = _make_client(max_retries=2, retry_backoff=0.0)
    fake_post = AsyncMock(return_value=_FakeResponse(503, {"error": "down"}))
    with patch.object(client, "_post", fake_post):
        with pytest.raises(Exception):
            await client._request_with_retry("simulateTransaction", {"transaction": "AAAA"})
    assert fake_post.await_count == 3


@pytest.mark.asyncio
async def test_timeout_handling() -> None:
    client = _make_client(timeout=0.01, max_retries=0, retry_backoff=0.0)

    async def slow_post(*args: Any, **kwargs: Any) -> _FakeResponse:
        await asyncio.sleep(1)
        return _FakeResponse(200, {})

    with patch.object(client, "_post", side_effect=slow_post):
        with pytest.raises((asyncio.TimeoutError, httpx.TimeoutException, Exception)):
            await client._request_with_retry("simulateTransaction", {"transaction": "AAAA"})


@pytest.mark.asyncio
async def test_footprint_restore_detection() -> None:
    client = _make_client()
    sim_result = {
        "results": [
            {
                "xdr": "AAAA",
                "auth": [],
                "footprint": "AAAA",
                "restorePreamble": {"minResourceFee": "100", "transactionData": "BBBB"},
            }
        ],
        "latestLedger": 42,
    }
    assert client._needs_footprint_restore(sim_result) is True

    no_restore = {
        "results": [{"xdr": "AAAA", "auth": [], "footprint": "AAAA"}],
        "latestLedger": 42,
    }
    assert client._needs_footprint_restore(no_restore) is False


@pytest.mark.asyncio
async def test_close_releases_transport() -> None:
    client = _make_client()
    mock_transport = MagicMock()
    mock_transport.aclose = AsyncMock()
    client._client = mock_transport
    await client.close()
    mock_transport.aclose.assert_awaited_once()

"""FastAPI webhook verifier for Cypher GridPay payment events.

Demonstrates:
  * Loading the Stellar secret seed from the environment (never hardcode it).
  * Reusing a single async Soroban client across requests via FastAPI DI.
  * Verifying an incoming payment against on-chain state before trusting it.
  * Keeping all on-chain math in integer stroops (no float/Decimal drift).

Run with:
    uvicorn examples.python.fastapi_webhook_verifier:app --reload

Environment:
    GRIDPAY_SECRET_SEED     Stellar secret seed (S...) for the verifier account.
    GRIDPAY_RPC_URL         Soroban RPC endpoint (defaults to testnet).
    GRIDPAY_CONTRACT_ID     Deployed GridPay payment contract id.
    GRIDPAY_NETWORK         Soroban network passphrase (defaults to testnet).
    GRIDPAY_WEBHOOK_SECRET  HMAC-SHA256 webhook signing secret.
"""

from __future__ import annotations

import os
from contextlib import asynccontextmanager
from typing import AsyncIterator

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from pydantic import BaseModel, Field
from stellar_sdk import Keypair, Network

from cypher_gridpay_sdk import (
    PaymentClient,
    WebhookVerificationError,
    verify_webhook_signature,
)

RPC_URL = os.environ.get("GRIDPAY_RPC_URL", "https://soroban-testnet.stellar.org")
CONTRACT_ID = os.environ.get("GRIDPAY_CONTRACT_ID", "")
NETWORK_PASSPHRASE = os.environ.get("GRIDPAY_NETWORK", Network.TESTNET_NETWORK_PASSPHRASE)
WEBHOOK_SECRET = os.environ.get("GRIDPAY_WEBHOOK_SECRET", "")


class PaymentWebhook(BaseModel):
    """Payload delivered by the GridPay indexer when a payment settles."""

    payment_id: str = Field(..., description="On-chain payment id (hex).")
    amount_stroops: int = Field(..., ge=0, description="Amount in i128 stroops.")
    payer: str
    recipient: str


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    """Open one pooled client for the whole app lifetime."""
    seed = os.environ.get("GRIDPAY_SECRET_SEED")
    if not seed:
        raise RuntimeError("GRIDPAY_SECRET_SEED must be set (use a KMS-backed loader in prod)")

    async with PaymentClient(
        contract_id=CONTRACT_ID,
        rpc_url=RPC_URL,
        network_passphrase=NETWORK_PASSPHRASE,
        signer=Keypair.from_secret(seed),
    ) as client:
        app.state.gridpay = client
        yield


app = FastAPI(title="GridPay Webhook Verifier", lifespan=lifespan)


async def get_client(request: Request) -> PaymentClient:
    """FastAPI dependency that hands out the shared async client."""
    client: PaymentClient | None = getattr(request.app.state, "gridpay", None)
    if client is None:
        raise HTTPException(status_code=503, detail="GridPay client not ready")
    return client


@app.post("/webhooks/payment")
async def verify_payment(
    request: Request,
    payload: PaymentWebhook,
    x_gridpay_signature: str = Header(..., alias="X-GridPay-Signature"),
    client: PaymentClient = Depends(get_client),
) -> dict[str, object]:
    """Verify the HMAC signature and confirm the webhook against on-chain state."""
    raw_body = await request.body()
    try:
        verify_webhook_signature(raw_body, x_gridpay_signature, WEBHOOK_SECRET)
    except WebhookVerificationError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc

    try:
        payment = await client.get_payment(int(payload.payment_id))
    except Exception as exc:  # noqa: BLE001 - surface RPC failures as 502
        raise HTTPException(status_code=502, detail=f"RPC error: {exc}") from exc

    if payment is None:
        raise HTTPException(status_code=404, detail="payment not found on-chain")

    # Compare integer stroops directly; never round-trip through float.
    if int(payment.amount) != payload.amount_stroops:
        raise HTTPException(status_code=409, detail="amount mismatch")
    if payment.customer != payload.payer or payment.merchant != payload.recipient:
        raise HTTPException(status_code=409, detail="party mismatch")

    return {"verified": True, "payment_id": payload.payment_id}

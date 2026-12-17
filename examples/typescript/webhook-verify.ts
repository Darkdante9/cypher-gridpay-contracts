/**
 * Example: verify GridPay webhook HMAC-SHA256 signatures and map contract events.
 *
 * Run with:
 *   npx tsx examples/typescript/webhook-verify.ts
 *
 * Required environment variables:
 *   GRIDPAY_WEBHOOK_SECRET     - shared HMAC-SHA256 webhook signing secret
 *
 * Optional environment variables:
 *   GRIDPAY_WEBHOOK_PAYLOAD    - raw JSON payload string (defaults to sample payload)
 *   GRIDPAY_WEBHOOK_SIGNATURE  - hex-encoded HMAC-SHA256 signature header
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { mapEventToNotification } from "@cypher-gridpay/contracts-sdk";

function verifyWebhookSignature(
  rawBody: string,
  signatureHeader: string,
  secret: string,
): boolean {
  const expectedHex = createHmac("sha256", secret)
    .update(rawBody, "utf8")
    .digest("hex");

  const providedHex = signatureHeader.replace(/^sha256=/i, "").trim();
  const expectedBuf = Buffer.from(expectedHex, "hex");
  const providedBuf = Buffer.from(providedHex, "hex");

  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  return timingSafeEqual(expectedBuf, providedBuf);
}

function main(): void {
  const secret = process.env.GRIDPAY_WEBHOOK_SECRET;
  if (!secret) {
    throw new Error("GRIDPAY_WEBHOOK_SECRET must be set.");
  }

  const rawBody =
    process.env.GRIDPAY_WEBHOOK_PAYLOAD ??
    JSON.stringify({
      id: "evt-demo-1",
      pagingToken: "100-1",
      contractId: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM",
      topic: "payment_completed",
      ledger: 123456,
      timestamp: new Date().toISOString(),
      payload: {
        paymentId: "42",
        amount: "1000000000",
        token: "XLM",
      },
    });

  const signatureHeader =
    process.env.GRIDPAY_WEBHOOK_SIGNATURE ??
    `sha256=${createHmac("sha256", secret).update(rawBody, "utf8").digest("hex")}`;

  const valid = verifyWebhookSignature(rawBody, signatureHeader, secret);
  if (!valid) {
    throw new Error("Invalid GridPay webhook signature");
  }

  const event = JSON.parse(rawBody) as Parameters<typeof mapEventToNotification>[0];
  const notification = mapEventToNotification(event);
  console.log("Webhook verified:", {
    title: notification.title,
    message: notification.message,
    severity: notification.severity,
  });
}

main();

// Requires `npm run build` first (imports compiled barrel output).
import test from "node:test";
import assert from "node:assert/strict";
import * as sdk from "../dist/index.js";

test("barrel exports all public SDK modules without undefined symbols", () => {
  // errors.ts
  assert.equal(typeof sdk.decodeGridPayError, "function");
  assert.equal(typeof sdk.isRetryableError, "function");
  assert.ok(sdk.PAYMENT_ERRORS);
  assert.ok(sdk.ESCROW_ERRORS);
  assert.ok(sdk.REFUND_ERRORS);
  assert.ok(sdk.ADMIN_ERRORS);

  // events.ts
  assert.equal(typeof sdk.ContractEventStreamManager, "function");
  assert.equal(typeof sdk.EventDeduplicator, "function");
  assert.equal(typeof sdk.BatchBurstThrottler, "function");
  assert.equal(typeof sdk.mapEventToNotification, "function");

  // transactions.ts
  assert.equal(typeof sdk.SorobanTransactionError, "function");
  assert.equal(typeof sdk.estimateSorobanResourceFee, "function");
  assert.equal(typeof sdk.summarizeSimulation, "function");
  assert.equal(typeof sdk.simulateTransaction, "function");
  assert.equal(typeof sdk.buildFeeBumpTransaction, "function");
  assert.equal(typeof sdk.pollTransaction, "function");
  assert.equal(typeof sdk.restoreFootprint, "function");
  assert.equal(typeof sdk.executeSorobanTransaction, "function");

  // conversion.ts
  assert.equal(typeof sdk.RATE_SCALE, "bigint");
  assert.equal(typeof sdk.BPS_DENOMINATOR, "bigint");
  assert.equal(typeof sdk.ConversionArithmeticError, "function");
  assert.equal(typeof sdk.mulDivFloor, "function");
  assert.equal(typeof sdk.mulDivCeil, "function");
  assert.equal(typeof sdk.slippageWarning, "function");
  assert.equal(typeof sdk.percentToBps, "function");
  assert.equal(typeof sdk.oracleFreshness, "function");
  assert.equal(typeof sdk.previewConversion, "function");

  // sandbox.ts
  assert.equal(typeof sdk.bigIntReplacer, "function");
  assert.equal(typeof sdk.safeStringify, "function");
  assert.equal(typeof sdk.generateTsSnippet, "function");
  assert.equal(typeof sdk.generatePySnippet, "function");
  assert.equal(typeof sdk.generateCliSnippet, "function");

  // clients/
  assert.equal(typeof sdk.PaymentClient, "function");
  assert.equal(typeof sdk.EscrowClient, "function");
  assert.equal(typeof sdk.RefundClient, "function");
  assert.equal(typeof sdk.AdminClient, "function");
  assert.equal(typeof sdk.ClientValidationError, "function");
  assert.equal(typeof sdk.GridPayClientError, "function");
});

test("conversion helpers are functional from package barrel", () => {
  const quote = {
    rate: 2n * sdk.RATE_SCALE,
    fetchedAt: 1000n,
    maxStalenessSeconds: 300n,
    now: 1100n,
  };
  const preview = sdk.previewConversion(1_000_0000000n, quote, 50);
  assert.equal(preview.expectedOut, 2_000_0000000n);
  assert.equal(preview.minReceived, 1_990_0000000n);
  assert.equal(preview.blockSubmission, false);
});

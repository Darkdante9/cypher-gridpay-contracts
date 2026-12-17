// Requires `npm run build` first (imports compiled output).
import test from "node:test";
import assert from "node:assert/strict";
import {
  Account,
  Address,
  Keypair,
  Networks,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import {
  AdminClient,
  ClientValidationError,
  EscrowClient,
  GridPayClientError,
  PaymentClient,
  RefundClient,
} from "../dist/index.js";

const CONTRACT_ID = StrKey.encodeContract(Buffer.alloc(32, 7));
const TOKEN_ID = StrKey.encodeContract(Buffer.alloc(32, 9));
const CUSTOMER_KP = Keypair.random();
const MERCHANT_KP = Keypair.random();
const ADMIN_KP = Keypair.random();
const DIGEST_HEX = "aa".repeat(32);

function extractInvokeArgs(tx) {
  const op = tx.operations[0];
  assert.equal(op.type, "invokeHostFunction");
  const invoke = op.func.value;
  return {
    method: invoke.functionName.toString(),
    args: invoke.args,
  };
}

function createMockRpc({
  returnScVal = xdr.ScVal.scvVoid(),
  simError,
} = {}) {
  const calls = [];
  return {
    calls,
    rpc: {
      getAccount: async (pk) => new Account(pk, "10"),
      simulateTransaction: async (tx) => {
        const { method, args } = extractInvokeArgs(tx);
        calls.push({ phase: "simulate", method, args });
        if (simError !== undefined) {
          return { error: simError };
        }
        return {
          minResourceFee: "1500",
          result: { retval: returnScVal },
        };
      },
      assembleTransaction: (tx) => tx,
      sendTransaction: async (tx) => {
        const { method, args } = extractInvokeArgs(tx);
        calls.push({ phase: "send", method, args });
        return { status: "PENDING", hash: `hash-${method}` };
      },
      getTransaction: async (hash) => {
        calls.push({ phase: "poll", hash });
        return {
          status: "SUCCESS",
          latestLedger: 123,
          result: { returnValue: returnScVal },
        };
      },
    },
  };
}

function makeSign(kp) {
  return async (txXdr) => {
    const tx = TransactionBuilder.fromXDR(txXdr, Networks.TESTNET);
    tx.sign(kp);
    return tx.toXDR();
  };
}

test("clients validate Stellar addresses and non-negative bigint amounts before RPC calls", async () => {
  const { calls, rpc } = createMockRpc();

  assert.throws(
    () =>
      new PaymentClient({
        contractId: "not-a-contract",
        networkPassphrase: Networks.TESTNET,
        rpc,
      }),
    ClientValidationError,
  );

  const payment = new PaymentClient({
    contractId: CONTRACT_ID,
    networkPassphrase: Networks.TESTNET,
    publicKey: CUSTOMER_KP.publicKey(),
    signTransaction: makeSign(CUSTOMER_KP),
    rpc,
  });

  await assert.rejects(
    payment.createPayment({
      customer: "invalid-addr",
      merchant: MERCHANT_KP.publicKey(),
      amount: 100n,
      token: TOKEN_ID,
      currency: "XLM",
      expirationDuration: 3600,
      metadata: "order-1",
    }),
    ClientValidationError,
  );

  await assert.rejects(
    payment.createPayment({
      customer: CUSTOMER_KP.publicKey(),
      merchant: MERCHANT_KP.publicKey(),
      amount: -1n,
      token: TOKEN_ID,
      currency: "XLM",
      expirationDuration: 3600,
      metadata: "order-1",
    }),
    ClientValidationError,
  );

  assert.equal(calls.length, 0, "no RPC calls should be made when validation fails");
});

test("PaymentClient encodes arguments and decodes return values across all core methods", async () => {
  const { calls, rpc } = createMockRpc({
    returnScVal: nativeToScVal(42n, { type: "u64" }),
  });

  const client = new PaymentClient({
    contractId: CONTRACT_ID,
    networkPassphrase: Networks.TESTNET,
    publicKey: CUSTOMER_KP.publicKey(),
    signTransaction: makeSign(CUSTOMER_KP),
    rpc,
    poll: { sleep: async () => {} },
  });

  const created = await client.createPayment({
    customer: CUSTOMER_KP.publicKey(),
    merchant: MERCHANT_KP.publicKey(),
    amount: 100_0000000n,
    token: TOKEN_ID,
    currency: "USDC",
    expirationDuration: 3600,
    metadata: "inv-42",
  });
  assert.equal(created.status, "SUCCESS");
  assert.equal(created.value, 42n);

  const createCall = calls.find((c) => c.phase === "simulate" && c.method === "create_payment");
  assert.ok(createCall);
  assert.equal(createCall.args.length, 7);
  assert.equal(Address.fromScVal(createCall.args[0]).toString(), CUSTOMER_KP.publicKey());
  assert.equal(Address.fromScVal(createCall.args[1]).toString(), MERCHANT_KP.publicKey());
  assert.equal(scValToNative(createCall.args[2]), 100_0000000n);
  assert.equal(Address.fromScVal(createCall.args[3]).toString(), TOKEN_ID);
  assert.deepEqual(scValToNative(createCall.args[4]), ["USDC"]);
  assert.equal(scValToNative(createCall.args[5]), 3600n);
  assert.equal(scValToNative(createCall.args[6]), "inv-42");

  await client.completePayment({ admin: ADMIN_KP.publicKey(), paymentId: 42n });
  await client.authorizePayment({
    customer: CUSTOMER_KP.publicKey(),
    merchant: MERCHANT_KP.publicKey(),
    token: TOKEN_ID,
    maxAmount: 500n,
    expiresAt: 9999n,
    metadata: "auth",
  });
  await client.capturePayment({
    merchant: MERCHANT_KP.publicKey(),
    authId: 7n,
    captureAmount: 250n,
  });
  await client.voidAuthorization({ caller: CUSTOMER_KP.publicKey(), authId: 7n });
  await client.createSubscription({
    customer: CUSTOMER_KP.publicKey(),
    merchant: MERCHANT_KP.publicKey(),
    amount: 10_0000000n,
    token: TOKEN_ID,
    currency: "XLM",
    interval: 86400,
    duration: 2592000,
    maxRetries: 3,
    metadata: "pro-plan",
    trialPeriodSeconds: 0,
  });
  await client.openStreamingChannel({
    customer: CUSTOMER_KP.publicKey(),
    merchant: MERCHANT_KP.publicKey(),
    token: TOKEN_ID,
    deposit: 1000n,
    flowRatePerSec: 1n,
    startTs: 100n,
    stopTs: 1100n,
  });

  const paymentRecord = await client.getPayment(42n);
  assert.equal(paymentRecord, 42n);

  const methods = calls.filter((c) => c.phase === "simulate").map((c) => c.method);
  assert.deepEqual(methods, [
    "create_payment",
    "complete_payment",
    "authorize_payment",
    "capture_payment",
    "void_authorization",
    "create_subscription",
    "open_streaming_channel",
    "get_payment",
  ]);
});

test("EscrowClient encodes arguments and decodes return values", async () => {
  const { calls, rpc } = createMockRpc({
    returnScVal: nativeToScVal(9n, { type: "u64" }),
  });

  const client = new EscrowClient({
    contractId: CONTRACT_ID,
    networkPassphrase: Networks.TESTNET,
    publicKey: CUSTOMER_KP.publicKey(),
    signTransaction: makeSign(CUSTOMER_KP),
    rpc,
    poll: { sleep: async () => {} },
  });

  const created = await client.createEscrow({
    customer: CUSTOMER_KP.publicKey(),
    merchant: MERCHANT_KP.publicKey(),
    amount: 50_0000000n,
    token: TOKEN_ID,
    releaseTimestamp: 2000,
    minHoldPeriod: 300,
    expiryTimestamp: 5000,
    autoRefundOnExpiry: true,
  });
  assert.equal(created.value, 9n);

  await client.releaseEscrow({
    admin: ADMIN_KP.publicKey(),
    escrowId: 9n,
    earlyRelease: false,
  });
  await client.openDispute({ caller: CUSTOMER_KP.publicKey(), escrowId: 9n });
  await client.drawRetainer({
    vendor: MERCHANT_KP.publicKey(),
    retainerId: 3n,
    amount: 10_0000000n,
    workDigest: DIGEST_HEX,
  });
  await client.getEscrow(9n);

  const methods = calls.filter((c) => c.phase === "simulate").map((c) => c.method);
  assert.deepEqual(methods, [
    "create_escrow",
    "release_escrow",
    "dispute_escrow",
    "draw_retainer_funds",
    "get_escrow",
  ]);
});

test("RefundClient encodes arguments and decodes return values", async () => {
  const { calls, rpc } = createMockRpc({
    returnScVal: nativeToScVal(15n, { type: "u64" }),
  });

  const client = new RefundClient({
    contractId: CONTRACT_ID,
    networkPassphrase: Networks.TESTNET,
    publicKey: MERCHANT_KP.publicKey(),
    signTransaction: makeSign(MERCHANT_KP),
    rpc,
    poll: { sleep: async () => {} },
  });

  const req = await client.requestRefund({
    merchant: MERCHANT_KP.publicKey(),
    paymentId: 42n,
    customer: CUSTOMER_KP.publicKey(),
    amount: 25_0000000n,
    originalPaymentAmount: 100_0000000n,
    token: TOKEN_ID,
    reason: "damaged item",
    reasonCode: "ProductDefect",
    paymentCreatedAt: 1000n,
  });
  assert.equal(req.value, 15n);

  await client.approveRefund({ admin: ADMIN_KP.publicKey(), refundId: 15n });
  await client.denyRefund({
    admin: ADMIN_KP.publicKey(),
    refundId: 15n,
    rejectionReason: "outside window",
  });
  await client.commitVote({
    voter: ADMIN_KP.publicKey(),
    caseId: 1n,
    commitment: DIGEST_HEX,
  });
  await client.revealVote({
    voter: ADMIN_KP.publicKey(),
    caseId: 1n,
    voteForRefund: true,
    salt: DIGEST_HEX,
  });
  await client.castArbitrationVote({
    arbitrator: ADMIN_KP.publicKey(),
    caseId: 1n,
    voteForRefund: true,
    reasoningHash: DIGEST_HEX,
  });
  await client.redeemVoucher({
    customer: CUSTOMER_KP.publicKey(),
    voucherId: 5n,
    amount: 10_0000000n,
  });

  const methods = calls.filter((c) => c.phase === "simulate").map((c) => c.method);
  assert.deepEqual(methods, [
    "request_refund",
    "approve_refund",
    "reject_refund",
    "commit_vote",
    "reveal_vote",
    "cast_arbitration_vote",
    "redeem_voucher",
  ]);
});

test("AdminClient encodes arguments, decodes status/reports, and decodes GridPay contract errors", async () => {
  const statusVal = nativeToScVal({ paused: false, version: 1 });
  const { calls, rpc } = createMockRpc({ returnScVal: statusVal });

  const admin = new AdminClient({
    contractId: CONTRACT_ID,
    networkPassphrase: Networks.TESTNET,
    publicKey: ADMIN_KP.publicKey(),
    signTransaction: makeSign(ADMIN_KP),
    rpc,
    poll: { sleep: async () => {} },
  });

  const status = await admin.getSystemStatus();
  assert.deepEqual(status, { paused: false, version: 1n });

  await admin.emergencyPauseAll({ pauser: ADMIN_KP.publicKey(), reason: "incident" });
  await admin.emergencyUnpauseAll({ pauser: ADMIN_KP.publicKey() });
  await admin.harvestAllProtocolFees({
    caller: ADMIN_KP.publicKey(),
    tokens: [TOKEN_ID],
  });

  const methods = calls.filter((c) => c.phase === "simulate").map((c) => c.method);
  assert.deepEqual(methods, [
    "get_system_status",
    "emergency_pause_all",
    "emergency_unpause_all",
    "harvest_all_protocol_fees",
  ]);

  const { rpc: errRpc } = createMockRpc({
    simError: "HostError: Error(Contract, #100)",
  });
  const failingAdmin = new AdminClient({
    contractId: CONTRACT_ID,
    networkPassphrase: Networks.TESTNET,
    publicKey: ADMIN_KP.publicKey(),
    signTransaction: makeSign(ADMIN_KP),
    rpc: errRpc,
  });

  await assert.rejects(
    failingAdmin.emergencyPauseAll({ pauser: ADMIN_KP.publicKey(), reason: "test" }),
    (err) => {
      assert.ok(err instanceof GridPayClientError);
      assert.ok(err.contractError);
      assert.equal(err.contractError.code, 100);
      return true;
    },
  );
});

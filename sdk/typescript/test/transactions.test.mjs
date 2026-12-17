// Requires `npm run build` first (imports compiled output).
import test from "node:test";
import assert from "node:assert/strict";
import {
  Account,
  BASE_FEE,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import {
  SorobanTransactionError,
  buildFeeBumpTransaction,
  estimateSorobanResourceFee,
  executeSorobanTransaction,
  pollTransaction,
  restoreFootprint,
  simulateTransaction,
  summarizeSimulation,
} from "../dist/transactions.js";
import { decodeGridPayError } from "../dist/errors.js";

const noopSleep = async () => {};

function makeDummyInnerTx(sourceKeypair = Keypair.random()) {
  const account = new Account(sourceKeypair.publicKey(), "1");
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(Operation.bumpSequence({ bumpTo: "2" }))
    .setTimeout(30)
    .build();
  tx.sign(sourceKeypair);
  return tx;
}

test("estimateSorobanResourceFee handles bigint, number, string, and invalid inputs", () => {
  assert.equal(estimateSorobanResourceFee(undefined), 0n);
  assert.equal(estimateSorobanResourceFee(null), 0n);
  assert.equal(estimateSorobanResourceFee({}), 0n);
  assert.equal(estimateSorobanResourceFee({ minResourceFee: 1234 }), 1234n);
  assert.equal(estimateSorobanResourceFee({ minResourceFee: 1234.9 }), 1234n);
  assert.equal(estimateSorobanResourceFee({ minResourceFee: -10 }), 0n);
  assert.equal(estimateSorobanResourceFee({ minResourceFee: Number.NaN }), 0n);
  assert.equal(estimateSorobanResourceFee({ minResourceFee: Number.POSITIVE_INFINITY }), 0n);
  assert.equal(estimateSorobanResourceFee({ minResourceFee: "  45000 " }), 45000n);
  assert.equal(estimateSorobanResourceFee({ minResourceFee: "-5" }), 0n);
  assert.equal(estimateSorobanResourceFee({ minResourceFee: "   " }), 0n);
  assert.equal(estimateSorobanResourceFee({ minResourceFee: "not-a-number" }), 0n);
});

test("summarizeSimulation computes fees, restore flag, and success status", () => {
  const ok = summarizeSimulation(
    {
      minResourceFee: "2500",
      cost: { cpuInsns: "100000", memBytes: 4096 },
    },
    {
      operationSummary: "create_payment",
      contractAddresses: ["CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM"],
      inclusionFeeStroops: 100,
    },
  );
  assert.equal(ok.success, true);
  assert.equal(ok.requiresRestore, false);
  assert.equal(ok.cpuInstructions, 100000);
  assert.equal(ok.memoryBytes, 4096);
  assert.equal(ok.resourceFeeStroops, 2500);
  assert.equal(ok.inclusionFeeStroops, 100);
  assert.equal(ok.totalFeeStroops, 2600);
  assert.equal(ok.operationSummary, "create_payment");

  const restoreNeeded = summarizeSimulation({
    restorePreamble: { minResourceFee: "500", transactionData: "AAAA" },
    minResourceFee: "1000",
  });
  assert.equal(restoreNeeded.success, false);
  assert.equal(restoreNeeded.requiresRestore, true);
});

test("simulateTransaction handles success, restore-required, contract error decoding, and RPC failure", async () => {
  const okSummary = await simulateTransaction(
    {
      simulateTransaction: async () => ({
        minResourceFee: "1200",
        cost: { cpuInsns: 5000, memBytes: 1024 },
      }),
    },
    "tx-xdr",
  );
  assert.equal(okSummary.success, true);
  assert.equal(okSummary.resourceFeeStroops, 1200);

  const restoreSummary = await simulateTransaction(
    {
      simulateTransaction: async () => ({
        restorePreamble: { transactionData: "restore-xdr" },
      }),
    },
    "tx-xdr",
  );
  assert.equal(restoreSummary.success, false);
  assert.equal(restoreSummary.requiresRestore, true);

  const errorSummary = await simulateTransaction(
    {
      simulateTransaction: async () => ({
        error: "HostError: Error(Contract, #1)",
      }),
    },
    "tx-xdr",
  );
  assert.equal(errorSummary.success, false);
  const decoded = decodeGridPayError(errorSummary.error);
  assert.ok(decoded);
  assert.equal(decoded.code, 1);

  await assert.rejects(
    simulateTransaction(
      {
        simulateTransaction: async () => {
          throw new Error("RPC connection refused");
        },
      },
      "tx-xdr",
    ),
    /RPC connection refused/,
  );
});

test("buildFeeBumpTransaction validates fee and wraps/signs inner transaction", () => {
  const userKp = Keypair.random();
  const sponsorKp = Keypair.random();
  const inner = makeDummyInnerTx(userKp);

  assert.throws(
    () => buildFeeBumpTransaction(inner, sponsorKp.publicKey(), "0", Networks.TESTNET),
    SorobanTransactionError,
  );
  assert.throws(
    () => buildFeeBumpTransaction(inner, sponsorKp.publicKey(), "-100", Networks.TESTNET),
    SorobanTransactionError,
  );
  assert.throws(
    () => buildFeeBumpTransaction(inner, sponsorKp.publicKey(), "abc", Networks.TESTNET),
    SorobanTransactionError,
  );

  const feeBump = buildFeeBumpTransaction(
    inner,
    sponsorKp.publicKey(),
    "200",
    Networks.TESTNET,
  );
  feeBump.sign(sponsorKp);
  assert.equal(feeBump.feeSource, sponsorKp.publicKey());
  assert.equal(feeBump.innerTransaction.hash().toString("hex"), inner.hash().toString("hex"));
  assert.equal(feeBump.signatures.length, 1);
});

test("pollTransaction transitions NOT_FOUND -> PENDING -> SUCCESS with exponential backoff", async () => {
  const statuses = ["NOT_FOUND", "TRY_AGAIN_LATER", "PENDING", "SUCCESS"];
  const delays = [];
  let idx = 0;

  const result = await pollTransaction(
    {
      getTransaction: async () => ({
        status: statuses[idx++],
        latestLedger: 42,
        result: { ok: true },
      }),
    },
    "hash-123",
    {
      maxPollAttempts: 6,
      initialPollDelayMs: 100,
      maxPollDelayMs: 250,
      sleep: async (ms) => {
        delays.push(ms);
      },
    },
  );

  assert.equal(result.status, "SUCCESS");
  assert.equal(result.latestLedger, 42);
  assert.deepEqual(delays, [100, 200, 250]);
});

test("pollTransaction throws SorobanTransactionError on FAILED, unexpected status, or timeout", async () => {
  await assert.rejects(
    pollTransaction(
      {
        getTransaction: async () => ({
          status: "FAILED",
          result: { error: "HostError: Error(Contract, #2)" },
        }),
      },
      "hash-fail",
      { sleep: noopSleep },
    ),
    (err) => {
      assert.ok(err instanceof SorobanTransactionError);
      assert.match(err.message, /failed on-ledger/);
      return true;
    },
  );

  await assert.rejects(
    pollTransaction(
      {
        getTransaction: async () => ({ status: "WEIRD_STATUS" }),
      },
      "hash-weird",
      { sleep: noopSleep },
    ),
    (err) => err instanceof SorobanTransactionError && /Unexpected Soroban transaction status/.test(err.message),
  );

  await assert.rejects(
    pollTransaction(
      {
        getTransaction: async () => ({ status: "NOT_FOUND" }),
      },
      "hash-timeout",
      { maxPollAttempts: 3, sleep: noopSleep },
    ),
    (err) =>
      err instanceof SorobanTransactionError &&
      err.hash === "hash-timeout" &&
      err.details?.lastStatus === "NOT_FOUND",
  );
});

test("restoreFootprint builds, signs, submits, and polls restore transaction", async () => {
  const steps = [];
  let polls = 0;

  const res = await restoreFootprint({
    preamble: { transactionData: "restore-data" },
    buildRestoreTransaction: (p) => {
      steps.push(`build:${p.transactionData}`);
      return { raw: "restore-tx" };
    },
    sign: async (tx) => {
      steps.push("sign");
      return { ...tx, signed: true };
    },
    rpc: {
      simulateTransaction: async () => ({}),
      sendTransaction: async (tx) => {
        assert.equal(tx.signed, true);
        steps.push("send");
        return { status: "PENDING", hash: "restore-hash" };
      },
      getTransaction: async (hash) => {
        assert.equal(hash, "restore-hash");
        polls += 1;
        return { status: polls === 1 ? "NOT_FOUND" : "SUCCESS", latestLedger: 99 };
      },
    },
    poll: { sleep: noopSleep, maxPollAttempts: 4 },
  });

  assert.equal(res.status, "SUCCESS");
  assert.deepEqual(steps, ["build:restore-data", "sign", "send"]);

  await assert.rejects(
    restoreFootprint({
      preamble: { transactionData: "restore-data" },
      buildRestoreTransaction: () => ({}),
      sign: (tx) => tx,
      rpc: {
        simulateTransaction: async () => ({}),
        sendTransaction: async () => ({ status: "ERROR" }),
        getTransaction: async () => ({ status: "NOT_FOUND" }),
      },
    }),
    SorobanTransactionError,
  );
});

test("executeSorobanTransaction orchestrates simulate -> restore -> re-simulate -> sign -> feeBump -> poll", async () => {
  let simCount = 0;
  let sendCount = 0;
  const observedHashes = [];

  const result = await executeSorobanTransaction({
    transaction: { id: "main-tx" },
    idempotencyKey: "idem-1",
    maxResourceFeeStroops: 100_000n,
    maxFeeBumpAttempts: 1,
    sleep: noopSleep,
    onTransactionHash: (h) => observedHashes.push(h),
    restore: async () => {
      // Simulate successful restore side-effect
    },
    assemble: (tx, sim) => ({ ...tx, assembledFee: sim.minResourceFee }),
    sign: async (tx) => ({ ...tx, signed: true }),
    shouldFeeBump: (sendResult) => sendResult.status === "TRY_AGAIN_LATER",
    feeBump: async (tx) => ({ ...tx, feeBumped: true }),
    rpc: {
      simulateTransaction: async () => {
        simCount += 1;
        if (simCount === 1) {
          return { restorePreamble: { transactionData: "ttl" }, minResourceFee: "1000" };
        }
        return { minResourceFee: "2000" };
      },
      sendTransaction: async (tx) => {
        sendCount += 1;
        if (sendCount === 1) {
          return { status: "TRY_AGAIN_LATER", hash: "hash-attempt-1" };
        }
        assert.equal(tx.feeBumped, true);
        return { status: "PENDING", hash: "hash-attempt-2" };
      },
      getTransaction: async (hash) => {
        assert.equal(hash, "hash-attempt-2");
        return { status: "SUCCESS", latestLedger: 777, result: "ok" };
      },
    },
  });

  assert.equal(simCount, 2);
  assert.equal(sendCount, 2);
  assert.deepEqual(observedHashes, ["hash-attempt-1", "hash-attempt-2"]);
  assert.equal(result.status, "SUCCESS");
  assert.equal(result.result, "ok");
});

test("executeSorobanTransaction enforces maxResourceFeeStroops safety cap and idempotencyHash reuse", async () => {
  await assert.rejects(
    executeSorobanTransaction({
      transaction: { id: "spike-tx" },
      maxResourceFeeStroops: 50_000n,
      assemble: (tx) => tx,
      sign: (tx) => tx,
      sleep: noopSleep,
      rpc: {
        simulateTransaction: async () => ({ minResourceFee: "999999999" }),
        sendTransaction: async () => ({ status: "PENDING", hash: "never" }),
        getTransaction: async () => ({ status: "SUCCESS" }),
      },
    }),
    (err) =>
      err instanceof SorobanTransactionError && /exceeds safety cap/.test(err.message),
  );

  // Reusing an existing transactionHash skips simulate/sign/send and polls directly.
  let simulated = false;
  let sent = false;
  const reused = await executeSorobanTransaction({
    transaction: { id: "unused" },
    transactionHash: "existing-hash",
    idempotencyKey: "idem-reuse",
    assemble: (tx) => tx,
    sign: (tx) => tx,
    sleep: noopSleep,
    rpc: {
      simulateTransaction: async () => {
        simulated = true;
        return {};
      },
      sendTransaction: async () => {
        sent = true;
        return { status: "PENDING", hash: "other" };
      },
      getTransaction: async (hash) => {
        assert.equal(hash, "existing-hash");
        return { status: "SUCCESS", latestLedger: 500 };
      },
    },
  });
  assert.equal(simulated, false);
  assert.equal(sent, false);
  assert.equal(reused.status, "SUCCESS");
  assert.equal(reused.latestLedger, 500);
});

import test from "node:test";
import assert from "node:assert/strict";
import { Account, Keypair, StrKey, xdr } from "@stellar/stellar-sdk";
import {
  DryRunSigner,
  LocalKeypairSigner,
  RemoteKmsSigner,
  createSigner,
  fetchExtraKeys,
  instanceKey,
  parseExtraKeysPayload,
  pushMetrics,
  runKeeper,
} from "../dist/index.js";

const TEST_PASSPHRASE = "Test SDF Network ; September 2015";
const CONTRACT_A = StrKey.encodeContract(Buffer.alloc(32, 1));
const CONTRACT_B = StrKey.encodeContract(Buffer.alloc(32, 2));
const WASM_HASH = Buffer.alloc(32, 7);

function makeLogger() {
  const entries = [];
  return {
    entries,
    info(message, fields) {
      entries.push({ level: "info", message, fields });
    },
    warn(message, fields) {
      entries.push({ level: "warn", message, fields });
    },
    error(message, fields) {
      entries.push({ level: "error", message, fields });
    },
  };
}

function makeInstanceEntry(contractId, liveUntilLedgerSeq) {
  return {
    key: instanceKey(contractId),
    val: {
      contractData: () => ({
        val: () => ({
          instance: () => ({
            executable: () => ({
              switch: () => ({ name: "contractExecutableWasm" }),
              wasmHash: () => WASM_HASH,
            }),
          }),
        }),
      }),
    },
    liveUntilLedgerSeq,
  };
}

function makeCodeEntry(liveUntilLedgerSeq) {
  return {
    key: xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: WASM_HASH })),
    val: {},
    liveUntilLedgerSeq,
  };
}

function makeExtraKeyXdr(seedByte) {
  return xdr.LedgerKey.contractCode(
    new xdr.LedgerKeyContractCode({ hash: Buffer.alloc(32, seedByte) }),
  ).toXDR("base64");
}

function baseConfig(overrides = {}) {
  return {
    dryRun: false,
    rpcUrl: "https://soroban-testnet.stellar.org",
    networkPassphrase: TEST_PASSPHRASE,
    contractIds: [CONTRACT_A],
    minTtl: 1_000,
    targetTtl: 10_000,
    chunkSize: 2,
    maxStroops: 10_000_000n,
    extraKeysTimeoutMs: 10_000,
    kmsTimeoutMs: 5_000,
    nodeEnv: "development",
    ...overrides,
  };
}

test("dry-run planning estimates rent without signing or sending transactions", async () => {
  const kp = Keypair.random();
  const extraXdr = makeExtraKeyXdr(9);
  const extraKey = xdr.LedgerKey.fromXDR(extraXdr, "base64");
  const logger = makeLogger();
  let sendCalls = 0;
  let simCalls = 0;

  const server = {
    async getLatestLedger() {
      return { sequence: 100 };
    },
    async getLedgerEntries(...keys) {
      if (keys.length === 1 && keys[0].toXDR("base64") === extraXdr) {
        return { entries: [{ key: extraKey, val: {}, liveUntilLedgerSeq: 300 }] };
      }
      if (keys.length === 1 && keys[0].switch().name === "contractCode") {
        return { entries: [makeCodeEntry(500)] };
      }
      return { entries: [makeInstanceEntry(CONTRACT_A, 400)] };
    },
    async getAccount(accountId) {
      return new Account(accountId, "10");
    },
    async simulateTransaction() {
      simCalls += 1;
      return { minResourceFee: "250000" };
    },
    async sendTransaction() {
      sendCalls += 1;
      return { status: "PENDING" };
    },
  };

  const fetchImpl = async (url, init) => {
    assert.equal(url, "https://indexer.example.test/keys");
    assert.equal(init.headers.authorization, "Bearer secret-indexer-token");
    assert.ok(init.signal instanceof AbortSignal);
    return new Response(JSON.stringify({ keys: [extraXdr] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  const result = await runKeeper(
    baseConfig({
      dryRun: true,
      keeperPublicKey: kp.publicKey(),
      extraKeysUrl: "https://indexer.example.test/keys",
      extraKeysBearerToken: "secret-indexer-token",
    }),
    {
      server,
      fetchImpl,
      logger,
      assembleTransaction: (tx) => tx,
      sleepFn: async () => {},
      retryAttempts: 1,
    },
  );

  assert.equal(result.dryRun, true);
  assert.equal(result.tracked, 3);
  assert.equal(result.expiring, 3);
  assert.equal(result.extended, 0);
  assert.equal(result.spentStroops, 500_000n);
  assert.equal(simCalls, 2); // 3 entries chunked by size 2 => 2 simulation chunks
  assert.equal(sendCalls, 0);
  assert.match(result.metricsText, /ttl_dry_run 1/);
  assert.equal(JSON.stringify(logger.entries).includes("secret-indexer-token"), false);
});

test("DryRunSigner refuses to sign transactions", async () => {
  const kp = Keypair.random();
  const signer = new DryRunSigner(kp.publicKey());
  await assert.rejects(() => signer.sign({}), /DryRunSigner cannot sign transactions/);
});

test("fetchExtraKeys fails with explicit diagnostic error on HTTP 500 HTML without leaking bearer token", async () => {
  const token = "super-secret-bearer-token-999";
  await assert.rejects(
    () =>
      fetchExtraKeys("https://indexer.example.test/keys", {
        bearerToken: token,
        fetchImpl: async () =>
          new Response("<html><body>500 Internal Server Error</body></html>", {
            status: 500,
            statusText: "Internal Server Error",
            headers: { "content-type": "text/html" },
          }),
      }),
    (err) => {
      assert.match(err.message, /HTTP 500/);
      assert.equal(err.message.includes(token), false);
      return true;
    },
  );
});

test("fetchExtraKeys fails with explicit timeout error when AbortSignal times out", async () => {
  const token = "secret-timeout-token";
  await assert.rejects(
    () =>
      fetchExtraKeys("https://indexer.example.test/keys", {
        bearerToken: token,
        timeoutMs: 25,
        fetchImpl: async (_url, init) => {
          assert.ok(init.signal instanceof AbortSignal);
          const timeoutErr = new DOMException("The operation was aborted due to timeout", "TimeoutError");
          throw timeoutErr;
        },
      }),
    (err) => {
      assert.match(err.message, /timed out after 25ms/i);
      assert.equal(err.message.includes(token), false);
      return true;
    },
  );
});

test("fetchExtraKeys and parseExtraKeysPayload reject malformed JSON and invalid LedgerKey XDR", async () => {
  await assert.rejects(
    () =>
      fetchExtraKeys("https://indexer.example.test/keys", {
        fetchImpl: async () =>
          new Response("<html>not json</html>", {
            status: 200,
            headers: { "content-type": "text/html" },
          }),
      }),
    /invalid JSON/i,
  );

  assert.throws(() => parseExtraKeysPayload(null), /JSON object/);
  assert.throws(() => parseExtraKeysPayload({}), /missing a 'keys' array/);
  assert.throws(() => parseExtraKeysPayload({ keys: [123] }), /keys\[0\] must be a non-empty base64 string/);
  assert.throws(() => parseExtraKeysPayload({ keys: ["not-valid-xdr!!!"] }), /not a valid base64 LedgerKey XDR/);
});

test("spend-cap cutoff halts before submitting a chunk that exceeds budget", async () => {
  const kp = Keypair.random();
  const signer = new LocalKeypairSigner(kp);
  const logger = makeLogger();
  const sentTxs = [];
  let simIndex = 0;

  const server = {
    async getLatestLedger() {
      return { sequence: 100 };
    },
    async getLedgerEntries(...keys) {
      if (keys.length === 1 && keys[0].switch().name === "contractCode") {
        return { entries: [makeCodeEntry(500)] };
      }
      return {
        entries: [
          makeInstanceEntry(CONTRACT_A, 300),
          makeInstanceEntry(CONTRACT_B, 350),
        ],
      };
    },
    async getAccount(accountId) {
      return new Account(accountId, "42");
    },
    async simulateTransaction() {
      simIndex += 1;
      // Chunk 1 costs 600_000 stroops (fits in 1_000_000 cap); Chunk 2 costs 500_000 (breaches cap).
      return { minResourceFee: simIndex === 1 ? "600000" : "500000" };
    },
    async sendTransaction(tx) {
      sentTxs.push(tx);
      return { status: "PENDING" };
    },
  };

  const result = await runKeeper(
    baseConfig({
      contractIds: [CONTRACT_A, CONTRACT_B],
      chunkSize: 1,
      maxStroops: 1_000_000n,
    }),
    {
      server,
      signer,
      logger,
      assembleTransaction: (tx) => tx,
      sleepFn: async () => {},
      retryAttempts: 1,
    },
  );

  assert.equal(result.spendCapReached, true);
  assert.equal(result.extended, 1);
  assert.equal(result.spentStroops, 600_000n);
  assert.equal(sentTxs.length, 1);
  assert.ok(logger.entries.some((e) => e.level === "warn" && e.fields?.event === "spend_cap_reached"));
});

test("renewal submission signs with RemoteKmsSigner, increments sequence, and survives Pushgateway failure", async () => {
  const kp = Keypair.random();
  const logger = makeLogger();
  const submittedSequences = [];
  const submittedSigCounts = [];
  let kmsCalls = 0;
  let pushCalls = 0;

  const kmsFetch = async (url, init) => {
    if (url === "https://kms.internal/sign") {
      kmsCalls += 1;
      assert.equal(init.headers.authorization, "Bearer kms-secret-token");
      const req = JSON.parse(init.body);
      assert.equal(req.keyId, "gridpay-ttl-keeper-prod");
      assert.equal(req.publicKey, kp.publicKey());
      const sig = kp.sign(Buffer.from(req.payload, "base64"));
      return new Response(JSON.stringify({ signature: sig.toString("base64"), signatureEncoding: "base64" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url === "https://pushgateway.internal/metrics/job/ttl-keeper") {
      pushCalls += 1;
      return new Response("upstream unavailable", { status: 503, statusText: "Service Unavailable" });
    }
    throw new Error(`unexpected fetch URL: ${url}`);
  };

  const server = {
    async getLatestLedger() {
      return { sequence: 100 };
    },
    async getLedgerEntries(...keys) {
      if (keys.length === 1 && keys[0].switch().name === "contractCode") {
        return { entries: [makeCodeEntry(450)] };
      }
      return { entries: [makeInstanceEntry(CONTRACT_A, 400)] };
    },
    async getAccount(accountId) {
      return new Account(accountId, "100");
    },
    async simulateTransaction() {
      return { minResourceFee: "150000" };
    },
    async sendTransaction(tx) {
      submittedSequences.push(tx.sequence);
      submittedSigCounts.push(tx.signatures.length);
      return { status: "PENDING" };
    },
  };

  const result = await runKeeper(
    baseConfig({
      nodeEnv: "production",
      chunkSize: 1,
      kmsSignUrl: "https://kms.internal/sign",
      kmsKeyId: "gridpay-ttl-keeper-prod",
      kmsBearerToken: "kms-secret-token",
      keeperPublicKey: kp.publicKey(),
      pushgatewayUrl: "https://pushgateway.internal/",
    }),
    {
      server,
      fetchImpl: kmsFetch,
      logger,
      assembleTransaction: (tx) => tx,
      sleepFn: async () => {},
      retryAttempts: 1,
    },
  );

  assert.equal(result.extended, 2);
  assert.equal(result.spentStroops, 300_000n);
  assert.equal(result.metricsPushed, false);
  assert.equal(kmsCalls, 2);
  assert.equal(pushCalls, 1);
  assert.deepEqual(submittedSequences, ["101", "102"]);
  assert.deepEqual(submittedSigCounts, [1, 1]);
  assert.ok(logger.entries.some((e) => e.level === "warn" && e.fields?.event === "pushgateway_push_failed"));
  assert.equal(JSON.stringify(logger.entries).includes("kms-secret-token"), false);
});

test("createSigner enforces KMS in production and allows local keypair in development without logging secret", () => {
  const kp = Keypair.random();
  const secret = kp.secret();

  assert.throws(
    () =>
      createSigner(
        baseConfig({
          nodeEnv: "production",
          keeperSecret: secret,
        }),
      ),
    (err) => {
      assert.match(err.message, /disallowed in production/i);
      assert.equal(err.message.includes(secret), false);
      return true;
    },
  );

  const devSigner = createSigner(baseConfig({ nodeEnv: "development", keeperSecret: secret }));
  assert.ok(devSigner instanceof LocalKeypairSigner);
  assert.equal(devSigner.publicKey, kp.publicKey());

  const prodSigner = createSigner(
    baseConfig({
      nodeEnv: "production",
      kmsSignUrl: "https://kms.internal/sign",
      kmsKeyId: "keeper-key",
      keeperPublicKey: kp.publicKey(),
    }),
  );
  assert.ok(prodSigner instanceof RemoteKmsSigner);
  assert.equal(prodSigner.publicKey, kp.publicKey());
});

test("pushMetrics handles network errors gracefully with a structured warning", async () => {
  const logger = makeLogger();
  const ok = await pushMetrics("https://pushgateway.internal", "ttl_dry_run 0\n", {
    logger,
    fetchImpl: async () => {
      throw new Error("ECONNREFUSED");
    },
  });
  assert.equal(ok, false);
  assert.equal(logger.entries.length, 1);
  assert.equal(logger.entries[0].level, "warn");
  assert.equal(logger.entries[0].fields.event, "pushgateway_push_failed");
  assert.match(logger.entries[0].fields.error, /ECONNREFUSED/);
});

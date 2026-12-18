// TTL keeper: finds expiring Soroban ledger entries and extends them (or estimates rent in --dry-run).
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  Account,
  Address,
  Keypair,
  Operation,
  SorobanDataBuilder,
  StrKey,
  TransactionBuilder,
  rpc,
  xdr,
  type Transaction,
} from "@stellar/stellar-sdk";
import { EntryTtl, SpendGuard, backoffMs, chunk, selectExpiring, xlmToStroops } from "./plan.js";

export const DEFAULT_EXTRA_KEYS_TIMEOUT_MS = 10_000;
export const DEFAULT_KMS_TIMEOUT_MS = 5_000;
export const DEFAULT_WEBHOOK_TIMEOUT_MS = 10_000;

export type KeeperAccount = ConstructorParameters<typeof TransactionBuilder>[0];

export type SuccessfulSimulation = Exclude<
  rpc.Api.SimulateTransactionResponse,
  rpc.Api.SimulateTransactionErrorResponse
>;

export type AssembleTransactionFn = (
  transaction: Transaction,
  simulation: SuccessfulSimulation,
) => Transaction;

export interface Signer {
  readonly publicKey: string;
  sign(transaction: Transaction): Promise<Transaction>;
}

export interface KmsSignerOptions {
  url: string;
  keyId: string;
  publicKey: string;
  bearerToken?: string;
  timeoutMs?: number;
  headers?: Record<string, string>;
  fetchImpl?: typeof fetch;
}

interface KmsSignResponse {
  signature?: string;
  signatureEncoding?: string;
  error?: string;
}

export interface KeeperLogger {
  info(message: string, fields?: Record<string, unknown>): void;
  warn(message: string, fields?: Record<string, unknown>): void;
  error(message: string, fields?: Record<string, unknown>): void;
}

export interface KeeperLedgerEntry {
  key: xdr.LedgerKey;
  val: xdr.LedgerEntryData;
  liveUntilLedgerSeq?: number;
}

export interface KeeperRpcClient {
  getLatestLedger(): Promise<{ sequence: number }>;
  getLedgerEntries(...keys: xdr.LedgerKey[]): Promise<{ entries: KeeperLedgerEntry[] }>;
  getAccount(accountId: string): Promise<KeeperAccount>;
  simulateTransaction(tx: Transaction): Promise<rpc.Api.SimulateTransactionResponse>;
  sendTransaction(tx: Transaction): Promise<{ status: string; errorResult?: unknown }>;
}

export interface KeeperConfig {
  dryRun: boolean;
  rpcUrl: string;
  networkPassphrase: string;
  contractIds: string[];
  minTtl: number;
  targetTtl: number;
  chunkSize: number;
  maxStroops: bigint;
  extraKeysUrl?: string;
  extraKeysBearerToken?: string;
  extraKeysTimeoutMs: number;
  pushgatewayUrl?: string;
  slackWebhookUrl?: string;
  kmsSignUrl?: string;
  kmsKeyId?: string;
  kmsBearerToken?: string;
  kmsTimeoutMs: number;
  keeperPublicKey?: string;
  keeperSecret?: string;
  nodeEnv: string;
}

export interface FetchExtraKeysOptions {
  bearerToken?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface KeeperDependencies {
  server?: KeeperRpcClient;
  signer?: Signer;
  fetchImpl?: typeof fetch;
  logger?: KeeperLogger;
  assembleTransaction?: AssembleTransactionFn;
  sleepFn?: (ms: number) => Promise<void>;
  retryAttempts?: number;
}

export interface KeeperRunResult {
  latestLedger: number;
  tracked: number;
  expiring: number;
  extended: number;
  spentStroops: bigint;
  spendCapReached: boolean;
  dryRun: boolean;
  metricsText: string;
  metricsPushed: boolean;
}

function formatLogLine(level: "info" | "warn" | "error", message: string, fields?: Record<string, unknown>): string {
  return JSON.stringify({
    level,
    service: "ttl-keeper",
    message,
    ...(fields ?? {}),
  });
}

export const defaultLogger: KeeperLogger = {
  info(message, fields) {
    console.log(formatLogLine("info", message, fields));
  },
  warn(message, fields) {
    console.warn(formatLogLine("warn", message, fields));
  },
  error(message, fields) {
    console.error(formatLogLine("error", message, fields));
  },
};

function requireEnv(envMap: NodeJS.ProcessEnv, key: string, fallback?: string): string {
  const value = envMap[key] ?? fallback;
  if (value === undefined) throw new Error(`missing env ${key}`);
  return value;
}

function parsePositiveInt(raw: string, name: string): number {
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`invalid positive integer for ${name}: ${raw}`);
  }
  return parsed;
}

export function loadConfig(
  envMap: NodeJS.ProcessEnv = process.env,
  argv: string[] = process.argv,
): KeeperConfig {
  return {
    dryRun: argv.includes("--dry-run") || envMap.DRY_RUN === "true",
    rpcUrl: requireEnv(envMap, "SOROBAN_RPC_URL"),
    networkPassphrase: requireEnv(envMap, "NETWORK_PASSPHRASE"),
    contractIds: requireEnv(envMap, "CONTRACT_IDS")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    minTtl: parsePositiveInt(requireEnv(envMap, "MIN_TTL_THRESHOLD", "518400"), "MIN_TTL_THRESHOLD"),
    targetTtl: parsePositiveInt(requireEnv(envMap, "TARGET_TTL_LEDGERS", "3110400"), "TARGET_TTL_LEDGERS"),
    chunkSize: parsePositiveInt(requireEnv(envMap, "CHUNK_SIZE", "20"), "CHUNK_SIZE"),
    maxStroops: xlmToStroops(requireEnv(envMap, "MAX_XLM_PER_RUN", "10")),
    extraKeysUrl: envMap.EXTRA_KEYS_URL || undefined,
    extraKeysBearerToken: envMap.EXTRA_KEYS_BEARER_TOKEN || undefined,
    extraKeysTimeoutMs: parsePositiveInt(
      requireEnv(envMap, "EXTRA_KEYS_TIMEOUT_MS", String(DEFAULT_EXTRA_KEYS_TIMEOUT_MS)),
      "EXTRA_KEYS_TIMEOUT_MS",
    ),
    pushgatewayUrl: envMap.PUSHGATEWAY_URL || undefined,
    slackWebhookUrl: envMap.SLACK_WEBHOOK_URL || undefined,
    kmsSignUrl: envMap.KMS_SIGN_URL || undefined,
    kmsKeyId: envMap.KMS_KEY_ID || undefined,
    kmsBearerToken: envMap.KMS_BEARER_TOKEN || undefined,
    kmsTimeoutMs: parsePositiveInt(
      requireEnv(envMap, "KMS_TIMEOUT_MS", String(DEFAULT_KMS_TIMEOUT_MS)),
      "KMS_TIMEOUT_MS",
    ),
    keeperPublicKey: envMap.KEEPER_PUBLIC_KEY || undefined,
    keeperSecret: envMap.KEEPER_SECRET || undefined,
    nodeEnv: envMap.NODE_ENV ?? "development",
  };
}

/** Local Ed25519 keypair signer (restricted to development and dry-run modes). */
export class LocalKeypairSigner implements Signer {
  readonly publicKey: string;

  constructor(private readonly keypair: Keypair) {
    this.publicKey = keypair.publicKey();
  }

  async sign(transaction: Transaction): Promise<Transaction> {
    transaction.sign(this.keypair);
    return transaction;
  }
}

/** Read-only signer used during dry-run rent estimation; refuses to sign transactions. */
export class DryRunSigner implements Signer {
  constructor(public readonly publicKey: string) {
    if (!StrKey.isValidEd25519PublicKey(publicKey)) {
      throw new Error("Invalid KEEPER_PUBLIC_KEY: expected a valid Ed25519 Stellar public key");
    }
  }

  async sign(_transaction: Transaction): Promise<Transaction> {
    throw new Error("DryRunSigner cannot sign transactions");
  }
}

/** Remote HTTP KMS signer compatible with the relayer KMS signing contract. */
export class RemoteKmsSigner implements Signer {
  readonly publicKey: string;
  private readonly timeoutMs: number;
  private readonly headers: Record<string, string>;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly options: KmsSignerOptions) {
    if (!options.url) {
      throw new Error("KMS_SIGN_URL must be configured for RemoteKmsSigner");
    }
    if (!options.keyId) {
      throw new Error("KMS_KEY_ID must be configured for RemoteKmsSigner");
    }
    if (!StrKey.isValidEd25519PublicKey(options.publicKey)) {
      throw new Error("Invalid KEEPER_PUBLIC_KEY for RemoteKmsSigner");
    }
    this.publicKey = options.publicKey;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_KMS_TIMEOUT_MS;
    this.headers = {
      "content-type": "application/json",
      ...(options.headers ?? {}),
      ...(options.bearerToken ? { authorization: `Bearer ${options.bearerToken}` } : {}),
    };
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async sign(transaction: Transaction): Promise<Transaction> {
    const digest = transaction.hash();
    let response: Response;
    try {
      response = await this.fetchImpl(this.options.url, {
        method: "POST",
        headers: this.headers,
        body: JSON.stringify({
          keyId: this.options.keyId,
          payload: digest.toString("base64"),
          encoding: "base64",
          algorithm: "ed25519",
          publicKey: this.publicKey,
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`KMS signing transport failure: ${detail}`);
    }
    if (!response.ok) {
      throw new Error(`KMS signing returned HTTP ${response.status}`);
    }
    let body: KmsSignResponse;
    try {
      body = (await response.json()) as KmsSignResponse;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`KMS signing returned invalid JSON: ${detail}`);
    }
    if (body.error !== undefined || typeof body.signature !== "string") {
      throw new Error(`KMS signing failed: ${body.error ?? "missing signature"}`);
    }
    const signature = body.signatureEncoding === "hex"
      ? Buffer.from(body.signature, "hex")
      : Buffer.from(body.signature, "base64");
    if (signature.length !== 64) {
      throw new Error(`KMS returned an invalid signature length: ${signature.length}`);
    }
    transaction.addSignature(this.publicKey, signature.toString("base64"));
    return transaction;
  }
}

export function createSigner(config: KeeperConfig, fetchImpl: typeof fetch = fetch): Signer {
  if (config.kmsSignUrl) {
    if (!config.kmsKeyId) {
      throw new Error("KMS_KEY_ID is required when KMS_SIGN_URL is set");
    }
    if (!config.keeperPublicKey) {
      throw new Error("KEEPER_PUBLIC_KEY is required when KMS_SIGN_URL is set");
    }
    return new RemoteKmsSigner({
      url: config.kmsSignUrl,
      keyId: config.kmsKeyId,
      publicKey: config.keeperPublicKey,
      bearerToken: config.kmsBearerToken,
      timeoutMs: config.kmsTimeoutMs,
      fetchImpl,
    });
  }

  if (config.dryRun) {
    if (config.keeperPublicKey) {
      return new DryRunSigner(config.keeperPublicKey);
    }
    if (config.keeperSecret) {
      return new LocalKeypairSigner(Keypair.fromSecret(config.keeperSecret));
    }
    throw new Error("missing env KEEPER_PUBLIC_KEY");
  }

  if (config.nodeEnv === "production") {
    throw new Error(
      "Raw KEEPER_SECRET signing is disallowed in production; configure KMS_SIGN_URL, KMS_KEY_ID, and KEEPER_PUBLIC_KEY",
    );
  }

  if (!config.keeperSecret) {
    throw new Error("missing env KEEPER_SECRET (or configure KMS_SIGN_URL for production KMS signing)");
  }
  return new LocalKeypairSigner(Keypair.fromSecret(config.keeperSecret));
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function retry<T>(
  fn: () => Promise<T>,
  attempts = 5,
  sleepFn: (ms: number) => Promise<void> = defaultSleep,
): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (error) {
      if (i >= attempts - 1) throw error;
      await sleepFn(backoffMs(i));
    }
  }
}

export function instanceKey(contractId: string): xdr.LedgerKey {
  return xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(contractId).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent(),
    }),
  );
}

/** Structurally validates and decodes the JSON payload returned by EXTRA_KEYS_URL. */
export function parseExtraKeysPayload(payload: unknown): xdr.LedgerKey[] {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw new Error("EXTRA_KEYS_URL payload must be a JSON object with a 'keys' string array");
  }
  const record = payload as Record<string, unknown>;
  if (!Array.isArray(record.keys)) {
    throw new Error("EXTRA_KEYS_URL payload is missing a 'keys' array");
  }
  const decoded: xdr.LedgerKey[] = [];
  for (let i = 0; i < record.keys.length; i++) {
    const raw = record.keys[i];
    if (typeof raw !== "string" || raw.trim().length === 0) {
      throw new Error(`EXTRA_KEYS_URL payload keys[${i}] must be a non-empty base64 string`);
    }
    try {
      decoded.push(xdr.LedgerKey.fromXDR(raw, "base64"));
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`EXTRA_KEYS_URL payload keys[${i}] is not a valid base64 LedgerKey XDR: ${detail}`);
    }
  }
  return decoded;
}

/** Fetches extra ledger keys with timeout, optional Bearer auth, HTTP status validation, and XDR schema validation. */
export async function fetchExtraKeys(
  url: string,
  options: FetchExtraKeysOptions = {},
): Promise<xdr.LedgerKey[]> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_EXTRA_KEYS_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? fetch;
  const headers: Record<string, string> = { accept: "application/json" };
  if (options.bearerToken) {
    headers.authorization = `Bearer ${options.bearerToken}`;
  }

  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const errName =
      typeof error === "object" && error !== null && "name" in error
        ? String((error as { name?: unknown }).name)
        : "";
    const detail = error instanceof Error ? error.message : String(error);
    if (errName === "TimeoutError" || errName === "AbortError") {
      throw new Error(`EXTRA_KEYS_URL request timed out after ${timeoutMs}ms: ${detail}`);
    }
    throw new Error(`EXTRA_KEYS_URL transport failure: ${detail}`);
  }

  if (!res.ok) {
    throw new Error(
      `EXTRA_KEYS_URL returned HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ""}`,
    );
  }

  let payload: unknown;
  try {
    payload = await res.json();
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`EXTRA_KEYS_URL returned invalid JSON: ${detail}`);
  }

  return parseExtraKeysPayload(payload);
}

/** Pushes Prometheus metrics to Pushgateway without masking successful TTL renewals on failure. */
export async function pushMetrics(
  pushgatewayUrl: string,
  metrics: string,
  options: { timeoutMs?: number; fetchImpl?: typeof fetch; logger?: KeeperLogger } = {},
): Promise<boolean> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_WEBHOOK_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? fetch;
  const logger = options.logger ?? defaultLogger;
  const endpoint = `${pushgatewayUrl.replace(/\/+$/, "")}/metrics/job/ttl-keeper`;

  try {
    const res = await fetchImpl(endpoint, {
      method: "POST",
      headers: { "content-type": "text/plain; version=0.0.4" },
      body: metrics,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      logger.warn("Prometheus Pushgateway push returned non-OK status; TTL renewal result preserved", {
        event: "pushgateway_push_failed",
        status: res.status,
        statusText: res.statusText,
      });
      return false;
    }
    return true;
  } catch (error) {
    logger.warn("Prometheus Pushgateway push failed; TTL renewal result preserved", {
      event: "pushgateway_push_failed",
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

async function sendSlackNotification(
  webhookUrl: string,
  text: string,
  fetchImpl: typeof fetch,
  logger: KeeperLogger,
): Promise<void> {
  try {
    const res = await fetchImpl(webhookUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(DEFAULT_WEBHOOK_TIMEOUT_MS),
    });
    if (!res.ok) {
      logger.warn("Slack webhook notification returned non-OK status", {
        event: "slack_notification_failed",
        status: res.status,
        statusText: res.statusText,
      });
    }
  } catch (error) {
    logger.warn("Slack webhook notification failed", {
      event: "slack_notification_failed",
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

async function collectEntries(
  server: KeeperRpcClient,
  config: KeeperConfig,
  fetchImpl: typeof fetch,
  retryAttempts: number,
  sleepFn: (ms: number) => Promise<void>,
): Promise<EntryTtl[]> {
  const out: EntryTtl[] = [];
  if (config.contractIds.length > 0) {
    const keys = config.contractIds.map((id) => ({ key: instanceKey(id), label: `instance:${id}` }));
    const res = await retry(() => server.getLedgerEntries(...keys.map((k) => k.key)), retryAttempts, sleepFn);
    for (const e of res.entries) {
      out.push({
        keyXdr: e.key.toXDR("base64"),
        label: `instance:${e.key.contractData().contract().toString()}`,
        liveUntilLedgerSeq: e.liveUntilLedgerSeq ?? 0,
      });
      // Also track the executable code entry referenced by the instance.
      const exec = e.val.contractData().val().instance().executable();
      if (exec.switch().name === "contractExecutableWasm") {
        const codeKey = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: exec.wasmHash() }));
        const code = await retry(() => server.getLedgerEntries(codeKey), retryAttempts, sleepFn);
        for (const c of code.entries) {
          out.push({
            keyXdr: codeKey.toXDR("base64"),
            label: `code:${exec.wasmHash().toString("hex")}`,
            liveUntilLedgerSeq: c.liveUntilLedgerSeq ?? 0,
          });
        }
      }
    }
  }

  if (config.extraKeysUrl) {
    const extra = await fetchExtraKeys(config.extraKeysUrl, {
      bearerToken: config.extraKeysBearerToken,
      timeoutMs: config.extraKeysTimeoutMs,
      fetchImpl,
    });
    for (let i = 0; i < extra.length; i += 100) {
      const batch = extra.slice(i, i + 100);
      const r = await retry(() => server.getLedgerEntries(...batch), retryAttempts, sleepFn);
      for (const e of r.entries) {
        out.push({
          keyXdr: e.key.toXDR("base64"),
          label: "indexer-key",
          liveUntilLedgerSeq: e.liveUntilLedgerSeq ?? 0,
        });
      }
    }
  }

  return out;
}

async function buildChunkTx(
  server: KeeperRpcClient,
  networkPassphrase: string,
  account: KeeperAccount,
  keys: xdr.LedgerKey[],
  extendTo: number,
  assembleTransaction: AssembleTransactionFn,
  retryAttempts: number,
  sleepFn: (ms: number) => Promise<void>,
): Promise<{ prepared: Transaction; cost: bigint }> {
  const data = new SorobanDataBuilder().setReadOnly(keys).build();
  const snapshotAccount = new Account(account.accountId(), account.sequenceNumber());
  const tx = new TransactionBuilder(snapshotAccount, { fee: "100", networkPassphrase })
    .addOperation(Operation.extendFootprintTtl({ extendTo }))
    .setSorobanData(data)
    .setTimeout(60)
    .build();
  const sim = await retry(() => server.simulateTransaction(tx), retryAttempts, sleepFn);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(`simulation failed: ${sim.error}`);
  }
  return {
    prepared: assembleTransaction(tx, sim),
    cost: BigInt(sim.minResourceFee),
  };
}

export async function runKeeper(
  config: KeeperConfig,
  deps: KeeperDependencies = {},
): Promise<KeeperRunResult> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const logger = deps.logger ?? defaultLogger;
  const sleepFn = deps.sleepFn ?? defaultSleep;
  const retryAttempts = deps.retryAttempts ?? 5;
  const assembleTransaction: AssembleTransactionFn =
    deps.assembleTransaction ?? ((tx, sim) => rpc.assembleTransaction(tx, sim).build());
  const server: KeeperRpcClient =
    deps.server ?? new rpc.Server(config.rpcUrl, { allowHttp: config.rpcUrl.startsWith("http://") });

  // Validate signer configuration eagerly for live runs so production misconfigurations fail fast.
  const resolvedSigner = deps.signer ?? (config.dryRun ? undefined : createSigner(config, fetchImpl));

  const latest = await retry(() => server.getLatestLedger(), retryAttempts, sleepFn);
  const entries = await collectEntries(server, config, fetchImpl, retryAttempts, sleepFn);
  const expiring = selectExpiring(entries, latest.sequence, config.minTtl);

  logger.info("TTL scan complete", {
    ledger: latest.sequence,
    tracked: entries.length,
    expiring: expiring.length,
    dryRun: config.dryRun,
  });
  for (const e of expiring) {
    logger.info("Expiring entry detected", {
      label: e.label,
      liveUntil: e.liveUntilLedgerSeq,
      remaining: e.liveUntilLedgerSeq - latest.sequence,
    });
  }

  const account = config.dryRun
    ? undefined
    : await retry(() => server.getAccount(resolvedSigner!.publicKey), retryAttempts, sleepFn);

  const guard = new SpendGuard(config.maxStroops);
  let extended = 0;
  let estimated = 0n;
  let spendCapReached = false;
  const extendTo = config.targetTtl;

  for (const group of chunk(expiring, config.chunkSize)) {
    const keys = group.map((g) => xdr.LedgerKey.fromXDR(g.keyXdr, "base64"));
    if (config.dryRun) {
      const drySigner = resolvedSigner ?? createSigner(config, fetchImpl);
      const acct = await retry(() => server.getAccount(drySigner.publicKey), retryAttempts, sleepFn);
      const { cost } = await buildChunkTx(
        server,
        config.networkPassphrase,
        acct,
        keys,
        extendTo,
        assembleTransaction,
        retryAttempts,
        sleepFn,
      );
      estimated += cost;
      logger.info("Dry-run chunk estimated", {
        entries: group.length,
        estimatedRentStroops: cost.toString(),
      });
      continue;
    }

    const { prepared, cost } = await buildChunkTx(
      server,
      config.networkPassphrase,
      account!,
      keys,
      extendTo,
      assembleTransaction,
      retryAttempts,
      sleepFn,
    );
    if (!guard.tryReserve(cost)) {
      spendCapReached = true;
      logger.warn("Spend cap reached; halting before submitting chunk", {
        event: "spend_cap_reached",
        capStroops: config.maxStroops.toString(),
        chunkCostStroops: cost.toString(),
        spentStroops: guard.totalSpent.toString(),
      });
      break;
    }
    const signed = await resolvedSigner!.sign(prepared);
    const sent = await retry(() => server.sendTransaction(signed), retryAttempts, sleepFn);
    if (sent.status === "ERROR") {
      throw new Error(`send failed: ${JSON.stringify(sent.errorResult)}`);
    }
    extended += group.length;
    account!.incrementSequenceNumber();
  }

  const spentStroops = config.dryRun ? estimated : guard.totalSpent;
  const metricsText =
    [
      `ttl_entries_expiring ${expiring.length}`,
      `ttl_entries_extended_total ${extended}`,
      `ttl_xlm_spent_total ${Number(spentStroops) / 1e7}`,
      `ttl_dry_run ${config.dryRun ? 1 : 0}`,
    ].join("\n") + "\n";

  logger.info("TTL run summary", {
    expiring: expiring.length,
    extended,
    xlmSpent: Number(spentStroops) / 1e7,
    dryRun: config.dryRun,
    spendCapReached,
  });

  let metricsPushed = false;
  if (config.pushgatewayUrl) {
    metricsPushed = await pushMetrics(config.pushgatewayUrl, metricsText, { fetchImpl, logger });
  }

  if (config.slackWebhookUrl) {
    const summaryText = `TTL keeper${config.dryRun ? " (dry-run)" : ""}: expiring=${expiring.length} extended=${extended} xlm=${Number(spentStroops) / 1e7}`;
    await sendSlackNotification(config.slackWebhookUrl, summaryText, fetchImpl, logger);
  }

  return {
    latestLedger: latest.sequence,
    tracked: entries.length,
    expiring: expiring.length,
    extended,
    spentStroops,
    spendCapReached,
    dryRun: config.dryRun,
    metricsText,
    metricsPushed,
  };
}

export async function main(): Promise<void> {
  const config = loadConfig();
  await runKeeper(config);
}

function isMainModule(): boolean {
  if (!process.argv[1]) return false;
  try {
    return path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1]);
  } catch {
    return false;
  }
}

if (isMainModule()) {
  main().catch((error) => {
    defaultLogger.error("TTL keeper execution failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    process.exit(1);
  });
}

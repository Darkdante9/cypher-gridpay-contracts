import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  FeeBumpTransaction,
  StrKey,
  Transaction,
  TransactionBuilder,
  nativeToScVal,
  rpc as stellarRpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import {
  GridPayContractError,
  GridPayContractType,
  decodeGridPayError,
} from "../errors.js";
import {
  PollTransactionOptions,
  SimulationResult,
  SorobanTransactionError,
  SubmissionResult,
  TransactionResult,
  executeSorobanTransaction,
} from "../transactions.js";

/** Default read-only source account used when simulating queries without a configured publicKey. */
const READONLY_DUMMY_ACCOUNT = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

export class ClientValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ClientValidationError";
  }
}

export class GridPayClientError extends Error {
  readonly contractError: GridPayContractError | null;
  readonly causeError: unknown;

  constructor(
    message: string,
    contractError: GridPayContractError | null,
    causeError: unknown,
  ) {
    super(message);
    this.name = "GridPayClientError";
    this.contractError = contractError;
    this.causeError = causeError;
  }
}

export interface ClientRpcAdapter {
  getAccount(publicKey: string): Promise<Account>;
  simulateTransaction(
    transaction: Transaction,
  ): Promise<SimulationResult & { result?: { retval?: xdr.ScVal } }>;
  sendTransaction(
    transaction: Transaction | FeeBumpTransaction,
  ): Promise<SubmissionResult>;
  getTransaction(hash: string): Promise<TransactionResult<unknown>>;
  assembleTransaction(transaction: Transaction, simulation: SimulationResult): Transaction;
}

export interface GridPayClientConfig {
  contractId: string;
  networkPassphrase: string;
  rpcUrl?: string;
  rpc?: ClientRpcAdapter;
  publicKey?: string;
  signTransaction?: (xdr: string) => Promise<string> | string;
  maxResourceFeeStroops?: bigint;
  poll?: PollTransactionOptions;
  fee?: string;
  timeoutSeconds?: number;
}

export interface WriteInvocationOptions {
  sourcePublicKey?: string;
  idempotencyKey?: string;
  transactionHash?: string;
  onTransactionHash?: (hash: string) => void;
  maxResourceFeeStroops?: bigint;
}

export interface WriteResult<T> {
  hash?: string;
  status: string;
  latestLedger?: number;
  value: T;
  raw: TransactionResult<unknown>;
}

export function assertContractId(value: string, fieldName = "contractId"): string {
  if (typeof value !== "string" || !StrKey.isValidContract(value)) {
    throw new ClientValidationError(
      `${fieldName} must be a valid Stellar contract ID (C...)`,
    );
  }
  return value;
}

export function assertAddress(value: string, fieldName = "address"): string {
  if (
    typeof value !== "string" ||
    (!StrKey.isValidEd25519PublicKey(value) && !StrKey.isValidContract(value))
  ) {
    throw new ClientValidationError(
      `${fieldName} must be a valid Stellar account (G...) or contract (C...) address`,
    );
  }
  return value;
}

export function assertNonNegativeAmount(value: bigint, fieldName = "amount"): bigint {
  if (typeof value !== "bigint" || value < 0n) {
    throw new ClientValidationError(
      `${fieldName} must be a non-negative bigint`,
    );
  }
  return value;
}

export function assertNonNegativeU64(value: bigint | number, fieldName = "value"): bigint {
  const big = typeof value === "bigint" ? value : BigInt(Math.trunc(value));
  if (
    (typeof value === "number" && (!Number.isFinite(value) || value < 0)) ||
    big < 0n
  ) {
    throw new ClientValidationError(`${fieldName} must be a non-negative integer`);
  }
  return big;
}

export function assertBytes32(
  value: Uint8Array | string,
  fieldName = "digest",
): Uint8Array {
  let bytes: Uint8Array;
  if (typeof value === "string") {
    const clean = value.replace(/^0x/i, "");
    if (!/^[0-9a-fA-F]{64}$/.test(clean)) {
      throw new ClientValidationError(`${fieldName} must be 32 bytes (64 hex chars)`);
    }
    bytes = new Uint8Array(32);
    for (let i = 0; i < 32; i += 1) {
      bytes[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    }
  } else {
    bytes = value;
  }
  if (bytes.length !== 32) {
    throw new ClientValidationError(`${fieldName} must be exactly 32 bytes`);
  }
  return bytes;
}

export function addressToScVal(addr: string, fieldName = "address"): xdr.ScVal {
  return new Address(assertAddress(addr, fieldName)).toScVal();
}

export function i128ToScVal(amount: bigint, fieldName = "amount"): xdr.ScVal {
  return nativeToScVal(assertNonNegativeAmount(amount, fieldName), { type: "i128" });
}

export function u64ToScVal(value: bigint | number, fieldName = "value"): xdr.ScVal {
  return nativeToScVal(assertNonNegativeU64(value, fieldName), { type: "u64" });
}

export function u32ToScVal(value: number, fieldName = "value"): xdr.ScVal {
  if (!Number.isInteger(value) || value < 0) {
    throw new ClientValidationError(`${fieldName} must be a non-negative u32 integer`);
  }
  return nativeToScVal(value, { type: "u32" });
}

export function boolToScVal(value: boolean): xdr.ScVal {
  return nativeToScVal(Boolean(value), { type: "bool" });
}

export function stringToScVal(value: string): xdr.ScVal {
  return nativeToScVal(value, { type: "string" });
}

export function bytes32ToScVal(
  value: Uint8Array | string,
  fieldName = "digest",
): xdr.ScVal {
  return nativeToScVal(assertBytes32(value, fieldName), { type: "bytes" });
}

export function enumToScVal(variant: string): xdr.ScVal {
  return xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(variant)]);
}

function createServerAdapter(rpcUrl: string): ClientRpcAdapter {
  const server = new stellarRpc.Server(rpcUrl);
  return {
    getAccount: (pk) => server.getAccount(pk),
    simulateTransaction: (tx) =>
      server.simulateTransaction(tx) as Promise<
        SimulationResult & { result?: { retval?: xdr.ScVal } }
      >,
    sendTransaction: (tx) => server.sendTransaction(tx),
    getTransaction: (hash) => server.getTransaction(hash),
    assembleTransaction: (tx, sim) =>
      stellarRpc
        .assembleTransaction(
          tx,
          sim as stellarRpc.Api.SimulateTransactionSuccessResponse,
        )
        .build(),
  };
}

function extractReturnValue<T>(rawResult: unknown): T {
  if (rawResult === undefined || rawResult === null) {
    return undefined as T;
  }
  if (typeof rawResult === "object" && "returnValue" in rawResult) {
    const retval = (rawResult as { returnValue?: xdr.ScVal }).returnValue;
    if (retval !== undefined) {
      return scValToNative(retval) as T;
    }
  }
  return rawResult as T;
}

export abstract class BaseGridPayClient {
  readonly contractId: string;
  readonly networkPassphrase: string;
  readonly contractType: GridPayContractType;
  protected readonly rpc: ClientRpcAdapter;
  protected readonly contract: Contract;
  protected readonly publicKey?: string;
  protected readonly signTransaction?: (xdr: string) => Promise<string> | string;
  protected readonly maxResourceFeeStroops?: bigint;
  protected readonly poll?: PollTransactionOptions;
  protected readonly fee: string;
  protected readonly timeoutSeconds: number;

  constructor(contractType: GridPayContractType, config: GridPayClientConfig) {
    this.contractType = contractType;
    this.contractId = assertContractId(config.contractId, "contractId");
    if (!config.networkPassphrase) {
      throw new ClientValidationError("networkPassphrase is required");
    }
    this.networkPassphrase = config.networkPassphrase;
    if (config.publicKey !== undefined) {
      assertAddress(config.publicKey, "publicKey");
    }
    this.publicKey = config.publicKey;
    this.signTransaction = config.signTransaction;
    this.maxResourceFeeStroops = config.maxResourceFeeStroops;
    this.poll = config.poll;
    this.fee = config.fee ?? BASE_FEE;
    this.timeoutSeconds = config.timeoutSeconds ?? 30;

    if (config.rpc !== undefined) {
      this.rpc = config.rpc;
    } else if (config.rpcUrl) {
      this.rpc = createServerAdapter(config.rpcUrl);
    } else {
      throw new ClientValidationError("Either rpc or rpcUrl must be provided");
    }

    this.contract = new Contract(this.contractId);
  }

  /** Decode a raw contract/RPC error in the context of this client's contract type. */
  decodeError(error: unknown): GridPayContractError | null {
    return decodeGridPayError(error, this.contractType);
  }

  protected async invokeRead<T>(method: string, args: xdr.ScVal[]): Promise<T> {
    const sourceKey = this.publicKey ?? READONLY_DUMMY_ACCOUNT;
    const account =
      this.publicKey !== undefined
        ? await this.rpc.getAccount(sourceKey)
        : new Account(sourceKey, "0");

    const tx = new TransactionBuilder(account, {
      fee: this.fee,
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(this.contract.call(method, ...args))
      .setTimeout(this.timeoutSeconds)
      .build();

    const sim = await this.rpc.simulateTransaction(tx);
    if (sim.error !== undefined) {
      const decoded = this.decodeError(sim.error);
      throw new GridPayClientError(
        decoded?.message ?? `Soroban simulation failed for ${method}: ${sim.error}`,
        decoded,
        sim.error,
      );
    }

    const retval = sim.result?.retval;
    if (retval === undefined) {
      return undefined as T;
    }
    return scValToNative(retval) as T;
  }

  protected async invokeWrite<T = void>(
    method: string,
    args: xdr.ScVal[],
    options: WriteInvocationOptions = {},
  ): Promise<WriteResult<T>> {
    const sourceKey = options.sourcePublicKey ?? this.publicKey;
    if (!sourceKey) {
      throw new ClientValidationError(
        `publicKey is required to invoke write method ${method}`,
      );
    }
    assertAddress(sourceKey, "sourcePublicKey");
    if (!this.signTransaction) {
      throw new ClientValidationError(
        `signTransaction callback is required to invoke write method ${method}`,
      );
    }

    const signFn = this.signTransaction;
    const account = await this.rpc.getAccount(sourceKey);
    const tx = new TransactionBuilder(account, {
      fee: this.fee,
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(this.contract.call(method, ...args))
      .setTimeout(this.timeoutSeconds)
      .build();

    let observedHash = options.transactionHash;
    try {
      const txResult = await executeSorobanTransaction<
        Transaction | FeeBumpTransaction,
        SimulationResult,
        SubmissionResult,
        unknown
      >({
        rpc: {
          simulateTransaction: (t) => this.rpc.simulateTransaction(t as Transaction),
          sendTransaction: (t) => this.rpc.sendTransaction(t),
          getTransaction: (h) => this.rpc.getTransaction(h),
        },
        transaction: tx,
        assemble: (t, sim) => this.rpc.assembleTransaction(t as Transaction, sim),
        sign: async (t) => {
          const signedXdr = await signFn(t.toXDR());
          return TransactionBuilder.fromXDR(signedXdr, this.networkPassphrase);
        },
        maxPollAttempts: this.poll?.maxPollAttempts,
        initialPollDelayMs: this.poll?.initialPollDelayMs,
        maxPollDelayMs: this.poll?.maxPollDelayMs,
        sleep: this.poll?.sleep,
        idempotencyKey: options.idempotencyKey,
        transactionHash: options.transactionHash,
        maxResourceFeeStroops:
          options.maxResourceFeeStroops ?? this.maxResourceFeeStroops,
        onTransactionHash: (h) => {
          observedHash = h;
          options.onTransactionHash?.(h);
        },
      });

      return {
        hash: observedHash,
        status: txResult.status,
        latestLedger: txResult.latestLedger,
        value: extractReturnValue<T>(txResult.result),
        raw: txResult,
      };
    } catch (err) {
      if (err instanceof SorobanTransactionError) {
        const decoded = this.decodeError(err.details?.simulation?.error ?? err);
        throw new GridPayClientError(
          decoded?.message ?? err.message,
          decoded,
          err,
        );
      }
      throw err;
    }
  }
}

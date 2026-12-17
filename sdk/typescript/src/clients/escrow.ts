import {
  BaseGridPayClient,
  GridPayClientConfig,
  WriteInvocationOptions,
  WriteResult,
  addressToScVal,
  boolToScVal,
  bytes32ToScVal,
  i128ToScVal,
  u64ToScVal,
} from "./base.js";

export interface CreateEscrowParams {
  customer: string;
  merchant: string;
  amount: bigint;
  token: string;
  releaseTimestamp: bigint | number;
  minHoldPeriod: bigint | number;
  expiryTimestamp: bigint | number;
  autoRefundOnExpiry: boolean;
}

export interface ReleaseEscrowParams {
  admin: string;
  escrowId: bigint | number;
  earlyRelease: boolean;
}

export interface OpenDisputeParams {
  caller: string;
  escrowId: bigint | number;
}

export interface DrawRetainerParams {
  vendor: string;
  retainerId: bigint | number;
  amount: bigint;
  workDigest: Uint8Array | string;
}

export interface EscrowRecord {
  id: bigint;
  customer: string;
  merchant: string;
  amount: bigint;
  token: string;
  status: string;
  [key: string]: unknown;
}

export class EscrowClient extends BaseGridPayClient {
  constructor(config: GridPayClientConfig) {
    super("escrow", config);
  }

  async createEscrow(
    params: CreateEscrowParams,
    options?: WriteInvocationOptions,
  ): Promise<WriteResult<bigint>> {
    return this.invokeWrite<bigint>(
      "create_escrow",
      [
        addressToScVal(params.customer, "customer"),
        addressToScVal(params.merchant, "merchant"),
        i128ToScVal(params.amount, "amount"),
        addressToScVal(params.token, "token"),
        u64ToScVal(params.releaseTimestamp, "releaseTimestamp"),
        u64ToScVal(params.minHoldPeriod, "minHoldPeriod"),
        u64ToScVal(params.expiryTimestamp, "expiryTimestamp"),
        boolToScVal(params.autoRefundOnExpiry),
      ],
      { sourcePublicKey: params.customer, ...options },
    );
  }

  async releaseEscrow(
    params: ReleaseEscrowParams,
    options?: WriteInvocationOptions,
  ): Promise<WriteResult<void>> {
    return this.invokeWrite<void>(
      "release_escrow",
      [
        addressToScVal(params.admin, "admin"),
        u64ToScVal(params.escrowId, "escrowId"),
        boolToScVal(params.earlyRelease),
      ],
      { sourcePublicKey: params.admin, ...options },
    );
  }

  async openDispute(
    params: OpenDisputeParams,
    options?: WriteInvocationOptions,
  ): Promise<WriteResult<void>> {
    return this.invokeWrite<void>(
      "dispute_escrow",
      [
        addressToScVal(params.caller, "caller"),
        u64ToScVal(params.escrowId, "escrowId"),
      ],
      { sourcePublicKey: params.caller, ...options },
    );
  }

  async drawRetainer(
    params: DrawRetainerParams,
    options?: WriteInvocationOptions,
  ): Promise<WriteResult<void>> {
    return this.invokeWrite<void>(
      "draw_retainer_funds",
      [
        addressToScVal(params.vendor, "vendor"),
        u64ToScVal(params.retainerId, "retainerId"),
        i128ToScVal(params.amount, "amount"),
        bytes32ToScVal(params.workDigest, "workDigest"),
      ],
      { sourcePublicKey: params.vendor, ...options },
    );
  }

  async getEscrow(escrowId: bigint | number): Promise<EscrowRecord> {
    return this.invokeRead<EscrowRecord>("get_escrow", [
      u64ToScVal(escrowId, "escrowId"),
    ]);
  }
}

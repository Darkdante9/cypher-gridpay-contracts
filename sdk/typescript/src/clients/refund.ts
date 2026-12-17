import {
  BaseGridPayClient,
  GridPayClientConfig,
  WriteInvocationOptions,
  WriteResult,
  addressToScVal,
  boolToScVal,
  bytes32ToScVal,
  enumToScVal,
  i128ToScVal,
  stringToScVal,
  u64ToScVal,
} from "./base.js";

export type RefundReasonCode =
  | "ProductDefect"
  | "NonDelivery"
  | "DuplicateCharge"
  | "Unauthorized"
  | "CustomerRequest"
  | "Other";

export interface RequestRefundParams {
  merchant: string;
  paymentId: bigint | number;
  customer: string;
  amount: bigint;
  originalPaymentAmount: bigint;
  token: string;
  reason: string;
  reasonCode: RefundReasonCode;
  paymentCreatedAt: bigint | number;
}

export interface ApproveRefundParams {
  admin: string;
  refundId: bigint | number;
}

export interface DenyRefundParams {
  admin: string;
  refundId: bigint | number;
  rejectionReason: string;
}

export interface CommitVoteParams {
  voter: string;
  caseId: bigint | number;
  commitment: Uint8Array | string;
}

export interface RevealVoteParams {
  voter: string;
  caseId: bigint | number;
  voteForRefund: boolean;
  salt: Uint8Array | string;
}

export interface CastArbitrationVoteParams {
  arbitrator: string;
  caseId: bigint | number;
  voteForRefund: boolean;
  reasoningHash: Uint8Array | string;
}

export interface RedeemVoucherParams {
  customer: string;
  voucherId: bigint | number;
  amount: bigint;
}

export class RefundClient extends BaseGridPayClient {
  constructor(config: GridPayClientConfig) {
    super("refund", config);
  }

  async requestRefund(
    params: RequestRefundParams,
    options?: WriteInvocationOptions,
  ): Promise<WriteResult<bigint>> {
    return this.invokeWrite<bigint>(
      "request_refund",
      [
        addressToScVal(params.merchant, "merchant"),
        u64ToScVal(params.paymentId, "paymentId"),
        addressToScVal(params.customer, "customer"),
        i128ToScVal(params.amount, "amount"),
        i128ToScVal(params.originalPaymentAmount, "originalPaymentAmount"),
        addressToScVal(params.token, "token"),
        stringToScVal(params.reason),
        enumToScVal(params.reasonCode),
        u64ToScVal(params.paymentCreatedAt, "paymentCreatedAt"),
      ],
      { sourcePublicKey: params.merchant, ...options },
    );
  }

  async approveRefund(
    params: ApproveRefundParams,
    options?: WriteInvocationOptions,
  ): Promise<WriteResult<void>> {
    return this.invokeWrite<void>(
      "approve_refund",
      [
        addressToScVal(params.admin, "admin"),
        u64ToScVal(params.refundId, "refundId"),
      ],
      { sourcePublicKey: params.admin, ...options },
    );
  }

  async denyRefund(
    params: DenyRefundParams,
    options?: WriteInvocationOptions,
  ): Promise<WriteResult<void>> {
    return this.invokeWrite<void>(
      "reject_refund",
      [
        addressToScVal(params.admin, "admin"),
        u64ToScVal(params.refundId, "refundId"),
        stringToScVal(params.rejectionReason),
      ],
      { sourcePublicKey: params.admin, ...options },
    );
  }

  async commitVote(
    params: CommitVoteParams,
    options?: WriteInvocationOptions,
  ): Promise<WriteResult<void>> {
    return this.invokeWrite<void>(
      "commit_vote",
      [
        addressToScVal(params.voter, "voter"),
        u64ToScVal(params.caseId, "caseId"),
        bytes32ToScVal(params.commitment, "commitment"),
      ],
      { sourcePublicKey: params.voter, ...options },
    );
  }

  async revealVote(
    params: RevealVoteParams,
    options?: WriteInvocationOptions,
  ): Promise<WriteResult<void>> {
    return this.invokeWrite<void>(
      "reveal_vote",
      [
        addressToScVal(params.voter, "voter"),
        u64ToScVal(params.caseId, "caseId"),
        boolToScVal(params.voteForRefund),
        bytes32ToScVal(params.salt, "salt"),
      ],
      { sourcePublicKey: params.voter, ...options },
    );
  }

  async castArbitrationVote(
    params: CastArbitrationVoteParams,
    options?: WriteInvocationOptions,
  ): Promise<WriteResult<void>> {
    return this.invokeWrite<void>(
      "cast_arbitration_vote",
      [
        addressToScVal(params.arbitrator, "arbitrator"),
        u64ToScVal(params.caseId, "caseId"),
        boolToScVal(params.voteForRefund),
        bytes32ToScVal(params.reasoningHash, "reasoningHash"),
      ],
      { sourcePublicKey: params.arbitrator, ...options },
    );
  }

  async redeemVoucher(
    params: RedeemVoucherParams,
    options?: WriteInvocationOptions,
  ): Promise<WriteResult<void>> {
    return this.invokeWrite<void>(
      "redeem_voucher",
      [
        addressToScVal(params.customer, "customer"),
        u64ToScVal(params.voucherId, "voucherId"),
        i128ToScVal(params.amount, "amount"),
      ],
      { sourcePublicKey: params.customer, ...options },
    );
  }
}

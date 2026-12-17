import {
  BaseGridPayClient,
  GridPayClientConfig,
  WriteInvocationOptions,
  WriteResult,
  addressToScVal,
  assertNonNegativeAmount,
  enumToScVal,
  i128ToScVal,
  stringToScVal,
  u64ToScVal,
} from "./base.js";

export type PaymentCurrency = "XLM" | "USDC" | "USDT" | "BTC" | "ETH";

export interface CreatePaymentParams {
  customer: string;
  merchant: string;
  amount: bigint;
  token: string;
  currency: PaymentCurrency;
  expirationDuration: bigint | number;
  metadata: string;
}

export interface CompletePaymentParams {
  admin: string;
  paymentId: bigint | number;
}

export interface AuthorizePaymentParams {
  customer: string;
  merchant: string;
  token: string;
  maxAmount: bigint;
  expiresAt: bigint | number;
  metadata: string;
}

export interface CapturePaymentParams {
  merchant: string;
  authId: bigint | number;
  captureAmount: bigint;
}

export interface VoidAuthorizationParams {
  caller: string;
  authId: bigint | number;
}

export interface CreateSubscriptionParams {
  customer: string;
  merchant: string;
  amount: bigint;
  token: string;
  currency: PaymentCurrency;
  interval: bigint | number;
  duration: bigint | number;
  maxRetries: bigint | number;
  metadata: string;
  trialPeriodSeconds: bigint | number;
}

export interface OpenStreamingChannelParams {
  customer: string;
  merchant: string;
  token: string;
  deposit: bigint;
  flowRatePerSec: bigint;
  startTs: bigint | number;
  stopTs: bigint | number;
}

export interface PaymentRecord {
  id: bigint;
  customer: string;
  merchant: string;
  amount: bigint;
  token: string;
  status: string;
  [key: string]: unknown;
}

export class PaymentClient extends BaseGridPayClient {
  constructor(config: GridPayClientConfig) {
    super("payment", config);
  }

  async createPayment(
    params: CreatePaymentParams,
    options?: WriteInvocationOptions,
  ): Promise<WriteResult<bigint>> {
    return this.invokeWrite<bigint>(
      "create_payment",
      [
        addressToScVal(params.customer, "customer"),
        addressToScVal(params.merchant, "merchant"),
        i128ToScVal(params.amount, "amount"),
        addressToScVal(params.token, "token"),
        enumToScVal(params.currency),
        u64ToScVal(params.expirationDuration, "expirationDuration"),
        stringToScVal(params.metadata),
      ],
      { sourcePublicKey: params.customer, ...options },
    );
  }

  async completePayment(
    params: CompletePaymentParams,
    options?: WriteInvocationOptions,
  ): Promise<WriteResult<void>> {
    return this.invokeWrite<void>(
      "complete_payment",
      [
        addressToScVal(params.admin, "admin"),
        u64ToScVal(params.paymentId, "paymentId"),
      ],
      { sourcePublicKey: params.admin, ...options },
    );
  }

  async authorizePayment(
    params: AuthorizePaymentParams,
    options?: WriteInvocationOptions,
  ): Promise<WriteResult<bigint>> {
    return this.invokeWrite<bigint>(
      "authorize_payment",
      [
        addressToScVal(params.customer, "customer"),
        addressToScVal(params.merchant, "merchant"),
        addressToScVal(params.token, "token"),
        i128ToScVal(params.maxAmount, "maxAmount"),
        u64ToScVal(params.expiresAt, "expiresAt"),
        stringToScVal(params.metadata),
      ],
      { sourcePublicKey: params.customer, ...options },
    );
  }

  async capturePayment(
    params: CapturePaymentParams,
    options?: WriteInvocationOptions,
  ): Promise<WriteResult<void>> {
    return this.invokeWrite<void>(
      "capture_payment",
      [
        addressToScVal(params.merchant, "merchant"),
        u64ToScVal(params.authId, "authId"),
        i128ToScVal(params.captureAmount, "captureAmount"),
      ],
      { sourcePublicKey: params.merchant, ...options },
    );
  }

  async voidAuthorization(
    params: VoidAuthorizationParams,
    options?: WriteInvocationOptions,
  ): Promise<WriteResult<void>> {
    return this.invokeWrite<void>(
      "void_authorization",
      [
        addressToScVal(params.caller, "caller"),
        u64ToScVal(params.authId, "authId"),
      ],
      { sourcePublicKey: params.caller, ...options },
    );
  }

  async createSubscription(
    params: CreateSubscriptionParams,
    options?: WriteInvocationOptions,
  ): Promise<WriteResult<bigint>> {
    return this.invokeWrite<bigint>(
      "create_subscription",
      [
        addressToScVal(params.customer, "customer"),
        addressToScVal(params.merchant, "merchant"),
        i128ToScVal(params.amount, "amount"),
        addressToScVal(params.token, "token"),
        enumToScVal(params.currency),
        u64ToScVal(params.interval, "interval"),
        u64ToScVal(params.duration, "duration"),
        u64ToScVal(params.maxRetries, "maxRetries"),
        stringToScVal(params.metadata),
        u64ToScVal(params.trialPeriodSeconds, "trialPeriodSeconds"),
      ],
      { sourcePublicKey: params.customer, ...options },
    );
  }

  async openStreamingChannel(
    params: OpenStreamingChannelParams,
    options?: WriteInvocationOptions,
  ): Promise<WriteResult<bigint>> {
    assertNonNegativeAmount(params.deposit, "deposit");
    assertNonNegativeAmount(params.flowRatePerSec, "flowRatePerSec");
    return this.invokeWrite<bigint>(
      "open_streaming_channel",
      [
        addressToScVal(params.customer, "customer"),
        addressToScVal(params.merchant, "merchant"),
        addressToScVal(params.token, "token"),
        i128ToScVal(params.deposit, "deposit"),
        i128ToScVal(params.flowRatePerSec, "flowRatePerSec"),
        u64ToScVal(params.startTs, "startTs"),
        u64ToScVal(params.stopTs, "stopTs"),
      ],
      { sourcePublicKey: params.customer, ...options },
    );
  }

  async getPayment(paymentId: bigint | number): Promise<PaymentRecord> {
    return this.invokeRead<PaymentRecord>("get_payment", [
      u64ToScVal(paymentId, "paymentId"),
    ]);
  }
}

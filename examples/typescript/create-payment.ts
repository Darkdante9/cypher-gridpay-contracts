/**
 * Example: create a payment with the GridPay TypeScript SDK.
 *
 * Run with:
 *   npx tsx examples/typescript/create-payment.ts
 *
 * Required environment variables:
 *   GRIDPAY_CONTRACT_ID        - deployed payments contract ID (C...)
 *   GRIDPAY_SECRET_KEY         - customer signer secret key (S..., SERVER-SIDE ONLY)
 *   GRIDPAY_TOKEN_ID           - Stellar asset contract ID (C...)
 *
 * Optional environment variables:
 *   GRIDPAY_MERCHANT           - merchant address (defaults to signer public key)
 *   GRIDPAY_RPC_URL            - Soroban RPC endpoint (defaults to testnet)
 *   GRIDPAY_NETWORK_PASSPHRASE - network passphrase (defaults to testnet)
 *   GRIDPAY_CURRENCY           - XLM | USDC | USDT | BTC | ETH (defaults to XLM)
 *   GRIDPAY_EXPIRATION_SECONDS - payment expiration duration in seconds (defaults to 3600)
 */
import { Keypair, Networks, TransactionBuilder } from "@stellar/stellar-sdk";
import {
  PaymentClient,
  type PaymentCurrency,
  decodeGridPayError,
} from "@cypher-gridpay/contracts-sdk";

async function main(): Promise<void> {
  const contractId = process.env.GRIDPAY_CONTRACT_ID;
  const secretKey = process.env.GRIDPAY_SECRET_KEY;
  const token = process.env.GRIDPAY_TOKEN_ID;
  if (!contractId || !secretKey || !token) {
    throw new Error(
      "GRIDPAY_CONTRACT_ID, GRIDPAY_SECRET_KEY, and GRIDPAY_TOKEN_ID must be set.",
    );
  }

  const rpcUrl =
    process.env.GRIDPAY_RPC_URL ?? "https://soroban-testnet.stellar.org";
  const networkPassphrase =
    process.env.GRIDPAY_NETWORK_PASSPHRASE ?? Networks.TESTNET;
  const currency = (process.env.GRIDPAY_CURRENCY ?? "XLM") as PaymentCurrency;
  const expirationDuration = Number(
    process.env.GRIDPAY_EXPIRATION_SECONDS ?? "3600",
  );

  const signer = Keypair.fromSecret(secretKey);
  const merchant = process.env.GRIDPAY_MERCHANT ?? signer.publicKey();

  const client = new PaymentClient({
    contractId,
    rpcUrl,
    networkPassphrase,
    publicKey: signer.publicKey(),
    signTransaction: async (xdr) => {
      const tx = TransactionBuilder.fromXDR(xdr, networkPassphrase);
      tx.sign(signer);
      return tx.toXDR();
    },
  });

  const amount = 100_0000000n; // 100.0000000 in 7-decimal stroops

  try {
    const result = await client.createPayment({
      customer: signer.publicKey(),
      merchant,
      amount,
      token,
      currency,
      expirationDuration,
      metadata: "order-example-001",
    });

    console.log("Payment created:");
    console.log("  paymentId:", result.value);
    console.log("  hash:     ", result.hash);
    console.log("  status:   ", result.status);
    console.log("  ledger:   ", result.latestLedger);
  } catch (err) {
    const decoded = decodeGridPayError(err, "payment");
    if (decoded) {
      console.error(
        `GridPay error [${decoded.code}] ${decoded.name}: ${decoded.message}`,
      );
      console.error(`  retryable: ${decoded.retryable}`);
    } else {
      console.error("Unexpected error:", err);
    }
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});

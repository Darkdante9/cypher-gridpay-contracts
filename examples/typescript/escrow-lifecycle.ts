/**
 * Example: create, inspect, and release an escrow with the GridPay TypeScript SDK.
 *
 * Run with:
 *   npx tsx examples/typescript/escrow-lifecycle.ts
 *
 * Required environment variables:
 *   GRIDPAY_ESCROW_CONTRACT_ID - deployed escrow contract ID (C...)
 *   GRIDPAY_SECRET_KEY         - customer signer secret key (S..., SERVER-SIDE ONLY)
 *   GRIDPAY_TOKEN_ID           - Stellar asset contract ID (C...)
 *
 * Optional environment variables:
 *   GRIDPAY_MERCHANT           - merchant address (defaults to signer public key)
 *   GRIDPAY_ADMIN_SECRET_KEY   - admin secret key for releaseEscrow (defaults to signer)
 *   GRIDPAY_RPC_URL            - Soroban RPC endpoint (defaults to testnet)
 *   GRIDPAY_NETWORK_PASSPHRASE - network passphrase (defaults to testnet)
 */
import { Keypair, Networks, TransactionBuilder } from "@stellar/stellar-sdk";
import { EscrowClient, decodeGridPayError } from "@cypher-gridpay/contracts-sdk";

async function main(): Promise<void> {
  const contractId = process.env.GRIDPAY_ESCROW_CONTRACT_ID;
  const secretKey = process.env.GRIDPAY_SECRET_KEY;
  const token = process.env.GRIDPAY_TOKEN_ID;
  if (!contractId || !secretKey || !token) {
    throw new Error(
      "GRIDPAY_ESCROW_CONTRACT_ID, GRIDPAY_SECRET_KEY, and GRIDPAY_TOKEN_ID must be set.",
    );
  }

  const rpcUrl =
    process.env.GRIDPAY_RPC_URL ?? "https://soroban-testnet.stellar.org";
  const networkPassphrase =
    process.env.GRIDPAY_NETWORK_PASSPHRASE ?? Networks.TESTNET;

  const customerSigner = Keypair.fromSecret(secretKey);
  const adminSigner = process.env.GRIDPAY_ADMIN_SECRET_KEY
    ? Keypair.fromSecret(process.env.GRIDPAY_ADMIN_SECRET_KEY)
    : customerSigner;
  const merchant = process.env.GRIDPAY_MERCHANT ?? customerSigner.publicKey();

  const client = new EscrowClient({
    contractId,
    rpcUrl,
    networkPassphrase,
    publicKey: customerSigner.publicKey(),
    signTransaction: async (xdr) => {
      const tx = TransactionBuilder.fromXDR(xdr, networkPassphrase);
      tx.sign(customerSigner);
      return tx.toXDR();
    },
  });

  const now = BigInt(Math.floor(Date.now() / 1000));

  try {
    const created = await client.createEscrow({
      customer: customerSigner.publicKey(),
      merchant,
      amount: 50_0000000n,
      token,
      releaseTimestamp: now + 3600n,
      minHoldPeriod: 300n,
      expiryTimestamp: now + 86400n,
      autoRefundOnExpiry: true,
    });

    const escrowId = created.value;
    console.log("Escrow created:", { escrowId, hash: created.hash });

    const details = await client.getEscrow(escrowId);
    console.log("Escrow state:", details);

    const adminClient = new EscrowClient({
      contractId,
      rpcUrl,
      networkPassphrase,
      publicKey: adminSigner.publicKey(),
      signTransaction: async (xdr) => {
        const tx = TransactionBuilder.fromXDR(xdr, networkPassphrase);
        tx.sign(adminSigner);
        return tx.toXDR();
      },
    });

    const released = await adminClient.releaseEscrow({
      admin: adminSigner.publicKey(),
      escrowId,
      earlyRelease: true,
    });
    console.log("Escrow released:", { status: released.status, hash: released.hash });
  } catch (err) {
    const decoded = decodeGridPayError(err, "escrow");
    if (decoded) {
      console.error(
        `GridPay escrow error [${decoded.code}] ${decoded.name}: ${decoded.message}`,
      );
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

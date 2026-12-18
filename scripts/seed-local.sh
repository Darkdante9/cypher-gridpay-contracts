#!/usr/bin/env bash
# seed-local.sh: deploy and cross-wire the 4 GridPay contracts + local mock USDC
# SAC to a LOCAL STANDALONE network, fund dev accounts, and write both
# local-manifest.json and .env.local.
# Never runs against Testnet/Mainnet: refuses on a matching passphrase.
set -euo pipefail

NETWORK_PASSPHRASE="${NETWORK_PASSPHRASE:-Standalone Network ; February 2017}"
RPC_URL="${RPC_URL:-http://localhost:8001}"
FRIENDBOT_URL="${FRIENDBOT_URL:-http://localhost:8000/friendbot}"
SHARED_DIR="${SHARED_DIR:-./local-shared}"
ENV_LOCAL_FILE="${ENV_LOCAL_FILE:-${SHARED_DIR}/.env.local}"
CORE_DIR="${WASM_DIR_CORE:-core/target/wasm32v1-none/release}"
ORCH_DIR="${WASM_DIR_ORCH:-orchestrator/target/wasm32v1-none/release}"

ADMIN_ID_NAME="gridpay-local-STANDALONE-ONLY"
MERCHANT_ID_NAME="gridpay-local-merchant-STANDALONE-ONLY"
CUSTOMER_ID_NAME="gridpay-local-customer-STANDALONE-ONLY"
RELAYER_ID_NAME="gridpay-local-relayer-STANDALONE-ONLY"
MINT_AMOUNT="${MINT_AMOUNT:-100000000000}" # 10,000 USDC at 7 decimals

case "${NETWORK_PASSPHRASE}" in
  *"Test SDF Network"*|*"Public Global Stellar Network"*)
    echo "[ERROR] Refusing to run: NETWORK_PASSPHRASE is Testnet/Mainnet." >&2; exit 1 ;;
esac
[[ "${NETWORK_PASSPHRASE}" == Standalone\ Network* ]] || {
  echo "[ERROR] Refusing to run: not a Standalone network passphrase." >&2; exit 1; }

command -v stellar >/dev/null || { echo "[ERROR] stellar CLI required" >&2; exit 1; }
for w in "${CORE_DIR}/payment.wasm" "${CORE_DIR}/escrow.wasm" "${CORE_DIR}/refund.wasm" "${ORCH_DIR}/admin.wasm"; do
  [[ -f "$w" ]] || { echo "[ERROR] missing WASM: $w (run 'make build')" >&2; exit 1; }
done

NET=(--rpc-url "${RPC_URL}" --network-passphrase "${NETWORK_PASSPHRASE}")

ensure_funded_identity() {
  local name="$1"
  stellar keys generate "${name}" --fund "${NET[@]}" 2>/dev/null \
    || stellar keys fund "${name}" "${NET[@]}" 2>/dev/null \
    || curl -fsS "${FRIENDBOT_URL}?addr=$(stellar keys address "${name}")" >/dev/null 2>&1 \
    || true
  stellar keys address "${name}"
}

ADMIN_ADDRESS="$(ensure_funded_identity "${ADMIN_ID_NAME}")"
MERCHANT_ADDRESS="$(ensure_funded_identity "${MERCHANT_ID_NAME}")"
CUSTOMER_ADDRESS="$(ensure_funded_identity "${CUSTOMER_ID_NAME}")"
RELAYER_ADDRESS="$(ensure_funded_identity "${RELAYER_ID_NAME}")"
RELAYER_SECRET="$(stellar keys show "${RELAYER_ID_NAME}" 2>/dev/null || true)"
MERCHANT_SECRET="$(stellar keys show "${MERCHANT_ID_NAME}" 2>/dev/null || true)"

deploy() { stellar contract deploy --wasm "$1" --source "${ADMIN_ID_NAME}" "${NET[@]}" | tail -1; }
invoke() { local id="$1"; shift; stellar contract invoke --id "$id" --source "${ADMIN_ID_NAME}" "${NET[@]}" -- "$@"; }

echo "[INFO] Deploying GridPay contracts to local standalone network..."
PAYMENT_ID="$(deploy "${CORE_DIR}/payment.wasm")"
ESCROW_ID="$(deploy "${CORE_DIR}/escrow.wasm")"
REFUND_ID="$(deploy "${CORE_DIR}/refund.wasm")"
ADMIN_ID="$(deploy "${ORCH_DIR}/admin.wasm")"

echo "[INFO] Initializing contracts..."
invoke "${ADMIN_ID}" initialize \
  --admin "${ADMIN_ADDRESS}" \
  --pauser "${ADMIN_ADDRESS}" \
  --payment_contract "${PAYMENT_ID}" \
  --escrow_contract "${ESCROW_ID}" \
  --refund_contract "${REFUND_ID}"
invoke "${PAYMENT_ID}" initialize --admin "${ADMIN_ADDRESS}"
invoke "${ESCROW_ID}" initialize --admin "${ADMIN_ADDRESS}"
invoke "${REFUND_ID}" initialize --admin "${ADMIN_ADDRESS}"

echo "[INFO] Cross-registering peer contract IDs..."
invoke "${REFUND_ID}" set_payment_contract_address \
  --admin "${ADMIN_ADDRESS}" \
  --payment_contract "${PAYMENT_ID}"
invoke "${PAYMENT_ID}" set_escrow_contract \
  --escrow_contract "${ESCROW_ID}" 2>/dev/null \
  || echo "[WARN] payment.set_escrow_contract not exposed on this build; continuing."

echo "[INFO] Deploying local mock USDC Stellar Asset Contract (SAC) and minting test balances..."
USDC_ASSET="USDC:${ADMIN_ADDRESS}"
USDC_TOKEN_ID="$(stellar contract asset deploy \
  --asset "${USDC_ASSET}" \
  --source "${ADMIN_ID_NAME}" \
  "${NET[@]}" | tail -1)"

invoke "${REFUND_ID}" register_refund_token \
  --admin "${ADMIN_ADDRESS}" \
  --token "${USDC_TOKEN_ID}" 2>/dev/null \
  || echo "[WARN] refund.register_refund_token already registered or unavailable; continuing."

for recipient in "${MERCHANT_ADDRESS}" "${CUSTOMER_ADDRESS}" "${RELAYER_ADDRESS}"; do
  invoke "${USDC_TOKEN_ID}" mint --to "${recipient}" --amount "${MINT_AMOUNT}"
done

mkdir -p "${SHARED_DIR}" "$(dirname "${ENV_LOCAL_FILE}")"

cat > "${SHARED_DIR}/local-manifest.json" <<JSON
{
  "network": "standalone",
  "warning": "STANDALONE-ONLY keys. Never reuse on Testnet/Mainnet.",
  "rpc_url": "${RPC_URL}",
  "network_passphrase": "${NETWORK_PASSPHRASE}",
  "accounts": {
    "admin": "${ADMIN_ADDRESS}",
    "merchant": "${MERCHANT_ADDRESS}",
    "customer": "${CUSTOMER_ADDRESS}",
    "relayer": "${RELAYER_ADDRESS}"
  },
  "tokens": {
    "usdc": "${USDC_TOKEN_ID}"
  },
  "contracts": {
    "payment": "${PAYMENT_ID}",
    "escrow": "${ESCROW_ID}",
    "refund": "${REFUND_ID}",
    "admin": "${ADMIN_ID}"
  }
}
JSON

cat > "${ENV_LOCAL_FILE}" <<ENV
# Auto-generated by scripts/seed-local.sh (STANDALONE-ONLY; never commit or reuse on Testnet/Mainnet).
STELLAR_NETWORK=standalone
STELLAR_NETWORK_PASSPHRASE=${NETWORK_PASSPHRASE}
SOROBAN_RPC_URL=${RPC_URL}
CRANK_RPC_URL=${RPC_URL}
RELAYER_RPC_URL=${RPC_URL}
PAYMENT_CONTRACT_ID=${PAYMENT_ID}
ESCROW_CONTRACT_ID=${ESCROW_ID}
REFUND_CONTRACT_ID=${REFUND_ID}
ADMIN_CONTRACT_ID=${ADMIN_ID}
USDC_TOKEN_CONTRACT_ID=${USDC_TOKEN_ID}
GRIDPAY_ADMIN_ADDRESS=${ADMIN_ADDRESS}
GRIDPAY_MERCHANT_ADDRESS=${MERCHANT_ADDRESS}
GRIDPAY_CUSTOMER_ADDRESS=${CUSTOMER_ADDRESS}
GRIDPAY_RELAYER_ADDRESS=${RELAYER_ADDRESS}
CRANK_CHANNEL_SECRETS=${RELAYER_SECRET}
CRANK_MERCHANT_SECRETS=${MERCHANT_SECRET}
RELAYER_CHANNEL_SECRETS=${RELAYER_SECRET}
ENV

echo "[INFO] Wrote ${SHARED_DIR}/local-manifest.json and ${ENV_LOCAL_FILE}"
echo "[INFO] Contracts: payment=${PAYMENT_ID} escrow=${ESCROW_ID} refund=${REFUND_ID} admin=${ADMIN_ID} usdc=${USDC_TOKEN_ID}"

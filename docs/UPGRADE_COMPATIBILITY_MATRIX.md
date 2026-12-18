# Soroban Contract Upgrade Compatibility Matrix & `v1 -> v2` Migration Runbook

This guide is the authoritative operator playbook for upgrading live Cypher GridPay Soroban contracts (`payment`, `escrow`, `refund`, and `admin`) across schema versions. Every `stellar contract` invocation and contract entrypoint below is cross-verified against the Rust implementations in `orchestrator/contracts/admin/src/lib.rs` and `core/contracts/{payment,escrow,refund}/src/lib.rs`.

---

## 1. Cross-Contract Schema Compatibility Matrix

| `admin` Schema | `payment` Schema | `escrow` Schema | `refund` Schema | Supported / Mixed-Version Notes |
| --- | --- | --- | --- | --- |
| `v1` | `v1` | `v1` | `v1` | Baseline initial deployment (`INITIAL_SCHEMA_VERSION = 1`). |
| `v2` | `v1` | `v1` | `v1` | **Safe intermediate state.** `admin` v2 re-validates distinct child contract addresses and pauser role; fully compatible with `v1` children. |
| `v2` | `v2` | `v1` | `v1` | **Safe intermediate state.** `payment` v2 backfills customer, merchant, and paged merchant indexes while preserving all `v1` payment reads. |
| `v2` | `v2` | `v2` | `v1` | **Safe intermediate state.** `escrow` v2 migrates escrow indexes via chunked `migrate_schema_step`; compatible with `refund` v1. |
| `v2` | `v2` | `v2` | `v2` | **Target steady state.** All four contracts report `get_schema_version() == 2`. |
| `v1` | `v2` | `v2` | `v2` | **Not recommended.** Always upgrade and verify `admin` first (or upgrade children in dependency order `payment -> escrow -> refund` after pausing). |
| Any | Downgrade (`v2 -> v1`) | Downgrade (`v2 -> v1`) | Downgrade (`v2 -> v1`) | **Forbidden.** `AdminContract::execute_upgrade` rejects `post_schema_version < pre_schema_version` with `Error::PostUpgradeVerificationFailed`, and `migrate_schema` rejects `current >= target_version` with `SchemaAlreadyAtTarget`. |

### Required Upgrade Order

1. **`admin` orchestrator** (validates child topology and hosts timelocked multisig upgrade governance)
2. **`payment` contract** (upstream producer of payment records)
3. **`escrow` contract** (depends on payment references)
4. **`refund` contract** (downstream consumer of payment/escrow state)

> **Important Soroban constraint (`orchestrator/contracts/admin/src/lib.rs`):** Soroban only permits a contract to replace its own WASM via `env.deployer().update_current_contract_wasm(...)`. `AdminContract::execute_upgrade` enforces `proposal.contract_address == env.current_contract_address()` (otherwise returning `Error::InvalidUpgradeTarget`) and requires `TargetNotPaused` guard compliance (`globally_paused == true`) whenever `run_migration_target` is `Some(...)`.

---

## 2. Pre-Upgrade Checklist & State-Hash Checkpointing

Before modifying any contract on Testnet or Mainnet, record an immutable pre-upgrade checkpoint:

```bash
export NETWORK="testnet"              # or "mainnet" after canary passes
export ADMIN_SOURCE="admin-signer"    # Stellar CLI identity alias
export PAUSER_SOURCE="pauser-signer"  # Emergency pauser identity alias
export ADMIN_ID="C..."
export PAYMENT_ID="C..."
export ESCROW_ID="C..."
export REFUND_ID="C..."
export CHECKPOINT_DIR="upgrade-checkpoints/$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$CHECKPOINT_DIR"

# 1. Capture current system status and schema versions across all 4 contracts
stellar contract invoke --id "$ADMIN_ID"   --network "$NETWORK" -- get_system_status  > "$CHECKPOINT_DIR/pre-system-status.json"
stellar contract invoke --id "$ADMIN_ID"   --network "$NETWORK" -- get_schema_version > "$CHECKPOINT_DIR/pre-admin-version.txt"
stellar contract invoke --id "$PAYMENT_ID" --network "$NETWORK" -- get_schema_version > "$CHECKPOINT_DIR/pre-payment-version.txt"
stellar contract invoke --id "$ESCROW_ID"  --network "$NETWORK" -- get_schema_version > "$CHECKPOINT_DIR/pre-escrow-version.txt"
stellar contract invoke --id "$REFUND_ID"  --network "$NETWORK" -- get_schema_version > "$CHECKPOINT_DIR/pre-refund-version.txt"

# 2. Dry-run schema migrations to estimate record counts and gas before pausing
stellar contract invoke --id "$PAYMENT_ID" --network "$NETWORK" -- dry_run_migrate_schema --target_version 2 > "$CHECKPOINT_DIR/pre-payment-dryrun.json"
stellar contract invoke --id "$REFUND_ID"  --network "$NETWORK" -- dry_run_migrate_schema --target_version 2 > "$CHECKPOINT_DIR/pre-refund-dryrun.json"
stellar contract invoke --id "$ESCROW_ID"  --network "$NETWORK" -- get_migration_status > "$CHECKPOINT_DIR/pre-escrow-migration-status.json"

# 3. Compute deterministic pre-upgrade state checkpoint digest
sha256sum "$CHECKPOINT_DIR"/pre-* | tee "$CHECKPOINT_DIR/PRE_UPGRADE_SHA256SUMS.txt"
```

---

## 3. End-to-End `v1 -> v2` Worked Upgrade Playbook

### Step 1: Build Reproducible WASM Artifacts & Verify SHA-256

```bash
# Build core contracts (payment, escrow, refund)
(cd core && make build)

# Build orchestrator contract (admin)
(cd orchestrator && make build)

# Verify WASM size budgets (<= 256 KB per contract) and record SHA-256 provenance
sha256sum \
  core/target/wasm32v1-none/release/payment.wasm \
  core/target/wasm32v1-none/release/escrow.wasm \
  core/target/wasm32v1-none/release/refund.wasm \
  orchestrator/target/wasm32v1-none/release/admin.wasm \
  | tee "$CHECKPOINT_DIR/WASM_SHA256SUMS.txt"
```

### Step 2: Install (Upload) Target WASM Bytes to the Network

```bash
ADMIN_WASM_HASH=$(stellar contract install \
  --wasm orchestrator/target/wasm32v1-none/release/admin.wasm \
  --source "$ADMIN_SOURCE" \
  --network "$NETWORK")

echo "Installed Admin v2 WASM hash: $ADMIN_WASM_HASH"
# Confirm the installed hash matches the local SHA-256 digest from Step 1
grep "$ADMIN_WASM_HASH" "$CHECKPOINT_DIR/WASM_SHA256SUMS.txt"
```

### Step 3: Verify Governance Timelock & Queue Multisig Upgrade Proposal

```bash
# Optional: confirm or configure upgrade timelock (seconds) and approval quorum
stellar contract invoke \
  --id "$ADMIN_ID" \
  --source "$ADMIN_SOURCE" \
  --network "$NETWORK" \
  -- configure_upgrade \
  --admin "$ADMIN_ADDR" \
  --timelock_period 86400 \
  --required_approvals 2

# Propose upgrade for AdminContract v1 -> v2 (returns numeric proposal_id)
PROPOSAL_ID=$(stellar contract invoke \
  --id "$ADMIN_ID" \
  --source "$ADMIN_SOURCE" \
  --network "$NETWORK" \
  -- propose_upgrade \
  --admin "$ADMIN_ADDR" \
  --contract_address "$ADMIN_ID" \
  --new_wasm_hash "$ADMIN_WASM_HASH" \
  --expected_post_schema_version 2 \
  --run_migration_target 2)

echo "Queued upgrade proposal ID: $PROPOSAL_ID"

# Collect required approvals from multisig signers
stellar contract invoke \
  --id "$ADMIN_ID" \
  --source "$ADMIN_SOURCE" \
  --network "$NETWORK" \
  -- approve_upgrade \
  --admin "$ADMIN_ADDR" \
  --proposal_id "$PROPOSAL_ID"

# Inspect proposal state (proposed_at, timelock_period, expires_at, approvals)
stellar contract invoke \
  --id "$ADMIN_ID" \
  --network "$NETWORK" \
  -- get_upgrade_proposal \
  --proposal_id "$PROPOSAL_ID"
```

### Step 4: Wait for Timelock Expiry & Verify Peer Compatibility

Wait until `ledger_timestamp >= proposed_at + timelock_period` and strictly before `expires_at`, then verify peer health and schema compatibility before pausing:

```bash
# Confirm all three child contracts are reachable, distinct, and reporting expected schema versions
stellar contract invoke --id "$ADMIN_ID"   --network "$NETWORK" -- get_system_status
stellar contract invoke --id "$PAYMENT_ID" --network "$NETWORK" -- get_schema_version
stellar contract invoke --id "$ESCROW_ID"  --network "$NETWORK" -- get_schema_version
stellar contract invoke --id "$REFUND_ID"  --network "$NETWORK" -- get_schema_version
```

### Step 5: Pause Contracts Before Schema-Migrating Execution

Because `AdminContract::execute_upgrade` rejects unpaused schema-migrating upgrades with `Error::TargetNotPaused`, pause the contracts before executing:

```bash
stellar contract invoke \
  --id "$ADMIN_ID" \
  --source "$PAUSER_SOURCE" \
  --network "$NETWORK" \
  -- emergency_pause_all \
  --pauser "$PAUSER_ADDR" \
  --reason "Scheduled v1->v2 schema upgrade (proposal $PROPOSAL_ID)"
```

### Step 6: Execute Timelocked Upgrade

```bash
stellar contract invoke \
  --id "$ADMIN_ID" \
  --source "$ADMIN_SOURCE" \
  --network "$NETWORK" \
  -- execute_upgrade \
  --admin "$ADMIN_ADDR" \
  --proposal_id "$PROPOSAL_ID"
```

`execute_upgrade` atomically verifies:
1. Proposal is unexecuted, past `timelock_period`, unexpired (`<= expires_at`), and meets `required_approvals`.
2. Target contract reports `globally_paused == true` when `run_migration_target` is set.
3. Installed WASM hash returned by `upgrade` matches `proposal.expected_wasm_hash`.
4. `migrate_schema` succeeds and `get_schema_version()` equals `expected_post_schema_version` (`>= pre_schema_version`).
5. Post-upgrade health probe (`get_pause_state`) succeeds and `UpgradeVerified` event is emitted.

### Step 7: Run Chunked `migrate_schema_step` Cursor Loop for Child Contracts

For large datasets on `payment`, `escrow`, and `refund`, execute bounded batches with `migrate_schema_step(admin, batch_size)` until `completed == true` before finalizing the schema version:

```bash
run_chunked_migration() {
  local contract_id="$1"
  local label="$2"
  local batch_size="${3:-50}"

  echo "Starting chunked migration for $label ($contract_id), batch_size=$batch_size"
  while true; do
    cursor_json=$(stellar contract invoke \
      --id "$contract_id" \
      --source "$ADMIN_SOURCE" \
      --network "$NETWORK" \
      -- migrate_schema_step \
      --admin "$ADMIN_ADDR" \
      --batch_size "$batch_size")

    echo "[$label] cursor: $cursor_json"
    completed=$(echo "$cursor_json" | jq -r '.completed // .is_complete // false')
    if [ "$completed" = "true" ]; then
      echo "[$label] chunked migration completed."
      break
    fi
  done
}

run_chunked_migration "$PAYMENT_ID" "payment" 50
run_chunked_migration "$ESCROW_ID"  "escrow"  50
run_chunked_migration "$REFUND_ID"  "refund"  50

# Confirm escrow migration status and finalize schema version if required
stellar contract invoke --id "$ESCROW_ID" --network "$NETWORK" -- get_migration_status
```

### Step 8: Post-Upgrade State Checkpoint, Unpause & Canary Smoke Probes

```bash
# Capture post-upgrade checkpoint
stellar contract invoke --id "$ADMIN_ID"   --network "$NETWORK" -- get_system_status  > "$CHECKPOINT_DIR/post-system-status.json"
stellar contract invoke --id "$ADMIN_ID"   --network "$NETWORK" -- get_schema_version > "$CHECKPOINT_DIR/post-admin-version.txt"
stellar contract invoke --id "$PAYMENT_ID" --network "$NETWORK" -- get_schema_version > "$CHECKPOINT_DIR/post-payment-version.txt"
stellar contract invoke --id "$ESCROW_ID"  --network "$NETWORK" -- get_schema_version > "$CHECKPOINT_DIR/post-escrow-version.txt"
stellar contract invoke --id "$REFUND_ID"  --network "$NETWORK" -- get_schema_version > "$CHECKPOINT_DIR/post-refund-version.txt"
sha256sum "$CHECKPOINT_DIR"/post-* | tee "$CHECKPOINT_DIR/POST_UPGRADE_SHA256SUMS.txt"

# Unpause in dependency order (or unpause all after verification)
stellar contract invoke \
  --id "$ADMIN_ID" \
  --source "$PAUSER_SOURCE" \
  --network "$NETWORK" \
  -- emergency_unpause_all \
  --pauser "$PAUSER_ADDR"

# Run Testnet canary smoke probes before promoting the exact same WASM hashes to Mainnet
CANARY_RPC_URL="https://soroban-testnet.stellar.org" \
CANARY_NETWORK_PASSPHRASE="Test SDF Network ; September 2015" \
CANARY_SECRET_KEY="$CANARY_SECRET_KEY" \
CANARY_PAYMENT_CONTRACT="$PAYMENT_ID" \
CANARY_ESCROW_CONTRACT="$ESCROW_ID" \
CANARY_REFUND_CONTRACT="$REFUND_ID" \
CANARY_ADMIN_CONTRACT="$ADMIN_ID" \
  ./scripts/canary-smoke-probes.sh
```

---

## 4. Abort & Rollback Decision Tree

If any pre-flight check, migration batch, or post-upgrade probe fails, follow this decision tree immediately:

| Failure Stage | Symptom / Error | Required Operator Action |
| --- | --- | --- |
| **Before `execute_upgrade`** | Hash mismatch, missing approvals, or `get_system_status` unhealthy | **Abort.** Do not execute the proposal; let it expire past `expires_at` and leave contracts untouched. |
| **During `execute_upgrade`** | `TargetNotPaused`, `UpgradeTimelockNotExpired`, `PostUpgradeVerificationFailed`, or `SchemaMigrationFailed` | **Transaction atomically reverted.** Contract remains on `v1` WASM and `v1` schema. Investigate root cause on Testnet before re-proposing. |
| **During `migrate_schema_step`** | Single batch fails on corrupted or archived persistent entry | **Keep contracts paused.** Restore any archived persistent entries (see [`STORAGE_RESTORATION.md`](./STORAGE_RESTORATION.md)), verify the entry, and re-run `migrate_schema_step` (resumes idempotently from the saved cursor). |
| **After unpause (`canary-smoke-probes.sh` fails)** | Any synthetic payment, escrow, refund, or `get_system_status` probe fails | **Immediate containment:** invoke `emergency_pause_all` (or `emergency_pause_target` with `cascade_dependents=true`) via `PAUSER_SOURCE`. Do **not** attempt a schema downgrade (`v2 -> v1`); instead queue a forward-fix `v2.1` WASM hotfix (same schema version `expected_post_schema_version = 2`, `run_migration_target = None`) and validate on Testnet canary before unpausing. |

---

## Related Documentation

- [Deployment Guide](./DEPLOYMENT.md) — initial contract build, deployment order, and verification
- [Storage Schema Versioning](./STORAGE_VERSIONING.md) — storage key inventory and migration invariants
- [Storage Restoration & Archival Recovery](./STORAGE_RESTORATION.md) — restoring archived persistent keys prior to migration
- [Operational Runbook](./OPERATIONAL_RUNBOOK.md) — day-2 incident containment and emergency pause procedures

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  computeVoteCommitment,
  commitmentToHex,
  generateSalt,
  bytesToHex,
  hexToBytes,
  encryptSalt,
  decryptSalt,
  buildRecoveryFile,
  serializeRecoveryFile,
  parseRecoveryFile,
  type VoteChoice,
} from "../../utils/commitRevealCrypto";

/**
 * CommitRevealVoter
 *
 * Implements the two-phase commit-reveal blind voting flow for arbitrators.
 *
 * Phase 1 (Commit):
 *   - Generate a cryptographically random 32-byte salt via crypto.getRandomValues
 *   - Compute the XDR-compatible SHA-256 commitment matching the Soroban contract
 *   - Prompt the arbitrator to export/encrypt a local reveal backup
 *   - Submit the commit transaction
 *
 * Phase 2 (Reveal):
 *   - Alert when the reveal window opens
 *   - Block reveal submissions before the commit phase closes or after the reveal deadline
 *
 * Security invariants:
 *   - Reveal salts are stored encrypted in IndexedDB (keyed via wallet signature derivation)
 *   - A downloadable JSON recovery file is offered
 *   - Losing the salt before reveal causes slashing
 *   - Only active panel members may vote; others see a read-only view
 */

export interface ArbitrationPanelMember {
  address: string;
  role?: string;
}

export interface CommitRevealVoterProps {
  /** The case being arbitrated. */
  caseId: string;
  /** Connected wallet address. */
  walletAddress: string | null;
  /** Panel members returned by get_arbitration_panel(case_id). */
  panel?: ArbitrationPanelMember[];
  /** Optional explicit phase override (used by ArbitratorWorkbench). */
  phase?: "commit" | "reveal";
  /** Optional current timestamp override (seconds) for deterministic testing. */
  now?: number;
  /** Unix timestamp (seconds) when the commit phase closes. */
  commitDeadline: number;
  /** Unix timestamp (seconds) when the reveal phase opens. */
  revealStart?: number;
  /** Unix timestamp (seconds) when the reveal phase closes. */
  revealDeadline: number;
  /** Existing committed vote, if any (from contract state). */
  existingCommitment?: string | null;
  /** Whether the arbitrator has already revealed. */
  hasRevealed?: boolean;
  /** Function to derive the encryption key from a wallet signature. */
  deriveEncryptionKey?: (walletAddress: string) => Promise<CryptoKey>;
  /** Submits the commit transaction. Returns the tx hash. */
  onSubmitCommit?: (params: {
    caseId: string;
    commitment: string;
  }) => Promise<string>;
  /** Submits the reveal transaction. Returns the tx hash. */
  onSubmitReveal?: (params: {
    caseId: string;
    choice: VoteChoice;
    salt: string;
  }) => Promise<string>;
  /** Optional callback when a vote is committed. */
  onCommitted?: (txHash: string) => void;
  /** Optional callback when a vote is revealed. */
  onRevealed?: (txHash: string) => void;
}

type Phase = "commit" | "awaiting-reveal" | "reveal" | "closed";

const VOTE_CHOICES: { value: VoteChoice; label: string }[] = [
  { value: 0, label: "Refund Claimant" },
  { value: 1, label: "Deny Claim" },
  { value: 2, label: "Split" },
];

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

function formatCountdown(targetSeconds: number): string {
  const diff = targetSeconds - nowSeconds();
  if (diff <= 0) return "expired";
  const d = Math.floor(diff / 86400);
  const h = Math.floor((diff % 86400) / 3600);
  const m = Math.floor((diff % 3600) / 60);
  const s = diff % 60;
  const parts: string[] = [];
  if (d > 0) parts.push(`${d}d`);
  if (h > 0) parts.push(`${h}h`);
  if (m > 0) parts.push(`${m}m`);
  parts.push(`${s}s`);
  return parts.join(" ");
}

function normalizeAddress(addr: string | null | undefined): string {
  return (addr ?? "").trim().toUpperCase();
}

export const CommitRevealVoter: React.FC<CommitRevealVoterProps> = ({
  caseId,
  walletAddress,
  panel = [],
  phase: phaseOverride,
  now: externalNow,
  commitDeadline,
  revealStart: revealStartProp,
  revealDeadline,
  existingCommitment,
  hasRevealed = false,
  deriveEncryptionKey,
  onSubmitCommit,
  onSubmitReveal,
  onCommitted,
  onRevealed,
}) => {
  const revealStart = revealStartProp ?? commitDeadline;
  const [tick, setTick] = useState<number>(() => externalNow ?? nowSeconds());
  const [choice, setChoice] = useState<VoteChoice>(0);
  const [salt, setSalt] = useState<string | null>(null);
  const [commitment, setCommitment] = useState<string | null>(
    existingCommitment ?? null
  );
  const [backupExported, setBackupExported] = useState<boolean>(false);
  const [saltMatchesCommitment, setSaltMatchesCommitment] = useState<boolean>(
    !existingCommitment
  );
  const [busy, setBusy] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [revealAlertShown, setRevealAlertShown] = useState<boolean>(false);

  const encryptionKeyRef = useRef<CryptoKey | null>(null);

  // Tick every second for countdowns / phase transitions (unless externally controlled).
  useEffect(() => {
    if (typeof externalNow === "number") {
      setTick(externalNow);
      return;
    }
    const id = window.setInterval(() => setTick(nowSeconds()), 1000);
    return () => window.clearInterval(id);
  }, [externalNow]);

  const isPanelist = useMemo(() => {
    if (!walletAddress) return false;
    if (panel.length === 0) return true;
    const target = normalizeAddress(walletAddress);
    return panel.some((m) => normalizeAddress(m.address) === target);
  }, [panel, walletAddress]);

  const phase: Phase = useMemo(() => {
    if (tick >= revealDeadline) return "closed";
    if (phaseOverride === "reveal" && tick >= commitDeadline) return "reveal";
    if (tick < commitDeadline) return "commit";
    if (tick < revealStart) return "awaiting-reveal";
    if (tick < revealDeadline) return "reveal";
    return "closed";
  }, [tick, commitDeadline, revealStart, revealDeadline, phaseOverride]);

  const commitPhaseOpen = phase === "commit";
  const revealPhaseOpen = phase === "reveal";

  // Alert when the reveal window opens.
  useEffect(() => {
    if (
      phase === "reveal" &&
      !revealAlertShown &&
      commitment &&
      !hasRevealed
    ) {
      setRevealAlertShown(true);
      setStatus(
        "The reveal window is now open. Reveal your vote before the deadline."
      );
    }
  }, [phase, revealAlertShown, commitment, hasRevealed]);

  const ensureEncryptionKey = useCallback(async (): Promise<CryptoKey> => {
    if (encryptionKeyRef.current) return encryptionKeyRef.current;
    if (!walletAddress) throw new Error("Wallet not connected");
    if (!deriveEncryptionKey) throw new Error("Encryption key derivation unavailable");
    const key = await deriveEncryptionKey(walletAddress);
    encryptionKeyRef.current = key;
    return key;
  }, [walletAddress, deriveEncryptionKey]);

  const handleGenerateCommitment = useCallback(async () => {
    setError(null);
    setStatus(null);
    if (!walletAddress) {
      setError("Wallet not connected.");
      return;
    }
    try {
      const saltBytes = generateSalt();
      const digest = await computeVoteCommitment({
        caseId,
        arbitrator: walletAddress,
        vote: choice,
        salt: saltBytes,
      });
      setSalt(bytesToHex(saltBytes));
      setCommitment(commitmentToHex(digest));
      setSaltMatchesCommitment(true);
      setBackupExported(false);
      setStatus(
        "Commitment generated. Export your encrypted reveal backup before committing — losing the salt causes slashing."
      );
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Failed to generate commitment"
      );
    }
  }, [caseId, walletAddress, choice]);

  const handleExportBackup = useCallback(async () => {
    setError(null);
    if (!salt || !commitment) {
      setError("Generate a commitment before exporting a backup.");
      return;
    }
    if (!walletAddress) {
      setError("Wallet not connected.");
      return;
    }
    try {
      const key = await ensureEncryptionKey();
      const record = await encryptSalt(hexToBytes(salt), key, {
        caseId: String(caseId),
        arbitrator: walletAddress,
      });
      const recoveryFile = buildRecoveryFile(walletAddress, [record]);
      const json = serializeRecoveryFile(recoveryFile);
      if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
        const blob = new Blob([json], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `reveal-backup-${caseId}.json`;
        a.click();
        URL.revokeObjectURL(url);
      }
      setBackupExported(true);
      setStatus(
        "Encrypted reveal backup exported. Keep it safe."
      );
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Failed to export reveal backup"
      );
    }
  }, [salt, commitment, walletAddress, caseId, ensureEncryptionKey]);

  const handleCommit = useCallback(async () => {
    setError(null);
    setStatus(null);
    if (!isPanelist) {
      setError("Connected wallet is not an active panel member.");
      return;
    }
    if (!commitPhaseOpen) {
      setError("The commit phase is closed.");
      return;
    }
    if (!salt || !commitment) {
      setError("Generate a commitment first.");
      return;
    }
    if (!backupExported) {
      setError(
        "Export your encrypted reveal backup before committing. Losing the salt causes slashing."
      );
      return;
    }
    setBusy(true);
    try {
      const txHash = onSubmitCommit
        ? await onSubmitCommit({ caseId, commitment })
        : "pending";
      setStatus(`Commit submitted: ${txHash}`);
      onCommitted?.(txHash);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Commit transaction failed");
    } finally {
      setBusy(false);
    }
  }, [
    isPanelist,
    commitPhaseOpen,
    salt,
    commitment,
    backupExported,
    onSubmitCommit,
    caseId,
    onCommitted,
  ]);

  const handleReveal = useCallback(async () => {
    setError(null);
    setStatus(null);
    if (!isPanelist) {
      setError("Connected wallet is not an active panel member.");
      return;
    }
    if (phase === "commit" || phase === "awaiting-reveal") {
      setError("The commit phase has not closed yet. Reveal is not allowed.");
      return;
    }
    if (phase === "closed" || tick >= revealDeadline) {
      setError("The reveal deadline has passed. Reveal is no longer allowed.");
      return;
    }
    if (!revealPhaseOpen) {
      setError("The reveal window is not open.");
      return;
    }
    if (!salt || !commitment || !walletAddress) {
      setError(
        "No reveal salt available. Import your encrypted backup to reveal."
      );
      return;
    }
    if (!saltMatchesCommitment) {
      setError("Loaded salt does not match the previously submitted commitment.");
      return;
    }
    const digest = await computeVoteCommitment({
      caseId,
      arbitrator: walletAddress,
      vote: choice,
      salt: hexToBytes(salt),
    });
    const recomputed = commitmentToHex(digest);
    const expected = existingCommitment ?? commitment;
    if (recomputed !== expected) {
      setSaltMatchesCommitment(false);
      setError("Loaded salt does not match the previously submitted commitment.");
      return;
    }
    setBusy(true);
    try {
      const txHash = onSubmitReveal
        ? await onSubmitReveal({ caseId, choice, salt })
        : "pending";
      setStatus(`Reveal submitted: ${txHash}`);
      onRevealed?.(txHash);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Reveal transaction failed");
    } finally {
      setBusy(false);
    }
  }, [
    isPanelist,
    phase,
    tick,
    revealDeadline,
    revealPhaseOpen,
    salt,
    commitment,
    onSubmitReveal,
    caseId,
    walletAddress,
    choice,
    existingCommitment,
    onRevealed,
  ]);

  const handleImportBackup = useCallback(
    async (file: File) => {
      setError(null);
      setStatus(null);
      if (!walletAddress) {
        setError("Wallet not connected.");
        return;
      }
      try {
        const text = await file.text();
        const recoveryFile = parseRecoveryFile(text);
        const record = recoveryFile.records.find(
          (r) =>
            r.caseId === String(caseId) &&
            normalizeAddress(r.arbitrator) === normalizeAddress(walletAddress)
        );
        if (!record) {
          setError("Backup does not contain a record for this case and wallet.");
          return;
        }
        const key = await ensureEncryptionKey();
        const saltBytes = await decryptSalt(record, key);
        const saltHex = bytesToHex(saltBytes);
        const expected = existingCommitment ?? commitment;
        if (expected) {
          // Validate that the loaded salt matches the committed hash for at least one valid vote choice
          let matchedChoice: VoteChoice | null = null;
          for (const candidate of [0, 1, 2] as VoteChoice[]) {
            const digest = await computeVoteCommitment({
              caseId,
              arbitrator: walletAddress,
              vote: candidate,
              salt: saltBytes,
            });
            if (commitmentToHex(digest) === expected) {
              matchedChoice = candidate;
              break;
            }
          }
          if (matchedChoice === null) {
            setSalt(null);
            setSaltMatchesCommitment(false);
            setError("Loaded salt does not match the previously submitted commitment.");
            return;
          }
          setChoice(matchedChoice);
        }
        setSalt(saltHex);
        setSaltMatchesCommitment(true);
        setBackupExported(true);
        setStatus("Reveal backup imported successfully.");
      } catch (e) {
        setError(
          e instanceof Error ? e.message : "Failed to import reveal backup"
        );
      }
    },
    [walletAddress, caseId, ensureEncryptionKey, existingCommitment, commitment]
  );

  const phaseLabel = useMemo(() => {
    switch (phase) {
      case "commit":
        return `Commit phase — closes in ${formatCountdown(commitDeadline)}`;
      case "awaiting-reveal":
        return `Commit closed — reveal opens in ${formatCountdown(revealStart)}`;
      case "reveal":
        return `Reveal phase — closes in ${formatCountdown(revealDeadline)}`;
      case "closed":
        return "Voting closed";
      default:
        return "";
    }
  }, [phase, commitDeadline, revealStart, revealDeadline]);

  // Read-only view for non-panelists.
  if (!isPanelist) {
    return (
      <section
        className="commit-reveal-voter commit-reveal-voter--readonly"
        aria-label="Commit-reveal voting (read-only)"
        data-testid="commit-reveal-voter-readonly"
      >
        <header className="commit-reveal-voter__header">
          <h3>Commit-Reveal Voting</h3>
          <span className="commit-reveal-voter__badge">Read-only</span>
        </header>
        <p className="commit-reveal-voter__notice">
          Your connected wallet is not an active member of the arbitration
          panel for this case. Voting controls are disabled.
        </p>
        <dl className="commit-reveal-voter__meta">
          <dt>Case</dt>
          <dd>{caseId}</dd>
          <dt>Phase</dt>
          <dd>{phaseLabel}</dd>
          <dt>Commitment</dt>
          <dd>{existingCommitment ?? "—"}</dd>
        </dl>
      </section>
    );
  }

  return (
    <section
      className="commit-reveal-voter"
      aria-label="Commit-reveal voting"
      data-testid="commit-reveal-voter"
    >
      <header className="commit-reveal-voter__header">
        <h3>Commit-Reveal Voting</h3>
        <span
          className={`commit-reveal-voter__phase commit-reveal-voter__phase--${phase}`}
        >
          {phaseLabel}
        </span>
      </header>

      {status && (
        <div className="commit-reveal-voter__status" role="status">
          {status}
        </div>
      )}
      {error && (
        <div className="commit-reveal-voter__error" role="alert">
          {error}
        </div>
      )}

      {/* Phase 1: Commit */}
      <fieldset
        className="commit-reveal-voter__phase-block"
        disabled={!commitPhaseOpen || busy || !!existingCommitment}
      >
        <legend>Phase 1 — Commit</legend>

        <label className="commit-reveal-voter__field">
          <span>Vote choice</span>
          <select
            value={choice}
            onChange={(e) => {
              setChoice(Number(e.target.value) as VoteChoice);
              setSalt(null);
              setCommitment(null);
              setBackupExported(false);
            }}
            disabled={!commitPhaseOpen || busy || !!existingCommitment}
          >
            {VOTE_CHOICES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </label>

        <div className="commit-reveal-voter__actions">
          <button
            type="button"
            onClick={handleGenerateCommitment}
            disabled={!commitPhaseOpen || busy || !!existingCommitment}
          >
            Generate Commitment
          </button>
          <button
            type="button"
            onClick={handleExportBackup}
            disabled={!salt || !commitment || busy}
          >
            Export Encrypted Backup
          </button>
          <button
            type="button"
            onClick={handleCommit}
            disabled={
              !commitPhaseOpen ||
              busy ||
              !salt ||
              !commitment ||
              !backupExported ||
              !!existingCommitment
            }
          >
            {busy ? "Submitting…" : "Submit Commit"}
          </button>
        </div>

        {commitment && (
          <div className="commit-reveal-voter__commitment">
            <span>Commitment:</span>
            <code>{commitment}</code>
          </div>
        )}
        {!backupExported && salt && (
          <p className="commit-reveal-voter__warning" role="alert">
            Export your encrypted reveal backup before committing. Losing the
            salt before reveal causes slashing.
          </p>
        )}
      </fieldset>

      {/* Phase 2: Reveal */}
      <fieldset
        className="commit-reveal-voter__phase-block"
        disabled={!revealPhaseOpen || busy || hasRevealed}
      >
        <legend>Phase 2 — Reveal</legend>

        {phase === "commit" && (
          <p className="commit-reveal-voter__notice">
            Reveal is disabled until the commit phase closes.
          </p>
        )}
        {phase === "awaiting-reveal" && (
          <p className="commit-reveal-voter__notice">
            Commit phase closed. Reveal opens in{" "}
            {formatCountdown(revealStart)}.
          </p>
        )}
        {phase === "closed" && (
          <p className="commit-reveal-voter__notice">
            The reveal deadline has passed. Reveal is no longer allowed.
          </p>
        )}

        <label className="commit-reveal-voter__field">
          <span>Import reveal backup</span>
          <input
            type="file"
            accept="application/json,.json"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleImportBackup(file);
              e.target.value = "";
            }}
            disabled={busy}
          />
        </label>

        <div className="commit-reveal-voter__actions">
          <button
            type="button"
            onClick={handleReveal}
            disabled={
              !revealPhaseOpen ||
              busy ||
              !salt ||
              !commitment ||
              !saltMatchesCommitment ||
              hasRevealed
            }
          >
            {busy ? "Submitting…" : "Submit Reveal"}
          </button>
        </div>

        {hasRevealed && (
          <p className="commit-reveal-voter__notice">
            Your vote has already been revealed.
          </p>
        )}
      </fieldset>
    </section>
  );
};

export default CommitRevealVoter;

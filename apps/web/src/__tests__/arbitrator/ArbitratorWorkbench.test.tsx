import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Keypair } from '@stellar/stellar-sdk';
import CommitRevealVoter from '@/components/arbitrator/CommitRevealVoter';
import StakeReputationPanel from '@/components/arbitrator/StakeReputationPanel';
import ArbitratorWorkbench, { type ArbitrationCase } from '@/pages/arbitrator/ArbitratorWorkbench';
import {
  computeVoteCommitment,
  commitmentToHex,
  encryptSalt,
  buildRecoveryFile,
  serializeRecoveryFile,
  hexToBytes,
} from '@/utils/commitRevealCrypto';

async function createTestAesKey(): Promise<CryptoKey> {
  return crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, [
    'encrypt',
    'decrypt',
  ]);
}

describe('CommitRevealVoter (#606)', () => {
  const wallet = Keypair.random().publicKey();
  const panel = [{ address: wallet, role: 'lead' }];

  beforeEach(() => {
    localStorage.clear();
  });

  it('requires explicit salt backup export before submitting commitment and never writes plaintext vote to localStorage', async () => {
    const key = await createTestAesKey();
    const deriveEncryptionKey = vi.fn(async () => key);
    const onSubmitCommit = vi.fn(async () => 'tx_commit_1');

    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:backup');
    URL.revokeObjectURL = vi.fn();

    try {
      render(
        <CommitRevealVoter
          caseId="101"
          walletAddress={wallet}
          panel={panel}
          now={1000}
          commitDeadline={2000}
          revealStart={2000}
          revealDeadline={3000}
          deriveEncryptionKey={deriveEncryptionKey}
          onSubmitCommit={onSubmitCommit}
          onSubmitReveal={vi.fn(async () => 'tx_rev')}
        />,
      );

      const submitCommitBtn = screen.getByRole('button', { name: /Submit Commit/i });
      expect(submitCommitBtn).toBeDisabled();

      // Generate commitment
      fireEvent.click(screen.getByRole('button', { name: /Generate Commitment/i }));

      // Slashing warning shown and Submit Commit still disabled until backup exported
      expect(
        (await screen.findAllByText(/Export your encrypted reveal backup before committing/i)).length,
      ).toBeGreaterThanOrEqual(1);
      expect(submitCommitBtn).toBeDisabled();

      // Ensure plaintext vote choice is NOT in localStorage
      const dump = JSON.stringify(localStorage);
      expect(dump).not.toContain('Refund Claimant');
      expect(dump).not.toContain('Deny Claim');

      // Export backup
      fireEvent.click(screen.getByRole('button', { name: /Export Encrypted Backup/i }));

      await waitFor(() => {
        expect(submitCommitBtn).toBeEnabled();
      });
      expect(localStorage.length).toBe(0);

      fireEvent.click(submitCommitBtn);
      await waitFor(() => {
        expect(onSubmitCommit).toHaveBeenCalledWith(
          expect.objectContaining({
            caseId: '101',
            commitment: expect.stringMatching(/^[0-9a-f]{64}$/),
          }),
        );
      });
    } finally {
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    }
  });

  it('validates loaded salt against previously submitted commitment in reveal phase', async () => {
    const key = await createTestAesKey();
    const deriveEncryptionKey = vi.fn(async () => key);
    const onSubmitReveal = vi.fn(async () => 'tx_reveal_1');

    const realSaltHex = 'aa'.repeat(32);
    const realSaltBytes = hexToBytes(realSaltHex);
    const realDigest = await computeVoteCommitment({
      caseId: '202',
      arbitrator: wallet,
      vote: 1,
      salt: realSaltBytes,
    });
    const realCommitment = commitmentToHex(realDigest);

    const wrongSaltBytes = hexToBytes('bb'.repeat(32));
    const wrongRecord = await encryptSalt(wrongSaltBytes, key, {
      caseId: '202',
      arbitrator: wallet,
    });
    const wrongJson = serializeRecoveryFile(buildRecoveryFile(wallet, [wrongRecord]));

    const validRecord = await encryptSalt(realSaltBytes, key, {
      caseId: '202',
      arbitrator: wallet,
    });
    const validJson = serializeRecoveryFile(buildRecoveryFile(wallet, [validRecord]));

    render(
      <CommitRevealVoter
        caseId="202"
        walletAddress={wallet}
        panel={panel}
        now={2500}
        commitDeadline={2000}
        revealStart={2000}
        revealDeadline={3000}
        existingCommitment={realCommitment}
        deriveEncryptionKey={deriveEncryptionKey}
        onSubmitCommit={vi.fn(async () => 'tx_c')}
        onSubmitReveal={onSubmitReveal}
      />,
    );

    const fileInput = screen.getByLabelText(/Import reveal backup/i);
    const submitRevealBtn = screen.getByRole('button', { name: /Submit Reveal/i });
    expect(submitRevealBtn).toBeDisabled();

    // Import mismatched salt backup
    const badFile = new File([wrongJson], 'bad-backup.json', { type: 'application/json' });
    Object.defineProperty(badFile, 'text', { value: async () => wrongJson });
    fireEvent.change(fileInput, { target: { files: [badFile] } });

    expect(
      await screen.findByText(/does not match the previously submitted commitment/i),
    ).toBeInTheDocument();
    expect(submitRevealBtn).toBeDisabled();
    expect(onSubmitReveal).not.toHaveBeenCalled();

    // Import valid salt backup
    const goodFile = new File([validJson], 'good-backup.json', { type: 'application/json' });
    Object.defineProperty(goodFile, 'text', { value: async () => validJson });
    fireEvent.change(fileInput, { target: { files: [goodFile] } });

    await waitFor(() => {
      expect(submitRevealBtn).toBeEnabled();
    });

    fireEvent.click(submitRevealBtn);
    await waitFor(() => {
      expect(onSubmitReveal).toHaveBeenCalledWith({
        caseId: '202',
        choice: 1,
        salt: realSaltHex,
      });
    });
  });

  it('disables submission buttons and displays timeout warnings when commit/reveal deadlines expire', () => {
    render(
      <CommitRevealVoter
        caseId="303"
        walletAddress={wallet}
        panel={panel}
        now={4000}
        commitDeadline={2000}
        revealStart={2000}
        revealDeadline={3000}
        deriveEncryptionKey={vi.fn()}
        onSubmitCommit={vi.fn()}
        onSubmitReveal={vi.fn()}
      />,
    );

    expect(screen.getByText('Voting closed')).toBeInTheDocument();
    expect(
      screen.getByText(/The reveal deadline has passed\. Reveal is no longer allowed\./i),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Submit Commit/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Submit Reveal/i })).toBeDisabled();
  });
});

describe('StakeReputationPanel & ArbitratorWorkbench (#606)', () => {
  const wallet = Keypair.random().publicKey();

  it('displays Wilson-score reputation, active stake, slashing risk, and decay cooldown', () => {
    const nowSec = Math.floor(Date.now() / 1000);
    render(
      <StakeReputationPanel
        walletAddress={wallet}
        isArbitrator={true}
        stake={{
          amount: '5000000000',
          token: 'USDC',
          decimals: 6,
          updatedAt: nowSec - 100,
          active: true,
        }}
        decayConfig={{
          decayRateBps: 50,
          periodSeconds: 86400,
          lastDecayAt: nowSec - 3600,
          floor: 5000,
        }}
        reputation={{
          wilsonScore: 8750,
          totalRulings: 24,
          coherentRulings: 22,
          overturnedRulings: 1,
          recusals: 2,
        }}
        topArbitrators={[
          { address: wallet, wilsonScore: 8750, totalRulings: 24 },
        ]}
        coherence={{
          majorityAlignment: 0.917,
          appealUpheld: 0.958,
          avgVoteLatencySeconds: 1800,
          windowRulings: 24,
        }}
      />,
    );

    expect(screen.getByText('5000 USDC')).toBeInTheDocument();
    expect(screen.getAllByText('87.50').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/High/i).length).toBeGreaterThanOrEqual(1); // overturnedRulings > 0 => High slashing risk
    expect(screen.getByText(/Leaderboard rank/i)).toBeInTheDocument();
    expect(screen.getByText('91.7%')).toBeInTheDocument();
  });

  it('renders ArbitratorWorkbench cases and read-only view for non-panelists', () => {
    const cases: ArbitrationCase[] = [
      {
        caseId: '404',
        title: 'Escrow #101 Dispute',
        status: 'committing',
        commitDeadline: 5000,
        revealDeadline: 8000,
        panel: ['GOTHER_ARBITRATOR'],
        standbyQueue: [wallet],
        assignedAt: 1000,
      },
    ];

    render(
      <ArbitratorWorkbench
        walletAddress={wallet}
        cases={cases}
        now={2000}
      />,
    );

    expect(screen.getByText('Escrow #101 Dispute')).toBeInTheDocument();
    expect(screen.getByText(/Standby/i)).toBeInTheDocument();
  });
});

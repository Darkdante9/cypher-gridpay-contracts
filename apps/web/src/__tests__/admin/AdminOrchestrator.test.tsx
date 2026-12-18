import React from 'react';
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { EmergencyPauseModal } from '@/components/admin/EmergencyPauseModal';
import MultisigProposalQueue, {
  type UpgradeProposal,
} from '@/components/admin/MultisigProposalQueue';
import {
  ContractHealthMatrix,
  type ContractHealth,
} from '@/components/admin/ContractHealthMatrix';

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
});

describe('EmergencyPauseModal (#604)', () => {
  const validHash = 'a'.repeat(64);
  const baseProps = {
    open: true,
    network: 'testnet' as const,
    pauseScope: 'all' as const,
    diff: [
      { label: 'paused', oldValue: 'false', newValue: 'true' },
    ],
    signerAddress: 'GADMIN111111111111111111111111111111111111111111111111111',
    onConfirm: vi.fn(),
    onCancel: vi.fn(),
  };

  it('enforces ARIA dialog semantics and Escape key dismissal', () => {
    const onCancel = vi.fn();
    render(<EmergencyPauseModal {...baseProps} onCancel={onCancel} />);

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAttribute('aria-labelledby');

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('keeps execute button disabled until Step 1 incident + Step 2 exact phrase, barrier, and justification are entered', () => {
    const onConfirm = vi.fn();
    render(<EmergencyPauseModal {...baseProps} onConfirm={onConfirm} />);

    // Step 1: Incident Attestation
    const continueBtn = screen.getByRole('button', { name: /Continue to Confirmation/i });
    expect(continueBtn).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/Structured incident reason/i), {
      target: { value: 'Critical anomaly detected in escrow settlement.' },
    });
    fireEvent.change(screen.getByLabelText(/Post-mortem attestation hash/i), {
      target: { value: validHash },
    });
    expect(continueBtn).toBeEnabled();
    fireEvent.click(continueBtn);

    // Step 2: Confirmation Barrier + Phrase + Justification
    const executeBtn = screen.getByRole('button', { name: /Execute Pause/i });
    expect(executeBtn).toHaveAttribute('aria-disabled', 'true');

    fireEvent.change(screen.getByLabelText(/Re-type target network name/i), {
      target: { value: 'TESTNET' },
    });
    fireEvent.change(screen.getByLabelText(/Re-type contract alias/i), {
      target: { value: 'orchestrator' },
    });
    fireEvent.change(screen.getByLabelText(/Type the confirmation phrase/i), {
      target: { value: 'PAUSE TESTNET' },
    });
    expect(executeBtn).toHaveAttribute('aria-disabled', 'true');

    fireEvent.change(screen.getByLabelText(/Incident justification/i), {
      target: { value: 'Emergency halt required to protect user funds.' },
    });
    expect(executeBtn).toHaveAttribute('aria-disabled', 'false');

    fireEvent.click(executeBtn);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('prevents non-admin / auditor wallets from enabling destructive controls and shows read-only messaging', () => {
    render(
      <EmergencyPauseModal
        {...baseProps}
        viewerRole="auditor"
        incidentReason="Critical anomaly detected in escrow settlement."
        postMortemAttestationHash={validHash}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Continue to Confirmation/i }));

    fireEvent.change(screen.getByLabelText(/Re-type target network name/i), {
      target: { value: 'TESTNET' },
    });
    fireEvent.change(screen.getByLabelText(/Re-type contract alias/i), {
      target: { value: 'orchestrator' },
    });
    fireEvent.change(screen.getByLabelText(/Type the confirmation phrase/i), {
      target: { value: 'PAUSE TESTNET' },
    });
    fireEvent.change(screen.getByLabelText(/Incident justification/i), {
      target: { value: 'Emergency halt required to protect user funds.' },
    });

    const executeBtn = screen.getByRole('button', { name: /Execute Pause/i });
    expect(executeBtn).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByText(/You have view-only access on this network/i)).toBeInTheDocument();
  });
});

describe('MultisigProposalQueue (#604)', () => {
  const validWasm = 'b'.repeat(64);

  it('renders quorum progress, gates execution until threshold & timelock, and prevents double-signing', () => {
    const proposals: UpgradeProposal[] = [
      {
        id: 'prop-1',
        contractAlias: 'Payment',
        wasmHash: validWasm,
        proposedAtLedger: 100,
        timelockExpiresAtLedger: 150,
        currentLedger: 120,
        approvals: ['GSIGNER1', 'GSIGNER2'],
        threshold: 3,
        totalSigners: 5,
        hasCurrentSignerApproved: true,
        status: 'pending',
      },
      {
        id: 'prop-2',
        contractAlias: 'Escrow',
        wasmHash: validWasm,
        proposedAtLedger: 100,
        timelockExpiresAtLedger: 150,
        currentLedger: 160,
        approvals: ['GSIGNER1', 'GSIGNER2', 'GSIGNER3'],
        threshold: 3,
        totalSigners: 5,
        hasCurrentSignerApproved: false,
        status: 'ready',
      },
    ];

    const onApproveUpgrade = vi.fn();
    const onExecuteUpgrade = vi.fn();

    render(
      <MultisigProposalQueue
        upgradeProposals={proposals}
        pendingRotations={[]}
        isSuperAdmin={true}
        canApprove={true}
        onApproveUpgrade={onApproveUpgrade}
        onExecuteUpgrade={onExecuteUpgrade}
      />,
    );

    expect(screen.getByText('2 of 3')).toBeInTheDocument();
    expect(screen.getByText('3 of 3')).toBeInTheDocument();
    expect(screen.getAllByText('(M of N: 3/5)').length).toBe(2);

    // prop-1: already approved by current signer -> double-sign prevented, execute gated
    const prop1Card = screen.getByTestId('upgrade-proposal-prop-1');
    const prop1Approve = prop1Card.querySelector('button[data-testid="approve-upgrade-prop-1"]') ??
      Array.from(prop1Card.querySelectorAll('button')).find((b) => /Approved|Approve/i.test(b.textContent ?? ''));
    expect(prop1Approve).toBeDisabled();

    const prop1Execute = Array.from(prop1Card.querySelectorAll('button')).find((b) =>
      /Execute/i.test(b.textContent ?? ''),
    );
    expect(prop1Execute).toBeDisabled();

    // prop-2: threshold reached and timelock elapsed -> timelock-expired badge & execute enabled
    const prop2Card = screen.getByTestId('upgrade-proposal-prop-2');
    expect(prop2Card.querySelector('[data-testid="timelock-expired"]')).toBeInTheDocument();
    const prop2Execute = Array.from(prop2Card.querySelectorAll('button')).find((b) =>
      /Execute/i.test(b.textContent ?? ''),
    );
    expect(prop2Execute).toBeEnabled();
    fireEvent.click(prop2Execute!);
    expect(onExecuteUpgrade).toHaveBeenCalledWith('prop-2');
  });

  it('disables approve and execute actions for non-admin wallets', () => {
    const proposals: UpgradeProposal[] = [
      {
        id: 'prop-ro',
        contractAlias: 'Refund',
        wasmHash: validWasm,
        proposedAtLedger: 100,
        timelockExpiresAtLedger: 150,
        currentLedger: 160,
        approvals: ['GSIGNER1', 'GSIGNER2', 'GSIGNER3'],
        threshold: 3,
        totalSigners: 5,
        hasCurrentSignerApproved: false,
        status: 'ready',
      },
    ];

    render(
      <MultisigProposalQueue
        upgradeProposals={proposals}
        pendingRotations={[]}
        isSuperAdmin={false}
        canApprove={false}
      />,
    );

    const card = screen.getByTestId('upgrade-proposal-prop-ro');
    for (const btn of Array.from(card.querySelectorAll('button'))) {
      expect(btn).toBeDisabled();
    }
  });
});

describe('ContractHealthMatrix (#604)', () => {
  it('renders Healthy, Paused, and Degraded states across all 4 contracts with accessible status text', () => {
    const contracts: ContractHealth[] = [
      { name: 'Payment', status: 'healthy', schemaVersion: 'v2.1', schemaExpected: 'v2.1' },
      { name: 'Escrow', status: 'warning', paused: true, schemaVersion: 'v2.1', schemaExpected: 'v2.1' },
      { name: 'Refund', status: 'critical', schemaVersion: 'v2.0', schemaExpected: 'v2.1' },
      { name: 'Admin', status: 'healthy', schemaVersion: 'v2.1', schemaExpected: 'v2.1' },
    ];

    render(<ContractHealthMatrix contracts={contracts} backoffMs={5000} />);

    expect(
      screen.getByRole('button', { name: /Payment contract: Healthy/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Escrow contract: Warning/i }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('paused')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Refund contract: Critical/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Admin contract: Healthy/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/RPC degraded/i);
  });
});

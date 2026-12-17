import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { TransactionReviewDrawer } from '@/components/tx/TransactionReviewDrawer';
import { WalletSelectorModal } from '@/components/wallet/WalletSelectorModal';
import { CommandPalette } from '@/components/layout/CommandPalette';
import { ProtocolStatusBanner } from '@/components/layout/ProtocolStatusBanner';
import { NotificationCenter } from '@/components/notifications/NotificationCenter';

const baseTx = {
  id: 'tx-1',
  hash: 'abc123',
  network: 'testnet',
  fee: '100000',
  simulation: {
    success: true,
    resourceFee: '250000',
    resourceFeeXlm: '0.025',
    ttlFootprint: { min: 100, max: 200 },
  },
};

describe('TransactionReviewDrawer', () => {
  it('renders Soroban simulation resource fee breakdown in stroops and XLM', () => {
    render(<TransactionReviewDrawer transaction={baseTx} open onClose={vi.fn()} onSign={vi.fn()} />);
    expect(screen.getByText(/250000\s*stroops/i)).toBeInTheDocument();
    expect(screen.getByText(/0\.025\s*XLM/i)).toBeInTheDocument();
  });

  it('prompts for TTL footprint restoration step', () => {
    render(<TransactionReviewDrawer transaction={baseTx} open onClose={vi.fn()} onSign={vi.fn()} />);
    expect(screen.getByText(/restore.*ttl|ttl.*footprint/i)).toBeInTheDocument();
  });

  it('displays decoded contract error remediation', () => {
    const failedTx = {
      ...baseTx,
      simulation: {
        success: false,
        error: { code: 'ContractError', message: 'Insufficient balance', remediation: 'Fund the account before retrying.' },
      },
    };
    render(<TransactionReviewDrawer transaction={failedTx} open onClose={vi.fn()} onSign={vi.fn()} />);
    expect(screen.getByText(/Insufficient balance/i)).toBeInTheDocument();
    expect(screen.getByText(/Fund the account before retrying/i)).toBeInTheDocument();
  });

  it('blocks Sign when simulation fails', () => {
    const failedTx = { ...baseTx, simulation: { success: false, error: { code: 'SimFailed', message: 'Simulation failed' } } };
    render(<TransactionReviewDrawer transaction={failedTx} open onClose={vi.fn()} onSign={vi.fn()} />);
    const signBtn = screen.getByRole('button', { name: /sign/i });
    expect(signBtn).toBeDisabled();
  });

  it('blocks Sign on network mismatch', () => {
    render(<TransactionReviewDrawer transaction={{ ...baseTx, network: 'mainnet' }} currentNetwork="testnet" open onClose={vi.fn()} onSign={vi.fn()} />);
    expect(screen.getByRole('button', { name: /sign/i })).toBeDisabled();
  });

  it('invokes sign and cancel actions', async () => {
    const onSign = vi.fn();
    const onClose = vi.fn();
    render(<TransactionReviewDrawer transaction={baseTx} open onClose={onClose} onSign={onSign} />);
    await userEvent.click(screen.getByRole('button', { name: /sign/i }));
    expect(onSign).toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: /cancel/i }));
    expect(onClose).toHaveBeenCalled();
  });
});

describe('WalletSelectorModal', () => {
  const wallets = [
    { id: 'freighter', name: 'Freighter', installed: true },
    { id: 'ledger', name: 'Ledger', installed: false },
  ];

  it('shows installed vs not-installed badges', () => {
    render(<WalletSelectorModal open wallets={wallets} onClose={vi.fn()} onSelect={vi.fn()} />);
    expect(screen.getByText(/installed/i)).toBeInTheDocument();
    expect(screen.getByText(/not installed/i)).toBeInTheDocument();
  });

  it('renders network warning banner', () => {
    render(<WalletSelectorModal open wallets={wallets} networkWarning="Wrong network" onClose={vi.fn()} onSelect={vi.fn()} />);
    expect(screen.getByText(/Wrong network/i)).toBeInTheDocument();
  });

  it('traps keyboard focus within the modal', async () => {
    render(<WalletSelectorModal open wallets={wallets} onClose={vi.fn()} onSelect={vi.fn()} />);
    const dialog = screen.getByRole('dialog');
    const focusables = within(dialog).getAllByRole('button');
    focusables[focusables.length - 1].focus();
    await userEvent.tab();
    expect(focusables[0]).toHaveFocus();
  });
});

describe('CommandPalette', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('opens with Cmd/Ctrl+K, filters, navigates with arrows and Enter, closes with Escape', async () => {
    const onNavigate = vi.fn();
    render(<CommandPalette commands={[{ id: 'a', label: 'Open Dashboard', action: onNavigate }, { id: 'b', label: 'Settings', action: vi.fn() }]} />);
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const input = await screen.findByRole('textbox');
    await userEvent.type(input, 'dash');
    expect(screen.getByText(/Open Dashboard/i)).toBeInTheDocument();
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onNavigate).toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('textbox')).not.toBeInTheDocument());
  });
});

describe('ProtocolStatusBanner & NotificationCenter', () => {
  it('renders paused-protocol banner with role=alert', () => {
    render(<ProtocolStatusBanner status="paused" />);
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });

  it('shows unread badge count and marks all read', async () => {
    const onMarkAllRead = vi.fn();
    render(<NotificationCenter notifications={[{ id: '1', read: false }, { id: '2', read: false }]} onMarkAllRead={onMarkAllRead} />);
    expect(screen.getByText('2')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /mark all.*read/i }));
    expect(onMarkAllRead).toHaveBeenCalled();
  });
});

import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Keypair } from '@stellar/stellar-sdk';
import { SplitAllocationEditor } from '@/components/splits/SplitAllocationEditor';
import { SplitForwardConfigPage } from '@/pages/merchant/SplitForwardConfigPage';

function addr() {
  return Keypair.random().publicKey();
}

describe('SplitAllocationEditor (#605)', () => {
  it('validates BPS sum (must equal 10,000 bps / 100.00%) and shows under/over alerts', () => {
    const merchant = addr();
    render(<SplitAllocationEditor merchantAddress={merchant} />);

    const saveBtn = screen.getByRole('button', { name: /Save Configuration/i });
    expect(saveBtn).toBeDisabled(); // address is empty initially

    // Add second recipient and switch to bps mode to test under/over allocation
    fireEvent.click(screen.getByRole('button', { name: /\+ Add Recipient/i }));
    fireEvent.click(screen.getByRole('button', { name: /bps Basis Points/i }));

    const bpsInput1 = screen.getByLabelText(/Recipient 1 allocation in basis points/i);
    fireEvent.change(bpsInput1, { target: { value: '9000' } });
    expect(screen.getByRole('alert')).toHaveTextContent(/1000 bps short of 100%/i);
    expect(saveBtn).toBeDisabled();

    // Over-allocation via second recipient
    const bpsInput2 = screen.getByLabelText(/Recipient 2 allocation in basis points/i);
    fireEvent.change(bpsInput2, { target: { value: '2000' } });
    expect(screen.getByRole('alert')).toHaveTextContent(/1000 bps over 100%/i);
    expect(saveBtn).toBeDisabled();
  });

  it('computes exact integer basis points for 33.33% / 33.33% / 33.34% without floating-point rounding bugs', () => {
    const merchant = addr();
    const r1 = addr();
    const r2 = addr();
    const r3 = addr();
    const onSave = vi.fn();

    render(<SplitAllocationEditor merchantAddress={merchant} onSave={onSave} />);

    fireEvent.click(screen.getByRole('button', { name: /\+ Add Recipient/i }));
    fireEvent.click(screen.getByRole('button', { name: /\+ Add Recipient/i }));

    const addrInputs = screen.getAllByPlaceholderText(/G… or C…/i);
    fireEvent.change(addrInputs[0], { target: { value: r1 } });
    fireEvent.change(addrInputs[1], { target: { value: r2 } });
    fireEvent.change(addrInputs[2], { target: { value: r3 } });

    // Split evenly across 3 -> 3333, 3333, 3334 (remainder 1 assigned to dust-sink)
    fireEvent.click(screen.getByRole('button', { name: /Split Evenly/i }));

    const saveBtn = screen.getByRole('button', { name: /Save Configuration/i });
    expect(saveBtn).toBeEnabled();
    fireEvent.click(saveBtn);

    expect(onSave).toHaveBeenCalledTimes(1);
    const payload = onSave.mock.calls[0][0];
    const total = payload.recipients.reduce((s: number, x: { share_bps: number }) => s + x.share_bps, 0);
    expect(total).toBe(10000);
    expect(payload.recipients.map((s: { share_bps: number }) => s.share_bps).sort()).toEqual([3333, 3333, 3334]);
  });

  it('rejects duplicate Stellar addresses, enforces maxRecipients cap, and allows dust-sink selection', () => {
    const merchant = addr();
    const r1 = addr();
    const r2 = addr();
    const onSave = vi.fn();

    render(<SplitAllocationEditor merchantAddress={merchant} maxRecipients={2} onSave={onSave} />);

    const addBtn = screen.getByRole('button', { name: /\+ Add Recipient/i });
    fireEvent.click(addBtn);
    expect(addBtn).toBeDisabled(); // maxRecipients = 2 reached

    const addrInputs = screen.getAllByPlaceholderText(/G… or C…/i);
    fireEvent.change(addrInputs[0], { target: { value: r1 } });
    fireEvent.change(addrInputs[1], { target: { value: r1 } });

    expect(screen.getAllByText(/Duplicate address/i).length).toBe(2);
    expect(screen.getByRole('button', { name: /Save Configuration/i })).toBeDisabled();

    // Fix duplicate and select recipient 2 as dust-sink
    fireEvent.change(addrInputs[1], { target: { value: r2 } });
    fireEvent.click(screen.getByRole('button', { name: /Split Evenly/i }));
    fireEvent.click(screen.getByRole('button', { name: /Set recipient 2 as dust-sink/i }));

    fireEvent.click(screen.getByRole('button', { name: /Save Configuration/i }));
    expect(onSave).toHaveBeenCalledWith({
      recipients: [
        { address: r1, share_bps: 5000 },
        { address: r2, share_bps: 5000 },
      ],
      forwardingRules: [],
    });
  });

  it('detects forwarding cycles and blocks saving until resolved', () => {
    const merchant = addr();
    const r1 = addr();
    const onSave = vi.fn();

    render(<SplitAllocationEditor merchantAddress={merchant} onSave={onSave} />);

    const addrInput = screen.getByPlaceholderText(/G… or C…/i);
    fireEvent.change(addrInput, { target: { value: r1 } });

    // Open forwarding rules and create a self-loop / cycle: merchant -> merchant
    fireEvent.click(screen.getByRole('button', { name: /Forwarding Rules/i }));
    fireEvent.click(screen.getByRole('button', { name: /\+ Add Forwarding Rule/i }));

    const fwdTo = screen.getByLabelText(/Forward-to Stellar address/i);
    fireEvent.change(fwdTo, { target: { value: merchant } });

    expect(screen.getByText(/Cycle detected:/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Save Configuration/i })).toBeDisabled();
  });
});

describe('SplitForwardConfigPage (#605)', () => {
  it('loads on-chain forwarding configs and forwards paymentId on save', async () => {
    const merchant = addr();
    const r1 = addr();
    const getForwardConfig = vi.fn(async () => null);
    const onSave = vi.fn(async () => {});

    render(
      <SplitForwardConfigPage
        merchantAddress={merchant}
        paymentId="pay_split_1"
        getForwardConfig={getForwardConfig}
        onSave={onSave}
      />,
    );

    await waitFor(() => {
      expect(getForwardConfig).toHaveBeenCalledWith(merchant);
    });

    const addrInput = screen.getByPlaceholderText(/G… or C…/i);
    fireEvent.change(addrInput, { target: { value: r1 } });

    fireEvent.click(screen.getByRole('button', { name: /Save Configuration/i }));
    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          paymentId: 'pay_split_1',
          recipients: [{ address: r1, share_bps: 10000 }],
          forwardingRules: [],
        }),
      );
    });
  });
});

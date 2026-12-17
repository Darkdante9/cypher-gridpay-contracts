import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import RefundRequestForm, { type RefundSdkClient } from '@/components/disputes/RefundRequestForm';
import EvidenceUploader, { EVIDENCE_LIMITS } from '@/components/disputes/EvidenceUploader';
import DisputeWorkspace, {
  type DisputeCase,
  type LedgerSyncState,
} from '@/pages/disputes/DisputeWorkspace';

vi.mock('@/utils/exifStripper', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/exifStripper')>();
  return {
    ...actual,
    stripImageMetadata: vi.fn(async (file: File) => ({
      bytes: new Uint8Array([1, 2, 3, 4]),
      mimeType: file.type || 'image/png',
      fileName: file.name,
      size: 4,
      reencoded: true,
    })),
  };
});

function createMockSdk(overrides: Partial<RefundSdkClient> = {}): RefundSdkClient {
  return {
    canRefundPayment: vi.fn(async () => ({
      eligible: true,
      refundWindowEndsAt: 2000,
    })),
    previewNetRefund: vi.fn(async ({ amount }) => ({
      grossAmount: amount ?? '100000000',
      feeAmount: '2500000',
      netAmount: amount ? String(BigInt(amount) - 2500000n) : '97500000',
      asset: 'USDC',
    })),
    requestRefund: vi.fn(async () => ({
      refundId: 'ref_123',
      txHash: '0xabc123',
    })),
    getLatestLedgerTimestamp: vi.fn(async () => 1000),
    ...overrides,
  };
}

describe('RefundRequestForm (#607)', () => {
  it('displays eligibility warning when payment is ineligible or window < 10 min', async () => {
    const ineligibleSdk = createMockSdk({
      canRefundPayment: vi.fn(async () => ({
        eligible: false,
        reason: 'locked_in_escrow',
      })),
    });

    const { unmount } = render(<RefundRequestForm paymentId="pay_1" sdk={ineligibleSdk} />);
    const notice = await screen.findByTestId('ineligible-notice');
    expect(notice).toHaveTextContent('locked_in_escrow');
    expect(screen.getByTestId('submit-refund')).toBeDisabled();
    unmount();

    const soonSdk = createMockSdk({
      canRefundPayment: vi.fn(async () => ({
        eligible: true,
        refundWindowEndsAt: 1300,
      })),
      getLatestLedgerTimestamp: vi.fn(async () => 1000),
    });
    render(<RefundRequestForm paymentId="pay_2" sdk={soonSdk} />);
    expect(await screen.findByTestId('refund-window-warning')).toHaveTextContent(
      'less than 10 minutes remaining',
    );
  });

  it('shows ProductDefect RMA requirement hint upon reason selection', async () => {
    const sdk = createMockSdk();
    render(<RefundRequestForm paymentId="pay_1" sdk={sdk} />);
    await screen.findByTestId('refund-window-countdown');

    const select = screen.getByLabelText(/Refund reason/i);
    fireEvent.change(select, { target: { value: 'ProductDefect' } });

    expect(screen.getByTestId('rma-hint')).toHaveTextContent(/RMA/i);
    expect(await screen.findByTestId('preview-net')).toHaveTextContent('9.75 USDC');
  });

  it('validates partial vs full refund amount bounds and formats submit payload', async () => {
    const sdk = createMockSdk();
    const onSubmitted = vi.fn();

    render(
      <RefundRequestForm
        paymentId="pay_partial"
        sdk={sdk}
        maxAmount="100000000"
        onSubmitted={onSubmitted}
      />,
    );
    await screen.findByTestId('refund-window-countdown');

    fireEvent.change(screen.getByLabelText(/Refund reason/i), {
      target: { value: 'DuplicateCharge' },
    });
    fireEvent.change(screen.getByLabelText(/Description/i), {
      target: { value: '  Charged twice on checkout  ' },
    });

    // Switch to partial refund and test upper bound violation
    fireEvent.click(screen.getByLabelText(/Partial refund/i));
    const amountInput = screen.getByLabelText(/Partial amount/i);
    fireEvent.change(amountInput, { target: { value: '200000000' } });
    fireEvent.submit(screen.getByTestId('refund-request-form'));

    expect(await screen.findByTestId('amount-error')).toHaveTextContent(/cannot exceed/i);
    expect(sdk.requestRefund).not.toHaveBeenCalled();

    // Test zero/invalid bound
    fireEvent.change(amountInput, { target: { value: '0' } });
    fireEvent.submit(screen.getByTestId('refund-request-form'));
    expect(await screen.findByTestId('amount-error')).toHaveTextContent(/positive integer/i);

    // Valid partial amount
    fireEvent.change(amountInput, { target: { value: '50000000' } });
    fireEvent.submit(screen.getByTestId('refund-request-form'));

    await waitFor(() => {
      expect(sdk.requestRefund).toHaveBeenCalledWith({
        paymentId: 'pay_partial',
        reasonCode: 'DuplicateCharge',
        description: 'Charged twice on checkout',
        amount: '50000000',
      });
    });
    expect(onSubmitted).toHaveBeenCalledWith({ refundId: 'ref_123', txHash: '0xabc123' });
  });
});

describe('EvidenceUploader (#607)', () => {
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:mock-evidence-url');
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  });

  it('rejects unsupported MIME types and >10 MiB files', async () => {
    const uploadEvidence = vi.fn(async () => ({ storageRef: 's3://bucket/obj' }));
    const submitCommitment = vi.fn(async () => {});

    render(
      <EvidenceUploader
        kind="escrow_dispute"
        recordId="disp_1"
        uploadEvidence={uploadEvidence}
        submitCommitment={submitCommitment}
      />,
    );

    const input = screen.getByTestId('evidence-file-input');
    const badMime = new File(['malware'], 'payload.exe', { type: 'application/x-msdownload' });
    const tooBig = new File(['x'], 'huge.png', { type: 'image/png' });
    Object.defineProperty(tooBig, 'size', { value: EVIDENCE_LIMITS.MAX_FILE_SIZE_BYTES + 1 });

    fireEvent.change(input, { target: { files: [badMime, tooBig] } });

    const errors = await screen.findByTestId('evidence-errors');
    expect(errors).toHaveTextContent('unsupported type');
    expect(errors).toHaveTextContent('exceeds the maximum evidence size of 10 MiB');
    expect(uploadEvidence).not.toHaveBeenCalled();
  });

  it('supports drag-and-drop, shows EXIF stripped badge, previews SHA-256 before submission, and revokes object URL on remove', async () => {
    let resolveSubmit!: () => void;
    const submitPromise = new Promise<void>((resolve) => {
      resolveSubmit = resolve;
    });

    const uploadEvidence = vi.fn(async () => ({ storageRef: 'ipfs://bafy123' }));
    const submitCommitment = vi.fn(() => submitPromise);

    render(
      <EvidenceUploader
        kind="escrow_dispute"
        recordId="disp_2"
        uploadEvidence={uploadEvidence}
        submitCommitment={submitCommitment}
      />,
    );

    const dropzone = screen.getByRole('button', { name: /Drag & drop files/i });
    const imageFile = new File([new Uint8Array([10, 20, 30])], 'receipt.png', {
      type: 'image/png',
    });

    fireEvent.drop(dropzone, {
      dataTransfer: { files: [imageFile] },
    });

    // EXIF badge and SHA-256 digest preview appear before submitCommitment resolves
    expect(await screen.findByTestId('exif-stripped-badge')).toHaveTextContent('EXIF stripped');
    const shaEl = await screen.findByTestId('evidence-sha256');
    expect(shaEl.textContent).toMatch(/^[0-9a-f]{64}$/);
    expect(URL.createObjectURL).toHaveBeenCalledWith(imageFile);

    // Complete submission
    resolveSubmit();
    await waitFor(() => {
      expect(screen.getByText('Committed')).toBeInTheDocument();
    });

    // Removing the file revokes the object URL handle
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock-evidence-url');
  });
});

describe('DisputeWorkspace (#607)', () => {
  const baseSync: LedgerSyncState = {
    latestLedgerTimestamp: 1000,
    syncedAtLocalMs: Date.now(),
    ledgerSequence: 51200,
    healthy: true,
  };

  const cases: DisputeCase[] = [
    {
      id: 'case-ref-1',
      kind: 'refund',
      recordId: 'REF-101',
      paymentId: 'PAY-101',
      counterparty: 'GCOUNTERPARTY123',
      status: 'MerchantDenied',
      reasonCode: 'ProductDefect',
      deadlines: {
        evidence_deadline: 1900,
        appeal_deadline: 1300, // 300s <= 600s -> triggers < 10m warning
        cooling_off_until: 1100,
        escalation_timeout: 5000,
      },
      canSubmitEvidence: true,
      canFileAppeal: true,
      canEscalate: true,
    },
    {
      id: 'case-esc-1',
      kind: 'escrow',
      recordId: 'ESC-202',
      paymentId: 'PAY-202',
      counterparty: 'GMERCHANT456',
      status: 'RebuttalOpen',
      deadlines: {
        evidence_deadline: 900, // already expired relative to 1000
        appeal_deadline: 2500,
      },
      canSubmitEvidence: true,
      canFileAppeal: true,
    },
  ];

  it('renders deadline countdowns and < 10 min appeal warning', () => {
    render(<DisputeWorkspace cases={cases} ledgerSync={baseSync} />);

    expect(screen.getByText('Ledger #51200 synced')).toBeInTheDocument();
    expect(screen.getByText(/Appeal deadline approaching/i)).toBeInTheDocument();
    const timers = screen.getAllByRole('timer');
    expect(timers.length).toBeGreaterThanOrEqual(4);
  });

  it('handles counter-evidence rebuttal states and expired evidence windows', () => {
    const onFileAppeal = vi.fn();
    render(
      <DisputeWorkspace
        cases={cases}
        ledgerSync={baseSync}
        initialTab="escrow"
        onFileAppeal={onFileAppeal}
      />,
    );

    expect(
      screen.getByText(/The evidence deadline has passed/i),
    ).toBeInTheDocument();
    expect(screen.getByTestId('evidence-file-input')).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: /File dispute appeal/i }));
    expect(onFileAppeal).toHaveBeenCalledWith('case-esc-1');
  });
});

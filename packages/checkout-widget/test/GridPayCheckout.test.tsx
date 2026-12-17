import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import {
  GridPayCheckout,
  parseStroops,
  formatStroops,
  formatUsdFromStroops,
  type SignPaymentPayload,
} from '../src/GridPayCheckout';

describe('parseStroops strict decimal parser (#634)', () => {
  it('parses valid bigint and decimal strings into exact stroops', () => {
    expect(parseStroops(1n)).toBe(1n);
    expect(parseStroops(10_000_000_000_000_000n)).toBe(10_000_000_000_000_000n);
    expect(parseStroops('0')).toBe(0n);
    expect(parseStroops('0.0000001')).toBe(1n);
    expect(parseStroops('0.1')).toBe(1_000_000n);
    expect(parseStroops('0.2')).toBe(2_000_000n);
    expect(parseStroops('1000000000.0000001')).toBe(10_000_000_000_000_001n);
  });

  it('rejects NaN, Infinity, scientific notation, negative values, and > 7 decimals', () => {
    expect(() => parseStroops('NaN')).toThrow();
    expect(() => parseStroops('Infinity')).toThrow();
    expect(() => parseStroops('-Infinity')).toThrow();
    expect(() => parseStroops('1e5')).toThrow();
    expect(() => parseStroops('1E-7')).toThrow();
    expect(() => parseStroops('-1')).toThrow();
    expect(() => parseStroops('-0.0000001')).toThrow();
    expect(() => parseStroops(-1n)).toThrow();
    expect(() => parseStroops('1.00000001')).toThrow();
    expect(() => parseStroops('')).toThrow();
  });

  it('formats stroops and USD without IEEE-754 float drift', () => {
    const sum = parseStroops('0.1') + parseStroops('0.2');
    expect(sum).toBe(3_000_000n);
    expect(formatStroops(sum)).toBe('0.3');
    expect(formatUsdFromStroops(sum)).toBe('$0.30');
    expect(formatStroops(1n)).toBe('0.0000001');
  });
});

describe('GridPayCheckout bigint stroop precision (#634)', () => {
  it('handles 1n stroop and 10_000_000_000_000_000n stroops without precision loss', async () => {
    const onSign = vi.fn<(payload: SignPaymentPayload) => void>();

    const { unmount } = render(
      <GridPayCheckout
        merchant={{ name: 'Precision Merchant', verifiedTier: 'premier' }}
        items={[{ label: 'Micro item', amount: 1n }]}
        assets={[{ code: 'USDC', usdRate: 10_000_000n, balance: 10_000_000n, hasTrustline: true }]}
        feeSplitBps={0}
        onSign={onSign}
      />
    );

    expect(screen.getByTestId('converted-amount')).toHaveTextContent('0.0000001');
    fireEvent.click(screen.getByRole('button', { name: /Continue to authorize/i }));
    fireEvent.click(screen.getByRole('button', { name: /Sign payment/i }));

    await vi.waitFor(() => expect(onSign).toHaveBeenCalledTimes(1));
    expect(onSign.mock.calls[0][0].totalUsdStroops).toBe(1n);
    expect(onSign.mock.calls[0][0].assetAmountStroops).toBe(1n);
    unmount();

    // Large i128-range amount above Number.MAX_SAFE_INTEGER (2^53 - 1)
    const hugeAmount = 10_000_000_000_000_000n;
    const onSignHuge = vi.fn<(payload: SignPaymentPayload) => void>();
    render(
      <GridPayCheckout
        merchant={{ name: 'Whale Merchant' }}
        items={[{ label: 'Bulk settlement', amount: hugeAmount }]}
        assets={[{ code: 'USDC', usdRate: 10_000_000n, balance: hugeAmount, hasTrustline: true }]}
        feeSplitBps={250}
        onSign={onSignHuge}
      />
    );

    // 2.5% of 10_000_000_000_000_000n = 250_000_000_000_000n
    expect(screen.getByTestId('fee-split-disclosure')).toHaveTextContent('25000000');
    fireEvent.click(screen.getByRole('button', { name: /Continue to authorize/i }));
    fireEvent.click(screen.getByRole('button', { name: /Sign payment/i }));

    await vi.waitFor(() => expect(onSignHuge).toHaveBeenCalledTimes(1));
    const payload = onSignHuge.mock.calls[0][0];
    expect(payload.totalUsdStroops).toBe(hugeAmount);
    expect(payload.assetAmountStroops).toBe(hugeAmount);
    expect(payload.protocolFeeStroops).toBe(250_000_000_000_000n);
    expect(payload.merchantNetStroops).toBe(hugeAmount - 250_000_000_000_000n);
  });

  it('computes multi-asset FX rates, escrow disclosure, and insufficient-balance checks', () => {
    render(
      <GridPayCheckout
        merchant={{ name: 'FX Shop', verifiedTier: 'verified' }}
        items={[
          { label: 'Item A', amount: '0.1' },
          { label: 'Item B', amount: '0.2' },
        ]}
        assets={[
          { code: 'USDC', usdRate: '1.0000000', balance: '0.2000000', hasTrustline: true },
          { code: 'XLM', usdRate: '0.1000000', balance: '10.0000000', hasTrustline: true },
        ]}
        escrow={{ holdPeriodDays: 7, disputeWindowDays: 14 }}
      />
    );

    expect(screen.getByTestId('total-usd')).toHaveTextContent('$0.30');
    expect(screen.getByTestId('escrow-disclosure')).toHaveTextContent('held for 7 days');

    // USDC balance 0.2 < 0.3 -> insufficient balance in authorize step
    fireEvent.click(screen.getByRole('button', { name: /Continue to authorize/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/Insufficient USDC balance/i);
    expect(screen.getByRole('button', { name: /Sign payment/i })).toBeDisabled();

    // Switch to XLM (0.3 USD / 0.1 USD per XLM = 3 XLM; balance 10 XLM is sufficient)
    fireEvent.click(screen.getByRole('button', { name: /Back/i }));
    fireEvent.change(screen.getByLabelText(/Pay with/i), { target: { value: 'XLM' } });
    expect(screen.getByTestId('converted-amount')).toHaveTextContent('3');

    fireEvent.click(screen.getByRole('button', { name: /Continue to authorize/i }));
    expect(screen.queryByText(/Insufficient XLM balance/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Sign payment/i })).toBeEnabled();
  });
});

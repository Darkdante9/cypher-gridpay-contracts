import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { CurrencyConversionQuote } from '../components/payments/CurrencyConversionQuote';

const mockQuote = {
  sourceAsset: 'XLM',
  settlementAsset: 'USDC',
  rateStroops: 12_000_000n,
  settlementStroops: 120_000_000n,
};

const mockBounds = {
  maxInputStroops: 101_000_000n,
};

vi.mock('@cypher-gridpay/contracts-sdk', () => ({
  computeConversionQuote: vi.fn(async () => mockQuote),
  computeSlippageBounds: vi.fn(() => mockBounds),
}));

describe('CurrencyConversionQuote', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2024-01-01T00:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('renders a fresh quote with rate and breakdown', async () => {
    render(
      <CurrencyConversionQuote
        sourceAsset="XLM"
        settlementAsset="USDC"
        amountStroops={100_000_000n}
        slippageBps={50}
        maxStalenessSec={30}
      />,
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByText(/XLM → USDC/)).toBeTruthy();
    expect(screen.getByText(/10\.0000000 XLM/)).toBeTruthy();
    expect(screen.getByText(/12\.0000000 USDC/)).toBeTruthy();
    expect(screen.queryByText(/Stale quote/)).toBeNull();
  });

  it('blocks confirmation when the quote is stale', async () => {
    const onConfirm = vi.fn();
    render(
      <CurrencyConversionQuote
        sourceAsset="XLM"
        settlementAsset="USDC"
        amountStroops={100_000_000n}
        slippageBps={50}
        maxStalenessSec={5}
        refreshIntervalMs={60_000}
        onConfirm={onConfirm}
      />,
    );

    await act(async () => {
      await Promise.resolve();
    });

    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });

    expect(screen.getByText(/Stale quote/)).toBeTruthy();
    const confirmBtn = screen.getByText('Confirm checkout') as HTMLButtonElement;
    expect(confirmBtn.disabled).toBe(true);
  });

  it('shows a high-slippage warning badge', async () => {
    render(
      <CurrencyConversionQuote
        sourceAsset="XLM"
        settlementAsset="USDC"
        amountStroops={100_000_000n}
        slippageBps={250}
        maxStalenessSec={30}
      />,
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByText(/High slippage/)).toBeTruthy();
  });

  it('handles zero and invalid amounts', () => {
    render(
      <CurrencyConversionQuote
        sourceAsset="XLM"
        settlementAsset="USDC"
        amountStroops={0n}
        slippageBps={50}
        maxStalenessSec={30}
      />,
    );

    expect(screen.getByText(/valid amount greater than zero/)).toBeTruthy();
  });
});

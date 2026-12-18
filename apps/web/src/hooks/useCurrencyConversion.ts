import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  computeConversionQuote,
  type ConversionQuote,
  type ConversionQuoteInput,
} from '@cypher-gridpay/contracts-sdk';

export interface UseCurrencyConversionOptions {
  /** Source asset amount in stroops (bigint). */
  amountIn: bigint;
  /** Source asset code, e.g. "USDC". */
  sourceAsset: string;
  /** Settlement asset code, e.g. "XLM". */
  settlementAsset: string;
  /** Slippage tolerance in basis points (1 BPS = 0.01%). */
  slippageBps: number;
  /** Maximum acceptable quote age in seconds before it is considered stale. */
  maxStalenessSec: number;
  /** Periodic refresh interval in milliseconds. */
  refreshIntervalMs?: number;
  /** Optional oracle quote fetcher; defaults to the SDK quote computation. */
  fetchQuote?: (input: ConversionQuoteInput) => Promise<ConversionQuote> | ConversionQuote;
}

export interface UseCurrencyConversionResult {
  quote: ConversionQuote | null;
  isLoading: boolean;
  error: Error | null;
  /** Age of the current quote in seconds. */
  quoteAgeSec: number;
  /** True when quoteAgeSec > maxStalenessSec. */
  isStale: boolean;
  /** True when the configured slippage exceeds the high-slippage threshold. */
  isHighSlippage: boolean;
  /** Seconds remaining until the quote expires (0 when expired/stale). */
  secondsUntilExpiry: number;
  /** Manually trigger a quote refresh. */
  refresh: () => void;
}

const HIGH_SLIPPAGE_BPS = 100; // 1%

export function useCurrencyConversion(
  options: UseCurrencyConversionOptions,
): UseCurrencyConversionResult {
  const {
    amountIn,
    sourceAsset,
    settlementAsset,
    slippageBps,
    maxStalenessSec,
    refreshIntervalMs = 15_000,
    fetchQuote,
  } = options;

  const [quote, setQuote] = useState<ConversionQuote | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<Error | null>(null);
  const [now, setNow] = useState<number>(() => Date.now());
  const [refreshNonce, setRefreshNonce] = useState<number>(0);
  const mountedRef = useRef(true);

  const isValidAmount = amountIn > 0n;

  const refresh = useCallback(() => {
    setRefreshNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!isValidAmount) {
      setQuote(null);
      setError(null);
      setIsLoading(false);
      return;
    }

    let cancelled = false;
    setIsLoading(true);
    setError(null);

    const input: ConversionQuoteInput = {
      amountIn,
      sourceAsset,
      settlementAsset,
      slippageBps,
    };

    Promise.resolve()
      .then(() => (fetchQuote ? fetchQuote(input) : computeConversionQuote(input)))
      .then((nextQuote) => {
        if (cancelled || !mountedRef.current) return;
        setQuote(nextQuote);
        setNow(Date.now());
      })
      .catch((err: unknown) => {
        if (cancelled || !mountedRef.current) return;
        setError(err instanceof Error ? err : new Error(String(err)));
      })
      .finally(() => {
        if (cancelled || !mountedRef.current) return;
        setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    amountIn,
    sourceAsset,
    settlementAsset,
    slippageBps,
    isValidAmount,
    fetchQuote,
    refreshNonce,
  ]);

  useEffect(() => {
    if (!isValidAmount) return;
    const interval = setInterval(() => {
      setRefreshNonce((n) => n + 1);
    }, refreshIntervalMs);
    return () => clearInterval(interval);
  }, [isValidAmount, refreshIntervalMs]);

  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(tick);
  }, []);

  const quoteAgeSec = useMemo(() => {
    if (!quote) return 0;
    const issuedAt = quote.issuedAtMs ?? now;
    return Math.max(0, Math.floor((now - issuedAt) / 1000));
  }, [quote, now]);

  const isStale = quote !== null && quoteAgeSec > maxStalenessSec;

  const secondsUntilExpiry = useMemo(() => {
    if (!quote) return 0;
    const remaining = maxStalenessSec - quoteAgeSec;
    return remaining > 0 ? remaining : 0;
  }, [quote, maxStalenessSec, quoteAgeSec]);

  const isHighSlippage = slippageBps > HIGH_SLIPPAGE_BPS;

  return {
    quote,
    isLoading,
    error,
    quoteAgeSec,
    isStale,
    isHighSlippage,
    secondsUntilExpiry,
    refresh,
  };
}

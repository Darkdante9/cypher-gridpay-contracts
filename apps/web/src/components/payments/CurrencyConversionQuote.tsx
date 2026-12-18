import React from 'react';
import { useCurrencyConversion } from '../../hooks/useCurrencyConversion';

export interface CurrencyConversionQuoteProps {
  sourceAsset: string;
  settlementAsset: string;
  amountStroops: bigint;
  slippageBps: number;
  maxStalenessSec: number;
  refreshIntervalMs?: number;
  /** Called when the user confirms checkout; disabled while quote is stale. */
  onConfirm?: () => void;
}

const STROOPS_PER_UNIT = 10_000_000n;

function formatStroops(stroops: bigint): string {
  const negative = stroops < 0n;
  const abs = negative ? -stroops : stroops;
  const whole = abs / STROOPS_PER_UNIT;
  const frac = (abs % STROOPS_PER_UNIT).toString().padStart(7, '0');
  return `${negative ? '-' : ''}${whole.toString()}.${frac}`;
}

export const CurrencyConversionQuote: React.FC<CurrencyConversionQuoteProps> = ({
  sourceAsset,
  settlementAsset,
  amountStroops,
  slippageBps,
  maxStalenessSec,
  refreshIntervalMs,
  onConfirm,
}) => {
  const {
    quote,
    bounds,
    quoteAgeSec,
    isStale,
    isLoading,
    error,
    isInvalidAmount,
    isHighSlippage,
    secondsUntilExpiry,
    refresh,
  } = useCurrencyConversion({
    sourceAsset,
    settlementAsset,
    amountStroops,
    slippageBps,
    maxStalenessSec,
    refreshIntervalMs,
  });

  if (isInvalidAmount) {
    return (
      <div className="currency-conversion-quote currency-conversion-quote--invalid" role="alert">
        <p>Enter a valid amount greater than zero to preview conversion.</p>
      </div>
    );
  }

  const confirmDisabled = isStale || isLoading || !quote || !bounds;

  return (
    <div className="currency-conversion-quote">
      <div className="currency-conversion-quote__header">
        <span className="currency-conversion-quote__pair">
          {sourceAsset} → {settlementAsset}
        </span>
        {isStale && (
          <span
            className="currency-conversion-quote__badge currency-conversion-quote__badge--stale"
            role="status"
            aria-label="Stale quote"
          >
            Stale quote — refresh required
          </span>
        )}
        {isHighSlippage && (
          <span
            className="currency-conversion-quote__badge currency-conversion-quote__badge--slippage"
            role="status"
            aria-label="High slippage"
          >
            High slippage ({slippageBps} BPS)
          </span>
        )}
      </div>

      {error && (
        <p className="currency-conversion-quote__error" role="alert">
          Failed to fetch quote: {error.message}
        </p>
      )}

      {quote && bounds && (
        <dl className="currency-conversion-quote__details">
          <div>
            <dt>Rate</dt>
            <dd>
              1 {sourceAsset} = {formatStroops(quote.rateStroops ?? 0n)} {settlementAsset}
            </dd>
          </div>
          <div>
            <dt>Source amount</dt>
            <dd>
              {formatStroops(amountStroops)} {sourceAsset} ({amountStroops.toString()} stroops)
            </dd>
          </div>
          <div>
            <dt>Settlement amount</dt>
            <dd>
              {formatStroops(quote.settlementStroops ?? 0n)} {settlementAsset} (
              {(quote.settlementStroops ?? 0n).toString()} stroops)
            </dd>
          </div>
          <div>
            <dt>Max input (slippage ceiling)</dt>
            <dd>
              {formatStroops(bounds.maxInputStroops ?? 0n)} {sourceAsset} (
              {(bounds.maxInputStroops ?? 0n).toString()} stroops)
            </dd>
          </div>
          <div>
            <dt>Quote age</dt>
            <dd>{quoteAgeSec}s</dd>
          </div>
          <div>
            <dt>Expires in</dt>
            <dd>{secondsUntilExpiry}s</dd>
          </div>
        </dl>
      )}

      <div className="currency-conversion-quote__actions">
        <button type="button" onClick={refresh} disabled={isLoading}>
          {isLoading ? 'Refreshing…' : 'Refresh quote'}
        </button>
        {onConfirm && (
          <button type="button" onClick={onConfirm} disabled={confirmDisabled}>
            Confirm checkout
          </button>
        )}
      </div>
    </div>
  );
};

export default CurrencyConversionQuote;

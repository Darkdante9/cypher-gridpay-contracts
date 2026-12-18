import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  HostedGridPayCheckout,
  setGridPaySdk,
  type CheckoutErrorPayload,
  type CheckoutPaymentKind,
  type CheckoutPaymentSession,
  type CheckoutRecipient,
  type CheckoutSuccessPayload,
  type ConversionRatePreview,
  type HostedGridPayCheckoutProps,
  type PreflightResult,
} from './HostedGridPayCheckout';
export {
  HostedGridPayCheckout,
  setGridPaySdk,
  type CheckoutErrorPayload,
  type CheckoutPaymentKind,
  type CheckoutPaymentSession,
  type CheckoutRecipient,
  type CheckoutSuccessPayload,
  type ConversionRatePreview,
  type HostedGridPayCheckoutProps,
  type PreflightResult,
};
import {
  BPS_DENOMINATOR,
  RATE_SCALE,
  mulDivCeil,
  mulDivFloor,
} from '@cypher-gridpay/contracts-sdk';
import { MoneyDisplay } from '@cypher-gridpay/ui';

export type CheckoutStep = 'review' | 'authorize' | 'receipt';

export interface MerchantInfo {
  name: string;
  domain?: string;
  verifiedTier?: 'basic' | 'verified' | 'premier';
}

/** Monetary input: exact bigint stroops (10^7 = 1 unit) or strict decimal string. */
export type StroopInput = bigint | string;

export interface LineItem {
  label: string;
  /** Amount in USD stroops (10_000_000n = $1.00) or decimal string (e.g. "12.50"). */
  amount: StroopInput;
}

export interface AssetOption {
  code: string;
  issuer?: string;
  /** USD price per 1 unit of asset, in stroops/RATE_SCALE (10_000_000n = $1.00) or decimal string. */
  usdRate: StroopInput;
  /** Customer balance in asset stroops or decimal string. */
  balance?: StroopInput;
  hasTrustline?: boolean;
}

export interface EscrowTerms {
  holdPeriodDays: number;
  disputeWindowDays: number;
}

export interface SignPaymentPayload {
  assetCode: string;
  totalUsdStroops: bigint;
  assetAmountStroops: bigint;
  feeStroops: bigint;
  protocolFeeStroops: bigint;
  merchantNetStroops: bigint;
}

export interface GridPayCheckoutProps {
  merchant: MerchantInfo;
  items: LineItem[];
  assets: AssetOption[];
  escrow?: EscrowTerms;
  /** Available loyalty points (integer count). */
  loyaltyPointsAvailable?: bigint | number;
  /** USD value per loyalty point in stroops or decimal string. */
  loyaltyPointValueUsd?: StroopInput;
  /** Refund voucher value in USD stroops or decimal string. */
  refundVoucherUsd?: StroopInput;
  /** Soroban network fee in XLM stroops or decimal string (default: 100n = 0.00001 XLM). */
  networkFeeXlm?: StroopInput;
  /** XLM/USD oracle rate in stroops/RATE_SCALE or decimal string (default: 1_000_000n = $0.10). */
  xlmUsdRate?: StroopInput;
  /** Optional protocol fee split in basis points (0..9999). */
  feeSplitBps?: number;
  expiresAt?: number;
  paymentId?: string;
  stellarExpertUrl?: string;
  onSign?: (payload: SignPaymentPayload) => Promise<void> | void;
  onCancel?: () => void;
  onError?: (error: Error) => void;
  onAddTrustline?: (assetCode: string) => Promise<void> | void;
  onDownloadReceipt?: (format: 'pdf' | 'json') => void;
  onTrackEscrow?: () => void;
  onRequestSupport?: () => void;
}

export const STROOPS_PER_UNIT = 10_000_000n;
export const STELLAR_DECIMALS = 7;

const DEFAULT_FEE_XLM_STROOPS = 100n; // 0.00001 XLM
const DEFAULT_XLM_USD_RATE = 1_000_000n; // $0.10

/**
 * Strictly parse a decimal string or bigint into non-negative stroops (10^7 per unit).
 * Rejects NaN, Infinity, scientific notation, negative values, and > 7 decimal places.
 */
export function parseStroops(value: StroopInput, maxDecimals: number = STELLAR_DECIMALS): bigint {
  if (typeof value === 'bigint') {
    if (value < 0n) {
      throw new RangeError('Monetary amount cannot be negative');
    }
    return value;
  }

  if (typeof value !== 'string') {
    throw new TypeError('Monetary amount must be a bigint or decimal string');
  }

  const trimmed = value.trim();
  if (!trimmed) {
    throw new SyntaxError('Monetary amount cannot be empty');
  }
  if (/^(?:nan|[+-]?infinity)$/i.test(trimmed)) {
    throw new SyntaxError(`Invalid monetary amount: "${value}"`);
  }
  if (/[eE]/.test(trimmed)) {
    throw new SyntaxError(`Scientific notation is not permitted: "${value}"`);
  }
  if (trimmed.startsWith('-')) {
    throw new RangeError(`Negative monetary amount is not permitted: "${value}"`);
  }

  const match = /^\+?(\d+)(?:\.(\d+))?$/.exec(trimmed);
  if (!match) {
    throw new SyntaxError(`Invalid decimal monetary string: "${value}"`);
  }

  const wholePart = match[1];
  const fracPart = match[2] ?? '';
  if (fracPart.length > maxDecimals) {
    throw new RangeError(
      `Excess decimal places (${fracPart.length} > ${maxDecimals}): "${value}"`
    );
  }

  const scale = 10n ** BigInt(maxDecimals);
  const paddedFrac = fracPart.padEnd(maxDecimals, '0');
  return BigInt(wholePart) * scale + BigInt(paddedFrac || '0');
}

/**
 * Format exact stroops into a decimal string without IEEE-754 floating-point math.
 */
export function formatStroops(stroops: bigint, decimals: number = STELLAR_DECIMALS): string {
  const neg = stroops < 0n;
  const abs = neg ? -stroops : stroops;
  const scale = 10n ** BigInt(decimals);
  const whole = abs / scale;
  const frac = (abs % scale).toString().padStart(decimals, '0').replace(/0+$/, '');
  const prefix = neg ? '-' : '';
  return frac ? `${prefix}${whole.toString()}.${frac}` : `${prefix}${whole.toString()}`;
}

/**
 * Format USD stroops (10^7 = $1.00) to `$X.XX` using integer stroop math (no floats).
 */
export function formatUsdFromStroops(usdStroops: bigint): string {
  const neg = usdStroops < 0n;
  const abs = neg ? -usdStroops : usdStroops;
  // 1 cent = 10^5 stroops (since 10^7 stroops = 100 cents)
  const centStroops = STROOPS_PER_UNIT / 100n;
  // Round half-up to nearest cent
  const totalCents = (abs + centStroops / 2n) / centStroops;
  const dollars = totalCents / 100n;
  const cents = (totalCents % 100n).toString().padStart(2, '0');
  return `${neg ? '-' : ''}$${dollars.toString()}.${cents}`;
}

function parsePoints(points: bigint | number): bigint {
  if (typeof points === 'bigint') {
    return points < 0n ? 0n : points;
  }
  if (!Number.isInteger(points) || points < 0) {
    throw new RangeError(`Invalid loyalty points count: ${points}`);
  }
  return BigInt(points);
}

function safeParseStroops(value: StroopInput | undefined, fallback: bigint): bigint {
  if (value === undefined) return fallback;
  return parseStroops(value);
}

function useCountdown(expiresAt?: number): { remainingMs: number; expired: boolean } {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!expiresAt) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [expiresAt]);
  if (!expiresAt) return { remainingMs: 0, expired: false };
  const remainingMs = Math.max(0, expiresAt - now);
  return { remainingMs, expired: remainingMs <= 0 };
}

function formatCountdown(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

const VerifiedBadge: React.FC<{ tier?: MerchantInfo['verifiedTier'] }> = ({ tier }) => {
  if (!tier) return null;
  const label =
    tier === 'premier'
      ? 'Premier Merchant'
      : tier === 'verified'
        ? 'Verified Merchant'
        : 'Basic Merchant';
  return (
    <span
      className="gridpay-badge"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        fontSize: 12,
        padding: '2px 8px',
        borderRadius: 999,
        background: '#e8f5e9',
        color: '#1b5e20',
      }}
      aria-label={label}
    >
      <span aria-hidden="true">âœ“</span> {label}
    </span>
  );
};

const StepIndicator: React.FC<{ step: CheckoutStep }> = ({ step }) => {
  const steps: { key: CheckoutStep; label: string }[] = [
    { key: 'review', label: 'Review & Asset' },
    { key: 'authorize', label: 'Authorize & Sign' },
    { key: 'receipt', label: 'Receipt & Tracking' },
  ];
  const activeIndex = steps.findIndex((s) => s.key === step);
  return (
    <ol
      className="gridpay-steps"
      style={{ display: 'flex', gap: 12, listStyle: 'none', padding: 0, margin: '0 0 16px' }}
    >
      {steps.map((s, i) => (
        <li
          key={s.key}
          aria-current={s.key === step ? 'step' : undefined}
          style={{
            fontSize: 13,
            fontWeight: i === activeIndex ? 600 : 400,
            opacity: i <= activeIndex ? 1 : 0.5,
          }}
        >
          {i + 1}. {s.label}
        </li>
      ))}
    </ol>
  );
};

const WidgetGridPayCheckout: React.FC<GridPayCheckoutProps> = ({
  merchant,
  items,
  assets,
  escrow,
  loyaltyPointsAvailable = 0n,
  loyaltyPointValueUsd = 0n,
  refundVoucherUsd = 0n,
  networkFeeXlm = DEFAULT_FEE_XLM_STROOPS,
  xlmUsdRate = DEFAULT_XLM_USD_RATE,
  feeSplitBps = 0,
  expiresAt,
  paymentId,
  stellarExpertUrl,
  onSign,
  onCancel,
  onError,
  onAddTrustline,
  onDownloadReceipt,
  onTrackEscrow,
  onRequestSupport,
}) => {
  const [step, setStep] = useState<CheckoutStep>('review');
  const [selectedAsset, setSelectedAsset] = useState<string>(assets[0]?.code ?? 'XLM');
  const [useLoyalty, setUseLoyalty] = useState(false);
  const [useVoucher, setUseVoucher] = useState(false);
  const [signing, setSigning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { remainingMs, expired } = useCountdown(expiresAt);
  const asset = useMemo(
    () => assets.find((a) => a.code === selectedAsset) ?? assets[0],
    [assets, selectedAsset]
  );

  const parsedItems = useMemo(
    () => items.map((item) => ({ ...item, stroops: parseStroops(item.amount) })),
    [items]
  );

  const subtotalStroops = useMemo(
    () => parsedItems.reduce((sum, item) => sum + item.stroops, 0n),
    [parsedItems]
  );

  const loyaltyAvailableCount = useMemo(
    () => parsePoints(loyaltyPointsAvailable),
    [loyaltyPointsAvailable]
  );
  const loyaltyUnitUsdStroops = useMemo(
    () => safeParseStroops(loyaltyPointValueUsd, 0n),
    [loyaltyPointValueUsd]
  );
  const voucherUsdStroops = useMemo(
    () => safeParseStroops(refundVoucherUsd, 0n),
    [refundVoucherUsd]
  );

  const loyaltyDiscountStroops = useMemo(() => {
    if (!useLoyalty) return 0n;
    const raw = loyaltyAvailableCount * loyaltyUnitUsdStroops;
    return raw < subtotalStroops ? raw : subtotalStroops;
  }, [useLoyalty, loyaltyAvailableCount, loyaltyUnitUsdStroops, subtotalStroops]);

  const voucherDiscountStroops = useMemo(() => {
    if (!useVoucher) return 0n;
    const remaining = subtotalStroops - loyaltyDiscountStroops;
    return voucherUsdStroops < remaining ? voucherUsdStroops : remaining;
  }, [useVoucher, subtotalStroops, loyaltyDiscountStroops, voucherUsdStroops]);

  const totalUsdStroops = subtotalStroops - loyaltyDiscountStroops - voucherDiscountStroops;

  const networkFeeStroops = useMemo(
    () => safeParseStroops(networkFeeXlm, DEFAULT_FEE_XLM_STROOPS),
    [networkFeeXlm]
  );
  const xlmRateStroops = useMemo(
    () => safeParseStroops(xlmUsdRate, DEFAULT_XLM_USD_RATE),
    [xlmUsdRate]
  );
  const feeUsdStroops = useMemo(
    () => mulDivFloor(networkFeeStroops, xlmRateStroops, RATE_SCALE),
    [networkFeeStroops, xlmRateStroops]
  );

  const assetRateStroops = useMemo(
    () => (asset ? parseStroops(asset.usdRate) : RATE_SCALE),
    [asset]
  );

  // Use mulDivCeil for inflow conversion so customer settles at least the USD total.
  const convertedTotalStroops = useMemo(() => {
    if (totalUsdStroops === 0n) return 0n;
    return mulDivCeil(totalUsdStroops, RATE_SCALE, assetRateStroops);
  }, [totalUsdStroops, assetRateStroops]);

  const safeSplitBps = Math.max(0, Math.min(Number(BPS_DENOMINATOR) - 1, Math.trunc(feeSplitBps)));
  const protocolFeeStroops = useMemo(
    () => mulDivFloor(convertedTotalStroops, BigInt(safeSplitBps), BPS_DENOMINATOR),
    [convertedTotalStroops, safeSplitBps]
  );
  const merchantNetStroops = convertedTotalStroops - protocolFeeStroops;

  const assetBalanceStroops = useMemo(
    () => (asset?.balance !== undefined ? parseStroops(asset.balance) : undefined),
    [asset]
  );

  const needsTrustline = asset ? asset.hasTrustline === false : false;
  const insufficientBalance =
    assetBalanceStroops !== undefined && assetBalanceStroops < convertedTotalStroops;

  const handleAddTrustline = useCallback(async () => {
    if (!asset || !onAddTrustline) return;
    setError(null);
    try {
      await onAddTrustline(asset.code);
    } catch (e) {
      const msg = 'Could not add trustline. Please try again.';
      setError(msg);
      onError?.(e instanceof Error ? e : new Error(msg));
    }
  }, [asset, onAddTrustline, onError]);

  const handleSign = useCallback(async () => {
    if (!asset || expired) return;
    setSigning(true);
    setError(null);
    try {
      await onSign?.({
        assetCode: asset.code,
        totalUsdStroops,
        assetAmountStroops: convertedTotalStroops,
        feeStroops: networkFeeStroops,
        protocolFeeStroops,
        merchantNetStroops,
      });
      setStep('receipt');
    } catch (e) {
      const msg = 'Wallet rejected the signature. No funds were moved.';
      setError(msg);
      onError?.(e instanceof Error ? e : new Error(msg));
    } finally {
      setSigning(false);
    }
  }, [
    asset,
    expired,
    onSign,
    onError,
    totalUsdStroops,
    convertedTotalStroops,
    networkFeeStroops,
    protocolFeeStroops,
    merchantNetStroops,
  ]);

  const displayMoneyAsset = asset?.code === 'USDC' ? 'USDC' : 'XLM';

  return (
    <div
      className="gridpay-checkout"
      style={{ maxWidth: 560, margin: '0 auto', fontFamily: 'system-ui, sans-serif' }}
    >
      <StepIndicator step={step} />

      {expiresAt && !expired && (
        <div
          role="timer"
          aria-live="polite"
          style={{
            fontSize: 13,
            marginBottom: 12,
            color: remainingMs < 60000 ? '#b71c1c' : '#555',
          }}
        >
          Session expires in {formatCountdown(remainingMs)}
        </div>
      )}
      {expired && (
        <div
          role="alert"
          style={{
            padding: 12,
            background: '#ffebee',
            color: '#b71c1c',
            borderRadius: 8,
            marginBottom: 12,
          }}
        >
          This checkout session has expired. Please restart checkout to get a fresh quote.
        </div>
      )}

      {step === 'review' && (
        <section aria-label="Review and asset selection">
          <header style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
            <h2 style={{ margin: 0, fontSize: 18 }}>{merchant.name}</h2>
            <VerifiedBadge tier={merchant.verifiedTier} />
          </header>

          <ul style={{ listStyle: 'none', padding: 0, margin: '0 0 12px' }}>
            {parsedItems.map((item, i) => (
              <li
                key={i}
                style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0' }}
              >
                <span>{item.label}</span>
                <span>{formatUsdFromStroops(item.stroops)}</span>
              </li>
            ))}
          </ul>

          <div style={{ marginBottom: 12 }}>
            <label
              htmlFor="gridpay-asset"
              style={{ display: 'block', fontSize: 13, marginBottom: 4 }}
            >
              Pay with
            </label>
            <select
              id="gridpay-asset"
              value={selectedAsset}
              onChange={(e) => setSelectedAsset(e.target.value)}
              style={{ width: '100%', padding: 8 }}
            >
              {assets.map((a) => (
                <option key={a.code} value={a.code}>
                  {a.code}
                </option>
              ))}
            </select>
            {asset && (
              <div
                data-testid="converted-amount"
                style={{ fontSize: 12, color: '#555', marginTop: 4, minHeight: 16 }}
              >
                â‰ˆ{' '}
                <MoneyDisplay
                  amount={convertedTotalStroops}
                  asset={displayMoneyAsset}
                  fiatEquivalent={formatUsdFromStroops(totalUsdStroops)}
                  size="sm"
                />{' '}
                ({asset.code} at live oracle rate)
              </div>
            )}
          </div>

          {(loyaltyAvailableCount > 0n || voucherUsdStroops > 0n) && (
            <fieldset
              style={{
                border: '1px solid #ddd',
                borderRadius: 8,
                padding: 8,
                marginBottom: 12,
              }}
            >
              <legend style={{ fontSize: 13 }}>Savings</legend>
              {loyaltyAvailableCount > 0n && (
                <label style={{ display: 'block', fontSize: 13 }}>
                  <input
                    type="checkbox"
                    checked={useLoyalty}
                    onChange={(e) => setUseLoyalty(e.target.checked)}
                  />{' '}
                  Redeem loyalty points
                </label>
              )}
              {voucherUsdStroops > 0n && (
                <label style={{ display: 'block', fontSize: 13 }}>
                  <input
                    type="checkbox"
                    checked={useVoucher}
                    onChange={(e) => setUseVoucher(e.target.checked)}
                  />{' '}
                  Apply refund voucher
                </label>
              )}
            </fieldset>
          )}

          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              fontWeight: 600,
              marginBottom: 12,
            }}
          >
            <span>Total</span>
            <span data-testid="total-usd">{formatUsdFromStroops(totalUsdStroops)}</span>
          </div>

          {safeSplitBps > 0 && (
            <div
              data-testid="fee-split-disclosure"
              style={{ fontSize: 12, color: '#555', marginBottom: 12 }}
            >
              <div>
                Protocol fee ({safeSplitBps / 100}%): {formatStroops(protocolFeeStroops)}{' '}
                {asset?.code}
              </div>
              <div>
                Merchant net: {formatStroops(merchantNetStroops)} {asset?.code}
              </div>
            </div>
          )}

          {escrow && (
            <div
              data-testid="escrow-disclosure"
              style={{
                padding: 12,
                background: '#e3f2fd',
                borderRadius: 8,
                fontSize: 13,
                marginBottom: 12,
              }}
            >
              <strong>Buyer Protection (Escrow)</strong>
              <p style={{ margin: '4px 0 0' }}>
                Your payment is held for {escrow.holdPeriodDays} days before release to the
                merchant. You can open a dispute within {escrow.disputeWindowDays} days.
              </p>
            </div>
          )}

          <button
            type="button"
            disabled={expired}
            onClick={() => setStep('authorize')}
            style={{ width: '100%', padding: 12 }}
          >
            Continue to authorize
          </button>
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              style={{
                width: '100%',
                padding: 8,
                marginTop: 8,
                background: 'transparent',
                border: 'none',
              }}
            >
              Cancel
            </button>
          )}
        </section>
      )}

      {step === 'authorize' && (
        <section aria-label="Authorize and sign">
          {needsTrustline && (
            <div
              style={{
                padding: 12,
                background: '#fff8e1',
                borderRadius: 8,
                marginBottom: 12,
              }}
            >
              <p style={{ margin: '0 0 8px', fontSize: 13 }}>
                Need {asset?.code} trustline? Add in 1 click.
              </p>
              <button type="button" onClick={handleAddTrustline}>
                Add {asset?.code} trustline
              </button>
            </div>
          )}
          {insufficientBalance && (
            <div
              role="alert"
              style={{
                padding: 12,
                background: '#ffebee',
                borderRadius: 8,
                marginBottom: 12,
                fontSize: 13,
              }}
            >
              Insufficient {asset?.code} balance â€” switch payment asset.
            </div>
          )}

          <div
            style={{
              padding: 12,
              border: '1px solid #ddd',
              borderRadius: 8,
              marginBottom: 12,
              fontSize: 13,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>Payment</span>
              <span>
                {formatUsdFromStroops(totalUsdStroops)} ({formatStroops(convertedTotalStroops)}{' '}
                {asset?.code})
              </span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', color: '#555' }}>
              <span>Soroban network fee</span>
              <span>
                {formatStroops(networkFeeStroops)} XLM (~{formatUsdFromStroops(feeUsdStroops)})
              </span>
            </div>
          </div>

          {error && (
            <div role="alert" style={{ color: '#b71c1c', fontSize: 13, marginBottom: 12 }}>
              {error}
            </div>
          )}

          <button
            type="button"
            disabled={signing || expired || needsTrustline || insufficientBalance}
            onClick={handleSign}
            style={{ width: '100%', padding: 12 }}
          >
            {signing ? 'Waiting for walletâ€¦' : 'Sign payment'}
          </button>
          <button
            type="button"
            onClick={() => setStep('review')}
            style={{
              width: '100%',
              padding: 8,
              marginTop: 8,
              background: 'transparent',
              border: 'none',
            }}
          >
            Back
          </button>
        </section>
      )}

      {step === 'receipt' && (
        <section aria-label="Receipt and tracking">
          <div
            style={{
              padding: 16,
              border: '1px solid #c8e6c9',
              background: '#f1f8e9',
              borderRadius: 8,
              marginBottom: 12,
            }}
          >
            <h2 style={{ margin: '0 0 8px', fontSize: 16 }}>Payment received</h2>
            {paymentId && (
              <p style={{ margin: '0 0 4px', fontSize: 13 }}>
                Payment ID: <code>{paymentId}</code>
              </p>
            )}
            <p style={{ margin: 0, fontSize: 13 }}>
              Amount: {formatUsdFromStroops(totalUsdStroops)} (
              {formatStroops(convertedTotalStroops)} {asset?.code})
            </p>
          </div>

          <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
            <button type="button" onClick={() => onDownloadReceipt?.('pdf')}>
              Download PDF
            </button>
            <button type="button" onClick={() => onDownloadReceipt?.('json')}>
              Download JSON
            </button>
          </div>

          {stellarExpertUrl && (
            <p style={{ fontSize: 13 }}>
              <a href={stellarExpertUrl} target="_blank" rel="noopener noreferrer">
                View on Stellar Expert
              </a>
            </p>
          )}

          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" onClick={onTrackEscrow} style={{ flex: 1, padding: 12 }}>
              Track Escrow
            </button>
            <button type="button" onClick={onRequestSupport} style={{ flex: 1, padding: 12 }}>
              Request Support
            </button>
          </div>
        </section>
      )}
    </div>
  );
};


export const GridPayCheckout: React.FC<GridPayCheckoutProps | HostedGridPayCheckoutProps> = (props) => {
  if ('sessionId' in props) {
    return <HostedGridPayCheckout {...props} />;
  }
  return <WidgetGridPayCheckout {...props} />;
};

export default GridPayCheckout;


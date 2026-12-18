import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

/**
 * RefundRequestForm
 *
 * Guided refund request form for the Dispute Resolution & Evidence Submission Portal.
 *
 * Responsibilities:
 *  - Enforce mandatory RefundReasonCode selection (ProductDefect, NonDelivery,
 *    DuplicateCharge, Unauthorized, CustomerRequest, Other).
 *  - Check eligibility via `can_refund_payment` before allowing submission.
 *  - Preview the net refund amount via `preview_net_refund` (live breakdown).
 *  - Submit `request_refund` via the TypeScript SDK.
 *  - Surface deadline / expiry information derived from the Soroban ledger
 *    timestamp (never the local OS clock).
 *
 * The component is intentionally dependency-light: the SDK client is injected
 * via props so it can be mocked in tests.
 */

export type RefundReasonCode =
  | 'ProductDefect'
  | 'NonDelivery'
  | 'DuplicateCharge'
  | 'Unauthorized'
  | 'CustomerRequest'
  | 'Other';

export const REFUND_REASON_CODES: readonly RefundReasonCode[] = [
  'ProductDefect',
  'NonDelivery',
  'DuplicateCharge',
  'Unauthorized',
  'CustomerRequest',
  'Other',
] as const;

export const REFUND_REASON_LABELS: Record<RefundReasonCode, string> = {
  ProductDefect: 'Product defect / not as described',
  NonDelivery: 'Item or service not delivered',
  DuplicateCharge: 'Duplicate charge',
  Unauthorized: 'Unauthorized transaction',
  CustomerRequest: 'Customer request (change of mind)',
  Other: 'Other (explain below)',
};

/** Maximum length for the free-form description. */
export const MAX_DESCRIPTION_LENGTH = 2000;

/** Minimum length for the "Other" reason description. */
export const MIN_OTHER_DESCRIPTION_LENGTH = 20;

export interface NetRefundPreview {
  /** Gross amount originally charged, in stroops (string to avoid precision loss). */
  grossAmount: string;
  /** Platform / processing fee deducted, in stroops. */
  feeAmount: string;
  /** Net amount the customer will receive, in stroops. */
  netAmount: string;
  /** Asset code / contract id of the refunded asset. */
  asset: string;
  /** Optional human-readable breakdown lines returned by the contract. */
  breakdown?: Array<{ label: string; amount: string }>;
}

export interface RefundEligibility {
  eligible: boolean;
  /** Reason the payment is not refundable, if any. */
  reason?: string;
  /** Ledger timestamp (seconds since epoch) after which refunds are no longer allowed. */
  refundWindowEndsAt?: number;
}

export interface RequestRefundResult {
  refundId: string;
  txHash: string;
}

/**
 * Minimal SDK surface required by this form. Implemented by the generated
 * Soroban TypeScript SDK client.
 */
export interface RefundSdkClient {
  canRefundPayment(args: { paymentId: string }): Promise<RefundEligibility>;
  previewNetRefund(args: {
    paymentId: string;
    reasonCode: RefundReasonCode;
    amount?: string;
  }): Promise<NetRefundPreview>;
  requestRefund(args: {
    paymentId: string;
    reasonCode: RefundReasonCode;
    description: string;
    amount?: string;
  }): Promise<RequestRefundResult>;
  /** Latest synchronized Soroban ledger timestamp (seconds since epoch). */
  getLatestLedgerTimestamp(): Promise<number>;
}

export interface RefundRequestFormProps {
  paymentId?: string;
  sdk?: RefundSdkClient;
  /** Optional partial refund amount, in stroops. Defaults to full refund. */
  amount?: string;
  /** Optional maximum refundable amount in stroops for partial vs full bounds validation. */
  maxAmount?: string;
  /** Optional externally synchronized ledger timestamp (seconds since epoch). */
  ledgerNow?: number | null;
  /** Called after a successful on-chain submission. */
  onSubmitted?: (result: RequestRefundResult) => void;
  /** Optional direct submit callback when sdk is not provided (e.g. DisputeWorkspace). */
  onSubmit?: (payload: {
    paymentId: string;
    reasonCode: RefundReasonCode;
    amount?: string;
    notes?: string;
  }) => Promise<void> | void;
  /** Called whenever the selected reason code changes. */
  onReasonChange?: (reason: RefundReasonCode | null) => void;
  /** Optional class name for layout integration. */
  className?: string;
}

type SubmitState =
  | { status: 'idle' }
  | { status: 'submitting' }
  | { status: 'success'; result: RequestRefundResult }
  | { status: 'error'; message: string };

function isValidReasonCode(value: unknown): value is RefundReasonCode {
  return (
    typeof value === 'string' &&
    (REFUND_REASON_CODES as readonly string[]).includes(value)
  );
}

function formatStroops(stroops: string): string {
  // Stellar uses 7 decimal places.
  const negative = stroops.startsWith('-');
  const digits = (negative ? stroops.slice(1) : stroops).padStart(8, '0');
  const whole = digits.slice(0, -7);
  const frac = digits.slice(-7).replace(/0+$/, '');
  const formatted = frac.length > 0 ? `${whole}.${frac}` : whole;
  return negative ? `-${formatted}` : formatted;
}

function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const days = Math.floor(s / 86400);
  const hours = Math.floor((s % 86400) / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  const seconds = s % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0 || days > 0) parts.push(`${hours}h`);
  parts.push(`${minutes}m`);
  parts.push(`${seconds}s`);
  return parts.join(' ');
}

export const RefundRequestForm: React.FC<RefundRequestFormProps> = ({
  paymentId = '',
  sdk,
  amount,
  maxAmount,
  ledgerNow: externalLedgerNow,
  onSubmitted,
  onSubmit,
  onReasonChange,
  className,
}) => {
  const [localPaymentId, setLocalPaymentId] = useState(paymentId);
  const effectivePaymentId = paymentId || localPaymentId;
  const [refundMode, setRefundMode] = useState<'full' | 'partial'>(amount ? 'partial' : 'full');
  const [partialAmount, setPartialAmount] = useState(amount ?? '');
  const [reasonCode, setReasonCode] = useState<RefundReasonCode | null>(null);
  const [description, setDescription] = useState('');
  const [eligibility, setEligibility] = useState<RefundEligibility | null>(
    sdk ? null : { eligible: true },
  );
  const [eligibilityError, setEligibilityError] = useState<string | null>(null);
  const [preview, setPreview] = useState<NetRefundPreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [syncedLedgerNow, setSyncedLedgerNow] = useState<number | null>(null);
  const ledgerNow = externalLedgerNow !== undefined ? externalLedgerNow : syncedLedgerNow;
  const [submitState, setSubmitState] = useState<SubmitState>({ status: 'idle' });
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const effectiveAmount =
    refundMode === 'partial' ? (partialAmount.trim() || undefined) : amount;

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // ---- Eligibility check ---------------------------------------------------
  useEffect(() => {
    if (!sdk || !effectivePaymentId) {
      if (!sdk) setEligibility({ eligible: true });
      return;
    }
    let cancelled = false;
    setEligibility(null);
    setEligibilityError(null);

    sdk
      .canRefundPayment({ paymentId: effectivePaymentId })
      .then((result) => {
        if (!cancelled && mountedRef.current) setEligibility(result);
      })
      .catch((err: unknown) => {
        if (!cancelled && mountedRef.current) {
          setEligibilityError(
            err instanceof Error ? err.message : 'Failed to check refund eligibility',
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [sdk, effectivePaymentId]);

  // ---- Ledger timestamp sync ----------------------------------------------
  useEffect(() => {
    if (!sdk || externalLedgerNow !== undefined) return;
    let cancelled = false;
    let timer: ReturnType<typeof setInterval> | undefined;

    const sync = () => {
      sdk
        .getLatestLedgerTimestamp()
        .then((ts) => {
          if (!cancelled && mountedRef.current) setSyncedLedgerNow(ts);
        })
        .catch(() => {
          /* keep last known ledger time on transient failures */
        });
    };

    sync();
    timer = setInterval(sync, 5000);

    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
    };
  }, [sdk, externalLedgerNow]);

  // ---- Net refund preview --------------------------------------------------
  useEffect(() => {
    if (!sdk || !reasonCode || !effectivePaymentId) {
      setPreview(null);
      setPreviewError(null);
      return;
    }
    let cancelled = false;
    setPreviewError(null);

    sdk
      .previewNetRefund({ paymentId: effectivePaymentId, reasonCode, amount: effectiveAmount })
      .then((result) => {
        if (!cancelled && mountedRef.current) setPreview(result);
      })
      .catch((err: unknown) => {
        if (!cancelled && mountedRef.current) {
          setPreview(null);
          setPreviewError(
            err instanceof Error ? err.message : 'Failed to preview net refund',
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [sdk, effectivePaymentId, reasonCode, effectiveAmount]);

  const handleReasonChange = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      const value = event.target.value;
      const next = value === '' ? null : value;
      if (next !== null && !isValidReasonCode(next)) {
        setFieldErrors((prev) => ({ ...prev, reasonCode: 'Invalid refund reason code' }));
        return;
      }
      setFieldErrors((prev) => {
        const { reasonCode: _omit, ...rest } = prev;
        return rest;
      });
      setReasonCode(next);
      onReasonChange?.(next);
    },
    [onReasonChange],
  );

  const refundWindowExpired = useMemo(() => {
    if (!eligibility || ledgerNow === null) return false;
    if (typeof eligibility.refundWindowEndsAt !== 'number') return false;
    return ledgerNow >= eligibility.refundWindowEndsAt;
  }, [eligibility, ledgerNow]);

  const secondsUntilWindowEnds = useMemo(() => {
    if (!eligibility || ledgerNow === null) return null;
    if (typeof eligibility.refundWindowEndsAt !== 'number') return null;
    return eligibility.refundWindowEndsAt - ledgerNow;
  }, [eligibility, ledgerNow]);

  const validate = useCallback((): boolean => {
    const errors: Record<string, string> = {};

    if (reasonCode === null) {
      errors.reasonCode = 'Please select a refund reason code';
    } else if (!isValidReasonCode(reasonCode)) {
      errors.reasonCode = 'Invalid refund reason code';
    }

    if (reasonCode === 'Other' && description.trim().length < MIN_OTHER_DESCRIPTION_LENGTH) {
      errors.description = `Please describe the reason (at least ${MIN_OTHER_DESCRIPTION_LENGTH} characters)`;
    }

    if (description.length > MAX_DESCRIPTION_LENGTH) {
      errors.description = `Description must be at most ${MAX_DESCRIPTION_LENGTH} characters`;
    }

    if (refundMode === 'partial') {
      const trimmed = partialAmount.trim();
      if (!/^\d+$/.test(trimmed) || BigInt(trimmed) <= 0n) {
        errors.amount = 'Partial refund amount must be a positive integer (in stroops)';
      } else if (maxAmount && /^\d+$/.test(maxAmount) && BigInt(trimmed) > BigInt(maxAmount)) {
        errors.amount = `Partial refund amount cannot exceed ${formatStroops(maxAmount)} (${maxAmount} stroops)`;
      }
    }

    if (eligibility && !eligibility.eligible) {
      errors.eligibility = eligibility.reason ?? 'This payment is not eligible for a refund';
    }

    if (refundWindowExpired) {
      errors.eligibility = 'The refund window for this payment has expired';
    }

    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  }, [reasonCode, description, refundMode, partialAmount, maxAmount, eligibility, refundWindowExpired]);

  const handleSubmit = useCallback(
    async (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (submitState.status === 'submitting') return;

      if (!validate()) return;
      if (reasonCode === null) return; // narrowed by validate, but keep TS happy

      setSubmitState({ status: 'submitting' });
      try {
        if (sdk) {
          const result = await sdk.requestRefund({
            paymentId: effectivePaymentId,
            reasonCode,
            description: description.trim(),
            amount: effectiveAmount,
          });
          if (!mountedRef.current) return;
          setSubmitState({ status: 'success', result });
          onSubmitted?.(result);
        } else {
          await onSubmit?.({
            paymentId: effectivePaymentId,
            reasonCode,
            amount: effectiveAmount,
            notes: description.trim() || undefined,
          });
          if (!mountedRef.current) return;
          setSubmitState({
            status: 'success',
            result: { refundId: 'pending', txHash: 'pending' },
          });
        }
      } catch (err: unknown) {
        if (!mountedRef.current) return;
        setSubmitState({
          status: 'error',
          message: err instanceof Error ? err.message : 'Failed to submit refund request',
        });
      }
    },
    [sdk, effectivePaymentId, reasonCode, description, effectiveAmount, validate, submitState.status, onSubmitted, onSubmit],
  );

  const submitDisabled =
    submitState.status === 'submitting' ||
    submitState.status === 'success' ||
    eligibility === null ||
    eligibility.eligible === false ||
    refundWindowExpired;

  return (
    <form
      className={className}
      onSubmit={handleSubmit}
      noValidate
      aria-label="Refund request form"
      data-testid="refund-request-form"
    >
      <header>
        <h2>Request a refund</h2>
        {paymentId ? (
          <p>
            Payment <code>{paymentId}</code>
          </p>
        ) : (
          <div>
            <label htmlFor="refund-payment-id">Payment ID</label>
            <input
              id="refund-payment-id"
              type="text"
              value={localPaymentId}
              onChange={(e) => setLocalPaymentId(e.target.value)}
            />
          </div>
        )}
      </header>

      {/* Eligibility status */}
      {eligibilityError && (
        <div role="alert" data-testid="eligibility-error">
          Unable to verify refund eligibility: {eligibilityError}
        </div>
      )}
      {eligibility && !eligibility.eligible && (
        <div role="alert" data-testid="ineligible-notice">
          This payment is not eligible for a refund
          {eligibility.reason ? `: ${eligibility.reason}` : '.'}
        </div>
      )}
      {refundWindowExpired && (
        <div role="alert" data-testid="refund-window-expired">
          The refund window for this payment has expired.
        </div>
      )}
      {!refundWindowExpired && secondsUntilWindowEnds !== null && (
        <div data-testid="refund-window-countdown">
          Refund window closes in {formatDuration(secondsUntilWindowEnds)}
          {secondsUntilWindowEnds <= 600 && (
            <strong data-testid="refund-window-warning">
              {' '}
              — less than 10 minutes remaining!
            </strong>
          )}
        </div>
      )}

      {/* Reason code */}
      <div>
        <label htmlFor="refund-reason-code">Refund reason (required)</label>
        <select
          id="refund-reason-code"
          name="reasonCode"
          value={reasonCode ?? ''}
          onChange={handleReasonChange}
          aria-invalid={fieldErrors.reasonCode ? true : undefined}
          aria-describedby={fieldErrors.reasonCode ? 'refund-reason-code-error' : undefined}
          required
        >
          <option value="">Select a reason…</option>
          {REFUND_REASON_CODES.map((code) => (
            <option key={code} value={code}>
              {REFUND_REASON_LABELS[code]}
            </option>
          ))}
        </select>
        {fieldErrors.reasonCode && (
          <p id="refund-reason-code-error" role="alert" data-testid="reason-code-error">
            {fieldErrors.reasonCode}
          </p>
        )}
        {reasonCode === 'ProductDefect' && (
          <p className="refund-rma-hint" data-testid="rma-hint">
            RMA required: ProductDefect claims require a Return Merchandise Authorization (RMA) or photographic defect evidence.
          </p>
        )}
      </div>

      {/* Refund amount (full vs partial) */}
      {(maxAmount !== undefined || amount !== undefined) && (
        <div>
          <fieldset>
            <legend>Refund amount</legend>
            <label>
              <input
                type="radio"
                name="refundMode"
                value="full"
                checked={refundMode === 'full'}
                onChange={() => setRefundMode('full')}
              />
              Full refund{maxAmount ? ` (${formatStroops(maxAmount)} max)` : ''}
            </label>
            <label>
              <input
                type="radio"
                name="refundMode"
                value="partial"
                checked={refundMode === 'partial'}
                onChange={() => setRefundMode('partial')}
              />
              Partial refund
            </label>
            {refundMode === 'partial' && (
              <div>
                <label htmlFor="refund-partial-amount">Partial amount (stroops)</label>
                <input
                  id="refund-partial-amount"
                  type="text"
                  inputMode="numeric"
                  value={partialAmount}
                  onChange={(e) => setPartialAmount(e.target.value)}
                  aria-invalid={fieldErrors.amount ? true : undefined}
                />
              </div>
            )}
          </fieldset>
          {fieldErrors.amount && (
            <p role="alert" data-testid="amount-error">
              {fieldErrors.amount}
            </p>
          )}
        </div>
      )}

      {/* Description */}
      <div>
        <label htmlFor="refund-description">
          Description{reasonCode === 'Other' ? ' (required)' : ' (optional)'}
        </label>
        <textarea
          id="refund-description"
          name="description"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          maxLength={MAX_DESCRIPTION_LENGTH}
          rows={4}
          aria-invalid={fieldErrors.description ? true : undefined}
          aria-describedby={fieldErrors.description ? 'refund-description-error' : undefined}
        />
        <small>
          {description.length}/{MAX_DESCRIPTION_LENGTH}
        </small>
        {fieldErrors.description && (
          <p id="refund-description-error" role="alert" data-testid="description-error">
            {fieldErrors.description}
          </p>
        )}
      </div>

      {/* Net refund preview */}
      <section aria-label="Net refund preview" data-testid="net-refund-preview">
        <h3>Refund breakdown</h3>
        {previewError && (
          <p role="alert" data-testid="preview-error">
            {previewError}
          </p>
        )}
        {!previewError && !preview && <p>Select a reason to preview the refund amount.</p>}
        {preview && (
          <dl>
            <dt>Gross amount</dt>
            <dd data-testid="preview-gross">
              {formatStroops(preview.grossAmount)} {preview.asset}
            </dd>
            <dt>Fees</dt>
            <dd data-testid="preview-fees">
              -{formatStroops(preview.feeAmount)} {preview.asset}
            </dd>
            {preview.breakdown?.map((line) => (
              <React.Fragment key={line.label}>
                <dt>{line.label}</dt>
                <dd>{formatStroops(line.amount)}</dd>
              </React.Fragment>
            ))}
            <dt>
              <strong>Net refund</strong>
            </dt>
            <dd data-testid="preview-net">
              <strong>
                {formatStroops(preview.netAmount)} {preview.asset}
              </strong>
            </dd>
          </dl>
        )}
      </section>

      {fieldErrors.eligibility && (
        <p role="alert" data-testid="eligibility-field-error">
          {fieldErrors.eligibility}
        </p>
      )}

      {submitState.status === 'error' && (
        <p role="alert" data-testid="submit-error">
          {submitState.message}
        </p>
      )}
      {submitState.status === 'success' && (
        <p role="status" data-testid="submit-success">
          Refund request submitted (id: {submitState.result.refundId}, tx:{' '}
          {submitState.result.txHash}).
        </p>
      )}

      <button type="submit" disabled={submitDisabled} data-testid="submit-refund">
        {submitState.status === 'submitting' ? 'Submitting…' : 'Submit refund request'}
      </button>
    </form>
  );
};

export default RefundRequestForm;

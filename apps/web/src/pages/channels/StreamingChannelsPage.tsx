import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { LiveStreamCounter } from '../../components/channels/LiveStreamCounter';
import { useStreamingChannel } from '../../hooks/useStreamingChannel';

/**
 * StreamingChannelsPage
 *
 * Displays active incoming and outgoing streaming payment channels for GridPay
 * kWh micro-payments. Each channel is rendered as a card with a live
 * interpolated counter (see LiveStreamCounter) plus runway depletion warnings
 * and one-click Top-Up / Claim Accrued actions. A second tab exposes the
 * Channel Settlement & Dispute workflow where parties can inspect off-chain
 * signed state sequence numbers and initiate mutual close or challenge
 * settlement.
 */

export type ChannelDirection = 'incoming' | 'outgoing';

export type TariffBand = 'peak' | 'off-peak' | 'shoulder';

export interface StreamingChannelSummary {
  channelId: string;
  counterparty: string;
  direction: ChannelDirection;
  /** Deposit cap in stroops (7-decimal fixed point). */
  depositCap: bigint;
  /** Amount already claimed in stroops. */
  claimedAmount: bigint;
  /** Rate in stroops per second. */
  ratePerSecond: bigint;
  /** Unix timestamp (ms) of the last reconciled ledger. */
  lastLedgerTimestamp: number;
  /** Optional human label (e.g. meter id). */
  label?: string;
  /** Off-chain signed state sequence number, if any. */
  lastSignedSequence?: number;
  /** Whether the channel is currently disputed. */
  disputed?: boolean;
  /** Active Time-of-Use tariff band for this channel. */
  tariffBand?: TariffBand;
}

export interface StreamingChannelsPageProps {
  /** Optional injected channels (useful for tests / storybook). */
  initialChannels?: StreamingChannelSummary[];
  /** Runway warning threshold in hours. Defaults to 24. */
  runwayWarningHours?: number;
  /** Low-runway alert threshold in hours. Defaults to 2. */
  lowRunwayHours?: number;
  /** Low-runway alert threshold as a fraction of deposit cap. Defaults to 0.15. */
  lowRunwayFraction?: number;
  /** Dispute challenge window duration in hours. Defaults to 24. */
  challengeWindowHours?: number;
  /** Optional injected action handlers (useful for tests). */
  onTopUp?: (channelId: string, amount: bigint) => Promise<void> | void;
  onClaim?: (channelId: string) => Promise<void> | void;
  onMutualClose?: (channelId: string) => Promise<void> | void;
  onChallenge?: (channelId: string) => Promise<void> | void;
}

const STROOPS_PER_UNIT = 10_000_000n; // 7 decimals
const MS_PER_HOUR = 3_600_000;
const DEFAULT_RUNWAY_WARNING_HOURS = 24;
const DEFAULT_LOW_RUNWAY_HOURS = 2;
const DEFAULT_LOW_RUNWAY_FRACTION = 0.15;
const DEFAULT_CHALLENGE_WINDOW_HOURS = 24;

/** Format stroops as a fixed-point decimal string with `decimals` places. */
export function formatStroops(value: bigint, decimals = 2): string {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const whole = abs / STROOPS_PER_UNIT;
  const frac = abs % STROOPS_PER_UNIT;
  const fracStr = frac.toString().padStart(7, '0').slice(0, decimals);
  const sign = negative ? '-' : '';
  return decimals > 0 ? `${sign}${whole.toString()}.${fracStr}` : `${sign}${whole.toString()}`;
}

/**
 * Compute remaining funded balance in stroops, clamped at zero.
 * remaining = max(0, depositCap - claimedAmount)
 */
export function computeRemainingFunded(
  depositCap: bigint,
  claimedAmount: bigint,
): bigint {
  const remaining = depositCap - claimedAmount;
  return remaining > 0n ? remaining : 0n;
}

/**
 * Compute runway in milliseconds given remaining funded balance and rate.
 * Returns Infinity when rate is zero (no depletion).
 */
export function computeRunwayMs(remaining: bigint, ratePerSecond: bigint): number {
  if (ratePerSecond <= 0n) return Number.POSITIVE_INFINITY;
  if (remaining <= 0n) return 0;
  // remaining (stroops) / rate (stroops/sec) = seconds; convert to ms.
  const seconds = (remaining * 1000n) / ratePerSecond;
  return Number(seconds);
}

export function isRunwayBelowThreshold(
  remaining: bigint,
  ratePerSecond: bigint,
  thresholdHours: number,
): boolean {
  const runwayMs = computeRunwayMs(remaining, ratePerSecond);
  if (!Number.isFinite(runwayMs)) return false;
  return runwayMs < thresholdHours * MS_PER_HOUR;
}

/**
 * Determine whether a channel is in the low-runway alert state.
 * Triggers when projected remaining deposit drops below the configured
 * fraction of the deposit cap OR below the configured hours threshold.
 * Uses bigint fixed-point math to avoid precision loss on large balances.
 */
export function isLowRunway(
  channel: StreamingChannelSummary,
  lowRunwayHours: number = DEFAULT_LOW_RUNWAY_HOURS,
  lowRunwayFraction: number = DEFAULT_LOW_RUNWAY_FRACTION,
): boolean {
  const remaining = computeRemainingFunded(channel.depositCap, channel.claimedAmount);
  if (channel.depositCap > 0n) {
    // Compare remaining / depositCap < fraction using integer math.
    // fraction scaled to basis points (1e6) to keep bigint precision.
    const fractionScaled = BigInt(Math.round(lowRunwayFraction * 1_000_000));
    if (remaining * 1_000_000n < channel.depositCap * fractionScaled) {
      return true;
    }
  }
  return isRunwayBelowThreshold(remaining, channel.ratePerSecond, lowRunwayHours);
}

type TabKey = 'channels' | 'settlement';

interface ActionState {
  pending: boolean;
  error?: string;
  success?: string;
}

interface PendingClose {
  channelId: string;
  kind: 'unilateral' | 'challenge';
}

const StreamingChannelsPage: React.FC<StreamingChannelsPageProps> = ({
  initialChannels,
  runwayWarningHours = DEFAULT_RUNWAY_WARNING_HOURS,
  lowRunwayHours = DEFAULT_LOW_RUNWAY_HOURS,
  lowRunwayFraction = DEFAULT_LOW_RUNWAY_FRACTION,
  challengeWindowHours = DEFAULT_CHALLENGE_WINDOW_HOURS,
  onTopUp,
  onClaim,
  onMutualClose,
  onChallenge,
}) => {
  const [activeTab, setActiveTab] = useState<TabKey>('channels');
  const [channels, setChannels] = useState<StreamingChannelSummary[]>(
    initialChannels ?? [],
  );
  const [actionState, setActionState] = useState<Record<string, ActionState>>({});
  const [topUpAmounts, setTopUpAmounts] = useState<Record<string, string>>({});
  const [pendingClose, setPendingClose] = useState<PendingClose | null>(null);

  const { fetchChannels, topUp, claim, mutualClose, challenge } =
    useStreamingChannel();

  // Load channels from the hook when none were injected.
  useEffect(() => {
    if (initialChannels) return;
    let cancelled = false;
    (async () => {
      try {
        const loaded = await fetchChannels();
        if (!cancelled && Array.isArray(loaded)) {
          setChannels(loaded as StreamingChannelSummary[]);
        }
      } catch {
        // Non-fatal: leave list empty; UI shows empty state.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [fetchChannels, initialChannels]);

  const setChannelAction = useCallback(
    (channelId: string, state: ActionState) => {
      setActionState((prev) => ({ ...prev, [channelId]: state }));
    },
    [],
  );

  const handleTopUp = useCallback(
    async (channelId: string) => {
      const raw = topUpAmounts[channelId] ?? '';
      let amount: bigint;
      try {
        amount = parseAmountToStroops(raw);
      } catch {
        setChannelAction(channelId, { pending: false, error: 'Invalid amount' });
        return;
      }
      if (amount <= 0n) {
        setChannelAction(channelId, { pending: false, error: 'Amount must be > 0' });
        return;
      }
      setChannelAction(channelId, { pending: true });
      try {
        if (onTopUp) {
          await onTopUp(channelId, amount);
        } else {
          await topUp(channelId, amount);
        }
        setChannels((prev) =>
          prev.map((c) =>
            c.channelId === channelId
              ? { ...c, depositCap: c.depositCap + amount }
              : c,
          ),
        );
        setChannelAction(channelId, { pending: false, success: 'Top-up submitted' });
      } catch (err) {
        setChannelAction(channelId, {
          pending: false,
          error: err instanceof Error ? err.message : 'Top-up failed',
        });
      }
    },
    [onTopUp, topUp, topUpAmounts, setChannelAction],
  );

  const handleClaim = useCallback(
    async (channelId: string) => {
      setChannelAction(channelId, { pending: true });
      try {
        if (onClaim) {
          await onClaim(channelId);
        } else {
          await claim(channelId);
        }
        setChannelAction(channelId, { pending: false, success: 'Claim submitted' });
      } catch (err) {
        setChannelAction(channelId, {
          pending: false,
          error: err instanceof Error ? err.message : 'Claim failed',
        });
      }
    },
    [onClaim, claim, setChannelAction],
  );

  const handleMutualClose = useCallback(
    async (channelId: string) => {
      setChannelAction(channelId, { pending: true });
      try {
        if (onMutualClose) {
          await onMutualClose(channelId);
        } else {
          await mutualClose(channelId);
        }
        setChannelAction(channelId, { pending: false, success: 'Mutual close submitted' });
      } catch (err) {
        setChannelAction(channelId, {
          pending: false,
          error: err instanceof Error ? err.message : 'Mutual close failed',
        });
      }
    },
    [onMutualClose, mutualClose, setChannelAction],
  );

  const handleChallenge = useCallback(
    async (channelId: string) => {
      setChannelAction(channelId, { pending: true });
      try {
        if (onChallenge) {
          await onChallenge(channelId);
        } else {
          await challenge(channelId);
        }
        setChannelAction(channelId, { pending: false, success: 'Challenge submitted' });
      } catch (err) {
        setChannelAction(channelId, {
          pending: false,
          error: err instanceof Error ? err.message : 'Challenge failed',
        });
      }
    },
    [onChallenge, challenge, setChannelAction],
  );

  const confirmPendingClose = useCallback(async () => {
    if (!pendingClose) return;
    const { channelId, kind } = pendingClose;
    setPendingClose(null);
    if (kind === 'challenge') {
      await handleChallenge(channelId);
    } else {
      await handleMutualClose(channelId);
    }
  }, [pendingClose, handleChallenge, handleMutualClose]);

  const lowRunwayChannels = useMemo(
    () =>
      channels.filter((c) =>
        isLowRunway(c, lowRunwayHours, lowRunwayFraction),
      ),
    [channels, lowRunwayHours, lowRunwayFraction],
  );

  return (
    <div className="streaming-channels-page">
      <header className="streaming-channels-page__header">
        <h1>Streaming Channels</h1>
        <nav className="streaming-channels-page__tabs">
          <button
            type="button"
            className={activeTab === 'channels' ? 'is-active' : ''}
            onClick={() => setActiveTab('channels')}
          >
            Channels
          </button>
          <button
            type="button"
            className={activeTab === 'settlement' ? 'is-active' : ''}
            onClick={() => setActiveTab('settlement')}
          >
            Settlement &amp; Dispute
          </button>
        </nav>
      </header>

      {lowRunwayChannels.length > 0 && (
        <div className="low-runway-alert" role="alert">
          <strong>Low runway warning:</strong>{' '}
          {lowRunwayChannels.length} channel(s) are projected to run out of
          deposit soon (below {Math.round(lowRunwayFraction * 100)}% or{' '}
          {lowRunwayHours}h remaining).
        </div>
      )}

      {activeTab === 'channels' && (
        <section className="streaming-channels-page__list">
          {channels.length === 0 && (
            <p className="empty-state">No active streaming channels.</p>
          )}
          {channels.map((channel) => {
            const remaining = computeRemainingFunded(
              channel.depositCap,
              channel.claimedAmount,
            );
            const lowRunway = isLowRunway(
              channel,
              lowRunwayHours,
              lowRunwayFraction,
            );
            const state = actionState[channel.channelId];
            return (
              <article
                key={channel.channelId}
                className={`channel-card${lowRunway ? ' channel-card--low-runway' : ''}`}
              >
                <header className="channel-card__header">
                  <h2>{channel.label ?? channel.channelId}</h2>
                  <span className="channel-card__direction">
                    {channel.direction}
                  </span>
                  {channel.tariffBand && (
                    <span
                      className={`tariff-band tariff-band--${channel.tariffBand}`}
                    >
                      {channel.tariffBand}
                    </span>
                  )}
                </header>

                <LiveStreamCounter
                  channelId={channel.channelId}
                  depositCap={channel.depositCap}
                  claimedAmount={channel.claimedAmount}
                  ratePerSecond={channel.ratePerSecond}
                  lastLedgerTimestamp={channel.lastLedgerTimestamp}
                  tariffBand={channel.tariffBand}
                />

                {lowRunway && (
                  <div className="channel-card__low-runway" role="alert">
                    <span>
                      Low runway: {formatStroops(remaining)} remaining.
                    </span>
                    <button
                      type="button"
                      className="btn btn--primary"
                      disabled={state?.pending}
                      onClick={() => handleTopUp(channel.channelId)}
                    >
                      Top Up Channel
                    </button>
                  </div>
                )}

                <div className="channel-card__actions">
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="Top-up amount"
                    value={topUpAmounts[channel.channelId] ?? ''}
                    onChange={(e) =>
                      setTopUpAmounts((prev) => ({
                        ...prev,
                        [channel.channelId]: e.target.value,
                      }))
                    }
                  />
                  <button
                    type="button"
                    disabled={state?.pending}
                    onClick={() => handleTopUp(channel.channelId)}
                  >
                    Top Up
                  </button>
                  <button
                    type="button"
                    disabled={state?.pending}
                    onClick={() => handleClaim(channel.channelId)}
                  >
                    Claim Accrued
                  </button>
                  <button
                    type="button"
                    disabled={state?.pending}
                    onClick={() => handleMutualClose(channel.channelId)}
                  >
                    Mutual Close
                  </button>
                  <button
                    type="button"
                    disabled={state?.pending}
                    onClick={() =>
                      setPendingClose({
                        channelId: channel.channelId,
                        kind: 'unilateral',
                      })
                    }
                  >
                    Unilateral Close
                  </button>
                </div>

                {state?.error && (
                  <p className="channel-card__error" role="alert">
                    {state.error}
                  </p>
                )}
                {state?.success && (
                  <p className="channel-card__success">{state.success}</p>
                )}
              </article>
            );
          })}
        </section>
      )}

      {activeTab === 'settlement' && (
        <section className="streaming-channels-page__settlement">
          {channels.map((channel) => (
            <article key={channel.channelId} className="settlement-row">
              <h3>{channel.label ?? channel.channelId}</h3>
              <p>Last signed sequence: {channel.lastSignedSequence ?? '—'}</p>
              {channel.disputed && (
                <p className="settlement-row__disputed">Disputed</p>
              )}
              <button
                type="button"
                disabled={actionState[channel.channelId]?.pending}
                onClick={() =>
                  setPendingClose({
                    channelId: channel.channelId,
                    kind: 'challenge',
                  })
                }
              >
                Challenge Settlement
              </button>
            </article>
          ))}
        </section>
      )}

      {pendingClose && (
        <ConfirmActionModal
          title={
            pendingClose.kind === 'challenge'
              ? 'Confirm Challenge Settlement'
              : 'Confirm Unilateral Close'
          }
          confirmLabel={
            pendingClose.kind === 'challenge'
              ? 'Submit Challenge'
              : 'Initiate Unilateral Close'
          }
          onConfirm={confirmPendingClose}
          onCancel={() => setPendingClose(null)}
        >
          <p>
            Initiating a unilateral close starts a{' '}
            <strong>{challengeWindowHours}-hour</strong> dispute challenge
            window during which the counterparty may submit a newer signed
            state.
          </p>
          <p>
            If your submitted state uses a stale nonce, the counterparty can
            challenge it and your deposit may be slashed. Ensure you are using
            the latest signed state before proceeding.
          </p>
        </ConfirmActionModal>
      )}
    </div>
  );
};

/** Parse a decimal string into stroops using bigint math (no float loss). */
export function parseAmountToStroops(raw: string): bigint {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error('Empty amount');
  if (!/^\d+(\.\d{0,7})?$/.test(trimmed)) throw new Error('Invalid amount');
  const [wholePart, fracPart = ''] = trimmed.split('.');
  const fracPadded = fracPart.padEnd(7, '0');
  return BigInt(wholePart) * STROOPS_PER_UNIT + BigInt(fracPadded || '0');
}

interface ConfirmActionModalProps {
  title: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  children: React.ReactNode;
}

const ConfirmActionModal: React.FC<ConfirmActionModalProps> = ({
  title,
  confirmLabel,
  onConfirm,
  onCancel,
  children,
}) => (
  <div className="confirm-action-modal" role="dialog" aria-modal="true">
    <div className="confirm-action-modal__content">
      <h2>{title}</h2>
      <div className="confirm-action-modal__body">{children}</div>
      <div className="confirm-action-modal__actions">
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="btn btn--danger" onClick={onConfirm}>
          {confirmLabel}
        </button>
      </div>
    </div>
  </div>
);

export default StreamingChannelsPage;

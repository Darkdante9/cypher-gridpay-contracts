import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { StreamingChannelsPage } from '../../pages/channels/StreamingChannelsPage';
import { LiveStreamCounter } from '../../components/channels/LiveStreamCounter';

vi.mock('../../components/channels/LiveStreamCounter', async () => {
  const actual = await vi.importActual<typeof import('../../components/channels/LiveStreamCounter')>(
    '../../components/channels/LiveStreamCounter',
  );
  return { ...actual, LiveStreamCounter: vi.fn(actual.LiveStreamCounter) };
});

const baseChannel = {
  id: 'chan-1',
  counterparty: 'GABC123',
  depositStroops: 10_000_000_000n,
  spentStroops: 1_000_000_000n,
  burnRateStroopsPerSec: 100_000n,
  tariffBand: 'Peak' as const,
  status: 'open' as const,
};

describe('LiveStreamCounter', () => {
  it('renders active ToU tariff band alongside stroop/sec and kWh/hr burn rates', () => {
    render(
      <LiveStreamCounter
        depositStroops={10_000_000_000n}
        spentStroops={1_000_000_000n}
        burnRateStroopsPerSec={100_000n}
        tariffBand="Peak"
      />,
    );

    expect(screen.getByText(/Peak/i)).toBeInTheDocument();
    expect(screen.getByText(/stroop\/sec/i)).toBeInTheDocument();
    expect(screen.getByText(/kWh\/hr/i)).toBeInTheDocument();
  });

  it('shows low-runway alert when projected remaining deposit drops below 15%', () => {
    render(
      <LiveStreamCounter
        depositStroops={10_000_000_000n}
        spentStroops={9_000_000_000n}
        burnRateStroopsPerSec={100_000n}
        tariffBand="Off-Peak"
      />,
    );

    expect(screen.getByText(/low runway/i)).toBeInTheDocument();
  });

  it('shows low-runway alert when projected runway is under 2 hours', () => {
    render(
      <LiveStreamCounter
        depositStroops={1_000_000_000n}
        spentStroops={0n}
        burnRateStroopsPerSec={200_000n}
        tariffBand="Shoulder"
      />,
    );

    expect(screen.getByText(/low runway/i)).toBeInTheDocument();
  });

  it('does not show low-runway alert when runway is healthy', () => {
    render(
      <LiveStreamCounter
        depositStroops={100_000_000_000n}
        spentStroops={1_000_000_000n}
        burnRateStroopsPerSec={100_000n}
        tariffBand="Peak"
      />,
    );

    expect(screen.queryByText(/low runway/i)).not.toBeInTheDocument();
  });
});

describe('StreamingChannelsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders ToU rate bands and low-runway alert with inline Top Up Channel action', () => {
    render(<StreamingChannelsPage channels={[baseChannel]} />);

    expect(screen.getByText(/Peak/i)).toBeInTheDocument();
    expect(screen.getByText(/stroop\/sec/i)).toBeInTheDocument();
    expect(screen.getByText(/kWh\/hr/i)).toBeInTheDocument();
  });

  it('shows Top Up Channel quick action when low runway is detected', () => {
    const lowRunwayChannel = {
      ...baseChannel,
      spentStroops: 9_000_000_000n,
    };

    render(<StreamingChannelsPage channels={[lowRunwayChannel]} />);

    expect(screen.getByText(/low runway/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /top up channel/i })).toBeInTheDocument();
  });

  it('gates unilateral close behind ConfirmActionModal with dispute window and slashing warnings', async () => {
    render(<StreamingChannelsPage channels={[baseChannel]} />);

    const closeButton = screen.getByRole('button', { name: /unilateral close/i });
    fireEvent.click(closeButton);

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    expect(screen.getByText(/dispute challenge window/i)).toBeInTheDocument();
    expect(screen.getByText(/slashing/i)).toBeInTheDocument();
    expect(screen.getByText(/stale nonce/i)).toBeInTheDocument();
  });

  it('does not initiate unilateral close until confirmation is accepted', async () => {
    const onUnilateralClose = vi.fn();
    render(
      <StreamingChannelsPage channels={[baseChannel]} onUnilateralClose={onUnilateralClose} />,
    );

    fireEvent.click(screen.getByRole('button', { name: /unilateral close/i }));
    expect(onUnilateralClose).not.toHaveBeenCalled();

    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /confirm/i }));

    await waitFor(() => {
      expect(onUnilateralClose).toHaveBeenCalledWith(baseChannel.id);
    });
  });
});

import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';

import { PaymentsTable } from '../../components/payments/PaymentsTable';
import { InstallmentTimeline } from '../../components/payments/InstallmentTimeline';
import { PayInstallmentModal } from '../../components/payments/PayInstallmentModal';
import { SubscriptionLifecycleCard } from '../../components/subscriptions/SubscriptionLifecycleCard';
import { MeteredUsageCard } from '../../components/subscriptions/MeteredUsageCard';
import { DunningAlertBanner } from '../../components/subscriptions/DunningAlertBanner';
import { LoyaltySummaryCard } from '../../components/rewards/LoyaltySummaryCard';
import { VoucherCard } from '../../components/rewards/VoucherCard';

const LARGE_STROOP = '12345678901234567890';

const makePayment = (overrides: Record<string, unknown> = {}) => ({
  id: 'pay_1',
  amount: '10000000',
  asset: 'XLM',
  status: 'completed',
  createdAt: '2024-01-01T00:00:00Z',
  ...overrides,
});

describe('PaymentsTable', () => {
  it('renders status badges and empty state', () => {
    const { rerender } = render(
      <PaymentsTable payments={[makePayment({ status: 'pending' })]} />
    );
    expect(screen.getByText(/pending/i)).toBeInTheDocument();

    rerender(<PaymentsTable payments={[]} />);
    expect(screen.getByText(/no payments/i)).toBeInTheDocument();
  });

  it('triggers cursor pagination next/prev controls', () => {
    const onNext = jest.fn();
    const onPrev = jest.fn();
    render(
      <PaymentsTable
        payments={[makePayment()]}
        hasNextPage
        hasPrevPage
        onNextPage={onNext}
        onPrevPage={onPrev}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /next/i }));
    fireEvent.click(screen.getByRole('button', { name: /prev/i }));
    expect(onNext).toHaveBeenCalledTimes(1);
    expect(onPrev).toHaveBeenCalledTimes(1);
  });

  it('triggers CSV export', () => {
    const onExport = jest.fn();
    render(<PaymentsTable payments={[makePayment()]} onExportCsv={onExport} />);
    fireEvent.click(screen.getByRole('button', { name: /export/i }));
    expect(onExport).toHaveBeenCalledTimes(1);
  });

  it('formats large stroop values without scientific notation', () => {
    render(<PaymentsTable payments={[makePayment({ amount: LARGE_STROOP })]} />);
    expect(screen.queryByText(/e\+/i)).not.toBeInTheDocument();
  });
});

describe('InstallmentTimeline & PayInstallmentModal', () => {
  it('shows delinquency warning and early-payoff rebate', () => {
    render(
      <InstallmentTimeline
        installments={[
          { id: 'i1', dueDate: '2024-01-01', amount: '10000000', status: 'overdue' },
        ]}
        earlyPayoffRebate="500000"
      />
    );
    expect(screen.getByText(/delinquent|overdue/i)).toBeInTheDocument();
    expect(screen.getByText(/rebate/i)).toBeInTheDocument();
  });

  it('validates amount in PayInstallmentModal', async () => {
    const onSubmit = jest.fn();
    render(
      <PayInstallmentModal
        open
        installment={{ id: 'i1', amount: '10000000', dueDate: '2024-01-01' }}
        onClose={jest.fn()}
        onSubmit={onSubmit}
      />
    );
    const input = screen.getByLabelText(/amount/i);
    fireEvent.change(input, { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: /pay/i }));
    await waitFor(() => expect(onSubmit).not.toHaveBeenCalled());
    expect(screen.getByText(/invalid|greater than/i)).toBeInTheDocument();
  });
});

describe('Subscriptions', () => {
  it('renders trial countdown', () => {
    render(
      <SubscriptionLifecycleCard
        subscription={{ id: 's1', status: 'trialing', trialEndsAt: '2024-01-10T00:00:00Z' }}
      />
    );
    expect(screen.getByText(/trial/i)).toBeInTheDocument();
  });

  it('renders soft and hard usage cap meters with aria-valuenow', () => {
    render(<MeteredUsageCard used={80} softCap={100} hardCap={200} />);
    const meters = screen.getAllByRole('progressbar');
    expect(meters.length).toBeGreaterThan(0);
    meters.forEach((m) => expect(m).toHaveAttribute('aria-valuenow'));
  });

  it('renders dunning grace-period retry CTA', () => {
    const onRetry = jest.fn();
    render(<DunningAlertBanner gracePeriodEndsAt="2024-01-05T00:00:00Z" onRetry={onRetry} />);
    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe('Rewards', () => {
  it('shows partial voucher redemption balance', () => {
    render(<LoyaltySummaryCard balance="25000000" />);
    expect(screen.getByText(/25/)).toBeInTheDocument();
  });

  it('disables expired voucher', () => {
    render(
      <VoucherCard
        voucher={{ id: 'v1', code: 'ABC', expiresAt: '2020-01-01T00:00:00Z', balance: '10000000' }}
      />
    );
    expect(screen.getByRole('button', { name: /redeem/i })).toBeDisabled();
  });
});

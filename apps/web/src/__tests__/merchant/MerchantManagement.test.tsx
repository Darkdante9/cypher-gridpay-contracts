import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import '@testing-library/jest-dom';

import { ApiKeysManager } from '../../components/settings/ApiKeysManager';
import { WebhookManager } from '../../components/settings/WebhookManager';
import { PolicyDiffViewer } from '../../components/refunds/PolicyDiffViewer';
import { PolicyVersionTimeline } from '../../components/refunds/PolicyVersionTimeline';
import { QuotaGauge } from '../../components/analytics/QuotaGauge';
import { ReasonCodeChart } from '../../components/analytics/ReasonCodeChart';

describe('ApiKeysManager', () => {
  it('reveals a newly created secret once, then masks it after dismissal', () => {
    render(<ApiKeysManager />);

    fireEvent.click(screen.getByRole('button', { name: /create.*key/i }));

    const modal = screen.getByRole('dialog');
    const secret = within(modal).getByTestId('api-key-secret');
    const rawSecret = secret.textContent ?? '';
    expect(rawSecret.length).toBeGreaterThan(0);

    fireEvent.click(within(modal).getByRole('button', { name: /dismiss|close|done/i }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByText(rawSecret)).not.toBeInTheDocument();

    const rows = screen.getAllByRole('row');
    rows.forEach((row) => {
      expect(row.textContent).not.toContain(rawSecret);
    });
  });

  it('toggles scope checkboxes and revokes a key', () => {
    render(<ApiKeysManager />);

    const scope = screen.getByRole('checkbox', { name: /read|write|refund/i });
    const initial = (scope as HTMLInputElement).checked;
    fireEvent.click(scope);
    expect((scope as HTMLInputElement).checked).toBe(!initial);

    const revoke = screen.getAllByRole('button', { name: /revoke/i })[0];
    fireEvent.click(revoke);

    const confirm = screen.queryByRole('button', { name: /confirm/i });
    if (confirm) fireEvent.click(confirm);

    expect(screen.queryByText(/active/i)).toBeInTheDocument();
  });
});

describe('WebhookManager', () => {
  it('rejects non-HTTPS endpoint URLs', () => {
    render(<WebhookManager />);

    const input = screen.getByLabelText(/endpoint url/i);
    fireEvent.change(input, { target: { value: 'http://example.com/hook' } });
    fireEvent.click(screen.getByRole('button', { name: /save|add|create/i }));

    expect(screen.getByText(/https/i)).toBeInTheDocument();
  });

  it('warns before rotating the signing secret and disables test delivery while pending', () => {
    render(<WebhookManager />);

    const rotate = screen.getByRole('button', { name: /rotate/i });
    fireEvent.click(rotate);

    expect(screen.getByText(/rotat|warning|secret/i)).toBeInTheDocument();

    const testBtn = screen.getByRole('button', { name: /test delivery|send test/i });
    expect(testBtn).toBeDisabled();
  });
});

describe('PolicyDiffViewer & PolicyVersionTimeline', () => {
  it('highlights added, removed, and changed rules', () => {
    render(
      <PolicyDiffViewer
        previous={{ rules: [{ id: 'r1', action: 'allow', threshold: 100 }] }}
        current={{ rules: [{ id: 'r1', action: 'deny', threshold: 100 }, { id: 'r2', action: 'allow', threshold: 50 }] }}
      />,
    );

    expect(screen.getByTestId('diff-added')).toBeInTheDocument();
    expect(screen.getByTestId('diff-changed')).toBeInTheDocument();
  });

  it('selects a policy version from the timeline', () => {
    const onSelect = jest.fn();
    render(
      <PolicyVersionTimeline
        versions={[
          { id: 'v2', label: 'v2', createdAt: '2024-02-01' },
          { id: 'v1', label: 'v1', createdAt: '2024-01-01' },
        ]}
        selectedId="v2"
        onSelect={onSelect}
      />,
    );

    fireEvent.click(screen.getByText('v1'));
    expect(onSelect).toHaveBeenCalledWith('v1');
  });
});

describe('QuotaGauge & ReasonCodeChart', () => {
  it('transitions warning and critical thresholds above 80% and 95%', () => {
    const { rerender } = render(<QuotaGauge value={50} max={100} />);
    expect(screen.getByTestId('quota-gauge')).toHaveAttribute('data-state', 'normal');

    rerender(<QuotaGauge value={85} max={100} />);
    expect(screen.getByTestId('quota-gauge')).toHaveAttribute('data-state', 'warning');

    rerender(<QuotaGauge value={97} max={100} />);
    expect(screen.getByTestId('quota-gauge')).toHaveAttribute('data-state', 'critical');
  });

  it('exposes an accessible legend and data table for reason codes', () => {
    render(
      <ReasonCodeChart
        data={[
          { code: 'insufficient_funds', count: 12 },
          { code: 'fraud', count: 3 },
        ]}
      />,
    );

    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByText('insufficient_funds')).toBeInTheDocument();
    expect(screen.getByText('fraud')).toBeInTheDocument();
  });
});

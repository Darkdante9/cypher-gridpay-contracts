import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, waitFor } from '@testing-library/react';
import {
  registerGridPayCheckoutElement,
  SCOPED_WIDGET_STYLES,
} from '../src/web-component';

describe('<gridpay-checkout> Web Component (#633)', () => {
  beforeEach(() => {
    registerGridPayCheckoutElement('gridpay-checkout');
    document.body.innerHTML = '';
  });

  it('mounts inside Shadow DOM with scoped styles, dispatches gridpay:cancel and gridpay:success, and unmounts cleanly', async () => {
    const el = document.createElement('gridpay-checkout');
    el.setAttribute('merchant-name', 'Shadow Merchant');
    el.setAttribute('items', JSON.stringify([{ label: 'Solar Credit', amount: '5.00' }]));
    el.setAttribute(
      'assets',
      JSON.stringify([{ code: 'USDC', usdRate: '1.0000000', balance: '20.0000000', hasTrustline: true }])
    );

    const onSuccess = vi.fn();
    const onCancel = vi.fn();
    el.addEventListener('gridpay:success', onSuccess);
    el.addEventListener('gridpay:cancel', onCancel);

    document.body.appendChild(el);

    expect(el.shadowRoot).not.toBeNull();
    const styleEl = el.shadowRoot!.querySelector('style');
    expect(styleEl?.textContent).toContain(':host');
    expect(styleEl?.textContent).toBe(SCOPED_WIDGET_STYLES);

    await waitFor(() => {
      const heading = el.shadowRoot!.querySelector('h2');
      expect(heading?.textContent).toBe('Shadow Merchant');
    });

    // Test gridpay:cancel
    const cancelBtn = Array.from(el.shadowRoot!.querySelectorAll('button')).find((b) =>
      /Cancel/i.test(b.textContent ?? '')
    );
    expect(cancelBtn).toBeDefined();
    fireEvent.click(cancelBtn!);
    expect(onCancel).toHaveBeenCalledTimes(1);

    // Advance to authorize and sign -> gridpay:success
    const continueBtn = Array.from(el.shadowRoot!.querySelectorAll('button')).find((b) =>
      /Continue to authorize/i.test(b.textContent ?? '')
    );
    fireEvent.click(continueBtn!);

    const signBtn = Array.from(el.shadowRoot!.querySelectorAll('button')).find((b) =>
      /Sign payment/i.test(b.textContent ?? '')
    );
    fireEvent.click(signBtn!);

    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    const eventDetail = (onSuccess.mock.calls[0][0] as CustomEvent).detail;
    expect(eventDetail.assetCode).toBe('USDC');
    expect(eventDetail.totalUsdStroops).toBe(50_000_000n);

    // Unmount cleanly
    el.remove();
    expect(el.isConnected).toBe(false);
  });
});

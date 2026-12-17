import React from 'react';
import {
  GridPayCheckout,
  type AssetOption,
  type EscrowTerms,
  type LineItem,
  type MerchantInfo,
  type SignPaymentPayload,
} from './GridPayCheckout';

/**
 * Scoped design-token stylesheet injected into the Shadow DOM so merchant
 * host CSS cannot override checkout typography, spacing, or buttons.
 */
export const SCOPED_WIDGET_STYLES = `
:host {
  all: initial;
  display: block;
  font-family: var(--gp-font-sans, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif);
  color: var(--gp-color-text, #0f172a);
  background: var(--gp-color-surface, #ffffff);
  line-height: 1.5;
  box-sizing: border-box;
}
:host *, :host *::before, :host *::after {
  box-sizing: border-box;
}
.gridpay-checkout {
  background: var(--gp-color-surface, #ffffff);
  color: var(--gp-color-text, #0f172a);
  border: 1px solid var(--gp-color-border, #e2e8f0);
  border-radius: var(--gp-radius-lg, 12px);
  padding: var(--gp-space-5, 20px);
}
button {
  font-family: inherit;
  font-size: 14px;
  font-weight: 600;
  border-radius: var(--gp-radius-md, 8px);
  border: 1px solid var(--gp-color-border, #cbd5e1);
  background: var(--gp-color-primary, #2563eb);
  color: var(--gp-color-primary-contrast, #ffffff);
  cursor: pointer;
}
button:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
select, input {
  font-family: inherit;
  font-size: 14px;
  border-radius: var(--gp-radius-sm, 6px);
  border: 1px solid var(--gp-color-border, #cbd5e1);
}
`;

interface ReactRootLike {
  render(node: React.ReactNode): void;
  unmount(): void;
}

function parseJsonAttr<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export class GridPayCheckoutElement extends HTMLElement {
  private mountPoint: HTMLDivElement;
  private reactRoot: ReactRootLike | null = null;
  private renderToken = 0;

  static get observedAttributes(): string[] {
    return [
      'merchant-name',
      'merchant-domain',
      'merchant-tier',
      'items',
      'assets',
      'escrow',
      'fee-split-bps',
      'payment-id',
      'expires-at',
    ];
  }

  constructor() {
    super();
    const shadow = this.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = SCOPED_WIDGET_STYLES;
    this.mountPoint = document.createElement('div');
    shadow.append(style, this.mountPoint);
  }

  connectedCallback(): void {
    void this.renderWidget();
  }

  attributeChangedCallback(): void {
    if (this.isConnected) {
      void this.renderWidget();
    }
  }

  disconnectedCallback(): void {
    this.renderToken += 1;
    if (this.reactRoot) {
      this.reactRoot.unmount();
      this.reactRoot = null;
    }
  }

  private buildPropsFromAttributes() {
    const merchant: MerchantInfo = {
      name: this.getAttribute('merchant-name') ?? 'GridPay Merchant',
      domain: this.getAttribute('merchant-domain') ?? undefined,
      verifiedTier: (this.getAttribute('merchant-tier') as MerchantInfo['verifiedTier']) ?? undefined,
    };

    const items = parseJsonAttr<LineItem[]>(this.getAttribute('items'), [
      { label: 'Order total', amount: '10.00' },
    ]);

    const assets = parseJsonAttr<AssetOption[]>(this.getAttribute('assets'), [
      { code: 'USDC', usdRate: '1.0000000' },
      { code: 'XLM', usdRate: '0.1000000' },
    ]);

    const escrow = parseJsonAttr<EscrowTerms | undefined>(
      this.getAttribute('escrow'),
      undefined
    );

    const feeSplitRaw = this.getAttribute('fee-split-bps');
    const feeSplitBps = feeSplitRaw ? Number.parseInt(feeSplitRaw, 10) : 0;

    const expiresAtRaw = this.getAttribute('expires-at');
    const expiresAt = expiresAtRaw ? Number.parseInt(expiresAtRaw, 10) : undefined;

    return {
      merchant,
      items,
      assets,
      escrow,
      feeSplitBps: Number.isFinite(feeSplitBps) ? feeSplitBps : 0,
      paymentId: this.getAttribute('payment-id') ?? undefined,
      expiresAt: expiresAt && Number.isFinite(expiresAt) ? expiresAt : undefined,
      onSign: (payload: SignPaymentPayload) => {
        this.dispatchEvent(
          new CustomEvent('gridpay:success', {
            detail: payload,
            bubbles: true,
            composed: true,
          })
        );
      },
      onError: (err: Error) => {
        this.dispatchEvent(
          new CustomEvent('gridpay:error', {
            detail: { message: err.message },
            bubbles: true,
            composed: true,
          })
        );
      },
      onCancel: () => {
        this.dispatchEvent(
          new CustomEvent('gridpay:cancel', {
            detail: { paymentId: this.getAttribute('payment-id') ?? undefined },
            bubbles: true,
            composed: true,
          })
        );
      },
    };
  }

  private async renderWidget(): Promise<void> {
    const token = ++this.renderToken;
    if (!this.reactRoot) {
      const { createRoot } = await import('react-dom/client');
      if (token !== this.renderToken || !this.isConnected) return;
      this.reactRoot = createRoot(this.mountPoint);
    }
    this.reactRoot.render(
      React.createElement(GridPayCheckout, this.buildPropsFromAttributes())
    );
  }
}

export function registerGridPayCheckoutElement(tagName = 'gridpay-checkout'): void {
  if (typeof customElements === 'undefined') return;
  if (!customElements.get(tagName)) {
    customElements.define(tagName, GridPayCheckoutElement);
  }
}

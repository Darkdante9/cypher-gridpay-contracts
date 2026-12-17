import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import axe, { type AxeResults, type RunOptions } from 'axe-core'
import { AppShell } from '../../components/layout/AppShell'
import { ProtocolStatusBanner } from '../../components/layout/ProtocolStatusBanner'
import { WalletSelectorModal } from '../../components/wallet/WalletSelectorModal'
import { TransactionReviewDrawer } from '../../components/transactions/TransactionReviewDrawer'
import { PaymentsDashboard } from '../../pages/PaymentsDashboard'
import { EscrowDetailPage } from '../../pages/EscrowDetailPage'
import { DisputeWorkspace } from '../../pages/DisputeWorkspace'
import { ArbitratorWorkbench } from '../../pages/ArbitratorWorkbench'
import { OrchestratorConsole } from '../../pages/OrchestratorConsole'
import { SettingsPage } from '../../pages/SettingsPage'

/**
 * WCAG 2.1 AA axe audit options.
 *
 * `color-contrast` is disabled only because jsdom has no canvas/layout engine
 * to compute rendered colors; static token contrast is covered by
 * `packages/design-tokens/contrast.test.mjs` and end-to-end contrast is
 * verified in Playwright. No other rules are disabled.
 */
const AXE_OPTIONS: RunOptions = {
  runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
  rules: {
    'color-contrast': { enabled: false },
  },
}

async function audit(container: HTMLElement): Promise<AxeResults> {
  return axe.run(container, AXE_OPTIONS)
}

function expectNoSeriousViolations(results: AxeResults) {
  const blocking = results.violations.filter(
    (v) => v.impact === 'critical' || v.impact === 'serious',
  )
  const summary = blocking
    .map((v) => `${v.id} (${v.impact}): ${v.help} -> ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)
    .join('\n')
  expect(blocking, summary).toHaveLength(0)
}

function renderWithRouter(ui: React.ReactElement) {
  return render(<MemoryRouter>{ui}</MemoryRouter>)
}

describe('WCAG 2.1 AA automated audits', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })

  afterEach(() => {
    cleanup()
  })

  it('AppShell + ProtocolStatusBanner has no critical/serious violations', async () => {
    const { container } = renderWithRouter(
      <AppShell>
        <ProtocolStatusBanner />
        <main id="main-content">
          <h1>Dashboard</h1>
        </main>
      </AppShell>,
    )
    expectNoSeriousViolations(await audit(container))
  })

  it('WalletSelectorModal has no critical/serious violations', async () => {
    const { container } = renderWithRouter(<WalletSelectorModal open onClose={() => {}} />)
    expectNoSeriousViolations(await audit(container))
  })

  it('TransactionReviewDrawer has no critical/serious violations', async () => {
    const { container } = renderWithRouter(
      <TransactionReviewDrawer open onClose={() => {}} transaction={null} />,
    )
    expectNoSeriousViolations(await audit(container))
  })

  it('PaymentsDashboard has no critical/serious violations', async () => {
    const { container } = renderWithRouter(<PaymentsDashboard />)
    expectNoSeriousViolations(await audit(container))
  })

  it('EscrowDetailPage has no critical/serious violations', async () => {
    const { container } = renderWithRouter(<EscrowDetailPage />)
    expectNoSeriousViolations(await audit(container))
  })

  it('DisputeWorkspace has no critical/serious violations', async () => {
    const { container } = renderWithRouter(<DisputeWorkspace />)
    expectNoSeriousViolations(await audit(container))
  })

  it('ArbitratorWorkbench has no critical/serious violations', async () => {
    const { container } = renderWithRouter(<ArbitratorWorkbench />)
    expectNoSeriousViolations(await audit(container))
  })

  it('OrchestratorConsole has no critical/serious violations', async () => {
    const { container } = renderWithRouter(<OrchestratorConsole />)
    expectNoSeriousViolations(await audit(container))
  })

  it('SettingsPage has no critical/serious violations', async () => {
    const { container } = renderWithRouter(<SettingsPage />)
    expectNoSeriousViolations(await audit(container))
  })
})

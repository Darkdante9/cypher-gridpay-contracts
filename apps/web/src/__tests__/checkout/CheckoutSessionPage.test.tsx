import { expect, it } from 'vitest'
import { merchantRedirect } from '../../pages/checkout/merchantRedirect'

const origins = ['https://merchant.example']
it.each(['javascript:void(0)', 'https://merchant.example.other.example', 'http://merchant.example',
  '//merchant.example', 'https://merchant.example@other.example', 'https://other.example'])(
  'rejects an unauthorized checkout destination %s', value => {
    expect(merchantRedirect(value, origins)).toBeNull()
  },
)
it('preserves the merchant path and query for an explicitly trusted origin', () => {
  const value = 'https://merchant.example/orders?id=42'
  expect(merchantRedirect(value, origins)?.href).toBe(value)
  expect(merchantRedirect(value)).toBeNull()
})

import { act, render, screen, waitFor } from '@testing-library/react'
import { afterEach, vi } from 'vitest'
import CheckoutPage from '../../pages/checkout/[sessionId]'

const open = { sessionId: 'session', merchantName: 'Store', status: 'OPEN', autoEscrow: true,
  subtotal: '10', asset: 'USDC', expiresAt: '2030-01-01T00:00:00Z' }
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

it('polls an open session through broadcast and settlement and shows the receipt', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2029-01-01'))
  const reply = (body: unknown) => ({ ok: true, json: async () => body })
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(reply(open))
    .mockResolvedValueOnce(reply({ ...open, status: 'PENDING_CONFIRMATION' }))
    .mockResolvedValueOnce(reply({ ...open, status: 'COMPLETED', returnUrl: 'https://merchant.example/orders',
      allowedOrigins: origins, receipt: { receiptId: '42', payer: 'buyer', merchant: 'seller',
        txHash: 'abc', assetCode: 'USDC', amount: '10', timestamp: 100 } })))
  await act(async () => { render(<CheckoutPage sessionId="session" />) })
  expect(screen.getByRole('timer')).toBeVisible()
  expect(screen.getByText('Escrow protected')).toBeVisible()
  await act(() => vi.advanceTimersByTimeAsync(3000))
  expect(screen.getByText('Payment pending confirmation')).toBeVisible()
  expect(screen.queryByRole('button')).toBeNull()
  await act(() => vi.advanceTimersByTimeAsync(3000))
  expect(screen.getByText('Receipt 42')).toBeVisible()
  expect(screen.getByRole('link', { name: 'Return to merchant' })).toHaveAttribute('href', 'https://merchant.example/orders')
})
it.each([['CANCELLED', 'Checkout cancelled'], ['OPEN', 'Checkout expired']])(
  'blocks payment for a %s session past expiry', async (status, message) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true,
      json: async () => ({ ...open, status, expiresAt: '2000-01-01T00:00:00Z' }) }))
    render(<CheckoutPage sessionId="session" />)
    expect(await screen.findByText(message)).toBeVisible()
    expect(screen.queryByRole('button')).toBeNull()
  },
)
it('fails closed when the returned session ID differs from the route', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => open }))
  render(<CheckoutPage sessionId="different" />)
  expect(await screen.findByRole('alert')).toHaveTextContent('Invalid checkout session')
})

it('locks checkout immediately after one wallet broadcast, including after remount', async () => {
  const { setGridPaySdk } = await import('../../../../../packages/checkout-widget/src/GridPayCheckout')
  const { Account, Keypair, Networks, TransactionBuilder, rpc } = await import('@stellar/stellar-sdk')
  const wallet = await import('../../hooks/useWallet')
  const publicKey = Keypair.random().publicKey()
  const envelope = new TransactionBuilder(new Account(publicKey, '1'), {
    fee: '100', networkPassphrase: Networks.TESTNET,
  }).setTimeout(30).build().toXDR()
  const signTransaction = vi.fn().mockResolvedValue(envelope)
  const submit = vi.spyOn(rpc.Server.prototype, 'sendTransaction').mockResolvedValue({
    hash: 'broadcast-hash', status: 'PENDING', latestLedger: 42, latestLedgerCloseTime: 100,
  })
  vi.spyOn(wallet, 'useWallet').mockReturnValue({ connected: true, address: publicKey,
    rpcUrl: 'https://rpc.example', networkPassphrase: Networks.TESTNET, signTransaction })
  setGridPaySdk({
    getTokenBalance: async () => '100', hasTrustline: async () => true, getAllowance: async () => '100',
    buildPaymentTransaction: async () => envelope, simulateTransaction: async () => ({ transactionXdr: envelope, minResourceFee: '0' }),
  } as Parameters<typeof setGridPaySdk>[0])
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({
    ...open, protocolFee: '0', merchantFee: '0', expiresAt: new Date(Date.now() + 60000).toISOString(),
  }) }))
  try {
    const page = render(<CheckoutPage sessionId="session" />)
    const pay = await screen.findByRole('button', { name: /^Pay 10 USDC/ })
    await waitFor(() => expect(pay).toBeEnabled())
    await act(async () => { pay.click(); pay.click() })
    expect(await screen.findByText('Payment pending confirmation')).toBeVisible()
    expect(signTransaction).toHaveBeenCalledTimes(1)
    expect(submit).toHaveBeenCalledTimes(1)
    page.unmount()
    render(<CheckoutPage sessionId="session" />)
    expect(await screen.findByText('Payment pending confirmation')).toBeVisible()
    expect(screen.queryByRole('button')).toBeNull()
  } finally {
    sessionStorage.clear()
    vi.restoreAllMocks()
  }
})

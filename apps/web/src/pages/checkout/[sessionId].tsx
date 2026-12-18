import { useEffect, useMemo, useState } from 'react'
import { GridPayCheckout, type CheckoutPaymentSession } from '../../../../../packages/checkout-widget/src/GridPayCheckout'
import LedgerCountdown from '../../../../../packages/ui/src/components/LedgerCountdown'
import { ApiClient } from '../../api/client'
import PrintableReceipt, { type PrintableReceiptData } from '../../components/receipts/PrintableReceipt'
import { rpc, Transaction, TransactionBuilder } from '@stellar/stellar-sdk'
import { useGridPayTransaction } from '../../hooks/useGridPayTransaction'
import { useWallet, type UseWalletResult } from '../../hooks/useWallet'
import { merchantRedirect } from './merchantRedirect'

interface Session extends CheckoutPaymentSession {
  status: 'OPEN' | 'PENDING_CONFIRMATION' | 'COMPLETED' | 'EXPIRED' | 'CANCELLED'
  merchantName?: string
  returnUrl?: string
  autoEscrow?: boolean
  expiresAtLedger?: number
  conversion?: { rate: string; slippageBps: number; from: string; to: string }
  receipt?: PrintableReceiptData
  paymentXdr?: string
  networkPassphrase?: string
  transactionHash?: string
}

class CheckoutApi extends ApiClient {
  getSession(id: string) {
    return this.request<Session>(`/checkout/sessions/${encodeURIComponent(id)}`)
  }
}
const api = new CheckoutApi('/api')
const terminal = new Set(['COMPLETED', 'EXPIRED', 'CANCELLED'])

function ConnectedCheckout({ wallet, session, onBroadcast }: {
  wallet: UseWalletResult; session: Session; onBroadcast: (hash: string) => void
}) {
  const server = useMemo(() => new rpc.Server(wallet.rpcUrl!), [wallet.rpcUrl])
  const transaction = useGridPayTransaction({ server, networkPassphrase: wallet.networkPassphrase,
    signTransaction: async xdr => ({ signedTxXdr: await wallet.signTransaction!(xdr) }) })
  async function preparePayment() {
    if (!session.networkPassphrase || session.networkPassphrase !== wallet.networkPassphrase) {
      throw new Error('Switch the wallet to the checkout network.')
    }
    const tx = TransactionBuilder.fromXDR(session.paymentXdr!, session.networkPassphrase)
    if (!(tx instanceof Transaction) || tx.source !== wallet.address) {
      throw new Error('The payment transaction belongs to a different wallet.')
    }
    const simulation = await server.simulateTransaction(tx)
    if (rpc.Api.isSimulationError(simulation)) throw new Error(simulation.error)
    if (rpc.Api.isSimulationRestore(simulation)) throw new Error('Restore archived entries before payment.')
    return { transactionXdr: rpc.assembleTransaction(tx, simulation).build().toXDR(), minResourceFee: simulation.minResourceFee }
  }
  return <GridPayCheckout sessionId={session.sessionId} session={{ ...session, customerAddress: wallet.address }}
    preparePayment={session.paymentXdr ? preparePayment : undefined}
    signTransaction={wallet.signTransaction} submitSigned={transaction.submitSigned} onBroadcast={onBroadcast} />
}

export default function CheckoutPage({ sessionId }: { sessionId: string }) {
  const wallet = useWallet()
  const [session, setSession] = useState<Session>()
  const [error, setError] = useState('')
  const [walletError, setWalletError] = useState('')
  const storageKey = `gridpay.checkout.broadcast.${sessionId}`
  const [hash, setHash] = useState(() => {
    try { return sessionStorage.getItem(storageKey) ?? '' } catch { return '' }
  })
  function recordBroadcast(value: string) {
    setHash(value)
    try { sessionStorage.setItem(storageKey, value) } catch { /* The in-memory lock still applies. */ }
  }
  const [now, setNow] = useState(Date.now)
  const [demo, setDemo] = useState(false)
  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout>
    async function refresh() {
      let retry = true
      try {
        const result = await api.getSession(sessionId)
        if (!active) return
        if (result.sessionId !== sessionId || !['OPEN', 'PENDING_CONFIRMATION', ...terminal].includes(result.status) ||
            (result.status === 'OPEN' && !Number.isFinite(Date.parse(result.expiresAt)))) {
          throw new Error('Invalid checkout session')
        }
        setSession(result)
        setError('')
        retry = !terminal.has(result.status)
      } catch (cause) {
        if (!active) return
        if (import.meta.env.VITE_DEMO_MODE === 'true' && sessionId === 'demo') {
          setDemo(true)
          setSession({ sessionId, status: 'OPEN', merchantName: 'Demo merchant', merchantAddress: '',
            kind: 'standard', subtotal: '10', asset: 'USDC', protocolFee: '0', merchantFee: '0',
            expiresAt: new Date(Date.now() + 600000).toISOString() })
          retry = false
        } else {
          setError(cause instanceof Error ? cause.message : 'Unable to load checkout')
        }
      }
      if (active && retry) timer = setTimeout(refresh, 3000)
    }
    void refresh()
    return () => { active = false; clearTimeout(timer) }
  }, [sessionId])
  useEffect(() => {
    if (session?.status !== 'OPEN') return
    const interval = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(interval)
  }, [session?.status])
  if (error) return <p role="alert">{error}</p>
  if (!session) return <p role="status">Loading checkout…</p>
  const remaining = Math.ceil((Date.parse(session.expiresAt) - now) / 1000)
  if (session.status === 'COMPLETED') {
    const url = merchantRedirect(session.returnUrl, session.allowedOrigins)
    return <main><h1>Payment completed</h1>
      {session.receipt && <PrintableReceipt receipt={session.receipt} />}
      {url && <a href={url.href}>Return to merchant</a>}
      {walletError && <p role="alert">{walletError}</p>}
  </main>
  }
  if (session.status === 'CANCELLED') return <p role="status">Checkout cancelled</p>
  if (session.status === 'PENDING_CONFIRMATION' || hash || session.transactionHash) {
    return <p role="status">Payment pending confirmation</p>
  }
  if (session.status === 'EXPIRED' || remaining <= 0) return <p role="status">Checkout expired</p>
  return <main>
    <h1>Pay {session.merchantName || session.merchantAddress}</h1>
    <p>{session.subtotal} {session.asset}</p>
    <LedgerCountdown targetLedger={session.expiresAtLedger} remainingSeconds={remaining} />
    {(session.autoEscrow || session.kind === 'escrowed') && <p>Escrow protected</p>}
    {session.conversion && <p>{session.conversion.from} to {session.conversion.to} at {session.conversion.rate}
      {' · '}Maximum slippage {session.conversion.slippageBps / 100}%</p>}
    {demo ? <p>Demo checkout preview</p> : wallet.connected && wallet.signTransaction && wallet.rpcUrl
      ? <ConnectedCheckout wallet={wallet} session={session} onBroadcast={recordBroadcast} />
      : <button onClick={() => {
        setWalletError('')
        wallet.connect?.().catch(cause => setWalletError(cause instanceof Error ? cause.message : 'Wallet connection failed'))
      }}>Connect wallet to pay</button>}
    {walletError && <p role="alert">{walletError}</p>}
  </main>
}

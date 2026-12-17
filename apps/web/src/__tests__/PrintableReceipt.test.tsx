import { render, screen } from '@testing-library/react'
import { createHash, webcrypto } from 'node:crypto'
import { nativeToScVal } from '@stellar/stellar-sdk'
import { afterEach, expect, it, vi } from 'vitest'
import PrintableReceipt from '../components/receipts/PrintableReceipt'
import { readFileSync } from 'node:fs'

afterEach(() => vi.unstubAllGlobals())
const receipt = { receiptId: '42', payer: 'buyer', merchant: 'seller', txHash: 'abc', tokenAddress: 'token',
  amount: '1', assetCode: 'USDC', stroops: '10000000', timestamp: 1700000000, ledger: 543, fxRateLock: '1.02' }
const bytes = nativeToScVal({ id: 42n, customer: 'buyer', merchant: 'seller', token: 'token', amount: 10000000n }).toXDR()
const proof = { paymentXdr: bytes.toString('base64'), stateHash: createHash('sha256').update(bytes).digest('hex') }

it('verifies the archived payment and prints its payment fields', async () => {
  vi.stubGlobal('crypto', webcrypto)
  render(<PrintableReceipt receipt={{ ...receipt, archiveProof: proof }} />)
  expect(await screen.findByText('Verified On-Chain')).toBeVisible()
  for (const value of ['Receipt 42', '1 USDC', '10000000', '1.02', '543', new Date(receipt.timestamp * 1000).toLocaleString()]) {
    expect(screen.getByText(value)).toBeVisible()
  }
  expect(screen.getByRole('link')).toHaveAttribute('href', 'https://stellar.expert/explorer/testnet/tx/abc')
  expect(document.body).not.toHaveTextContent('undefined')
})
it('reports a hash mismatch and redacts the memo from the certificate and QR', async () => {
  vi.stubGlobal('crypto', webcrypto)
  render(<PrintableReceipt receipt={{ ...receipt, archiveProof: { ...proof, stateHash: '0'.repeat(64) },
    memoRedacted: true, memo: 'sensitive', auditUrl: 'https://merchant.test/sensitive',
    milestones: [{ id: '1', description: 'Delivery' }] }} />)
  expect(await screen.findByText('Hash Mismatch')).toBeVisible()
  expect(screen.getByText('Escrow audit certificate')).toBeVisible()
  expect(screen.getByText('Delivery')).toBeVisible()
  expect(screen.getByText('Redacted')).toBeVisible()
  expect(document.body.innerHTML).not.toContain('sensitive')
})
it('hides interactive chrome in the print stylesheet', () => {
  const css = readFileSync('src/styles/print.css', 'utf8')
  const print = css.split('@media print')[1]
  const hidden = print.match(/([^{}]+)\{\s*display: none !important;/)?.[1]
  for (const selector of ['.no-print', 'nav', '.drawer', '.printable-receipt__header button']) {
    expect(hidden).toContain(selector)
  }
})

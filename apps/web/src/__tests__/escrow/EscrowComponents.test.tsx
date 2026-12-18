import { render, screen, fireEvent, within } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import QuorumTracker from '../../components/escrow/QuorumTracker'
import VestingScheduleChart, { type EscrowVestingClient } from '../../components/escrow/VestingScheduleChart'
import EscrowListPage from '../../pages/escrow/EscrowListPage'
import EscrowDetailPage, { setEscrowDataClient, type EscrowDataClient } from '../../pages/escrow/EscrowDetailPage'
import { useContract } from '../../hooks/useContract'
import { useWallet } from '../../hooks/useWallet'

vi.mock('../../hooks/useWallet')
vi.mock('../../hooks/useContract')
afterEach(() => setEscrowDataClient(null))

it('updates weighted approval when the second signer reaches the threshold', () => {
  const participants = [
    { address: 'buyer', role: 'Customer', weightBps: 6000, accepted: true, approvedRelease: true },
    { address: 'seller', role: 'Merchant', weightBps: 4000, accepted: true, approvedRelease: false },
  ]
  const props = { participants, thresholdBps: 8000, isVerifiedParticipant: false, isReleasePhase: true }
  const { rerender } = render(<QuorumTracker {...props} />)
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '75')
  expect(screen.getByTestId('participant-buyer')).toHaveTextContent(/approved/i)
  expect(screen.getByTestId('accumulated-weight')).toHaveTextContent('60.00%')
  rerender(<QuorumTracker {...props} participants={participants.map(p => ({ ...p, approvedRelease: true }))} />)
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100')
  expect(screen.getByText(/Threshold met/)).toBeVisible()
})

it.each([[100, 0], [160, 60], [200, 100]])('renders vesting at ledger time %i', async (now, vested) => {
  const client = {
    getVestingSchedule: async () => ({ startTimestamp: 100, endTimestamp: 200, cliffDuration: 25,
      totalAmount: '100', milestones: [{ id: 1, unlockTimestamp: 150, amount: '5', description: 'Delivery' }] }),
    getCliffStatus: async () => ({ passed: now >= 125, cliffEndTimestamp: 125 }),
    getVestedAmount: async () => String(vested), getReleasableAmount: async () => String(vested),
    getPendingMilestones: async () => [], getObservers: async () => [],
  } as unknown as EscrowVestingClient
  render(<VestingScheduleChart client={client} escrowId="1" ledgerTime={now} />)
  const table = await screen.findByRole('table', { name: 'Vesting schedule' })
  expect(within(table).getByRole('row', { name: /Cliff/ })).toBeVisible()
  expect(within(table).getByRole('row', { name: /Delivery/ })).toBeVisible()
  expect(screen.getByText(`(${vested.toFixed(2)}%)`)).toBeVisible()
  const chart = screen.getByLabelText(/Linear vesting curve/)
  expect(chart.querySelector('circle.escrow-vesting-chart__milestone')).toBeTruthy()
  expect(chart.outerHTML).not.toMatch(/NaN|Infinity/)
})

it('filters list entries by contract status', async () => {
  vi.mocked(useWallet).mockReturnValue({ address: 'buyer', connected: true })
  vi.mocked(useContract).mockReturnValue({ ledgerTimestamp: 100, contract: {
    get_escrows_by_customer: async () => ['1', '2'], get_escrows_by_merchant: async () => [],
    get_escrow_details: async id => ({ customer: 'buyer', merchant: 'seller', status: id === '1' ? 'Funded' : 'Released' }),
  } })
  render(<MemoryRouter><EscrowListPage /></MemoryRouter>)
  await screen.findByRole('option', { name: 'Funded' })
  fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'Funded' } })
  expect(screen.getAllByRole('listitem')).toHaveLength(1)
  expect(screen.getByRole('listitem')).toHaveTextContent('Funded')
})

it.each(['buyer', 'seller', 'arbitrator'])('shows the hold and gates beneficiary actions for %s', async address => {
  setEscrowDataClient({
    getCurrentAddress: async () => address, getLedgerTime: async () => 100,
    verifyEscrowParticipant: async () => true, getObservers: async () => [],
    getEscrowDetails: async () => ({ id: '1', customer: 'buyer', merchant: 'seller', arbiter: 'arbitrator',
      beneficiary: 'seller', state: 'Funded', hold_period_until: 200, observers: [], participants: [], tokens: [] }),
  } as unknown as EscrowDataClient)
  render(<MemoryRouter initialEntries={['/escrow/1']}><Routes>
    <Route path="/escrow/:id" element={<EscrowDetailPage />} />
  </Routes></MemoryRouter>)
  expect(await screen.findByText(/Hold period active until/)).toBeVisible()
  expect(Boolean(screen.queryByRole('button', { name: 'Propose Transfer' }))).toBe(address === 'seller')
})

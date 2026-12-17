import { useState } from 'react'
import { getNetworkDetails, requestAccess, signTransaction } from '@stellar/freighter-api'

export interface UseWalletResult {
  address?: string
  connected: boolean
  connect?: () => Promise<void>
  networkPassphrase?: string
  rpcUrl?: string
  signTransaction?: (xdr: string) => Promise<string>
}

export function useWallet(): UseWalletResult {
  const [wallet, setWallet] = useState<Omit<UseWalletResult, 'connected'>>({})
  async function connect() {
    const account = await requestAccess()
    if (account.error || !account.address) throw new Error(account.error?.message || 'Wallet access was declined.')
    const network = await getNetworkDetails()
    if (network.error || !network.sorobanRpcUrl) throw new Error('The wallet network needs a Soroban RPC endpoint.')
    const address = account.address
    const networkPassphrase = network.networkPassphrase
    setWallet({ address, networkPassphrase, rpcUrl: network.sorobanRpcUrl,
      async signTransaction(xdr) {
        const result = await signTransaction(xdr, { address, networkPassphrase })
        if (result.error || !result.signedTxXdr || result.signerAddress !== address) {
          throw new Error(result.error?.message || 'Wallet signature unavailable.')
        }
        return result.signedTxXdr
      },
    })
  }
  return { ...wallet, connected: Boolean(wallet.address), connect }
}

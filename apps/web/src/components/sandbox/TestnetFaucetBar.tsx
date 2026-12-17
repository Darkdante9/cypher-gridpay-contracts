import React, { useState } from "react";

interface Props {
  walletAddress?: string;
  network: "testnet" | "standalone" | "mainnet";
  onAddressChange?: (addr: string) => void;
  onFunded?: (address: string) => void;
}

const FRIENDBOT_URL = "https://friendbot.stellar.org";
const HORIZON_URL = "https://horizon-testnet.stellar.org";
const COOLDOWN_MS = 10000;

export default function TestnetFaucetBar({ walletAddress, network, onAddressChange, onFunded }: Props) {
  const [customAddress, setCustomAddress] = useState(walletAddress || "");
  const [loading, setLoading] = useState<boolean>(false);
  const [last, setLast] = useState<number>(0);
  const [msg, setMsg] = useState<string>("");
  const [balance, setBalance] = useState<string | null>(null);

  const currentAddress = walletAddress || customAddress;
  const isMainnet = network === "mainnet";

  const refreshBalance = async (address: string) => {
    try {
      const res = await fetch(`${HORIZON_URL}/accounts/${encodeURIComponent(address)}`);
      if (!res.ok) {
        setBalance(null);
        return;
      }
      const data = await res.json();
      const native = Array.isArray(data?.balances)
        ? data.balances.find((b: { asset_type?: string }) => b.asset_type === "native")
        : null;
      setBalance(native?.balance ?? null);
    } catch {
      setBalance(null);
    }
  };

  const fund = async () => {
    if (isMainnet) {
      setMsg("Friendbot is disabled on Mainnet. Switch to Testnet to fund an account.");
      return;
    }

    const now = Date.now();
    if (now - last < COOLDOWN_MS) {
      const waitSec = Math.ceil((COOLDOWN_MS - (now - last)) / 1000);
      setMsg(`Rate limited. Try again in ${waitSec}s.`);
      return;
    }
    if (!currentAddress || !currentAddress.startsWith("G") || currentAddress.length < 50) {
      setMsg("Please provide a valid Stellar public key (starts with G).");
      return;
    }

    setLoading(true);
    setMsg("Requesting funds from Friendbot...");
    setLast(now);

    try {
      if (network === "testnet") {
        const res = await fetch(`${FRIENDBOT_URL}?addr=${encodeURIComponent(currentAddress)}`);
        if (res.ok) {
          setMsg("Funded successfully via Stellar Friendbot (+10,000 XLM).");
          await refreshBalance(currentAddress);
          onFunded?.(currentAddress);
        } else {
          const errData = await res.json().catch(() => null);
          setMsg(`Friendbot response: ${errData?.detail || res.statusText}`);
        }
      } else {
        setMsg("Standalone network: please use local quickstart friendbot (http://localhost:8000/friendbot).");
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "network error";
      setMsg(`Faucet request failed: ${message}`);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2 p-3 bg-slate-50 border border-slate-200 rounded-md">
      <span className="text-xs font-semibold text-slate-700 uppercase tracking-wide">Testnet Faucet:</span>
      <input
        type="text"
        placeholder="Enter Stellar address (G...)"
        value={currentAddress}
        onChange={(e) => {
          setCustomAddress(e.target.value);
          onAddressChange?.(e.target.value);
        }}
        disabled={isMainnet}
        className="px-2 py-1 text-xs border border-gray-300 rounded font-mono w-72 focus:outline-none focus:ring-1 focus:ring-indigo-500 disabled:opacity-50"
      />
      <button
        onClick={fund}
        disabled={loading || isMainnet}
        title={isMainnet ? "Friendbot is disabled on Mainnet" : undefined}
        className="px-3 py-1 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-medium rounded transition"
      >
        {loading ? "Funding..." : "Fund Account (Friendbot)"}
      </button>
      {balance !== null && (
        <span className="text-xs text-slate-700 ml-1">Balance: {balance} XLM</span>
      )}
      {msg && <span className="text-xs text-slate-600 ml-1">{msg}</span>}
    </div>
  );
}

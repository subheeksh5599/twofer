import { useSyncExternalStore } from "react"
import { createWalletClient, custom, getAddress, numberToHex, type Address, type Hex } from "viem"
import { atlantic, CHAIN_ID, EXPLORER, RPC_URL } from "@twofer/sdk"

import { rpc } from "./rpc"

/**
 * The visitor's own browser wallet (MetaMask, Rabby, OKX, any EIP-1193 / EIP-6963 wallet).
 * It pays for ordinary transactions: activation gas, faucet drips, vault funding, owner settings.
 */

type Eip1193 = {
  request: (a: { method: string; params?: unknown[] }) => Promise<unknown>
  on?: (e: string, f: (...a: never[]) => void) => void
}
type Announced = { info: { uuid: string; name: string; icon: string; rdns: string }; provider: Eip1193 }

type WalletState = {
  wallets: Announced[]
  provider: Eip1193 | null
  name: string | null
  address: Address | null
  chainId: number | null
  error: string | null
  connecting: boolean
}

let state: WalletState = { wallets: [], provider: null, name: null, address: null, chainId: null, error: null, connecting: false }
const listeners = new Set<() => void>()
const set = (p: Partial<WalletState>) => {
  state = { ...state, ...p }
  listeners.forEach((l) => l())
}

// EIP-6963 discovery, with window.ethereum as the fallback for wallets that do not announce
if (typeof window !== "undefined") {
  window.addEventListener("eip6963:announceProvider", (e) => {
    const d = (e as CustomEvent<Announced>).detail
    if (!state.wallets.some((w) => w.info.uuid === d.info.uuid)) set({ wallets: [...state.wallets, d] })
  })
  window.dispatchEvent(new Event("eip6963:requestProvider"))
}

export function useWallet() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => state,
  )
}

function injected(): Announced[] {
  const eth = (window as unknown as { ethereum?: Eip1193 & { isMetaMask?: boolean } }).ethereum
  if (state.wallets.length) return state.wallets
  return eth ? [{ info: { uuid: "injected", name: eth.isMetaMask ? "MetaMask" : "Browser wallet", icon: "", rdns: "injected" }, provider: eth }] : []
}

export const availableWallets = () => injected()

export async function connect(uuid?: string) {
  const list = injected()
  const w = list.find((x) => x.info.uuid === uuid) ?? list[0]
  if (!w) {
    set({ error: "No browser wallet found. Install MetaMask, Rabby or OKX Wallet, then reload." })
    return
  }
  set({ connecting: true, error: null })
  try {
    const [addr] = (await w.provider.request({ method: "eth_requestAccounts" })) as string[]
    const chain = Number(await w.provider.request({ method: "eth_chainId" }))
    set({ provider: w.provider, name: w.info.name, address: getAddress(addr), chainId: chain })
    w.provider.on?.("accountsChanged", ((a: string[]) => set({ address: a[0] ? getAddress(a[0]) : null })) as never)
    w.provider.on?.("chainChanged", ((c: string) => set({ chainId: Number(c) })) as never)
    if (chain !== CHAIN_ID) await switchToAtlantic()
  } catch (e) {
    set({ error: friendly(e) })
  } finally {
    set({ connecting: false })
  }
}

export function disconnect() {
  set({ provider: null, name: null, address: null, chainId: null, error: null })
}

export async function switchToAtlantic() {
  const p = state.provider
  if (!p) return
  const hex = numberToHex(CHAIN_ID)
  try {
    await p.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hex }] })
  } catch (e) {
    if ((e as { code?: number }).code !== 4902 && !/Unrecognized|not added|unknown chain/i.test(String((e as Error).message))) throw e
    await p.request({
      method: "wallet_addEthereumChain",
      params: [{ chainId: hex, chainName: "Pharos Atlantic", nativeCurrency: { name: "PHRS", symbol: "PHRS", decimals: 18 }, rpcUrls: [RPC_URL], blockExplorerUrls: [EXPLORER] }],
    })
  }
  set({ chainId: Number(await p.request({ method: "eth_chainId" })) })
}

export function friendly(e: unknown): string {
  const err = e as { shortMessage?: string; message?: string; code?: number; details?: string }
  if (err?.code === 4001 || /rejected|denied/i.test(err?.message ?? "")) return "You rejected the request in your wallet."
  return (err?.details ?? err?.shortMessage ?? err?.message ?? String(e)).split("\n")[0].slice(0, 240)
}

/** Send a transaction from the connected wallet and wait for its receipt on Atlantic. */
export async function walletSend(p: { to: Address; data?: Hex; value?: bigint }): Promise<{ hash: Hex; status: "success" | "reverted"; block: number }> {
  if (!state.provider || !state.address) throw new Error("Connect a wallet first")
  if (state.chainId !== CHAIN_ID) await switchToAtlantic()
  const client = createWalletClient({ account: state.address, chain: atlantic, transport: custom(state.provider) })
  const hash = await client.sendTransaction({ to: p.to, data: p.data, value: p.value ?? 0n, chain: atlantic })
  return waitReceipt(hash)
}

export async function waitReceipt(hash: Hex, timeoutMs = 90_000) {
  const until = Date.now() + timeoutMs
  while (Date.now() < until) {
    const r = await rpc<{ status: Hex; blockNumber: Hex } | null>("eth_getTransactionReceipt", [hash]).catch(() => null)
    if (r) return { hash, status: r.status === "0x1" ? ("success" as const) : ("reverted" as const), block: Number(BigInt(r.blockNumber)) }
    await new Promise((res) => setTimeout(res, 1200))
  }
  throw new Error(`No receipt for ${hash} after ${timeoutMs / 1000} s`)
}

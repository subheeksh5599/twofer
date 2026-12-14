import { useEffect, useState } from "react"
import { Wallet } from "lucide-react"
import { CHAIN_ID } from "@twofer/sdk"

import { Button } from "@/components/ui/button"
import { formatPhrs, short } from "@/lib/chain"
import { rpc } from "@/lib/rpc"
import { useHead } from "@/lib/store"
import { availableWallets, connect, disconnect, switchToAtlantic, useWallet } from "@/lib/wallet"

/** Connect / account chip for the header. */
export function WalletButton() {
  const w = useWallet()
  const head = useHead((s) => s.head?.number)
  const [bal, setBal] = useState<bigint | null>(null)
  useEffect(() => {
    if (!w.address) return setBal(null)
    rpc<string>("eth_getBalance", [w.address, "latest"]).then((b) => setBal(BigInt(b))).catch(() => {})
  }, [w.address, head && Math.floor(head / 10)])

  if (!w.address) {
    const list = availableWallets()
    return (
      <Button size="sm" onClick={() => void connect(list[0]?.info.uuid)} disabled={w.connecting} title={w.error ?? undefined}>
        <Wallet />
        {w.connecting ? "Connecting" : "Connect wallet"}
      </Button>
    )
  }
  if (w.chainId !== CHAIN_ID) {
    return (
      <Button size="sm" variant="outline" onClick={() => void switchToAtlantic()}>
        Switch to Pharos Atlantic
      </Button>
    )
  }
  return (
    <button
      type="button"
      onClick={disconnect}
      title={`${w.name}: ${w.address}. Click to disconnect.`}
      className="flex items-center gap-2 rounded-md border bg-card px-2.5 py-1 text-sm transition-colors duration-(--dur-micro) ease-(--ease-out) hover:bg-muted"
    >
      <span className="size-2 rounded-full bg-success" aria-hidden="true" />
      <span className="num">{short(w.address)}</span>
      {bal !== null && <span className="num hidden text-muted-foreground sm:inline">{formatPhrs(bal, 3)}</span>}
    </button>
  )
}

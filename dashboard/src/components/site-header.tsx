import { useEffect, useState } from "react"

import { Separator } from "@/components/ui/separator"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { EXPLORER } from "@/lib/rpc"
import { WalletButton } from "@/components/wallet-button"
import { useHead } from "@/lib/store"

/** The block height is the console's signature: it moves because the page reads the chain itself. */
export function ChainHead() {
  const head = useHead((s) => s.head)
  const error = useHead((s) => s.error)
  const readAt = useHead((s) => s.readAt)
  const [now, setNow] = useState(() => performance.now())
  useEffect(() => {
    const t = setInterval(() => setNow(performance.now()), 1000)
    return () => clearInterval(t)
  }, [])
  const stale = readAt !== null && now - readAt > 10_000

  if (!head) {
    return <span className="text-sm text-muted-foreground">{error ?? "Reading the chain"}</span>
  }
  return (
    <a
      href={`${EXPLORER}/block/${head.number}`}
      target="_blank"
      rel="noreferrer"
      className="group flex items-center gap-2 rounded-md px-2 py-1 text-sm transition-colors duration-(--dur-micro) ease-(--ease-out) hover:bg-muted"
      title={error ?? "Latest block on Pharos Atlantic"}
    >
      <span className="text-muted-foreground">{stale ? "Last block read" : "Block"}</span>
      <span key={head.number} className="num font-medium text-foreground motion-safe:animate-in motion-safe:fade-in-40 motion-safe:duration-(--dur-micro)">
        {head.number.toLocaleString("en-US")}
      </span>
    </a>
  )
}

export function SiteHeader({ title }: { title: string }) {
  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b">
      <div className="flex w-full items-center gap-2 px-4 lg:px-6">
        <SidebarTrigger className="-ml-1" />
        <Separator orientation="vertical" className="mx-1 data-[orientation=vertical]:h-4" />
        <p className="text-sm">
          <span className="text-muted-foreground">Console</span>
          <span className="mx-2 text-muted-foreground" aria-hidden="true">/</span>
          <span className="font-medium">{title}</span>
        </p>
        <div className="ml-auto flex items-center gap-2">
          <ChainHead />
          <WalletButton />
        </div>
      </div>
    </header>
  )
}

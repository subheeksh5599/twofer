import { useCallback, useEffect, useState } from "react"
import { ArrowRight, RotateCw } from "lucide-react"

import { ExtLink, Mono, PageHeader, Panel, PanelHead, Pill, Stat, type Tone } from "@/components/page"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { ACTIVATION, formatGwei, scanRecent, short } from "@/lib/chain"
import { DEPLOYMENT } from "@/lib/deployment"
import { useEvidence } from "@/lib/evidence"
import { href } from "@/lib/router"
import { EXPLORER } from "@/lib/rpc"
import { useHead } from "@/lib/store"
import { cn } from "@/lib/utils"

const SCAN_BLOCKS = 200

const TYPE_NAMES: Record<string, string> = {
  "0x0": "Legacy",
  "0x1": "Access list",
  "0x2": "EIP-1559",
  "0x3": "Blob",
  "0x4": "EIP-7702 (0x04)",
  "0x53": "Sponsored (0x53)",
}
// one accent per chart: the two types Twofer is built on lead, the rest stay neutral
const TYPE_FILL: Record<string, string> = { "0x53": "bg-coral", "0x4": "bg-primary" }

const SURFACES: { name: string; part: string; tone: Tone; status: string; link?: string }[] = [
  { name: "EIP-7702 on Atlantic", part: "Chain", tone: "ok", status: "Live", link: href("evidence") },
  { name: "Zero-PHRS activation", part: "Chain", tone: "ok", status: "Seen", link: href("account", { a: ACTIVATION.account }) },
  { name: "Permit2, Multicall3, CREATE2 deployer", part: "Standard contracts", tone: "ok", status: "Live", link: href("evidence") },
  { name: "TwoferSponsor", part: "willPay policy, deployed", tone: "ok", status: "Live", link: href("sponsor") },
  { name: "TwoferExecutor", part: "ERC-7821 executor, accounts A and B delegated", tone: "ok", status: "Live", link: href("account", { a: DEPLOYMENT.executor }) },
  { name: "Approve + swap as one 0x53", part: "Sent, paid by the public faucet sponsor", tone: "ok", status: "Sent", link: href("evidence") },
  { name: "Sponsor vault", part: "Below the registry water level", tone: "plan", status: "Needs funds", link: href("sponsor") },
  { name: "SDK", part: "Node scripts in ops/ today", tone: "plan", status: "Not packaged" },
]

type Scan = Awaited<ReturnType<typeof scanRecent>>

export function OverviewPage() {
  const head = useHead((s) => s.head)
  const { claims, run } = useEvidence()
  const [scan, setScan] = useState<Scan | null>(null)
  const [scanError, setScanError] = useState<string | null>(null)
  const [scanning, setScanning] = useState(false)

  useEffect(() => {
    if (!claims) void run()
  }, [claims, run])

  const doScan = useCallback(async (from: number) => {
    setScanning(true)
    try {
      setScan(await scanRecent(from, SCAN_BLOCKS))
      setScanError(null)
    } catch (e) {
      setScanError((e as Error).message)
    } finally {
      setScanning(false)
    }
  }, [])
  const headKnown = head !== null
  useEffect(() => {
    if (headKnown && !scan && !scanning) void doScan(useHead.getState().head!.number)
  }, [headKnown, scan, scanning, doScan])

  const total = scan ? [...scan.byType.values()].reduce((a, b) => a + b, 0) : 0
  const types = scan ? [...scan.byType.entries()].sort((a, b) => b[1] - a[1]) : []
  const passed = claims?.filter((c) => c.ok).length

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Overview"
        sentence="Twofer’s policy and executor are deployed on Atlantic. Everything here is read live; what is not done yet says so."
        actions={
          <Button nativeButton={false} render={<a href={href("check")} />} className="h-10 px-4">
            Check a batch
            <ArrowRight />
          </Button>
        }
      />

      <div className="grid grid-cols-1 gap-3 min-[520px]:grid-cols-2 xl:grid-cols-4">
        <Stat label="Latest block" value={head ? head.number.toLocaleString("en-US") : "–"} note={head ? `${head.txCount} transactions in it` : "Reading"} />
        <Stat label="Gas price" value={head ? formatGwei(head.gasPrice) : "–"} note="eth_gasPrice, used for the reservation" />
        <Stat label="Chain id" value={head ? head.chainId.toLocaleString("en-US") : "–"} note={head ? (head.chainId === 688689 ? "Pharos Atlantic, as willPay expects" : "Not Atlantic") : "Reading"} />
        <Stat
          label="Evidence"
          value={passed === undefined ? "–" : `${passed} of ${claims!.length}`}
          note={<a href={href("evidence")} className="text-primary underline-offset-4 hover:underline">claims match the chain</a>}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <Panel>
          <PanelHead
            title={`Transaction types in the last ${SCAN_BLOCKS} blocks`}
            aside={
              <Button variant="ghost" size="sm" onClick={() => head && void doScan(head.number)} disabled={scanning || !head}>
                <RotateCw className={scanning ? "motion-safe:animate-spin" : undefined} />
                {scanning ? "Scanning" : "Scan again"}
              </Button>
            }
          />
          <div className="px-5 pt-4 pb-5">
            {scanError && <p className="text-sm text-coral-ink">{scanError}</p>}
            {scan ? (
              <>
                <p className="text-sm text-muted-foreground">
                  Blocks <Mono>{scan.from.toLocaleString("en-US")}</Mono> to <Mono>{scan.to.toLocaleString("en-US")}</Mono>, about {Math.max(1, Math.round(scan.seconds / 60))} minutes,{" "}
                  {total.toLocaleString("en-US")} transactions
                </p>
                <div className="mt-4 flex h-3 w-full gap-0.5 overflow-hidden rounded-full bg-muted" role="img" aria-label="Share of transaction types">
                  {types.map(([t, c], i) => (
                    <span
                      key={t}
                      className={cn("h-full origin-left motion-safe:animate-[grow-x_400ms_var(--ease-out)_both]", TYPE_FILL[t] ?? "bg-foreground/25")}
                      style={{ width: `${(c / total) * 100}%`, animationDelay: `${i * 40}ms` }}
                    />
                  ))}
                </div>
                <ul className="mt-4 divide-y text-sm">
                  {types.length === 0 && <li className="py-2 text-muted-foreground">No transactions in these blocks</li>}
                  {types.map(([t, c]) => (
                    <li key={t} className="flex items-center justify-between gap-3 py-2">
                      <span className="flex items-center gap-2.5">
                        <span className={cn("size-2.5 rounded-sm", TYPE_FILL[t] ?? "bg-foreground/25")} aria-hidden="true" />
                        {TYPE_NAMES[t] ?? `Type ${t}`}
                      </span>
                      <span className="num">
                        {c.toLocaleString("en-US")} <span className="text-muted-foreground">({((c / total) * 100).toFixed(1)}%)</span>
                      </span>
                    </li>
                  ))}
                </ul>
                <div className="mt-3 rounded-lg bg-muted px-4 py-3 text-sm">
                  {scan.special.length === 0 ? (
                    <span className="text-muted-foreground">No type-0x04 or 0x53 transaction in this window. The recorded activation is at block {ACTIVATION.block.toLocaleString("en-US")}.</span>
                  ) : (
                    <ul className="grid gap-1">
                      {scan.special.slice(0, 5).map((tx) => (
                        <li key={tx.hash} className="flex flex-wrap items-center justify-between gap-2">
                          <span>
                            {TYPE_NAMES[tx.type]} from <Mono>{short(tx.from)}</Mono>
                          </span>
                          <ExtLink href={`${EXPLORER}/tx/${tx.hash}`}>
                            <Mono>{short(tx.hash, 10, 6)}</Mono>
                          </ExtLink>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </>
            ) : (
              !scanError && (
                <div className="grid gap-3">
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="h-3 w-full rounded-full" />
                  <Skeleton className="h-24 w-full" />
                </div>
              )
            )}
          </div>
        </Panel>

        <Panel>
          <PanelHead title="Status" aside="Chain facts apart from plans" />
          <ul className="mt-3 border-t">
            {SURFACES.map((s) => (
              <li key={s.name} className="flex items-center justify-between gap-3 border-b px-5 py-3 last:border-b-0">
                <div className="min-w-0">
                  {s.link ? (
                    <a href={s.link} className="text-[15px] underline-offset-4 hover:underline">
                      {s.name}
                    </a>
                  ) : (
                    <p className="text-[15px]">{s.name}</p>
                  )}
                  <p className="text-[13px] text-muted-foreground">{s.part}</p>
                </div>
                <Pill tone={s.tone}>{s.status}</Pill>
              </li>
            ))}
          </ul>
        </Panel>
      </div>
    </div>
  )
}

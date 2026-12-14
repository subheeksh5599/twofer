import { useCallback, useEffect, useState } from "react"
import { RotateCw } from "lucide-react"
import { keccak256, type Hex } from "viem"

import receipts from "../../../docs/receipts/atlantic.json"
import { ExtLink, Mono, PageHeader, Panel, PanelHead, Pill, Stat } from "@/components/page"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { formatGwei, formatPhrs, short } from "@/lib/chain"
import { DEPLOYMENT } from "@/lib/deployment"
import { href } from "@/lib/router"
import { EXPLORER, rpc } from "@/lib/rpc"
import { readSponsor, recipeName, sponsorEvents, type SponsorEvent, type SponsorState } from "@/lib/sponsor"
import { useHead } from "@/lib/store"

const FIRST_BLOCK = Math.min(...DEPLOYMENT.txs.filter((t) => t.label === "deploy TwoferSponsor").map((t) => t.block))

function describe(e: SponsorEvent): string {
  const a = e.args
  switch (e.name) {
    case "Approved":
      return `Paid for ${short(String(a.sender))}, recipe ${recipeName(a.recipeId as Hex)}, reserved ${formatPhrs(a.reserve as bigint)}`
    case "RecipeSet":
      return `Recipe ${recipeName(a.id as Hex)} set, ${String(a.steps)} step${a.steps === 1n ? "" : "s"}`
    case "RecipeRetired":
      return `Recipe ${recipeName(a.id as Hex)} retired`
    case "QuotaSet":
      return `Quota for ${short(String(a.sender))} set to ${formatPhrs(a.quota as bigint)}`
    case "ExecutorPinned":
      return `Executor ${short(String(a.executor))} pinned`
    case "GasCapSet":
      return `Gas cap per transaction set to ${(a.maxGasPerTx as bigint).toLocaleString("en-US")}`
    case "PausedSet":
      return a.paused ? "Sponsorship paused" : "Sponsorship resumed"
    case "OwnerChanged":
      return `Owner set to ${short(String(a.owner))}`
    case "VaultFunded":
      return `Locked ${formatPhrs(a.amount as bigint)} in the registry`
    case "VaultMaxGasPriceSet":
      return `Registry gas-price cap set to ${formatGwei(a.maxGasPrice as bigint)}`
    case "VaultExitRequested":
      return `Exit requested for ${formatPhrs(a.amount as bigint)}`
    case "VaultExitClaimed":
      return `Exit of ${formatPhrs(a.amount as bigint)} claimed to the owner`
    default:
      return e.name
  }
}

export function SponsorPage() {
  const head = useHead((s) => s.head)
  const [state, setState] = useState<SponsorState | null>(null)
  const [events, setEvents] = useState<SponsorEvent[] | null>(null)
  const [liveHash, setLiveHash] = useState<Hex | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [s, code] = await Promise.all([readSponsor(), rpc<Hex>("eth_getCode", [DEPLOYMENT.executor, "latest"])])
      setState(s)
      setLiveHash(code === "0x" ? null : keccak256(code))
      const to = useHead.getState().head?.number ?? FIRST_BLOCK + 1
      setEvents(await sponsorEvents(FIRST_BLOCK, to))
      setError(null)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [])
  const headKnown = head !== null
  useEffect(() => {
    if (headKnown) void load()
  }, [headKnown, load])

  const sp = receipts.sponsored as { accepted: boolean; error?: string; sponsorLockedWei: string }
  const pinOk = state && liveHash ? state.executorPin.toLowerCase() === liveHash.toLowerCase() : null
  const exiting = state ? state.exit.amount > 0n : false

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Sponsor"
        sentence="The deployed TwoferSponsor and its vault in the Atlantic SponsorRegistry, read now."
        actions={
          <Button variant="outline" onClick={() => void load()} disabled={loading}>
            <RotateCw className={loading ? "motion-safe:animate-spin" : undefined} />
            {loading ? "Reading" : "Read again"}
          </Button>
        }
      />

      {error && (
        <Panel className="px-5 py-4 text-sm">
          <span className="font-medium text-coral-ink">Could not read the sponsor.</span> <span className="text-muted-foreground">{error}</span>
        </Panel>
      )}

      <div className="grid grid-cols-1 gap-3 min-[520px]:grid-cols-2 xl:grid-cols-4">
        <Stat label="Vault locked" value={state ? formatPhrs(state.locked, 4) : "–"} note="lockedBalanceOf in the registry" />
        <Stat label="Registry gas cap" value={state ? formatGwei(state.cap) : "–"} note="A 0x53 above this is refused" />
        <Stat label="Gas per transaction" value={state ? state.maxGasPerTx.toLocaleString("en-US") : "–"} note="willPay refuses above it" />
        <Stat
          label="Policy"
          text
          value={state ? (exiting ? "Exiting" : state.paused ? "Paused" : "Live") : "–"}
          note={state ? (exiting ? `Exit ready at block ${state.exit.readyBlock.toLocaleString("en-US")}` : `Owner ${short(state.owner)}`) : "Reading"}
        />
      </div>

      <Panel>
        <PanelHead title="Can it pay today?" aside={<Pill tone={sp.accepted ? "ok" : "plan"}>{sp.accepted ? "Admitted" : "Below water level"}</Pill>} />
        <div className="grid gap-2 px-5 pt-2 pb-5 text-[15px] leading-relaxed">
          <p className="max-w-[76ch]">
            The policy approves on chain: every case on <a href={href("check")} className="text-primary underline-offset-4 hover:underline">Check a batch</a> is
            answered by this contract. The node still refuses to admit its 0x53 transactions, because the registry requires a payer to hold enough to cover a full block of sponsored
            transactions at its cap.
          </p>
          <p className="text-sm text-muted-foreground">
            Last attempt, block {receipts.block.toLocaleString("en-US")}: with {formatPhrs(BigInt(sp.sponsorLockedWei), 2)} locked at a 1 gwei cap the node answered{" "}
            <Mono>{sp.error?.replace(/^errcode: \d+, errmsg: /, "") ?? "accepted"}</Mono>. At 1 gwei that floor is roughly 20 PHRS.
          </p>
        </div>
      </Panel>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Panel>
          <PanelHead title="Recipes on chain" aside={state ? `${state.recipes.length} set` : undefined} />
          <ul className="mt-3 border-t">
            {state
              ? state.recipes.map((r) => (
                  <li key={r.id} className="grid gap-1 border-b px-5 py-3 last:border-b-0">
                    <div className="flex items-center justify-between gap-3">
                      <Mono className="text-[14px]">{r.name}</Mono>
                      <Pill tone={r.exists ? "ok" : "pending"}>{r.exists ? (r.batch ? "Delegated accounts" : "Plain accounts") : "Retired"}</Pill>
                    </div>
                    <p className="text-[13px] text-muted-foreground">
                      {r.steps} step{r.steps === 1 ? "" : "s"}, rules hash <Mono>{short(r.rulesHash, 10, 8)}</Mono>
                    </p>
                  </li>
                ))
              : [0, 1, 2].map((i) => (
                  <li key={i} className="border-b px-5 py-3 last:border-b-0">
                    <Skeleton className="h-10 w-full" />
                  </li>
                ))}
          </ul>
        </Panel>

        <div className="flex flex-col gap-4">
          <Panel>
            <PanelHead title="Pinned executor" aside={pinOk === null ? undefined : <Pill tone={pinOk ? "ok" : "refused"}>{pinOk ? "Codehash matches" : "Codehash differs"}</Pill>} />
            <dl className="grid grid-cols-1 gap-x-6 gap-y-2 px-5 pt-3 pb-5 text-sm sm:grid-cols-[130px_minmax(0,1fr)]">
              <dt className="text-muted-foreground">Executor</dt>
              <dd>
                <a href={href("account", { a: DEPLOYMENT.executor })} className="text-primary underline-offset-4 hover:underline">
                  <Mono className="break-normal">{short(DEPLOYMENT.executor, 10, 8)}</Mono>
                </a>
              </dd>
              <dt className="text-muted-foreground">Pinned</dt>
              <dd>{state ? <Mono>{short(state.executorPin, 12, 10)}</Mono> : <Skeleton className="h-4 w-48" />}</dd>
              <dt className="text-muted-foreground">Live code</dt>
              <dd>{liveHash ? <Mono>{short(liveHash, 12, 10)}</Mono> : <Skeleton className="h-4 w-48" />}</dd>
            </dl>
          </Panel>
          <Panel>
            <PanelHead title="Quotas" aside="What each sender has left" />
            <ul className="mt-3 border-t">
              {state?.quotas.map((q) => (
                <li key={q.address} className="flex items-center justify-between gap-3 border-b px-5 py-3 last:border-b-0">
                  <a href={href("account", { a: q.address })} className="text-[15px] underline-offset-4 hover:underline">
                    {q.label} <Mono className="text-muted-foreground">{short(q.address)}</Mono>
                  </a>
                  <span className="num">{formatPhrs(q.wei, 4)}</span>
                </li>
              )) ?? (
                <li className="px-5 py-3">
                  <Skeleton className="h-4 w-full" />
                </li>
              )}
            </ul>
          </Panel>
        </div>
      </div>

      <Panel>
        <PanelHead title="Activity" aside={events ? `${events.length} events since block ${FIRST_BLOCK.toLocaleString("en-US")}` : "eth_getLogs"} />
        <ol className="mt-3 border-t">
          {events === null ? (
            <li className="px-5 py-3">
              <Skeleton className="h-16 w-full" />
            </li>
          ) : events.length === 0 ? (
            <li className="px-5 py-3 text-sm text-muted-foreground">No events yet</li>
          ) : (
            events.map((e, i) => (
              <li key={`${e.tx}-${i}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b px-5 py-2.5 text-sm last:border-b-0">
                <span className="flex items-center gap-2.5">
                  <Pill tone={e.name === "Approved" ? "ok" : "pending"}>{e.name}</Pill>
                  {describe(e)}
                </span>
                <ExtLink href={`${EXPLORER}/tx/${e.tx}`}>
                  <Mono>block {e.block.toLocaleString("en-US")}</Mono>
                </ExtLink>
              </li>
            ))
          )}
        </ol>
      </Panel>
    </div>
  )
}

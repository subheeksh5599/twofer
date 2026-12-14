import { useCallback, useEffect, useState } from "react"
import { RotateCw } from "lucide-react"
import { keccak256, type Hex } from "viem"

import { ExtLink, Mono, PageHeader, Panel, PanelHead, Pill, Stat } from "@/components/page"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { formatGwei, formatPhrs, short } from "@/lib/chain"
import { DEPLOYMENT } from "@/lib/deployment"
import { href } from "@/lib/router"
import { EXPLORER, rpc } from "@/lib/rpc"
import { download, sponsoredLog, toCsv, toJson, totals, vaultHealth, FLOOR_PHRS_PER_GWEI, type SponsoredRow } from "@/lib/activity"
import { readSponsor, recipeName, sponsorEvents, type SponsorEvent, type SponsorState } from "@/lib/sponsor"
import receipts from "../../../docs/receipts/atlantic.json"
import { cn } from "@/lib/utils"
import { Download } from "lucide-react"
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
    case "DefaultQuotaSet":
      return `Default quota for any sender set to ${formatPhrs(a.quota as bigint)}`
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
  const [rows, setRows] = useState<SponsoredRow[] | null>(null)
  const [logError, setLogError] = useState<string | null>(null)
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
      sponsoredLog(FIRST_BLOCK, to)
        .then((r) => (setRows(r), setLogError(null)))
        .catch((e) => setLogError((e as Error).message))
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

      <HealthPanel state={state} rows={rows} />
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

      <SponsoredPanel rows={rows} error={logError} />

      <Panel>
        <PanelHead title="Configuration history" aside={events ? `${events.filter((e) => e.name !== "Approved").length} owner changes since block ${FIRST_BLOCK.toLocaleString("en-US")}` : "eth_getLogs"} />
        <ol className="mt-3 border-t">
          {events === null ? (
            <li className="px-5 py-3">
              <Skeleton className="h-16 w-full" />
            </li>
          ) : events.length === 0 ? (
            <li className="px-5 py-3 text-sm text-muted-foreground">No events yet</li>
          ) : (
            events.filter((e) => e.name !== "Approved").map((e, i) => (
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

const BATCH_GAS = 300_000n

function HealthPanel({ state, rows }: { state: SponsorState | null; rows: SponsoredRow[] | null }) {
  if (!state) return <Skeleton className="h-[132px] rounded-2xl" />
  const h = vaultHealth(state)
  const last = receipts.sponsored as { accepted: boolean; error?: string; sponsorLockedWei: string }
  const spendable = h.floorWei !== null && state.locked > h.floorWei ? state.locked - h.floorWei : 0n
  const charged = rows?.filter((r) => r.chargedWei > 0n) ?? []
  const perTx = charged.length ? charged.reduce((a, r) => a + r.chargedWei, 0n) / BigInt(charged.length) : BATCH_GAS * state.cap
  const runway = perTx > 0n ? spendable / perTx : 0n
  const tone = { ok: "bg-success-soft text-success", warn: "bg-warning-soft text-warning", blocked: "bg-coral-soft text-coral-ink" }[h.level]
  return (
    <Panel>
      <div className={cn("flex flex-wrap items-center justify-between gap-3 rounded-t-2xl px-5 py-3", tone)} role="status">
        <p className="text-[15px] font-medium">{h.title}</p>
        <p className="text-sm">{h.detail}</p>
      </div>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-3 px-5 py-4 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-muted-foreground">Locked vs estimated floor</dt>
          <dd className="num mt-0.5 text-[15px]">
            {formatPhrs(state.locked, 2)} / {h.floorWei !== null ? formatPhrs(h.floorWei, 0) : "no cap"}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Spendable above the floor</dt>
          <dd className="num mt-0.5 text-[15px]">{formatPhrs(spendable, 4)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Runway</dt>
          <dd className="num mt-0.5 text-[15px]">
            {runway.toLocaleString("en-US")} batch{runway === 1n ? "" : "es"}{" "}
            <span className="text-muted-foreground">at {charged.length ? "the average charged so far" : "300,000 gas at the cap"}</span>
          </dd>
        </div>
      </dl>
      <p className="border-t px-5 py-3 text-[13px] text-muted-foreground">
        The floor is an estimate, {FLOOR_PHRS_PER_GWEI} PHRS per gwei of cap, from the Pharos sponsor notes. The node’s own answer is the authority: on block{" "}
        {receipts.block.toLocaleString("en-US")}, with {formatPhrs(BigInt(last.sponsorLockedWei), 2)} locked, it answered{" "}
        <Mono>{last.error?.replace(/^errcode: \d+, errmsg: /, "") ?? "accepted"}</Mono>.
      </p>
    </Panel>
  )
}

function SponsoredPanel({ rows, error }: { rows: SponsoredRow[] | null; error: string | null }) {
  const t = rows ? totals(rows) : null
  const exportRows = (rows ?? []).map((r) => ({ block: r.block, tx: r.tx, sender: r.sender, recipe: r.recipe, reserved_wei: r.reservedWei, charged_wei: r.chargedWei, batch_succeeded: r.succeeded }))
  return (
    <Panel>
      <PanelHead
        title="Sponsored transactions"
        aside={
          rows && rows.length > 0 ? (
            <span className="flex gap-2">
              <Button variant="ghost" size="sm" onClick={() => download("twofer-sponsored.csv", toCsv(exportRows), "text/csv")}>
                <Download />
                CSV
              </Button>
              <Button variant="ghost" size="sm" onClick={() => download("twofer-sponsored.json", toJson(exportRows), "application/json")}>
                <Download />
                JSON
              </Button>
            </span>
          ) : (
            "Approved events and their receipts"
          )
        }
      />
      {error && <p className="px-5 pt-3 text-sm text-coral-ink">{error}</p>}
      {t === null ? (
        <div className="px-5 py-4">
          <Skeleton className="h-16 w-full" />
        </div>
      ) : t.count === 0 ? (
        <p className="px-5 pt-2 pb-5 text-[15px] text-muted-foreground">
          None yet. The vault is below the water level, so the node has not admitted a 0x53 that names this sponsor. Approved transactions will appear here with what they
          reserved and what the chain charged.
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 px-5 pt-3 sm:grid-cols-4">
            {[
              ["Sponsored", t.count.toLocaleString("en-US")],
              ["Charged", formatPhrs(t.chargedWei, 5)],
              ["Reserved", formatPhrs(t.reservedWei, 5)],
              ["Batches that reverted", t.reverted.toLocaleString("en-US")],
            ].map(([k, v]) => (
              <div key={k}>
                <p className="text-[13px] text-muted-foreground">{k}</p>
                <p className="num text-[17px]">{v}</p>
              </div>
            ))}
          </div>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="text-[13px] text-muted-foreground">
                <tr className="border-y">
                  <th className="px-5 py-2 font-normal">Block</th>
                  <th className="px-3 py-2 font-normal">Sender</th>
                  <th className="px-3 py-2 font-normal">Recipe</th>
                  <th className="px-3 py-2 text-right font-normal">Reserved</th>
                  <th className="px-3 py-2 text-right font-normal">Charged</th>
                  <th className="px-5 py-2 text-right font-normal">Batch</th>
                </tr>
              </thead>
              <tbody>
                {rows!.map((r) => (
                  <tr key={r.tx} className="border-b last:border-b-0">
                    <td className="px-5 py-2.5">
                      <a href={href("inspect", { tx: r.tx })} className="num text-primary underline-offset-4 hover:underline">
                        {r.block.toLocaleString("en-US")}
                      </a>
                    </td>
                    <td className="px-3 py-2.5">
                      <Mono>{short(r.sender)}</Mono>
                    </td>
                    <td className="px-3 py-2.5">
                      <Mono>{r.recipe}</Mono>
                    </td>
                    <td className="num px-3 py-2.5 text-right">{formatPhrs(r.reservedWei, 6)}</td>
                    <td className="num px-3 py-2.5 text-right">{formatPhrs(r.chargedWei, 6)}</td>
                    <td className="px-5 py-2.5 text-right">
                      <Pill tone={r.succeeded ? "ok" : "refused"}>{r.succeeded ? "Ran" : "Reverted"}</Pill>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="grid grid-cols-1 gap-4 border-t px-5 py-4 text-sm sm:grid-cols-2">
            <div>
              <p className="mb-1 text-muted-foreground">By recipe</p>
              {t.byRecipe.map((g) => (
                <p key={g.recipe} className="flex justify-between gap-3">
                  <Mono>{g.recipe}</Mono>
                  <span className="num">
                    {g.count} · {formatPhrs(g.chargedWei, 5)}
                  </span>
                </p>
              ))}
            </div>
            <div>
              <p className="mb-1 text-muted-foreground">By sender</p>
              {t.bySender.map((g) => (
                <p key={g.sender} className="flex justify-between gap-3">
                  <Mono>{short(g.sender)}</Mono>
                  <span className="num">
                    {g.count} · {formatPhrs(g.chargedWei, 5)}
                  </span>
                </p>
              ))}
            </div>
          </div>
        </>
      )}
    </Panel>
  )
}

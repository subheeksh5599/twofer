import { useEffect, useState } from "react"
import type { Hex } from "viem"

import { ExtLink, Mono, PageHeader, Panel, PanelHead, Pill } from "@/components/page"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { explainTx, type Explanation } from "@/lib/activity"
import { formatPhrs, short } from "@/lib/chain"
import { DEPLOYMENT } from "@/lib/deployment"
import { go, href, useRoute } from "@/lib/router"
import { EXPLORER } from "@/lib/rpc"
import { REASONS } from "@/lib/spec"

import receipts from "../../../docs/receipts/atlantic.json"

const EXAMPLES = [
  { label: "The zero-PHRS approve + swap", tx: receipts.publicPayerBatch.tx },
  { label: "The self-paid batch", tx: receipts.selfPaid.tx },
]

export function InspectPage() {
  const { query } = useRoute()
  const tx = query.get("tx") ?? ""
  const [draft, setDraft] = useState(tx)
  const [x, setX] = useState<Explanation | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    setDraft(tx)
    if (!/^0x[0-9a-fA-F]{64}$/.test(tx)) return setX(null)
    let live = true
    setLoading(true)
    setError(null)
    explainTx(tx as Hex)
      .then((r) => live && setX(r))
      .catch((e) => live && (setX(null), setError((e as Error).message)))
      .finally(() => live && setLoading(false))
    return () => {
      live = false
    }
  }, [tx])

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const v = draft.trim()
    if (!/^0x[0-9a-fA-F]{64}$/.test(v)) return setError("A transaction hash is 0x followed by 64 hex characters")
    go("inspect", { tx: v })
  }

  const who =
    x && (x.payer ? (x.payerIsTwofer ? "TwoferSponsor" : x.payer.toLowerCase() === "0x0873e89858d3b08da1b7bd63a8846a12ffdb1356" ? "The public faucet sponsor" : short(x.payer)) : "The sender")

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Inspect a transaction" sentence="Who paid, what it cost the sender, and what TwoferSponsor decides about it, replayed at the block before it landed." />
      <form onSubmit={submit} className="flex flex-col gap-3 sm:flex-row">
        <label htmlFor="tx" className="sr-only">
          Transaction hash
        </label>
        <Input id="tx" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="0x… transaction hash" spellCheck={false} className="num h-10 flex-1 bg-card text-[13px]" />
        <Button type="submit" className="h-10 px-5" disabled={loading}>
          {loading ? "Reading" : "Inspect"}
        </Button>
      </form>
      <div className="-mt-3 flex flex-wrap gap-2">
        {EXAMPLES.map((e) => (
          <a key={e.tx} href={href("inspect", { tx: e.tx })} className="rounded-md border bg-card px-2.5 py-1 text-[13px] text-muted-foreground transition-colors duration-(--dur-micro) ease-(--ease-out) hover:bg-muted hover:text-foreground">
            {e.label}
          </a>
        ))}
      </div>
      {error && <Panel className="px-5 py-4 text-sm text-coral-ink">{error}</Panel>}
      {loading && <Skeleton className="h-48 rounded-2xl" />}
      {x && !loading && (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Panel className="px-5 py-4">
              <p className="text-[13px] text-muted-foreground">Gas paid by</p>
              <p className="font-heading mt-1 text-2xl">{who}</p>
              <p className="mt-1 text-[13px] text-muted-foreground">Type <Mono>{x.type}</Mono></p>
            </Panel>
            <Panel className="px-5 py-4">
              <p className="text-[13px] text-muted-foreground">Sender’s PHRS change in that block</p>
              <p className="num mt-1 text-2xl">{x.senderBalanceChangeWei === null ? "–" : formatPhrs(x.senderBalanceChangeWei, 8)}</p>
              <p className="mt-1 text-[13px] text-muted-foreground">Charged {formatPhrs(x.chargedWei, 8)} for {x.gasUsed.toLocaleString("en-US")} gas</p>
            </Panel>
            <Panel className="px-5 py-4">
              <p className="text-[13px] text-muted-foreground">The batch</p>
              <p className="font-heading mt-1 text-2xl">{x.status === "success" ? "Ran" : x.status === "reverted" ? "Reverted" : "Pending"}</p>
              <p className="mt-1 text-[13px] text-muted-foreground">Block {x.block.toLocaleString("en-US")}</p>
            </Panel>
          </div>
          <Panel>
            <PanelHead
              title="What TwoferSponsor decides"
              aside={x.replay ? <Pill tone={x.replay.code === 0 ? "ok" : "refused"}>{x.replay.code === 0 ? "Would pay" : "Would refuse"}</Pill> : undefined}
            />
            <div className="px-5 pt-2 pb-5 text-[15px]">
              {x.type !== "0x53" ? (
                <p className="text-muted-foreground">Not a sponsored transaction, so there is nothing for a sponsor to decide.</p>
              ) : x.replay ? (
                <>
                  <p>
                    <Mono className="text-[15px]">
                      {x.replay.code} {REASONS[x.replay.code]?.name}
                    </Mono>
                    {x.replay.step !== null && <> at inner call {x.replay.step}</>}
                    {x.replay.arg !== null && <>, argument {x.replay.arg}</>}
                    <span className="text-muted-foreground"> · recipe {x.replay.recipe}</span>
                  </p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {x.payerIsTwofer
                      ? "This is the decision the node got from willPay."
                      : "Another payer covered this one. This is what TwoferSponsor would have said had it been named, with the same payerData."}{" "}
                    {REASONS[x.replay.code]?.meaning}.
                  </p>
                  {x.wouldPayAs && (
                    <p className="mt-2 text-sm">
                      <Pill tone="ok">Would pay</Pill> had the sender named <Mono>{x.wouldPayAs}</Mono> in payerData: the same batch is a Twofer recipe.
                    </p>
                  )}
                </>
              ) : (
                <p className="text-coral-ink">{x.replayError}</p>
              )}
            </div>
          </Panel>
          <p className="text-sm text-muted-foreground">
            <ExtLink href={`${EXPLORER}/tx/${x.hash}`}>Open on Pharosscan</ExtLink> · sender <Mono>{short(x.sender)}</Mono> · TwoferSponsor <Mono>{short(DEPLOYMENT.sponsor)}</Mono>
          </p>
        </>
      )}
    </div>
  )
}

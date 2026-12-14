import { useEffect, useState } from "react"
import { isAddress } from "viem"

import { ExtLink, Mono, PageHeader, Panel, PanelHead, Pill, Stat, type Tone } from "@/components/page"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { ACTIVATION, formatPhrs, PERMIT2, readAccount, short, type AccountRead } from "@/lib/chain"
import { codehashOf } from "@/lib/evidence"
import { go, href, useRoute } from "@/lib/router"
import { EXPLORER } from "@/lib/rpc"

const PICKS = [
  { label: "The zero-PHRS account", address: ACTIVATION.account },
  { label: "Its relayer", address: ACTIVATION.relayer },
  { label: "Permit2", address: PERMIT2 },
]

type Delegate = { bytes: number; hash: string | null }

function verdict(a: AccountRead): { tone: Tone; path: string; today: string } {
  switch (a.codeKind.kind) {
    case "empty":
      return {
        tone: "pending",
        path: "Plain account",
        today: "willPay would take the single-call path: the only call it pays for is approve(token, Permit2).",
      }
    case "delegated":
      return {
        tone: "plan",
        path: "Delegated account",
        today: "willPay would take the batch path, then refuse with UnknownExecutor: this delegate is not a pinned TwoferExecutor, because none is deployed yet.",
      }
    case "contract":
      return {
        tone: "refused",
        path: "Contract",
        today: "The 0x53 spec rejects a sender whose code is neither empty nor a delegation, before willPay runs.",
      }
  }
}

export function AccountPage() {
  const { query } = useRoute()
  const target = query.get("a") ?? ACTIVATION.account
  const [draft, setDraft] = useState(target)
  const [read, setRead] = useState<AccountRead | null>(null)
  const [delegate, setDelegate] = useState<Delegate | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    setDraft(target)
    let live = true
    setLoading(true)
    setError(null)
    setDelegate(null)
    readAccount(target)
      .then(async (a) => {
        if (!live) return
        setRead(a)
        if (a.codeKind.kind === "delegated") {
          const d = await codehashOf(a.codeKind.delegate)
          if (live) setDelegate({ bytes: d.code === "0x" ? 0 : (d.code.length - 2) / 2, hash: d.hash })
        }
      })
      .catch((e) => live && (setError((e as Error).message), setRead(null)))
      .finally(() => live && setLoading(false))
    return () => {
      live = false
    }
  }, [target])

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const v = draft.trim()
    if (!isAddress(v, { strict: false })) return setError("That is not a 20-byte hex address")
    go("account", { a: v })
  }

  const v = read ? verdict(read) : null
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Accounts" sentence="Read any Atlantic account and see which path willPay would take for it" />

      <form onSubmit={submit} className="flex flex-col gap-3 sm:flex-row">
        <label htmlFor="addr" className="sr-only">
          Account address
        </label>
        <Input id="addr" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="0x…" spellCheck={false} className="num h-10 flex-1 bg-card text-[13px]" />
        <Button type="submit" className="h-10 px-5" disabled={loading}>
          {loading ? "Reading" : "Read account"}
        </Button>
      </form>
      <div className="-mt-3 flex flex-wrap gap-2">
        {PICKS.map((p) => (
          <a
            key={p.address}
            href={href("account", { a: p.address })}
            className="rounded-md border bg-card px-2.5 py-1 text-[13px] text-muted-foreground transition-colors duration-(--dur-micro) ease-(--ease-out) hover:bg-muted hover:text-foreground"
          >
            {p.label}
          </a>
        ))}
      </div>

      {error && (
        <Panel className="px-5 py-4 text-sm">
          <span className="font-medium text-coral-ink">Could not read the account.</span> <span className="text-muted-foreground">{error}</span>
        </Panel>
      )}

      {read && v ? (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Stat label="Code" text value={v.path} note={read.codeKind.kind === "contract" ? `${read.codeKind.bytes.toLocaleString("en-US")} bytes` : read.codeKind.kind === "empty" ? "No code" : "23-byte designator"} />
            <Stat label="Nonce" value={read.nonce.toLocaleString("en-US")} note={`At block ${read.block.toLocaleString("en-US")}`} />
            <Stat label="Balance" value={formatPhrs(read.balanceWei)} note={read.balanceWei === 0n ? "Never needs PHRS with Twofer" : "Native PHRS"} />
          </div>

          <Panel>
            <PanelHead title="What willPay would do" aside={<Pill tone={v.tone}>{v.path}</Pill>} />
            <p className="max-w-[72ch] px-5 pt-2 pb-5 text-[15px] leading-relaxed">{v.today}</p>
          </Panel>

          <Panel>
            <PanelHead title="Reads" aside={<ExtLink href={`${EXPLORER}/address/${read.address}`}>Open in explorer</ExtLink>} />
            <dl className="grid grid-cols-1 gap-x-6 gap-y-3 px-5 pt-3 pb-5 text-sm sm:grid-cols-[160px_minmax(0,1fr)]">
              <dt className="text-muted-foreground">Address</dt>
              <dd>
                <Mono>{read.address}</Mono>
              </dd>
              <dt className="text-muted-foreground">eth_getCode</dt>
              <dd>
                <Mono>{read.code.length > 140 ? `${read.code.slice(0, 140)}…` : read.code}</Mono>
              </dd>
              {read.codeKind.kind === "delegated" && (
                <>
                  <dt className="text-muted-foreground">Delegate</dt>
                  <dd>
                    <a href={href("account", { a: read.codeKind.delegate })} title={read.codeKind.delegate} className="whitespace-nowrap text-primary underline-offset-4 hover:underline">
                      <Mono className="break-normal">{short(read.codeKind.delegate, 10, 8)}</Mono>
                    </a>
                  </dd>
                  <dt className="text-muted-foreground">Delegate code</dt>
                  <dd>{delegate ? <Mono>{delegate.bytes.toLocaleString("en-US")} bytes</Mono> : <Skeleton className="h-4 w-24" />}</dd>
                  <dt className="text-muted-foreground">Delegate codehash</dt>
                  <dd>{delegate ? <Mono>{delegate.hash ?? "no code"}</Mono> : <Skeleton className="h-4 w-64" />}</dd>
                </>
              )}
            </dl>
          </Panel>
          {read.codeKind.kind !== "contract" && (
            <p className="text-sm text-muted-foreground">
              Run a batch from this account on the{" "}
              <a href={href("check", { sender: read.address })} className="text-primary underline-offset-4 hover:underline">
                Check a batch
              </a>{" "}
              page, using {short(read.address)} as the sender.
            </p>
          )}
        </>
      ) : (
        !error && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-[98px] rounded-2xl" />
            ))}
          </div>
        )
      )}
    </div>
  )
}

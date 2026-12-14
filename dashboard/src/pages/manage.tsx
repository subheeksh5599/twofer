import { useCallback, useEffect, useState } from "react"
import { Loader2 } from "lucide-react"
import { encodeFunctionData, formatEther, formatUnits, isAddress, parseEther, parseGwei, stringToHex, type Address, type Hex } from "viem"

import { ExtLink, Mono, PageHeader, Panel, PanelHead, Pill } from "@/components/page"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { formatGwei, formatPhrs, short } from "@/lib/chain"
import { DEPLOYMENT } from "@/lib/deployment"
import { EXPLORER, rpc } from "@/lib/rpc"
import { readSponsor, REGISTRY_ABI, SPONSOR_ABI, type SponsorState } from "@/lib/sponsor"
import { friendly, useWallet, walletSend } from "@/lib/wallet"
import { cn } from "@/lib/utils"

type Action = {
  id: string
  title: string
  who: "owner" | "anyone"
  inputs?: { key: string; label: string; placeholder?: string }[]
  /** current value, shown next to the new one */
  current?: (s: SponsorState) => string
  next?: (v: Record<string, string>) => string
  build: (v: Record<string, string>, s: SponsorState) => { to: Address; data: Hex; value?: bigint }
}

const sp = (functionName: string, args: readonly unknown[] = []) => encodeFunctionData({ abi: SPONSOR_ABI, functionName, args } as never)

const ACTIONS: Action[] = [
  {
    id: "lockFor",
    title: "Fund the sponsor’s vault",
    who: "anyone",
    inputs: [{ key: "phrs", label: "PHRS to lock", placeholder: "1" }],
    current: (s) => formatPhrs(s.locked, 4),
    next: (v) => `+ ${v.phrs || 0} PHRS`,
    build: (v) => ({ to: DEPLOYMENT.registry, data: encodeFunctionData({ abi: REGISTRY_ABI, functionName: "lockFor", args: [DEPLOYMENT.sponsor] }), value: parseEther(v.phrs || "0") }),
  },
  {
    id: "pause",
    title: "Pause or resume sponsorship",
    who: "owner",
    current: (s) => (s.paused ? "Paused" : "Live"),
    next: (_v) => "toggled",
    build: (_v, s) => ({ to: DEPLOYMENT.sponsor, data: sp("setPaused", [!s.paused]) }),
  },
  {
    id: "defaultQuota",
    title: "Default quota for every sender",
    who: "owner",
    inputs: [{ key: "phrs", label: "PHRS each sender may reserve in total", placeholder: "0.003" }],
    current: (s) => formatPhrs(s.defaultQuota, 4),
    next: (v) => `${v.phrs || 0} PHRS`,
    build: (v) => ({ to: DEPLOYMENT.sponsor, data: sp("setDefaultQuota", [parseEther(v.phrs || "0")]) }),
  },
  {
    id: "quota",
    title: "Quota for one sender",
    who: "owner",
    inputs: [
      { key: "addr", label: "Sender", placeholder: "0x…" },
      { key: "phrs", label: "PHRS limit (0 returns them to the default)", placeholder: "0.01" },
    ],
    next: (v) => `${v.phrs || 0} PHRS for ${v.addr ? short(v.addr) : "…"}`,
    build: (v) => ({ to: DEPLOYMENT.sponsor, data: sp("setQuota", [v.addr as Address, parseEther(v.phrs || "0")]) }),
  },
  {
    id: "gasCap",
    title: "Gas limit cap per transaction",
    who: "owner",
    inputs: [{ key: "gas", label: "Gas", placeholder: "500000" }],
    current: (s) => s.maxGasPerTx.toLocaleString("en-US"),
    next: (v) => Number(v.gas || 0).toLocaleString("en-US"),
    build: (v) => ({ to: DEPLOYMENT.sponsor, data: sp("setMaxGasPerTx", [BigInt(v.gas || "0")]) }),
  },
  {
    id: "retire",
    title: "Retire a recipe",
    who: "owner",
    inputs: [{ key: "id", label: "Recipe id", placeholder: "approve-deposit-v1" }],
    next: (v) => `${v.id || "…"} retired`,
    build: (v) => ({ to: DEPLOYMENT.sponsor, data: sp("retireRecipe", [stringToHex(v.id, { size: 32 })]) }),
  },
  {
    id: "repin",
    title: "Re-pin TwoferExecutor at its current code",
    who: "owner",
    build: () => ({ to: DEPLOYMENT.sponsor, data: sp("pinExecutor", [DEPLOYMENT.executor, true]) }),
  },
  {
    id: "vaultCap",
    title: "Registry gas-price cap",
    who: "owner",
    inputs: [{ key: "gwei", label: "Gwei (raising it raises the water level)", placeholder: "1" }],
    current: (s) => formatGwei(s.cap),
    next: (v) => `${v.gwei || 0} gwei`,
    build: (v) => ({ to: DEPLOYMENT.sponsor, data: sp("setVaultMaxGasPrice", [parseGwei(v.gwei || "0")]) }),
  },
  {
    id: "exit",
    title: "Request a full vault exit",
    who: "owner",
    current: (s) => formatPhrs(s.locked, 4),
    next: () => "0 PHRS, sponsorship stops",
    build: () => ({ to: DEPLOYMENT.sponsor, data: sp("requestVaultExit") }),
  },
  {
    id: "claim",
    title: "Claim the exit to the owner",
    who: "owner",
    current: (s) => (s.exit.amount > 0n ? `${formatPhrs(s.exit.amount, 4)} ready at block ${s.exit.readyBlock.toLocaleString("en-US")}` : "No exit pending"),
    build: () => ({ to: DEPLOYMENT.sponsor, data: sp("claimVaultExit") }),
  },
  {
    id: "owner",
    title: "Hand ownership to another address",
    who: "owner",
    inputs: [{ key: "addr", label: "New owner", placeholder: "0x…" }],
    current: (s) => short(s.owner),
    next: (v) => (v.addr ? short(v.addr) : "…"),
    build: (v) => ({ to: DEPLOYMENT.sponsor, data: sp("setOwner", [v.addr as Address]) }),
  },
]

function ActionCard({ a, state, onDone }: { a: Action; state: SponsorState; onDone: () => void }) {
  const wallet = useWallet()
  const [v, setV] = useState<Record<string, string>>({})
  const [sim, setSim] = useState<{ ok: boolean; msg: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [tx, setTx] = useState<{ hash: Hex; status: string } | null>(null)
  const isOwner = wallet.address?.toLowerCase() === state.owner.toLowerCase()
  const allowed = a.who === "anyone" ? !!wallet.address : isOwner

  let built: ReturnType<Action["build"]> | null = null
  let inputError: string | null = null
  try {
    for (const i of a.inputs ?? []) {
      if (!v[i.key]) throw new Error(`Fill in ${i.label.toLowerCase()}`)
      if (i.key === "addr" && !isAddress(v[i.key])) throw new Error("Not an address")
    }
    built = a.build(v, state)
  } catch (e) {
    inputError = (e as Error).message
  }

  // simulate as the account that will send it: the wallet, or the owner when no wallet is connected
  const simulate = useCallback(async () => {
    if (!built) return
    const from = a.who === "owner" ? state.owner : (wallet.address ?? state.owner)
    try {
      await rpc("eth_call", [{ from, to: built.to, data: built.data, value: built.value ? "0x" + built.value.toString(16) : undefined }, "latest"])
      setSim({ ok: true, msg: `Simulated as ${short(from)}: succeeds` })
    } catch (e) {
      setSim({ ok: false, msg: `Simulated as ${short(from)}: ${friendly(e)}` })
    }
  }, [built?.data, built?.to, built?.value, wallet.address])
  useEffect(() => {
    setSim(null)
    const t = setTimeout(() => void simulate(), 300)
    return () => clearTimeout(t)
  }, [simulate])

  const send = async () => {
    if (!built) return
    setBusy(true)
    try {
      const r = await walletSend(built)
      setTx({ hash: r.hash, status: r.status })
      onDone()
    } catch (e) {
      setSim({ ok: false, msg: friendly(e) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Panel>
      <PanelHead title={a.title} aside={<Pill tone={a.who === "anyone" ? "ok" : "pending"}>{a.who === "anyone" ? "Anyone" : "Owner"}</Pill>} />
      <div className="grid gap-3 px-5 pt-3 pb-5 text-sm">
        {a.inputs?.map((i) => (
          <div key={i.key} className="grid gap-1">
            <label htmlFor={`${a.id}-${i.key}`} className="text-[13px] text-muted-foreground">
              {i.label}
            </label>
            <Input id={`${a.id}-${i.key}`} value={v[i.key] ?? ""} placeholder={i.placeholder} onChange={(e) => setV({ ...v, [i.key]: e.target.value })} className="num h-9 bg-card text-[13px]" />
          </div>
        ))}
        {(a.current || a.next) && (
          <p className="num text-[13px]">
            {a.current && <span className="text-muted-foreground">{a.current(state)}</span>}
            {a.current && a.next && <span className="mx-2 text-muted-foreground">→</span>}
            {a.next && <span>{a.next(v)}</span>}
          </p>
        )}
        {inputError && a.inputs?.length ? <p className="text-[13px] text-muted-foreground">{inputError}</p> : null}
        {sim && <p className={cn("text-[13px]", sim.ok ? "text-success" : "text-coral-ink")}>{sim.msg}</p>}
        <div className="flex flex-wrap items-center gap-3">
          <Button size="sm" disabled={!allowed || !built || busy} onClick={() => void send()}>
            {busy && <Loader2 className="motion-safe:animate-spin" />}
            Send with wallet
          </Button>
          {!wallet.address ? (
            <span className="text-[13px] text-muted-foreground">Connect a wallet to send</span>
          ) : !allowed ? (
            <span className="text-[13px] text-muted-foreground">Only the owner {short(state.owner)} can send this</span>
          ) : null}
          {tx && (
            <ExtLink href={`${EXPLORER}/tx/${tx.hash}`} className="text-[13px]">
              {tx.status === "success" ? "Confirmed" : "Reverted"} <Mono>{short(tx.hash, 10, 6)}</Mono>
            </ExtLink>
          )}
        </div>
      </div>
    </Panel>
  )
}

export function ManagePage() {
  const wallet = useWallet()
  const [state, setState] = useState<SponsorState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(() => {
    readSponsor()
      .then((s) => (setState(s), setError(null)))
      .catch((e) => setError((e as Error).message))
  }, [])
  useEffect(load, [load])
  const isOwner = !!state && wallet.address?.toLowerCase() === state.owner.toLowerCase()

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Manage the sponsor"
        sentence="Change TwoferSponsor’s settings and fund its vault from your wallet. Every change is simulated against the chain before you sign it."
       
      />
      {error && <Panel className="px-5 py-4 text-sm text-coral-ink">{error}</Panel>}
      {state && (
        <div className="rounded-2xl border bg-card px-5 py-3 text-sm">
          Owner <Mono>{state.owner}</Mono>{" "}
          {wallet.address ? (
            isOwner ? (
              <Pill tone="ok">You are the owner</Pill>
            ) : (
              <span className="text-muted-foreground">· you can fund the vault; owner settings need the owner’s wallet</span>
            )
          ) : (
            <span className="text-muted-foreground">· connect a wallet to send</span>
          )}
          <span className="ml-2 text-muted-foreground">
            · locked {formatPhrs(state.locked, 4)} · cap {formatUnits(state.cap, 9)} gwei · default quota {formatEther(state.defaultQuota)} PHRS
          </span>
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {state ? ACTIONS.map((a) => <ActionCard key={a.id} a={a} state={state} onDone={load} />) : <p className="text-sm text-muted-foreground">Reading the sponsor</p>}
      </div>
    </div>
  )
}

import { useEffect, useMemo, useState } from "react"
import { Check, Minus, X } from "lucide-react"
import { encodeFunctionData, getAddress, keccak256, type Address, type Hex } from "viem"

import { ExtLink, Mono, PageHeader, Panel, PanelHead, Pill } from "@/components/page"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { applyPreset, build, defaultForm, ROUTER, TOKEN_IN, PRESETS, VAULT, type Form } from "@/lib/batch"
import { classifyCode, formatGwei, formatPhrs, PERMIT2, readAccount, short, type AccountRead } from "@/lib/chain"
import { DEPLOYMENT } from "@/lib/deployment"
import { codehashOf } from "@/lib/evidence"
import { href, useRoute } from "@/lib/router"
import { runRule, type Environment, type Verdict } from "@/lib/rule"
import { EXPLORER, rpcBatch } from "@/lib/rpc"
import { onchainCheck, payerDataFor, SPONSOR_ABI } from "@/lib/sponsor"
import { REASONS, RECIPES } from "@/lib/spec"
import { useHead } from "@/lib/store"
import { cn } from "@/lib/utils"

const NAMES: Environment["names"] = {
  $TOKEN_IN: TOKEN_IN,
  $ROUTER: ROUTER,
  $ASSET: TOKEN_IN,
  $VAULT: VAULT,
  $TOKEN: TOKEN_IN,
  $PERMIT2: PERMIT2,
}

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id} className="text-[13px] font-normal text-muted-foreground">
        {label}
      </Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}

function TextField({ id, label, value, onChange, hint, mono = true }: { id: string; label: string; value: string; onChange: (v: string) => void; hint?: string; mono?: boolean }) {
  return (
    <Field id={id} label={label} hint={hint}>
      <Input id={id} value={value} onChange={(e) => onChange(e.target.value)} spellCheck={false} className={cn("h-9 bg-card", mono && "num text-[13px]")} />
    </Field>
  )
}

function StepIcon({ status }: { status: "pass" | "fail" | "skipped" }) {
  const base = "flex size-6 shrink-0 items-center justify-center rounded-full"
  if (status === "pass") return <span className={cn(base, "bg-success-soft text-success")}><Check className="size-3.5" strokeWidth={2.5} /></span>
  if (status === "fail") return <span className={cn(base, "bg-coral-soft text-coral-ink")}><X className="size-3.5" strokeWidth={2.5} /></span>
  return <span className={cn(base, "bg-muted text-muted-foreground")}><Minus className="size-3.5" strokeWidth={2.5} /></span>
}

function VerdictCard({ v, gasPrice }: { v: Verdict; gasPrice: bigint }) {
  const reason = REASONS.find((r) => r.name === v.reason)
  const refused = v.reason !== null
  return (
    <div
      key={v.reason ?? "ok"}
      className={cn(
        "rounded-2xl px-6 py-5 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-1 motion-safe:duration-(--dur-short)",
        refused ? "bg-coral text-coral-foreground" : "bg-primary text-primary-foreground",
      )}
      aria-live="polite"
    >
      <p className="text-sm opacity-80">{refused ? "Declined before anything runs" : "Every check that can run today passes"}</p>
      <p className="num mt-1 text-[28px] leading-tight font-medium">
        {refused ? `${reason?.code} ${reason?.name}` : "0 Approved"}
      </p>
      <p className="mt-2 text-[15px]">
        {refused
          ? v.steps.at(-1)?.detail
          : `The sponsor would reserve ${formatPhrs(v.reserveWei)}: gas limit × ${formatGwei(gasPrice)}, the node’s current gas price.`}
      </p>
      {refused && <p className="mt-1 text-sm opacity-80">No quota is spent and no approval is opened.</p>}
    </div>
  )
}

function ChainAnswer({ chain, rule }: { chain: { reason: number; step: number | null; arg: number | null } | { error: string } | null; rule: string | null }) {
  if (!chain) return <div className="rounded-2xl border bg-card px-5 py-3 text-sm text-muted-foreground">Asking the deployed TwoferSponsor</div>
  if ("error" in chain) return <div className="rounded-2xl border bg-card px-5 py-3 text-sm text-coral-ink">The deployed sponsor could not be asked: {chain.error}</div>
  const name = REASONS[chain.reason]?.name ?? `code ${chain.reason}`
  const agrees = (rule ?? "Approved") === name
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card px-5 py-3 text-sm">
      <span>
        <span className="text-muted-foreground">TwoferSponsor.check() on Atlantic: </span>
        <Mono className="text-[14px]">
          {chain.reason} {name}
        </Mono>
        {chain.step !== null && <span className="text-muted-foreground">, inner call {chain.step}{chain.arg !== null ? `, argument ${chain.arg}` : ""}</span>}
      </span>
      <span className="flex items-center gap-3">
        <Pill tone={agrees ? "ok" : "refused"}>{agrees ? "Agrees with the rule above" : "Differs from the rule above"}</Pill>
        <ExtLink href={`${EXPLORER}/address/${DEPLOYMENT.sponsor}`}>Contract</ExtLink>
      </span>
    </div>
  )
}

export function CheckPage() {
  const { query } = useRoute()
  const head = useHead((s) => s.head)
  const [form, setForm] = useState<Form>(() => ({ ...defaultForm(query.get("sender") ?? DEPLOYMENT.senderA), gasCap: DEPLOYMENT.maxGasPerTx.toString() }))
  const [preset, setPreset] = useState("honest-swap")
  const [account, setAccount] = useState<AccountRead | null>(null)
  const [delegateHash, setDelegateHash] = useState<Hex | null>(null)
  const [readError, setReadError] = useState<string | null>(null)
  const [policy, setPolicy] = useState<{ paused: boolean; quota: bigint } | null>(null)
  const [chain, setChain] = useState<{ reason: number; step: number | null; arg: number | null } | { error: string } | null>(null)
  const [retry, setRetry] = useState(0)
  // if the sender read failed (rate limit, network), try again every 5 s until it lands
  useEffect(() => {
    if (!readError) return
    const t = setTimeout(() => setRetry((n) => n + 1), 5000)
    return () => clearTimeout(t)
  }, [readError, retry])

  const set = <K extends keyof Form>(k: K) => (v: Form[K]) => {
    setPreset("")
    setForm((f) => ({ ...f, [k]: v }))
  }

  // the sender's code decides the path, so it is read from the chain whenever the sender changes
  useEffect(() => {
    let live = true
    setReadError(null)
    const t = setTimeout(() => {
      readAccount(form.sender)
        .then(async (a) => {
          if (!live) return
          setAccount(a)
          setDelegateHash(null)
          const [paused, quota] = await rpcBatch<[Hex, Hex]>([
            { method: "eth_call", params: [{ to: DEPLOYMENT.sponsor, data: encodeFunctionData({ abi: SPONSOR_ABI, functionName: "paused" }) }, "latest"] },
            { method: "eth_call", params: [{ to: DEPLOYMENT.sponsor, data: encodeFunctionData({ abi: SPONSOR_ABI, functionName: "quota", args: [a.address as Address] }) }, "latest"] },
          ])
          if (live) setPolicy({ paused: BigInt(paused) === 1n, quota: BigInt(quota) })
          if (a.codeKind.kind === "delegated") {
            const d = await codehashOf(a.codeKind.delegate)
            if (live) setDelegateHash(d.hash)
          }
        })
        .catch((e) => live && (setAccount(null), setReadError((e as Error).message)))
    }, 300)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [form.sender, retry])

  const result = useMemo(() => {
    if (!head || !account) return null
    try {
      const b = build(form, BigInt(head.timestamp + 600))
      const code = classifyCode(account.code)
      const env: Environment = {
        senderCode: account.code,
        pinned: [{ address: DEPLOYMENT.executor, codehash: DEPLOYMENT.executorCodehash }],
        delegateCodehash: code.kind === "delegated" ? delegateHash : null,
        gasCap: BigInt(form.gasCap || "0"),
        names: NAMES,
        forbidden: [
          { label: "the sponsor", address: DEPLOYMENT.sponsor },
          { label: "the registry", address: DEPLOYMENT.registry },
        ],
        paused: policy?.paused,
        quota: policy?.quota,
      }
      const v = runRule({ ...b.ctx, chainId: head.chainId, nonce: account.nonce, maxFeePerGas: head.gasPrice }, env)
      return { b, v, error: null as string | null }
    } catch (e) {
      return { b: null, v: null, error: (e as Error).message }
    }
    // head.number changes every poll; only chain id, gas price and the clock matter here
  }, [form, account, delegateHash, policy, head?.chainId, head?.gasPrice, head && Math.floor(head.timestamp / 60)])

  // the same transaction, asked of the deployed TwoferSponsor: check() as an eth_call from the caller
  const outer = result?.b?.outer
  useEffect(() => {
    if (!outer || !account || !head) return
    let live = true
    const t = setTimeout(() => {
      onchainCheck(getAddress(form.caller) as Address, {
        chainId: BigInt(head.chainId),
        sender: getAddress(form.sender) as Address,
        nonce: BigInt(account.nonce),
        gasLimit: BigInt(form.gasLimit || "0"),
        maxFeePerGas: head.gasPrice,
        calls: [{ to: outer.to, value: outer.value, data: outer.data }],
        payerData: payerDataFor(form.recipe),
      })
        .then((r) => live && setChain(r))
        .catch((e) => live && setChain({ error: (e as Error).message }))
    }, 250)
    return () => {
      live = false
      clearTimeout(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outer?.data, outer?.to, account, form.caller, form.gasLimit, form.recipe, head?.gasPrice])

  const recipe = RECIPES.find((r) => r.id === form.recipe)!
  const spendLabel = form.recipe === "approve-deposit-v1" ? "Deposit assets" : "Swap amountIn"

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Check a batch"
        sentence="Build the transaction the SDK would sign and run the sponsor’s decision rule on it, step by step"
      />

      <div className="flex flex-wrap gap-2" role="group" aria-label="Examples">
        {PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            aria-pressed={preset === p.id}
            onClick={() => {
              setPreset(p.id)
              setForm((f) => applyPreset(f, p))
            }}
            className={cn(
              "rounded-md border px-3 py-1.5 text-[13px] transition-[color,background-color,border-color,transform] duration-(--dur-micro) ease-(--ease-out) active:scale-[0.97]",
              preset === p.id ? "border-primary bg-accent text-accent-foreground" : "bg-card text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            {p.label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <Panel className="lg:sticky lg:top-4">
          <PanelHead title="The batch" aside={<Mono className="text-muted-foreground">{recipe.id}</Mono>} />
          <div className="grid gap-4 px-5 pt-4 pb-5">
            <Field id="recipe" label="Recipe named in payerData">
              <NativeSelect id="recipe" value={form.recipe} onChange={(e) => set("recipe")(e.target.value as Form["recipe"])} className="h-9 w-full bg-card">
                {RECIPES.map((r) => (
                  <NativeSelectOption key={r.id} value={r.id}>
                    {r.title}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            <TextField
              id="sender"
              label="Sender"
              value={form.sender}
              onChange={(v) => setForm((f) => ({ ...f, sender: v, caller: v, recipient: f.recipient === f.sender ? v : f.recipient }))}
              hint={
                readError
                  ? readError
                  : account
                    ? `${account.codeKind.kind === "delegated" ? `Delegated to ${short(account.codeKind.delegate)}` : account.codeKind.kind === "empty" ? "Plain account, no code" : "Holds contract code"}, nonce ${account.nonce}, read from Atlantic`
                    : "Reading its code from Atlantic"
              }
            />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <TextField id="spender" label="Approve spender" value={form.spender} onChange={set("spender")} />
              <TextField id="amount" label="Approve amount" value={form.approveAmount} onChange={set("approveAmount")} />
            </div>
            {form.recipe !== "approve-permit2-v1" && (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <TextField id="spend" label={spendLabel} value={form.spendAmount} onChange={set("spendAmount")} />
                <TextField id="recipient" label={form.recipe === "approve-deposit-v1" ? "Receiver" : "Swap output to"} value={form.recipient} onChange={set("recipient")} />
              </div>
            )}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <TextField id="gas" label="Gas limit" value={form.gasLimit} onChange={set("gasLimit")} />
              <TextField id="cap" label="Sponsor gas cap" value={form.gasCap} onChange={set("gasCap")} hint="Set by the sponsor owner" />
            </div>

            <details className="group rounded-lg border px-4 py-3">
              <summary className="cursor-pointer text-sm text-muted-foreground transition-colors duration-(--dur-micro) ease-(--ease-out) select-none hover:text-foreground">
                Attack controls
              </summary>
              <div className="mt-4 grid gap-4">
                <TextField id="caller" label="willPay called by" value={form.caller} onChange={set("caller")} />
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Field id="mode" label="ERC-7821 mode">
                    <NativeSelect id="mode" value={form.mode} onChange={(e) => set("mode")(e.target.value as Form["mode"])} className="h-9 w-full bg-card">
                      <NativeSelectOption value="single">Single batch</NativeSelectOption>
                      <NativeSelectOption value="opData">Batch with opData</NativeSelectOption>
                      <NativeSelectOption value="batchOfBatches">Batch of batches</NativeSelectOption>
                    </NativeSelect>
                  </Field>
                  <Field id="callto" label="The 0x53 call goes to">
                    <NativeSelect id="callto" value={form.callTo} onChange={(e) => set("callTo")(e.target.value as Form["callTo"])} className="h-9 w-full bg-card">
                      <NativeSelectOption value="self">The sender’s own account</NativeSelectOption>
                      <NativeSelectOption value="target">The router directly</NativeSelectOption>
                    </NativeSelect>
                  </Field>
                </div>
                <TextField id="value" label="Value on the approve call (wei)" value={form.innerValue} onChange={set("innerValue")} />
                <label className="flex items-center gap-2.5 text-sm">
                  <input type="checkbox" checked={form.extraCall} onChange={(e) => set("extraCall")(e.target.checked)} className="size-4 accent-[var(--primary)]" />
                  Smuggle a third call: an unlimited approve to another spender
                </label>
              </div>
            </details>

          </div>
        </Panel>

        <div className="flex min-w-0 flex-col gap-4">
          {result?.v && head ? (
            <>
              <VerdictCard v={result.v} gasPrice={head.gasPrice} />
              <ChainAnswer chain={chain} rule={result.v.reason} />
            </>
          ) : (
            <div className="rounded-2xl border bg-card px-6 py-5 text-sm text-muted-foreground">
              {result?.error ?? readError ?? "Reading the sender and the chain head"}
            </div>
          )}

          <Panel>
            <PanelHead title="willPay, in order" aside="docs/DESIGN.md" />
            <ol className="mt-3 border-t">
              {(result?.v?.steps ?? []).map((s) => (
                <li
                  key={s.step}
                  className={cn(
                    "grid grid-cols-[24px_minmax(0,1fr)] gap-3 border-b px-5 py-3 transition-colors duration-(--dur-short) ease-(--ease-out) last:border-b-0",
                    s.status === "fail" && "bg-coral-soft",
                  )}
                >
                  <StepIcon status={s.status} />
                  <div className="min-w-0">
                    <p className="text-[15px]">
                      <span className="num mr-2 text-[13px] text-muted-foreground">{s.step}</span>
                      {s.title}
                    </p>
                    <p className={cn("mt-0.5 text-sm", s.status === "fail" ? "text-coral-ink" : "text-muted-foreground")}>{s.detail}</p>
                  </div>
                </li>
              ))}
            </ol>
          </Panel>

          {result?.b && (
            <Panel>
              <PanelHead title="What gets signed" aside={`${(result.b.outer.data.length - 2) / 2} bytes of calldata`} />
              <div className="grid gap-4 px-5 pt-3 pb-5 text-sm">
                <div className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-[140px_minmax(0,1fr)]">
                  <span className="text-muted-foreground">Transaction</span>
                  <span>
                    Type <Mono>0x53</Mono>, one call to <Mono>{short(result.b.outer.to, 8, 6)}</Mono>
                    {result.b.outer.to.toLowerCase() === form.sender.toLowerCase() ? " (the sender itself)" : ""}
                  </span>
                  <span className="text-muted-foreground">Calldata hash</span>
                  <Mono>{keccak256(result.b.outer.data)}</Mono>
                </div>
                {result.b.inner.length > 0 && (
                  <ol className="grid gap-2">
                    {result.b.inner.map((c, i) => (
                      <li
                        key={i}
                        className={cn(
                          "rounded-lg border px-3 py-2",
                          result.v?.pointer?.call === i && "border-coral bg-coral-soft",
                        )}
                      >
                        <p className="text-[13px] text-muted-foreground">
                          Inner call {i} to <Mono>{short(c.to, 8, 6)}</Mono>
                          {c.value > 0n ? `, ${c.value.toString()} wei` : ""}
                        </p>
                        <Mono className="mt-1 block text-muted-foreground">{c.data.length > 138 ? `${c.data.slice(0, 138)}…` : c.data}</Mono>
                      </li>
                    ))}
                  </ol>
                )}
                <p className="text-xs text-muted-foreground">
                  Token, router and vault are Twofer’s test contracts on Atlantic. This page only reads; nothing is signed or sent.{" "}
                  <a href={href("recipes")} className="text-primary underline-offset-4 hover:underline">
                    See the recipes
                  </a>
                </p>
              </div>
            </Panel>
          )}
        </div>
      </div>
    </div>
  )
}

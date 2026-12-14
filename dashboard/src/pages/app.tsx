import { useCallback, useEffect, useMemo, useState } from "react"
import { Check, Copy, ExternalLink, KeyRound, Loader2, RotateCw } from "lucide-react"
import { encodeFunctionData, formatEther, parseEther, type Address, type Hex } from "viem"
import { executeData, recipes, type Call, type RecipeId } from "@twofer/sdk"

import { ExtLink, Mono, PageHeader, Panel, Pill } from "@/components/page"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { formatPhrs, short } from "@/lib/chain"
import { DEPLOYMENT } from "@/lib/deployment"
import { href } from "@/lib/router"
import { EXPLORER } from "@/lib/rpc"
import { onchainCheck, payerDataFor } from "@/lib/sponsor"
import { REASONS } from "@/lib/spec"
import {
  ACTIVATION_GAS,
  activate,
  createAccount,
  exportKey,
  FAUCET_ABI,
  forgetAccount,
  PUBLIC_FAUCET_SPONSOR,
  readAccountState,
  sendBatch,
  useTwoferAccount,
  type AccountState,
} from "@/lib/signer"
import { useHead } from "@/lib/store"
import { cn } from "@/lib/utils"
import { friendly, useWallet, walletSend } from "@/lib/wallet"

type TxLog = { label: string; hash: Hex; status: "success" | "reverted"; note?: string }
type Busy = string | null

const GAS = 300_000n
const ATTACKER = "0x000000000000000000000000000000000000bad1" as Address

function Step({ n, title, done, children, aside }: { n: number; title: string; done: boolean; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <Panel>
      <div className="flex items-center justify-between gap-3 px-5 pt-4">
        <h3 className="flex items-center gap-3 text-[15px] font-medium">
          <span
            className={cn(
              "flex size-6 items-center justify-center rounded-full text-xs transition-colors duration-(--dur-short) ease-(--ease-out)",
              done ? "bg-success-soft text-success" : "bg-muted text-muted-foreground",
            )}
          >
            {done ? <Check className="size-3.5" strokeWidth={2.5} /> : n}
          </span>
          {title}
        </h3>
        {aside}
      </div>
      <div className="px-5 pt-3 pb-5">{children}</div>
    </Panel>
  )
}

function Bal({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[13px] text-muted-foreground">{label}</p>
      <p className="num text-[17px]">{value}</p>
    </div>
  )
}

const tok = (v: bigint) => `${Number(formatEther(v)).toLocaleString("en-US", { maximumFractionDigits: 4 })}`

export function AppPage() {
  const wallet = useWallet()
  const account = useTwoferAccount()
  const head = useHead((s) => s.head)
  const [st, setSt] = useState<AccountState | null>(null)
  const [busy, setBusy] = useState<Busy>(null)
  const [error, setError] = useState<string | null>(null)
  const [log, setLog] = useState<TxLog[]>([])
  const [recipe, setRecipe] = useState<RecipeId>("approve-swap-v1")
  const [amount, setAmount] = useState("10")
  const [attack, setAttack] = useState<"none" | "overApprove" | "redirect" | "extraCall">("none")
  const [verdict, setVerdict] = useState<{ code: number; step: number | null; arg: number | null } | null>(null)
  const [nodeRefusal, setNodeRefusal] = useState<string | null>(null)
  const [showKey, setShowKey] = useState(false)

  const refresh = useCallback(async () => {
    if (!account) return setSt(null)
    try {
      setSt(await readAccountState(account.address))
    } catch (e) {
      setError(friendly(e))
    }
  }, [account])
  useEffect(() => {
    void refresh()
  }, [refresh, head && Math.floor(head.number / 8)])

  const run = async (label: string, f: () => Promise<{ hash: Hex; status: "success" | "reverted" }>, note?: string) => {
    setBusy(label)
    setError(null)
    try {
      const r = await f()
      setLog((l) => [{ label, hash: r.hash, status: r.status, note }, ...l])
      if (r.status !== "success") setError(`${label}: the transaction reverted`)
      await refresh()
      return r
    } catch (e) {
      setError(`${label}: ${friendly(e)}`)
      return null
    } finally {
      setBusy(null)
    }
  }

  // ---------------------------------------------------------------- the batch

  const amt = useMemo(() => {
    try {
      return parseEther(amount || "0")
    } catch {
      return 0n
    }
  }, [amount])

  const calls: Call[] | null = useMemo(() => {
    if (!account || !head || amt === 0n) return null
    const deadline = BigInt(head.timestamp + 3600)
    let c =
      recipe === "approve-swap-v1"
        ? recipes.approveSwap({ tokenIn: DEPLOYMENT.tokenIn, tokenOut: DEPLOYMENT.tokenOut, router: DEPLOYMENT.router, amountIn: amt, minOut: amt, sender: account.address, deadline })
        : recipes.approveDeposit({ asset: DEPLOYMENT.tokenIn, vault: DEPLOYMENT.vault, assets: amt, sender: account.address })
    const spender = recipe === "approve-swap-v1" ? DEPLOYMENT.router : DEPLOYMENT.vault
    if (attack === "overApprove") {
      c = [{ ...c[0], data: encodeFunctionData({ abi: APPROVE_ABI, functionName: "approve", args: [spender, amt * 10n] }) }, c[1]]
    } else if (attack === "redirect") {
      c =
        recipe === "approve-swap-v1"
          ? [c[0], recipes.approveSwap({ tokenIn: DEPLOYMENT.tokenIn, tokenOut: DEPLOYMENT.tokenOut, router: DEPLOYMENT.router, amountIn: amt, minOut: amt, sender: ATTACKER, deadline })[1]]
          : [c[0], recipes.approveDeposit({ asset: DEPLOYMENT.tokenIn, vault: DEPLOYMENT.vault, assets: amt, sender: ATTACKER })[1]]
    } else if (attack === "extraCall") {
      c = [...c, { to: DEPLOYMENT.tokenIn, value: 0n, data: encodeFunctionData({ abi: APPROVE_ABI, functionName: "approve", args: [ATTACKER, 2n ** 256n - 1n] }) }]
    }
    return c
    // the deadline only needs to move once a minute
  }, [account, recipe, amt, attack, head && Math.floor(head.timestamp / 60)])

  // ask the deployed sponsor about this exact batch, as the node will
  useEffect(() => {
    if (!calls || !account || !head || !st) return setVerdict(null)
    let live = true
    const t = setTimeout(() => {
      onchainCheck(account.address, {
        chainId: 688689n,
        sender: account.address,
        nonce: BigInt(st.nonce),
        gasLimit: GAS,
        maxFeePerGas: head.gasPrice < 1_000_000_000n ? head.gasPrice : 1_000_000_000n,
        calls: [{ to: account.address, value: 0n, data: executeData(calls) }],
        payerData: payerDataFor(recipe),
      })
        .then((r) => live && setVerdict({ code: r.reason, step: r.step, arg: r.arg }))
        .catch(() => live && setVerdict(null))
    }, 250)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [calls, account, st?.nonce, st?.delegated, st?.quota])

  const send = async (payer: Address) => {
    if (!account || !calls) return
    setNodeRefusal(null)
    const before = st
    const r = await run(
      payer === DEPLOYMENT.sponsor ? "One 0x53, TwoferSponsor pays" : "One 0x53, public faucet sponsor pays",
      () => sendBatch({ account, calls, recipe, payer, gasLimit: GAS, maxFeePerGas: 1_000_000_000n }),
    )
    if (!r && payer === DEPLOYMENT.sponsor) {
      // the node refuses before inclusion when the vault is below the water level: say so in plain words
      setNodeRefusal("The node refused it before inclusion. TwoferSponsor’s vault is below the registry water level, so the network will not let it pay yet.")
    }
    if (r && before) {
      const after = await readAccountState(account.address)
      setLog((l) => [{ ...l[0], note: `PHRS change ${formatEther(after.phrs - before.phrs)}, allowance left ${tok(recipe === "approve-swap-v1" ? after.allowanceToRouter : after.allowanceToVault)}` }, ...l.slice(1)])
    }
  }

  const walletOk = !!wallet.address && wallet.chainId === 688689
  const fundAmount = ACTIVATION_GAS * 2_000_000_000n
  const canDrip = st ? st.nextDripAt * 1000 <= Date.now() : false
  const verdictName = verdict ? REASONS[verdict.code]?.name : null

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Try Twofer" sentence="Approve and swap in one transaction, with no gas in your Twofer account. Every step below is a real Atlantic transaction." />

      {error && (
        <div className="rounded-2xl bg-coral-soft px-5 py-3 text-sm text-coral-ink" role="alert">
          {error}
        </div>
      )}
      {wallet.error && !error && <div className="rounded-2xl bg-coral-soft px-5 py-3 text-sm text-coral-ink">{wallet.error}</div>}

      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,7fr)_minmax(0,4fr)]">
        <div className="flex flex-col gap-4">
          <Step n={1} title="Create your Twofer account" done={!!account}>
            {account ? (
              <div className="grid gap-3 text-sm">
                <p>
                  <Mono className="text-[14px]">{account.address}</Mono>{" "}
                  <button type="button" className="ml-1 text-muted-foreground hover:text-foreground" onClick={() => void navigator.clipboard.writeText(account.address)} aria-label="Copy address">
                    <Copy className="inline size-3.5" />
                  </button>
                </p>
                <p className="text-muted-foreground">
                  Its signer is kept in this browser. Browser wallets cannot yet sign a 7702 delegation to outside code or a Pharos 0x53, so Twofer signs those itself. Your connected wallet only pays
                  for ordinary transactions.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" onClick={() => setShowKey((v) => !v)}>
                    <KeyRound />
                    {showKey ? "Hide key" : "Export key"}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      if (confirm("Forget this Twofer account in this browser? Export its key first if you want it back.")) forgetAccount()
                    }}
                  >
                    Forget
                  </Button>
                </div>
                {showKey && <Mono className="rounded-lg bg-muted px-3 py-2">{exportKey()}</Mono>}
              </div>
            ) : (
              <div className="grid gap-3">
                <p className="text-sm text-muted-foreground">A fresh EIP-7702 account, created here. It never needs PHRS for the swap itself.</p>
                <Button className="w-fit" onClick={createAccount}>
                  Create account
                </Button>
              </div>
            )}
          </Step>

          <Step
            n={2}
            title="Activate it with EIP-7702"
            done={!!st?.delegated}
            aside={st && <Pill tone={st.delegated ? "ok" : "pending"}>{st.delegated ? "Delegated to TwoferExecutor" : "Plain account"}</Pill>}
          >
            {!account ? (
              <p className="text-sm text-muted-foreground">Create the account first.</p>
            ) : st?.delegated ? (
              <p className="text-sm text-muted-foreground">
                Its code is <Mono>0xef0100</Mono> followed by the TwoferExecutor address, so it can run a batch of calls in one transaction.
              </p>
            ) : (
              <div className="grid gap-3 text-sm">
                <p className="text-muted-foreground">
                  Your wallet sends the account {formatPhrs(fundAmount, 5)} for gas, then the account signs a delegation to TwoferExecutor and sends it. This is the only transaction it pays for.
                </p>
                <div className="flex flex-wrap gap-2">
                  {(st?.phrs ?? 0n) < fundAmount && (
                    <Button disabled={!walletOk || !!busy} onClick={() => void run("Fund activation gas", () => walletSend({ to: account.address, value: fundAmount }))}>
                      {busy === "Fund activation gas" && <Loader2 className="motion-safe:animate-spin" />}
                      {walletOk ? "Fund activation gas" : "Connect a wallet to fund"}
                    </Button>
                  )}
                  <Button
                    disabled={(st?.phrs ?? 0n) < fundAmount / 2n || !!busy}
                    variant={(st?.phrs ?? 0n) < fundAmount ? "outline" : "default"}
                    onClick={() => void run("Activate (type 0x04)", () => activate(account))}
                  >
                    {busy === "Activate (type 0x04)" && <Loader2 className="motion-safe:animate-spin" />}
                    Activate
                  </Button>
                </div>
              </div>
            )}
          </Step>

          <Step n={3} title="Get 100 test tokens" done={(st?.tin ?? 0n) > 0n} aside={st && <span className="num text-sm text-muted-foreground">{tok(st.tin)} TWIN</span>}>
            {!account ? (
              <p className="text-sm text-muted-foreground">Create the account first.</p>
            ) : (
              <div className="grid gap-3 text-sm">
                <p className="text-muted-foreground">Your wallet calls the Twofer token faucet for your account. One drip an hour.</p>
                <Button
                  className="w-fit"
                  disabled={!walletOk || !!busy || !canDrip}
                  onClick={() => void run("Faucet drip", () => walletSend({ to: DEPLOYMENT.faucet, data: encodeFunctionData({ abi: FAUCET_ABI, functionName: "drip", args: [account.address] }) }))}
                >
                  {busy === "Faucet drip" && <Loader2 className="motion-safe:animate-spin" />}
                  {!walletOk ? "Connect a wallet" : canDrip ? "Drip 100 TWIN" : `Next drip at ${new Date((st?.nextDripAt ?? 0) * 1000).toLocaleTimeString("en-US")}`}
                </Button>
              </div>
            )}
          </Step>

          <Step n={4} title="Approve and act, in one gasless transaction" done={log.some((l) => l.label.startsWith("One 0x53") && l.status === "success")}>
            {!st?.delegated ? (
              <p className="text-sm text-muted-foreground">Activate the account first.</p>
            ) : (
              <div className="grid gap-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="grid gap-1.5">
                    <Label className="text-[13px] font-normal text-muted-foreground">Recipe</Label>
                    <div className="flex gap-2" role="radiogroup">
                      {(["approve-swap-v1", "approve-deposit-v1"] as const).map((r) => (
                        <button
                          key={r}
                          type="button"
                          role="radio"
                          aria-checked={recipe === r}
                          onClick={() => setRecipe(r)}
                          className={cn(
                            "rounded-md border px-3 py-1.5 text-[13px] transition-colors duration-(--dur-micro) ease-(--ease-out)",
                            recipe === r ? "border-primary bg-accent text-accent-foreground" : "bg-card text-muted-foreground hover:bg-muted",
                          )}
                        >
                          {r === "approve-swap-v1" ? "Approve + swap" : "Approve + deposit"}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="amt" className="text-[13px] font-normal text-muted-foreground">
                      Amount of TWIN
                    </Label>
                    <Input id="amt" value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" className="num h-9 bg-card" />
                  </div>
                </div>
                <div className="grid gap-1.5">
                  <Label className="text-[13px] font-normal text-muted-foreground">Try to cheat the sponsor</Label>
                  <div className="flex flex-wrap gap-2">
                    {(
                      [
                        ["none", "Honest batch"],
                        ["overApprove", "Approve 10× the amount"],
                        ["redirect", "Send the output elsewhere"],
                        ["extraCall", "Add an unlimited approve"],
                      ] as const
                    ).map(([k, label]) => (
                      <button
                        key={k}
                        type="button"
                        aria-pressed={attack === k}
                        onClick={() => setAttack(k)}
                        className={cn(
                          "rounded-md border px-3 py-1.5 text-[13px] transition-colors duration-(--dur-micro) ease-(--ease-out)",
                          attack === k ? "border-primary bg-accent text-accent-foreground" : "bg-card text-muted-foreground hover:bg-muted",
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div
                  className={cn(
                    "rounded-xl px-4 py-3 text-sm",
                    verdict === null ? "bg-muted text-muted-foreground" : verdict.code === 0 ? "bg-success-soft text-success" : "bg-coral-soft text-coral-ink",
                  )}
                  aria-live="polite"
                >
                  {verdict === null ? (
                    "Asking TwoferSponsor"
                  ) : verdict.code === 0 ? (
                    <>TwoferSponsor would pay for this batch.</>
                  ) : (
                    <>
                      TwoferSponsor refuses: <Mono className="text-[13px]">{verdict.code} {verdictName}</Mono>
                      {verdict.step !== null && <> at inner call {verdict.step}</>}
                      {verdict.arg !== null && <>, argument {verdict.arg}</>}. Twofer will not sign it.
                    </>
                  )}
                </div>

                <div className="flex flex-wrap gap-2">
                  <Button disabled={!!busy || verdict?.code !== 0 || st.tin < amt} onClick={() => void send(DEPLOYMENT.sponsor)}>
                    {busy?.includes("TwoferSponsor") && <Loader2 className="motion-safe:animate-spin" />}
                    Send, TwoferSponsor pays
                  </Button>
                  <Button variant="outline" disabled={!!busy || verdict?.code !== 0 || st.tin < amt} onClick={() => void send(PUBLIC_FAUCET_SPONSOR)}>
                    {busy?.includes("public") && <Loader2 className="motion-safe:animate-spin" />}
                    Send, public faucet sponsor pays
                  </Button>
                </div>
                {st.tin < amt && <p className="text-sm text-muted-foreground">You have {tok(st.tin)} TWIN; drip some first.</p>}
                {nodeRefusal && (
                  <p className="text-sm text-coral-ink">
                    {nodeRefusal} <a className="text-primary underline-offset-4 hover:underline" href={href("sponsor")}>Fund it on the Sponsor page</a>, or send with the public faucet sponsor.
                  </p>
                )}
              </div>
            )}
          </Step>
        </div>

        <div className="flex flex-col gap-4 xl:sticky xl:top-4">
          <Panel>
            <div className="flex items-center justify-between px-5 pt-4">
              <h3 className="text-[15px] font-medium">Your Twofer account</h3>
              <Button variant="ghost" size="sm" onClick={() => void refresh()} aria-label="Read again">
                <RotateCw />
              </Button>
            </div>
            {st ? (
              <div className="grid grid-cols-2 gap-x-4 gap-y-3 px-5 pt-3 pb-5">
                <Bal label="PHRS" value={formatPhrs(st.phrs, 6)} />
                <Bal label="Quota left" value={formatPhrs(st.quota, 4)} />
                <Bal label="TWIN" value={tok(st.tin)} />
                <Bal label="TWOUT" value={tok(st.tout)} />
                <Bal label="Vault shares" value={tok(st.vaultShares)} />
                <Bal label="Open allowances" value={tok(st.allowanceToRouter + st.allowanceToVault)} />
                <p className="col-span-2 text-[13px] text-muted-foreground">
                  <ExtLink href={`${EXPLORER}/address/${st.address}`}>
                    {short(st.address)} on Pharosscan <ExternalLink className="inline size-3" />
                  </ExtLink>
                </p>
              </div>
            ) : (
              <p className="px-5 pt-2 pb-5 text-sm text-muted-foreground">{account ? "Reading" : "No account yet"}</p>
            )}
          </Panel>

          <Panel>
            <div className="px-5 pt-4">
              <h3 className="text-[15px] font-medium">Transactions</h3>
            </div>
            {log.length === 0 ? (
              <p className="px-5 pt-2 pb-5 text-sm text-muted-foreground">Nothing sent yet in this session.</p>
            ) : (
              <ol className="mt-3 border-t">
                {log.map((t) => (
                  <li key={t.hash} className="grid gap-0.5 border-b px-5 py-2.5 text-sm last:border-b-0 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-(--dur-short)">
                    <span className="flex items-center justify-between gap-2">
                      {t.label}
                      <Pill tone={t.status === "success" ? "ok" : "refused"}>{t.status === "success" ? "Confirmed" : "Reverted"}</Pill>
                    </span>
                    <span className="flex flex-wrap items-center gap-x-3 text-[13px] text-muted-foreground">
                      <ExtLink href={`${EXPLORER}/tx/${t.hash}`}>
                        <Mono>{short(t.hash, 10, 6)}</Mono>
                      </ExtLink>
                      <a href={href("inspect", { tx: t.hash })} className="underline-offset-4 hover:underline">
                        Inspect
                      </a>
                      {t.note && <span>{t.note}</span>}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </Panel>
        </div>
      </div>
    </div>
  )
}

const APPROVE_ABI = [
  { type: "function", name: "approve", stateMutability: "nonpayable", inputs: [{ type: "address" }, { type: "uint256" }], outputs: [{ type: "bool" }] },
] as const


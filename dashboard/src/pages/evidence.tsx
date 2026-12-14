import { useEffect } from "react"
import { Check, RotateCw, X } from "lucide-react"

import { ExtLink, Mono, PageHeader, Panel, PanelHead, Pill } from "@/components/page"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { ACTIVATION } from "@/lib/chain"
import { useEvidence, type Claim } from "@/lib/evidence"
import { EXPLORER } from "@/lib/rpc"
import receipts from "../../../docs/receipts/atlantic.json"

const GROUPS: Claim["group"][] = ["Twofer on Atlantic", "Activation", "Standard contracts", "Selectors"]

export function EvidencePage() {
  const { claims, error, checkedAt, running, run } = useEvidence()
  useEffect(() => {
    if (!claims) void run()
  }, [claims, run])

  const passed = claims?.filter((c) => c.ok).length ?? 0
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Evidence"
        sentence="Twofer’s own deployment and transactions, and every fact the design rests on, read again from Pharos Atlantic and compared with the record."
        actions={
          <Button variant="outline" onClick={() => void run()} disabled={running}>
            <RotateCw className={running ? "motion-safe:animate-spin" : undefined} />
            {running ? "Reading" : "Read again"}
          </Button>
        }
      />

      {error && (
        <Panel className="px-5 py-4 text-sm">
          <span className="font-medium text-coral-ink">The chain could not be read.</span> <span className="text-muted-foreground">{error}</span>
        </Panel>
      )}

      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <p className="num text-[32px] leading-none font-medium">
          {claims ? `${passed} of ${claims.length}` : "–"}
        </p>
        <p className="text-[15px] text-muted-foreground">
          {claims
            ? passed === claims.length
              ? `claims match the chain, read at ${checkedAt?.toLocaleTimeString("en-US")}`
              : `claims match; ${claims.length - passed} differ from the record`
            : "Reading the chain"}
        </p>
      </div>

      {GROUPS.map((g) => (
        <Panel key={g}>
          <PanelHead
            title={g}
            aside={
              g === "Twofer on Atlantic" ? (
                <ExtLink href={`${EXPLORER}/tx/${receipts.publicPayerBatch.tx}`}>Open the 0x53</ExtLink>
              ) : g === "Activation" ? (
                <ExtLink href={`${EXPLORER}/tx/${ACTIVATION.tx}`}>Open the transaction</ExtLink>
              ) : g === "Selectors" ? (
                "Computed with keccak256 here"
              ) : (
                "eth_getCode at latest"
              )
            }
          />
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-sm md:min-w-[640px]">
              <thead className="text-[13px] text-muted-foreground">
                <tr className="border-y">
                  <th className="px-5 py-2 font-normal">Claim</th>
                  <th className="hidden px-3 py-2 font-normal md:table-cell">Recorded</th>
                  <th className="px-3 py-2 font-normal">Read now</th>
                  <th className="px-5 py-2 text-right font-normal">Result</th>
                </tr>
              </thead>
              <tbody>
                {claims
                  ? claims
                      .filter((c) => c.group === g)
                      .map((c) => (
                        <tr key={c.id} className="border-b last:border-b-0">
                          <td className="px-5 py-3 align-top">
                            {c.claim}
                            <p className="mt-1 text-[13px] text-muted-foreground md:hidden">
                              Recorded <Mono>{c.recorded}</Mono>
                            </p>
                          </td>
                          <td className="hidden px-3 py-3 align-top md:table-cell">
                            <Mono className="text-muted-foreground">{c.recorded}</Mono>
                          </td>
                          <td className="px-3 py-3 align-top">
                            <Mono>{c.live ?? "–"}</Mono>
                          </td>
                          <td className="px-5 py-3 text-right align-top">
                            {c.ok ? (
                              <Pill tone="ok">
                                <Check className="mr-1 size-3.5" />
                                Matches
                              </Pill>
                            ) : (
                              <Pill tone="refused">
                                <X className="mr-1 size-3.5" />
                                Differs
                              </Pill>
                            )}
                          </td>
                        </tr>
                      ))
                  : Array.from({ length: 3 }, (_, i) => (
                      <tr key={i} className="border-b last:border-b-0">
                        <td className="px-5 py-3" colSpan={4}>
                          <Skeleton className="h-4 w-full" />
                        </td>
                      </tr>
                    ))}
              </tbody>
            </table>
          </div>
        </Panel>
      ))}
    </div>
  )
}

import { Mono, PageHeader, Panel, PanelHead, Pill } from "@/components/page"
import { href } from "@/lib/router"
import { describeCondition, RECIPES, REASONS, selectorOf, type Recipe } from "@/lib/spec"

function RecipeCard({ r }: { r: Recipe }) {
  return (
    <Panel>
      <PanelHead title={r.title} aside={<Pill tone="plan">{r.path === "batch" ? "Delegated accounts" : "Plain accounts"}</Pill>} />
      <p className="px-5 pt-1">
        <Mono className="text-muted-foreground">{r.id}</Mono>
      </p>
      <ol className="mt-4 border-t">
        {r.steps.map((s, i) => (
          <li key={i} className="grid grid-cols-[28px_minmax(0,1fr)] gap-3 border-b px-5 py-4 last:border-b-0">
            <span className="num pt-0.5 text-[13px] text-muted-foreground">{i}</span>
            <div className="min-w-0">
              <p className="text-[15px]">
                <span className="text-muted-foreground">{s.target.replace("$", "")}.</span>
                {s.signature.split("(")[0]}
              </p>
              <p className="mt-0.5">
                <Mono className="text-muted-foreground">
                  {selectorOf(s.signature)} {s.signature}
                </Mono>
              </p>
              <ul className="mt-2 space-y-1 text-sm">
                {s.args.map((c) => (
                  <li key={c.index}>
                    <span className="num text-[13px] text-muted-foreground">arg {c.index}</span> {describeCondition(c, r)}
                  </li>
                ))}
              </ul>
            </div>
          </li>
        ))}
      </ol>
      <p className="border-t px-5 py-4 text-sm text-muted-foreground">Rules out: {r.rulesOut.toLowerCase()}</p>
    </Panel>
  )
}

export function RecipesPage() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Recipes"
        sentence="The exact batches the sponsor agrees to pay for. Anything not described here is refused."
        actions={
          <a href={href("check")} className="text-sm text-primary underline-offset-4 hover:underline">
            Try one on Check a batch
          </a>
        }
      />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        {RECIPES.map((r) => (
          <RecipeCard key={r.id} r={r} />
        ))}
      </div>

      <Panel>
        <PanelHead title="Reason codes" aside="Returned by check() and the preflight" />
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[560px] text-left text-sm">
            <thead className="text-[13px] text-muted-foreground">
              <tr className="border-y">
                <th className="w-16 px-5 py-2 font-normal">Code</th>
                <th className="px-3 py-2 font-normal">Name</th>
                <th className="px-5 py-2 font-normal">Meaning</th>
              </tr>
            </thead>
            <tbody>
              {REASONS.map((r) => (
                <tr key={r.code} className="border-b last:border-b-0">
                  <td className="num px-5 py-2.5 text-muted-foreground">{r.code}</td>
                  <td className="num px-3 py-2.5">{r.name}</td>
                  <td className="px-5 py-2.5 text-muted-foreground">{r.meaning}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  )
}

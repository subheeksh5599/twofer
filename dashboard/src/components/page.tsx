import { cn } from "@/lib/utils"

/** One title and at most one plain sentence per page; the page leads with something to operate. */
export function PageHeader({ title, sentence, actions }: { title: string; sentence?: string; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="font-heading text-[28px] leading-tight font-medium tracking-[-0.01em]">{title}</h1>
        {sentence && <p className="mt-1 max-w-[64ch] text-[15px] text-muted-foreground">{sentence}</p>}
      </div>
      {actions}
    </div>
  )
}

/** A card that is a surface, not decoration: hairline, white, 16px radius. */
export function Panel({ className, children, ...rest }: React.ComponentProps<"section">) {
  return (
    <section className={cn("rounded-2xl border bg-card", className)} {...rest}>
      {children}
    </section>
  )
}

export function PanelHead({ title, aside, className }: { title: string; aside?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex items-center justify-between gap-3 px-5 pt-4", className)}>
      <h3 className="text-[15px] font-medium">{title}</h3>
      {aside && <div className="text-sm text-muted-foreground">{aside}</div>}
    </div>
  )
}

/** Label, figure, and what the figure is compared against. */
export function Stat({ label, value, note, text = false, className }: { label: string; value: React.ReactNode; note?: React.ReactNode; text?: boolean; className?: string }) {
  return (
    <div className={cn("min-w-0 rounded-2xl border bg-card px-5 py-4", className)}>
      <p className="text-[13px] text-muted-foreground">{label}</p>
      <p className={cn("mt-1.5 truncate text-2xl leading-tight font-medium", text ? "font-heading" : "num")}>{value}</p>
      {note && <p className="mt-1 text-[13px] text-muted-foreground">{note}</p>}
    </div>
  )
}

export function Mono({ children, className }: { children: React.ReactNode; className?: string }) {
  return <span className={cn("num break-all text-[13px]", className)}>{children}</span>
}

export function ExtLink({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className={cn("text-primary underline-offset-4 transition-colors duration-(--dur-micro) ease-(--ease-out) hover:underline", className)}
    >
      {children}
    </a>
  )
}

export type Tone = "ok" | "refused" | "pending" | "plan"

const TONES: Record<Tone, string> = {
  ok: "bg-success-soft text-success",
  refused: "bg-coral-soft text-coral-ink",
  pending: "bg-muted text-muted-foreground",
  plan: "bg-warning-soft text-warning",
}

export function Pill({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  return <span className={cn("inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium whitespace-nowrap", TONES[tone])}>{children}</span>
}

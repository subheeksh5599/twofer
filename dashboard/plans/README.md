# Dashboard motion plans

Audit of `dashboard/src` at commit `87cd8f3`, depth: standard (all interactive UI). Motion stack: Tailwind v4 utilities, `tw-animate-css` enter/exit classes, base-ui `data-starting-style` / `data-ending-style`, one global `prefers-reduced-motion` clamp in `src/index.css`. No motion library.

| # | Severity | Category | Location | Finding | Fix summary |
|---|---|---|---|---|---|
| 001 | HIGH | Purpose & frequency | `components/site-header.tsx:32` | The block height remounts (`key={head.number}`) and slides up 4px every 2 s poll, so the header moves in peripheral vision about 30 times a minute on every page | Opacity-only 150 ms crossfade, no translate |
| 002 | MEDIUM | Easing & duration | `components/ui/sheet.tsx:55` | The phone sidebar drawer enters with `ease-in-out` at 200 ms: it starts slow, so the tap feels late | Drawer curve `cubic-bezier(0.32,0.72,0,1)`, 280 ms in, 200 ms out, transform and opacity only |
| 003 | MEDIUM | Performance | `components/ui/toast.tsx:39` | Unused component that transitions `height` (a Floor breach in shipped source) | Delete the file |
| 004 | LOW | Cohesion & tokens | `index.css`, every `duration-150 ease-(--ease-out)` | Durations are hand-typed per class; one curve already exists as `--ease-out` | Add `--dur-micro: 150ms` and `--dur-short: 200ms`, use them on every hover and enter |
| 005 | LOW | Missed opportunity | `pages/overview.tsx:117` | The type-share bar fades in; the point of the bar is proportion | Grow each segment from the left with `scaleX`, 400 ms, ease-out |
| 006 | LOW | Missed opportunity | `pages/check.tsx` step list | When a preset changes the verdict, nothing tells the eye which step changed | The failing step's row fades a coral wash in over 200 ms when it becomes the failing step |

Not findings: the verdict card's 200 ms fade and rise keyed on the reason (it explains a state change and only fires when the reason changes); `animate-spin` on the read buttons (it means work is in flight); skeleton `animate-pulse` (a loading state, clamped by reduced motion); Tailwind v4 `hover:` is already gated behind `@media (hover: hover)`.

## Execution order

| Plan | Depends on | Status |
|---|---|---|
| [001-block-height-crossfade](001-block-height-crossfade.md) | 004 | planned |
| [002-drawer-curve](002-drawer-curve.md) | 004 | planned |
| [003-remove-toast](003-remove-toast.md) | none | planned |
| [004-duration-tokens](004-duration-tokens.md) | none | planned |
| [005-share-bar-grow](005-share-bar-grow.md) | 004 | planned |
| [006-failing-step-wash](006-failing-step-wash.md) | 004 | planned |

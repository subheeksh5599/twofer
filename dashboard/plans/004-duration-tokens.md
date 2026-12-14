# 004 Duration tokens

Commit: 87cd8f3

## Problem
Every hover and enter types its own duration (`duration-150`, `duration-200`, `duration-300`) next to `ease-(--ease-out)`. `src/index.css` defines the curve but no durations.

## Target
In `@theme inline` of `src/index.css`, after `--ease-in-out`:

```css
--ease-drawer: cubic-bezier(0.32, 0.72, 0, 1);
```

In `:root`:

```css
--dur-micro: 150ms;  /* hover, press, colour */
--dur-short: 200ms;  /* enter of a card or value */
--dur-drawer: 280ms; /* the phone sidebar */
```

Replace `duration-150` with `duration-(--dur-micro)` and `duration-200` with `duration-(--dur-short)` in `src/pages/*.tsx`, `src/components/page.tsx`, `src/components/site-header.tsx` and `src/App.tsx`. Leave vendored `components/ui/*` except where another plan says.

## Boundaries
Do not change any curve or any `components/ui` file here.

## Verification
`grep -rn "duration-1[0-9]0\|duration-200" src/pages src/components/page.tsx src/components/site-header.tsx src/App.tsx` returns nothing. `npm run build` passes.

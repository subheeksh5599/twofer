# 002 Drawer curve

Commit: 87cd8f3

## Problem
`src/components/ui/sheet.tsx:55` popup: `transition duration-200 ease-in-out`. `transition` covers colour, shadow and more besides transform/opacity, and `ease-in-out` starts slowly, so the drawer lags the tap.

## Target
Replace `transition duration-200 ease-in-out` with:

```
transition-[transform,opacity] duration-(--dur-drawer) ease-(--ease-drawer) data-ending-style:duration-(--dur-short)
```

The overlay (line 30) gets `duration-(--dur-short) ease-(--ease-out)` in place of `duration-150`.

## Boundaries
Keep the existing `data-starting-style` / `data-ending-style` translate values.

## Verification
At 390px, open the sidebar from the header trigger: it moves at once and settles softly; closing is quicker than opening. Interrupt an open by tapping the overlay mid-animation: it reverses from where it is.

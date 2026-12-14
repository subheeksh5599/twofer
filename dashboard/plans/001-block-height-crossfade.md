# 001 Block height crossfade

Commit: 87cd8f3

## Problem
`src/components/site-header.tsx:32`:

```tsx
<span key={head.number} className="num font-medium text-foreground motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-1 motion-safe:duration-200">
```

The head poller runs every 2 s and Atlantic makes a block about every 0.75 s, so the span remounts and moves 4px on nearly every poll, on every page.

## Target
Opacity only, from 0.4 (not 0, so the figure never blinks out), over `--dur-micro`:

```tsx
<span key={head.number} className="num font-medium text-foreground motion-safe:animate-in motion-safe:fade-in-40 motion-safe:duration-(--dur-micro)">
```

## Boundaries
Keep the `key` (it is what restarts the fade). Do not add a counter tween: the digits are read, not watched.

## Verification
Record the header for 10 s at 0.25x: the number changes in place with no vertical movement. With reduced motion on, the number swaps instantly.

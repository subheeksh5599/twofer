# 005 Share bar grows from the left

Commit: 87cd8f3

## Problem
`src/pages/overview.tsx:117` segments fade in. The bar exists to show proportion, and a fade does not show it.

## Target
Add to `src/index.css` (outside layers):

```css
@keyframes grow-x { from { transform: scaleX(0); } }
```

Segment class: `h-full origin-left motion-safe:animate-[grow-x_400ms_var(--ease-out)_both]`, with `style={{ width: …, animationDelay: `${i * 40}ms` }}` where `i` is the segment index (largest first).

## Boundaries
Transform only. Do not animate `width`.

## Verification
Press Scan again: segments grow left to right in order, finishing within 0.6 s. Reduced motion: the bar is drawn at once.

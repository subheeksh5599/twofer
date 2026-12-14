# 003 Remove the unused toast

Commit: 87cd8f3

## Problem
`src/components/ui/toast.tsx` is imported nowhere and its stack transitions `height_150ms` (line 39), which the Floor forbids.

## Target
Delete `src/components/ui/toast.tsx`.

## Verification
`grep -rn "ui/toast" src` returns nothing; `npx tsc -p tsconfig.json` and `npm run build` pass.

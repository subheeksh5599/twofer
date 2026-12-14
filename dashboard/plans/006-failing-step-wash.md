# 006 The failing step gets a wash

Commit: 87cd8f3

## Problem
On Check a batch, choosing a preset changes the verdict card, but the step that refused it looks like every other row until the user reads the icons.

## Target
In `src/pages/check.tsx`, each step `<li>` gets
`className={cn("… transition-colors duration-(--dur-short) ease-(--ease-out)", s.status === "fail" && "bg-coral-soft")}`.
`key` stays `s.step`, so the same row changes colour in place instead of remounting.

## Boundaries
Colour only; no movement in the list.

## Verification
Click "Approve 150, swap 100" then "Approve 100, swap 100": step 8's row fades to the coral wash and back.

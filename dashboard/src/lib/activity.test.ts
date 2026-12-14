import { describe, expect, it } from "vitest"

import { toCsv, totals, vaultHealth, type SponsoredRow } from "./activity"

const row = (over: Partial<SponsoredRow>): SponsoredRow => ({
  block: 1,
  tx: "0x01",
  sender: "0x4DA42f127200393d77a2BEa00818bb3d21D0517B",
  recipe: "approve-swap-v1",
  reservedWei: 300n,
  chargedWei: 100n,
  succeeded: true,
  ...over,
})

describe("vault health", () => {
  const base = { paused: false, locked: 30n * 10n ** 18n, cap: 10n ** 9n, exit: { amount: 0n } }
  it("is ok above the estimated floor", () => expect(vaultHealth(base).level).toBe("ok"))
  it("estimates the floor at 20 PHRS per gwei of cap", () => expect(vaultHealth(base).floorWei).toBe(20n * 10n ** 18n))
  it("warns within 10% of the floor", () => expect(vaultHealth({ ...base, locked: 21n * 10n ** 18n }).level).toBe("warn"))
  it("is blocked below the floor, as the node answered at 1.9 PHRS", () =>
    expect(vaultHealth({ ...base, locked: 19n * 10n ** 17n }).title).toBe("Below the water level"))
  it("is blocked with no cap, when paused, and during an exit", () => {
    expect(vaultHealth({ ...base, cap: 0n }).title).toBe("No gas-price cap")
    expect(vaultHealth({ ...base, paused: true }).title).toBe("Paused")
    expect(vaultHealth({ ...base, exit: { amount: 1n } }).title).toBe("Exit pending")
  })
})

describe("totals", () => {
  it("sums reserved and charged, counts reverts, groups by recipe and sender", () => {
    const t = totals([
      row({}),
      row({ tx: "0x02", chargedWei: 50n, succeeded: false }),
      row({ tx: "0x03", recipe: "approve-deposit-v1", sender: "0x2236ebDc9f7c3FD4B2ee505A88CC8E84Eb3A361B", chargedWei: 400n }),
    ])
    expect([t.count, t.reservedWei, t.chargedWei, t.reverted]).toEqual([3, 900n, 550n, 1])
    expect(t.byRecipe[0]).toEqual({ recipe: "approve-deposit-v1", count: 1, chargedWei: 400n })
    expect(t.bySender.find((s) => s.sender.startsWith("0x4DA4"))?.count).toBe(2)
  })
})

describe("csv", () => {
  it("quotes cells with commas and writes bigints in full", () => {
    expect(toCsv([{ a: "x,y", b: 10n ** 20n }])).toBe('a,b\n"x,y",100000000000000000000\n')
  })
})

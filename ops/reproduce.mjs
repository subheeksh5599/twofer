// Keyless reproduction: re-reads every transaction hash this repo publishes and confirms it on
// Atlantic. Needs no keys and sends nothing.
// Run: npm run reproduce
import { readFileSync, existsSync } from "node:fs"
import { join } from "node:path"
import { pub, ROOT, DEPLOYMENT, EXPLORER } from "./lib.mjs"

const sources = [
  ["deployment", DEPLOYMENT],
  ["receipts", join(ROOT, "docs/receipts/atlantic.json")],
  ["verify", join(ROOT, "docs/receipts/verify.json")],
  ["challenge-01", join(ROOT, "evidence/challenge-sponsor/challenge-01-isolation.json")],
  ["challenge-02", join(ROOT, "evidence/challenge-sponsor/challenge-02-ledger-forensics.json")],
]

// Collect every {hash, expected status} pair from the JSON files, wherever it sits.
function collect(node, path, acc) {
  if (Array.isArray(node)) node.forEach((v, i) => collect(v, `${path}[${i}]`, acc))
  else if (node && typeof node === "object") {
    const hash = node.tx ?? node.txHash ?? node.hash
    if (typeof hash === "string" && /^0x[0-9a-fA-F]{64}$/.test(hash)) {
      const raw = node.statusRaw ?? node.status ?? node.receipt?.status
      // Our files say "success"/"reverted"; the organisers' kit says "REVERTED (0x0)" with statusRaw 0/1.
      const status = raw === 1 || raw === "0x1" || /^success/i.test(String(raw)) ? "success" : raw === 0 || raw === "0x0" || /^revert/i.test(String(raw)) ? "reverted" : null
      acc.push({ path, hash, expect: status, label: node.label ?? node.id ?? path })
    }
    for (const [k, v] of Object.entries(node)) collect(v, `${path}.${k}`, acc)
  }
  return acc
}

let checked = 0
let failed = 0
const seen = new Set()
for (const [name, file] of sources) {
  if (!existsSync(file)) {
    console.log(`${name}: ${file.replace(ROOT + "/", "")} not present, skipped`)
    continue
  }
  const items = collect(JSON.parse(readFileSync(file, "utf8")), name, []).filter((i) => !seen.has(i.hash) && seen.add(i.hash))
  console.log(`\n${name}: ${items.length} transactions`)
  for (const it of items) {
    const rc = await pub.getTransactionReceipt({ hash: it.hash }).catch(() => null)
    checked++
    const got = rc ? rc.status : "not found"
    const ok = rc && (it.expect === null || it.expect === got)
    if (!ok) failed++
    console.log(`${ok ? "ok  " : "FAIL"} ${String(it.label).slice(0, 44).padEnd(44)} ${got.padEnd(8)} block ${rc ? rc.blockNumber : "-"}  ${EXPLORER}/tx/${it.hash}`)
  }
}
console.log(`\n${checked - failed}/${checked} transactions confirmed on Atlantic`)
if (failed) process.exitCode = 1

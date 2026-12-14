/**
 * Minimal JSON-RPC client for Pharos Atlantic. The node answers CORS for any
 * origin, so the browser reads the chain directly; there is no backend.
 */
export const RPC_URL = "https://atlantic.dplabs-internal.com"
export const CHAIN_ID = 688689
export const EXPLORER = "https://atlantic.pharosscan.xyz"

type Req = { method: string; params: unknown[] }

export class RpcError extends Error {
  constructor(message: string, readonly code?: number) {
    super(message)
  }
}

let nextId = 1

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** The public node rate-limits bursts with HTTP 429; back off and retry before giving up. */
async function post(body: unknown, timeoutMs: number): Promise<unknown> {
  const waits = [600, 1500, 3500]
  for (let attempt = 0; ; attempt++) {
    try {
      return await postOnce(body, timeoutMs)
    } catch (e) {
      const limited = e instanceof RpcError && e.code === 429
      if (!limited || attempt >= waits.length) throw e
      await sleep(waits[attempt])
    }
  }
}

async function postOnce(body: unknown, timeoutMs: number): Promise<unknown> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(RPC_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    })
    if (res.status === 429) throw new RpcError("The Atlantic node is limiting how fast it answers; try again in a few seconds", 429)
    if (!res.ok) throw new RpcError(`The Atlantic node answered HTTP ${res.status}`)
    return await res.json()
  } catch (e) {
    if (e instanceof RpcError) throw e
    if ((e as Error).name === "AbortError") throw new RpcError(`The Atlantic node did not answer within ${timeoutMs / 1000} s`)
    throw new RpcError("Could not reach the Atlantic node")
  } finally {
    clearTimeout(timer)
  }
}

export async function rpc<T>(method: string, params: unknown[] = [], timeoutMs = 10_000): Promise<T> {
  const out = (await post({ jsonrpc: "2.0", id: nextId++, method, params }, timeoutMs)) as {
    result?: T
    error?: { message: string; code: number }
  }
  if (out.error) throw new RpcError(out.error.message, out.error.code)
  return out.result as T
}

/** One HTTP request for many reads; answers come back in request order. */
export async function rpcBatch<T extends unknown[]>(reqs: Req[], timeoutMs = 15_000): Promise<T> {
  const base = nextId
  nextId += reqs.length
  const out = (await post(
    reqs.map((r, i) => ({ jsonrpc: "2.0", id: base + i, method: r.method, params: r.params })),
    timeoutMs,
  )) as { id: number; result?: unknown; error?: { message: string; code: number } }[]
  const byId = new Map(out.map((o) => [o.id, o]))
  return reqs.map((r, i) => {
    const o = byId.get(base + i)
    if (!o) throw new RpcError(`No answer for ${r.method}`)
    if (o.error) throw new RpcError(o.error.message, o.error.code)
    return o.result
  }) as T
}

export const hexToBig = (h: string | null | undefined) => (h ? BigInt(h) : 0n)
export const hexToNum = (h: string | null | undefined) => (h ? Number(BigInt(h)) : 0)
export const toHex = (n: number | bigint) => "0x" + n.toString(16)

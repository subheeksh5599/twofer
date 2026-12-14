import { create } from "zustand"

import { readHead, type Head } from "./chain"

type HeadState = {
  head: Head | null
  error: string | null
  /** performance.now() of the last successful read, for the "read n s ago" line. */
  readAt: number | null
  refresh: () => Promise<void>
}

export const useHead = create<HeadState>((set) => ({
  head: null,
  error: null,
  readAt: null,
  refresh: async () => {
    try {
      const head = await readHead()
      set({ head, error: null, readAt: performance.now() })
    } catch (e) {
      set({ error: (e as Error).message })
    }
  },
}))

let timer: ReturnType<typeof setInterval> | null = null

/** One poller for the whole console. Atlantic makes a block about every 0.75 s; 2 s is enough to feel live. */
export function startHeadPolling() {
  if (timer) return
  void useHead.getState().refresh()
  timer = setInterval(() => {
    if (document.visibilityState === "visible") void useHead.getState().refresh()
  }, 2000)
}

import { useSyncExternalStore } from "react"

/** Hash routes (/dashboard/#/check) so any static host serves the console without rewrites. */
export const ROUTES = ["app", "overview", "check", "inspect", "sponsor", "manage", "account", "recipes", "evidence"] as const
export type Route = (typeof ROUTES)[number]

function read(): { route: Route; query: URLSearchParams } {
  const raw = window.location.hash.replace(/^#\/?/, "")
  const [path, qs = ""] = raw.split("?")
  const route = (ROUTES as readonly string[]).includes(path) ? (path as Route) : "app"
  return { route, query: new URLSearchParams(qs) }
}

let cache = read()
const listeners = new Set<() => void>()
window.addEventListener("hashchange", () => {
  cache = read()
  listeners.forEach((l) => l())
})

export function useRoute() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => cache,
  )
}

export const href = (route: Route, query?: Record<string, string>) =>
  `#/${route}${query ? "?" + new URLSearchParams(query).toString() : ""}`

export function go(route: Route, query?: Record<string, string>) {
  window.location.hash = href(route, query)
}

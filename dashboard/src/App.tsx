import { useEffect } from "react"

import { AppSidebar, NAV } from "@/components/app-sidebar"
import { SiteHeader } from "@/components/site-header"
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar"
import { TooltipProvider } from "@/components/ui/tooltip"
import { useRoute } from "@/lib/router"
import { startHeadPolling } from "@/lib/store"
import { AccountPage } from "@/pages/account"
import { CheckPage } from "@/pages/check"
import { EvidencePage } from "@/pages/evidence"
import { OverviewPage } from "@/pages/overview"
import { RecipesPage } from "@/pages/recipes"
import { SponsorPage } from "@/pages/sponsor"
import { AppPage } from "@/pages/app"
import { InspectPage } from "@/pages/inspect"
import { ManagePage } from "@/pages/manage"

const PAGES = { app: AppPage, inspect: InspectPage, manage: ManagePage, overview: OverviewPage, check: CheckPage, sponsor: SponsorPage, account: AccountPage, recipes: RecipesPage, evidence: EvidencePage }

export function App() {
  const { route } = useRoute()
  useEffect(() => startHeadPolling(), [])
  useEffect(() => {
    const title = NAV.find((n) => n.route === route)?.title
    document.title = `${title} - Twofer`
    window.scrollTo({ top: 0, behavior: "instant" })
  }, [route])
  const Page = PAGES[route]
  return (
    <TooltipProvider>
      <SidebarProvider>
        <AppSidebar />
        <SidebarInset>
          <SiteHeader title={NAV.find((n) => n.route === route)?.title ?? ""} />
          <div key={route} className="mx-auto w-full max-w-[1440px] px-4 py-6 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-(--dur-short) lg:px-6 lg:py-8">
            <Page />
          </div>
        </SidebarInset>
      </SidebarProvider>
    </TooltipProvider>
  )
}

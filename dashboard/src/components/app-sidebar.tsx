import { ArrowLeftRight, BookOpenCheck, FileSearch, FlaskConical, Landmark, LayoutGrid, ListChecks, ScanSearch, SlidersHorizontal, Undo2 } from "lucide-react"

import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar"
import { href, useRoute, type Route } from "@/lib/router"

export const NAV: { route: Route; title: string; icon: typeof LayoutGrid }[] = [
  { route: "app", title: "Try Twofer", icon: ArrowLeftRight },
  { route: "overview", title: "Overview", icon: LayoutGrid },
  { route: "check", title: "Check a batch", icon: FlaskConical },
  { route: "inspect", title: "Inspect a tx", icon: FileSearch },
  { route: "sponsor", title: "Sponsor", icon: Landmark },
  { route: "manage", title: "Manage", icon: SlidersHorizontal },
  { route: "account", title: "Accounts", icon: ScanSearch },
  { route: "recipes", title: "Recipes", icon: ListChecks },
  { route: "evidence", title: "Evidence", icon: BookOpenCheck },
]

export function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={className}>
      <path d="M12 16h8" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" />
      <circle cx="9" cy="16" r="6" fill="currentColor" />
      <circle cx="23" cy="16" r="6" fill="currentColor" />
    </svg>
  )
}

export function AppSidebar() {
  const { route } = useRoute()
  const { setOpenMobile } = useSidebar()
  return (
    <Sidebar variant="inset" collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" render={<a href="/" aria-label="Twofer home page" />}>
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                <Mark className="size-5" />
              </span>
              <span className="grid flex-1 text-left leading-tight group-data-[collapsible=icon]:hidden">
                <span className="font-heading text-[17px] font-medium tracking-[-0.02em]">twofer</span>
                <span className="text-xs text-muted-foreground">Pharos Atlantic</span>
              </span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <nav aria-label="Main" className="flex min-h-0 flex-1 flex-col">
          <SidebarGroup>
            <SidebarGroupContent>
              <SidebarMenu className="gap-1">
                {NAV.map((item) => (
                  <SidebarMenuItem key={item.route}>
                    <SidebarMenuButton
                      tooltip={item.title}
                      isActive={route === item.route}
                      render={<a href={href(item.route)} onClick={() => setOpenMobile(false)} />}
                    >
                      <item.icon />
                      <span>{item.title}</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </nav>
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="sm" tooltip="Back to site" render={<a href="/" />}>
              <Undo2 />
              <span>Back to site</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}

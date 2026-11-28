"use client";

import {useState} from "react";
import Link from "next/link";
import {usePathname} from "next/navigation";
import {Bell, ChevronLeft, ChevronRight, ChevronsUpDown, Folder, Inbox, KeyRound, LayoutGrid, Settings} from "lucide-react";
import {LogoutMenuItem} from "@/features/auth/components/logout-menu-item";
import {approvalsPathFor, moduleForPath, modulesNavItem, settingsSectionForPath} from "@/constants/nav";
import {SIDEBAR_ICON_ACCENTS} from "@/constants/icon-accents";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {AccountAvatar} from "@/components/layout/account-avatar";
import {Collapsible, CollapsibleContent, CollapsibleTrigger} from "@/components/ui/collapsible";
import {AppVersion} from "@/components/common/app-version";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  useSidebar,
} from "@/components/ui/sidebar";

// A module's landing page also highlights only on an exact match, so it isn't lit up on every
// sub-page; other items match their whole subtree (e.g. /users/new keeps "Users" active).
function isItemActive(pathname, url, landingUrl) {
  return url === landingUrl ? pathname === url : pathname === url || pathname.startsWith(`${url}/`);
}

function NavUser({user, canOpenSettings}) {
  const {isMobile} = useSidebar();

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton size="lg" className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground">
              <AccountAvatar user={user} className="size-8 rounded-full" />
              <span className="grid flex-1 text-left leading-tight group-data-[collapsible=icon]:hidden">
                <span className="truncate text-sm font-medium">{user.displayName}</span>
                {user.email && <span className="truncate text-xs text-sidebar-foreground/60">{user.email}</span>}
              </span>
              <ChevronsUpDown className="ml-auto size-4 group-data-[collapsible=icon]:hidden" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            className="w-60 min-w-56 rounded-xl p-0"
            side={isMobile ? "bottom" : "right"}
            align="end"
            sideOffset={8}
          >
            <div className="flex items-center gap-3 px-4 py-3">
              <AccountAvatar user={user} className="size-10 shrink-0" />
              <div className="flex min-w-0 flex-col">
                <span className="truncate text-sm font-semibold text-foreground">{user.displayName}</span>
                {user.email && <span className="truncate text-xs text-muted-foreground">{user.email}</span>}
              </div>
            </div>
            <DropdownMenuSeparator className="mx-0 my-0" />
            <div className="p-1.5">
              <DropdownMenuItem asChild className="gap-3 rounded-lg px-3 py-2">
                <Link href="/modules" className="flex w-full items-center gap-3 text-sm">
                  <LayoutGrid className="size-4 text-chart-1" />
                  All modules
                </Link>
              </DropdownMenuItem>
              {canOpenSettings && (
                <DropdownMenuItem asChild className="gap-3 rounded-lg px-3 py-2">
                  <Link href="/settings" className="flex w-full items-center gap-3 text-sm">
                    <Settings className="size-4 text-chart-2" />
                    Settings
                  </Link>
                </DropdownMenuItem>
              )}
              <DropdownMenuItem disabled className="gap-3 rounded-lg px-3 py-2">
                <Bell className="size-4 text-chart-5" />
                Notifications
              </DropdownMenuItem>
            </div>
            <DropdownMenuSeparator className="mx-0 my-0" />
            <div className="p-1.5">
              <DropdownMenuItem asChild className="gap-3 rounded-lg px-3 py-2">
                <Link href="/change-password" className="flex w-full items-center gap-3 text-sm">
                  <KeyRound className="size-4 text-chart-3" />
                  Change password
                </Link>
              </DropdownMenuItem>
              <LogoutMenuItem />
            </div>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

// One colour per row, cycling through the shared palette, so a module's nav reads as colour-coded
// categories — same palette as the /settings menu page.
function accentFor(index) {
  return SIDEBAR_ICON_ACCENTS[index % SIDEBAR_ICON_ACCENTS.length];
}

// Active row: tinted fill, a primary bar on the left edge and medium weight, so the current page reads at a
// glance without relying on colour alone. Works in light and dark through the sidebar tokens.
const ROW =
  "relative data-[active=true]:bg-sidebar-primary/10 data-[active=true]:font-medium data-[active=true]:text-sidebar-foreground " +
  "data-[active=true]:before:absolute data-[active=true]:before:inset-y-1.5 data-[active=true]:before:left-0 " +
  "data-[active=true]:before:w-0.5 data-[active=true]:before:rounded-full data-[active=true]:before:bg-sidebar-primary";

// Sub menu icons use the same palette. SidebarMenuSubButton forces its icons to one colour, so the accent is set on the
// button itself (`[&>svg]`), and hover goes through the sub item's own named group.
const SUB_ICON_ACCENTS = [
  "[&>svg]:text-chart-1/70 group-hover/menu-sub-item:[&>svg]:text-chart-1",
  "[&>svg]:text-chart-2/70 group-hover/menu-sub-item:[&>svg]:text-chart-2",
  "[&>svg]:text-chart-3/70 group-hover/menu-sub-item:[&>svg]:text-chart-3",
  "[&>svg]:text-chart-4/70 group-hover/menu-sub-item:[&>svg]:text-chart-4",
  "[&>svg]:text-chart-5/70 group-hover/menu-sub-item:[&>svg]:text-chart-5",
];

// A menu group is one main row (icon + label + chevron) that folds its pages away as an indented sub menu. It opens by itself
// while the current page is inside it. In the icon-only rail the sub menu cannot show, so a click widens the sidebar first.
function NavGroup({group, accent, pathname, landingUrl}) {
  const {state, setOpen} = useSidebar();
  const hasActive = group.items.some((item) => isItemActive(pathname, item.url, landingUrl));
  const [open, setOpenGroup] = useState(hasActive);
  const GroupIcon = group.icon ?? Folder;

  // Open when the user navigates into this group (adjusting state during render, not in an effect).
  const [wasActive, setWasActive] = useState(hasActive);
  if (hasActive !== wasActive) {
    setWasActive(hasActive);
    if (hasActive) setOpenGroup(true);
  }

  function handleOpenChange(next) {
    if (state === "collapsed") {
      setOpen(true);
      setOpenGroup(true);
      return;
    }
    setOpenGroup(next);
  }

  return (
    <Collapsible open={open} onOpenChange={handleOpenChange} className="group/collapsible" asChild>
      <SidebarMenuItem>
        <CollapsibleTrigger asChild>
          <SidebarMenuButton tooltip={group.label} isActive={hasActive && !open} className={ROW}>
            <GroupIcon className={`${accent.rest} ${accent.hover}`} />
            <span>{group.label}</span>
            <ChevronRight className="ml-auto transition-transform duration-200 group-data-[state=open]/collapsible:rotate-90" />
          </SidebarMenuButton>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <SidebarMenuSub>
            {group.items.map((item, index) => (
              <SidebarMenuSubItem key={item.url}>
                <SidebarMenuSubButton asChild isActive={isItemActive(pathname, item.url, landingUrl)} className={SUB_ICON_ACCENTS[index % SUB_ICON_ACCENTS.length]}>
                  <Link href={item.url}>
                    <item.icon />
                    <span>{item.title}</span>
                  </Link>
                </SidebarMenuSubButton>
              </SidebarMenuSubItem>
            ))}
          </SidebarMenuSub>
        </CollapsibleContent>
      </SidebarMenuItem>
    </Collapsible>
  );
}

// The module identity at the top: an icon tile plus title. In the icon-only rail the tile stays visible.
function ModuleHeader({current}) {
  const Icon = current?.icon ?? LayoutGrid;
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton size="lg" asChild tooltip={current?.heading ?? current?.title ?? "Ahanex"}>
          <Link href={current?.url ?? modulesNavItem.url}>
            <div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground">
              <Icon className={current?.headerIconClass ?? "size-4"} />
            </div>
            <div className="grid flex-1 text-left leading-tight">
              <span className="truncate font-semibold">{current?.heading ?? current?.title ?? "Ahanex"}</span>
            </div>
          </Link>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

// "Coming soon" screens, folded away by default so the live menu stays short.
function SoonGroup({items}) {
  return (
    <Collapsible className="group/soon">
      <SidebarGroup>
        <SidebarGroupLabel asChild className="group-data-[collapsible=icon]:hidden">
          <CollapsibleTrigger className="flex w-full items-center gap-1">
            <ChevronRight className="size-3.5 transition-transform group-data-[state=open]/soon:rotate-90" />
            Coming soon
            <span className="ml-auto text-[10px] tabular-nums opacity-70">{items.length}</span>
          </CollapsibleTrigger>
        </SidebarGroupLabel>
        <CollapsibleContent>
          <SidebarGroupContent>
            <SidebarMenu>
              {items.map((item) => (
                <SidebarMenuItem key={item.title}>
                  <SidebarMenuButton disabled tooltip={`${item.title} — coming soon`} className="cursor-not-allowed opacity-50">
                    <item.icon />
                    <span>{item.title}</span>
                  </SidebarMenuButton>
                  <SidebarMenuBadge className="text-[10px] font-medium opacity-70">Soon</SidebarMenuBadge>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </CollapsibleContent>
      </SidebarGroup>
    </Collapsible>
  );
}

// The sidebar belongs to the module the current URL is in (src/constants/nav.js `modules`); outside
// any module it only offers the way back to the picker. `modules` is the list this user may open.
export function AppSidebar({user, modules, menuUrls = []}) {
  const pathname = usePathname();
  const current = moduleForPath(pathname);
  // Menu items that have their own ACCESS right show only when the user holds it; a group left empty is dropped.
  const visibleGroups = (current?.groups ?? [])
    .map((group) => ({...group, items: group.items.filter((item) => !item.access || menuUrls.includes(item.url))}))
    .filter((group) => group.items.length > 0);
  // Settings shows only its sections (Common / HRM / BIS) as buttons; a section with no menu this user may open is dropped.
  const activeSection = current?.sections ? settingsSectionForPath(pathname) : null;
  const visibleSections = (current?.sections ?? []).filter(
    (section) => section.key === "common" || visibleGroups.some((group) => group.section === section.key),
  );
  const canOpenSettings = modules.some((m) => m.key === "settings");

  // Landing + each group's items numbered continuously so neighbouring groups don't restart the cycle.
  let n = 0;
  const landingAccent = accentFor(n++);
  const approvalsAccent = accentFor(n++);

  return (
    <Sidebar collapsible="icon" variant="sidebar">
      <SidebarHeader>
        <ModuleHeader current={current} />
      </SidebarHeader>

      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton asChild tooltip={modulesNavItem.title} className="text-sidebar-foreground/70">
                  <Link href={modulesNavItem.url}>
                    <ChevronLeft />
                    <span>{modulesNavItem.title}</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>

              {current?.sections &&
                visibleSections.map((section) => {
                  const accent = accentFor(n++);
                  return (
                    <SidebarMenuItem key={section.key}>
                      <SidebarMenuButton asChild tooltip={section.title} isActive={activeSection === section.key} className={ROW}>
                        <Link href={section.url}>
                          <section.icon className={`${accent.rest} ${accent.hover}`} />
                          <span>{section.title}</span>
                        </Link>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })}

              {current && !current.sections && (
                <SidebarMenuItem>
                  <SidebarMenuButton asChild tooltip={current.landing.title} isActive={pathname === current.landing.url} className={ROW}>
                    <Link href={current.landing.url}>
                      <current.landing.icon className={`${landingAccent.rest} ${landingAccent.hover}`} />
                      <span>{current.landing.title}</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              )}

              {/* The same approvals centre in every module. */}
              {current && (
                <SidebarMenuItem>
                  <SidebarMenuButton asChild tooltip="Approvals" isActive={pathname === approvalsPathFor(current) || pathname.startsWith(`${approvalsPathFor(current)}/`)} className={ROW}>
                    <Link href={approvalsPathFor(current)}>
                      <Inbox className={`${approvalsAccent.rest} ${approvalsAccent.hover}`} />
                      <span>Approvals</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              )}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        {!current?.sections && visibleGroups.length > 0 && (
          <SidebarGroup>
            <SidebarGroupContent>
              <SidebarMenu>
                {visibleGroups.map((group) => (
                  <NavGroup key={group.label} group={group} accent={accentFor(n++)} pathname={pathname} landingUrl={current.landing.url} />
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}

        {current && current.soon.length > 0 && <SoonGroup items={current.soon} />}
      </SidebarContent>

      <SidebarFooter className="border-t border-sidebar-border">
        <NavUser user={user} canOpenSettings={canOpenSettings} />
        <div className="px-2 pb-1 group-data-[collapsible=icon]:hidden">
          <AppVersion />
        </div>
      </SidebarFooter>
    </Sidebar>
  );
}

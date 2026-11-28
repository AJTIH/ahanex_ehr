# Layouts (portal shell)

Hierarchy: root `src/app/layout.js` (fonts, theme providers, Toaster) -> `src/app/(portal)/layout.js` (SidebarProvider + AppSidebar + DashboardTopbar + `<main>`) -> module layout (`(hr)/layout.js`, permission gate only, renders children) -> page. No footer, no breadcrumb component in the shell; pages use a back button.

### `src/app/layout.js`
Root layout: next/font local Nunito Sans, ThemeProvider, ColorThemeProvider, TooltipProvider, Toaster.

```jsx
import localFont from "next/font/local";
import { headers } from "next/headers";
import "./globals.css";
import { ThemeProvider } from "@/components/theme/theme-provider";
import { ColorThemeProvider, ColorThemeScript } from "@/components/theme/color-theme-provider";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/sonner";

// Self-hosted (SIL Open Font License): the build and the running app never call Google. Latin subset, one variable file for 300-900.
const nunitoSans = localFont({
  src: "./fonts/NunitoSans-latin-variable.woff2",
  variable: "--font-sans",
  weight: "300 900",
  display: "swap",
});

export const metadata = {
  title: "Ahanex — Unified Healthcare & Campus Platform",
  description: "Ahanex — Unified Healthcare & Campus Platform",
};

export const viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f5f7fa" },
    { media: "(prefers-color-scheme: dark)", color: "#0f111a" },
  ],
};

export default async function RootLayout({ children }) {
  // Per-request CSP nonce issued by src/proxy.js; the inline theme scripts need it to run.
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html lang="en" suppressHydrationWarning className={`${nunitoSans.variable} h-full antialiased`}>
      <head>
        <ColorThemeScript nonce={nonce} />
      </head>
      <body className="min-h-full flex flex-col overflow-x-hidden" suppressHydrationWarning>
        <ThemeProvider nonce={nonce}>
          <ColorThemeProvider>
            <TooltipProvider>
              {children}
              <Toaster />
            </TooltipProvider>
          </ColorThemeProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}

```

### `src/app/(portal)/layout.js`
Portal shell: sidebar + top bar + scrollable main (p-3 sm:p-4 md:p-6).

```jsx
import { SidebarProvider, SidebarInset } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/layout/app-sidebar";
import { DashboardTopbar } from "@/components/layout/dashboard-topbar";
import { requireUser, listAccessibleMenuUrls, listAccessibleModules } from "@/lib/auth";
import { approvalService } from "@/features/approval/services/approvalService";
import { profilePhotoService } from "@/features/user/services/profilePhotoService";

// Every page in this shell requires a valid DB-backed session. Only plain, serialisable fields
// are passed to client components (never the permission map or any token). The sidebar picks
// the current module from the URL; each module's own layout enforces its access permission.
export default async function PortalLayout({ children }) {
  const current = await requireUser();
  const [photoFileName, gender] = await Promise.all([profilePhotoService.getFileName(current), profilePhotoService.getGender(current)]);
  const user = {
    displayName: current.displayName,
    email: current.email,
    gender,
    photoUrl: photoFileName ? `/api/users/${current.id}/photo?v=${photoFileName}` : null,
  };
  const modules = listAccessibleModules(current);
  // Menu items the user may open (their menu ACCESS right); the sidebar and the menu search hide the others.
  const menuUrls = listAccessibleMenuUrls(current);

  // The figure on the top bar. A failure here (for example before the approval tables exist) must never block the page.
  const approvalCount = await approvalService.countWaiting(current).catch(() => 0);

  return (
    <SidebarProvider className="h-svh overflow-hidden">
      <AppSidebar user={user} modules={modules} menuUrls={menuUrls} />
      <SidebarInset className="overflow-hidden">
        <DashboardTopbar user={user} campus={current.activeCampusName} modules={modules} menuUrls={menuUrls} approvalCount={approvalCount} />
        <main className="flex-1 overflow-x-hidden overflow-y-auto p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:p-4 md:p-6">{children}</main>
      </SidebarInset>
    </SidebarProvider>
  );
}

```

### `src/app/(portal)/(hr)/layout.js`
HRM module gate (no visual chrome).

```jsx
import { requireUser, requireModuleAccess } from "@/lib/auth";

// Module gate: the shell (sidebar/topbar) lives in the parent (portal) layout; this only refuses
// users whose role does not include the module's access permission. Pages still check their own.
export default async function HrModuleLayout({ children }) {
  await requireModuleAccess(await requireUser(), "hr");
  return children;
}

```

### `src/components/layout/app-sidebar.jsx`
Left sidebar: module switcher, nav groups from src/constants/nav.js, account footer.

```jsx
"use client";

import Link from "next/link";
import {usePathname} from "next/navigation";
import {Bell, ChevronLeft, ChevronRight, ChevronsUpDown, KeyRound, LayoutGrid, Settings} from "lucide-react";
import {LogoutMenuItem} from "@/features/auth/components/logout-menu-item";
import {moduleForPath, modulesNavItem, settingsSectionForPath} from "@/constants/nav";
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
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        {!current?.sections && visibleGroups.map((group) => (
          <SidebarGroup key={group.label}>
            <SidebarGroupLabel className="text-[11px] font-semibold uppercase tracking-wide">{group.label}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {group.items.map((item) => {
                  const accent = accentFor(n++);
                  return (
                    <SidebarMenuItem key={item.url}>
                      <SidebarMenuButton
                        asChild
                        tooltip={item.title}
                        isActive={isItemActive(pathname, item.url, current.landing.url)}
                        className={ROW}
                      >
                        <Link href={item.url}>
                          <item.icon className={`${accent.rest} ${accent.hover}`} />
                          <span>{item.title}</span>
                        </Link>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}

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

```

### `src/components/layout/dashboard-topbar.jsx`
Top bar: sidebar trigger, search, theme toggles, approvals count, user menu.

```jsx
"use client";

import Link from "next/link";
import {Bell, Inbox, LayoutGrid} from "lucide-react";
import {SidebarTrigger} from "@/components/ui/sidebar";
import {Button} from "@/components/ui/button";
import {AppVersion} from "@/components/common/app-version";
import {ThemeToggle} from "@/components/theme/theme-toggle";
import {ColorThemeSwitcher} from "@/components/theme/color-theme-switcher";
import {TopbarSearch} from "@/components/layout/topbar-search";
import {UserMenu} from "@/components/layout/user-menu";

// Presentational only — `user`, `campus` and `modules` are plain props so the shell can be wired
// to a real session and campus switcher later (Phase 1 security work) without touching the markup.
// `modules` is the list the user may open; the menu search and Settings link are limited to it.
export function DashboardTopbar({user, campus, modules, menuUrls = [], approvalCount = 0}) {
  const moduleKeys = modules.map((m) => m.key);

  return (
    <header className="flex h-14 shrink-0 items-center gap-1 border-b border-border bg-background pr-3 pl-3 sm:gap-2 sm:pr-6 sm:pl-4 box-content pt-[env(safe-area-inset-top)]">
      <SidebarTrigger />


      <div className="flex min-w-0 flex-1 justify-start px-1 sm:px-4">
        <TopbarSearch moduleKeys={moduleKeys} menuUrls={menuUrls} />
      </div>

      <AppVersion className="hidden md:inline" />

      {campus && (
        <span className="hidden items-center gap-1.5 text-xs font-medium text-muted-foreground sm:flex">
          {campus}
        </span>
      )}

      <Button asChild variant="ghost" size="icon" aria-label="All modules" title="All modules">
        <Link href="/modules">
          <LayoutGrid />
        </Link>
      </Button>

      <Button asChild variant="ghost" size="icon" className="relative" aria-label={approvalCount > 0 ? `Approvals: ${approvalCount} waiting for you` : "Approvals"} title="Approvals">
        <Link href="/approvals">
          <Inbox />
          {approvalCount > 0 && (
            <span aria-hidden="true" className="absolute -right-0.5 -top-0.5 flex min-w-4 items-center justify-center rounded-full bg-chart-3 px-1 text-[10px] font-bold leading-4 text-background">
              {approvalCount > 99 ? "99+" : approvalCount}
            </span>
          )}
        </Link>
      </Button>

      <ColorThemeSwitcher />
      <ThemeToggle />

      <Button
        variant="ghost"
        size="icon"
        disabled
        aria-label="Notifications (coming soon)"
        title="Notifications — coming soon"
        className="cursor-not-allowed opacity-50 max-sm:hidden"
      >
        <Bell className="text-chart-5" />
      </Button>

      <UserMenu user={user} canOpenSettings={moduleKeys.includes("settings")} />
    </header>
  );
}

```

### `src/components/layout/topbar-search.jsx`
Menu search popover (command palette) used in the top bar.

```jsx
"use client";

import {useMemo, useState} from "react";
import {useRouter} from "next/navigation";
import {Command as CommandPrimitive} from "cmdk";
import {Search} from "lucide-react";
import {Popover, PopoverAnchor, PopoverContent} from "@/components/ui/popover";
import {CommandEmpty, CommandGroup, CommandItem, CommandList} from "@/components/ui/command";
import {searchableNavItems} from "@/constants/nav";

export function TopbarSearch({moduleKeys, menuUrls = []}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);

  // Only destinations in modules the user may open are searchable, and a menu with its own ACCESS right only when held.
  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return searchableNavItems.filter(
      (item) =>
        moduleKeys.includes(item.moduleKey) && (!item.access || menuUrls.includes(item.url)) && item.title.toLowerCase().includes(q),
    );
  }, [query, moduleKeys, menuUrls]);

  function goTo(url) {
    setOpen(false);
    setQuery("");
    router.push(url);
  }

  return (
    // The whole thing (input + results) is one cmdk Command tree so CommandInput and CommandItem
    // share context across the Popover's portal boundary — that's what wires up ArrowUp/ArrowDown
    // to move the highlighted item and Enter to select it. A plain <input> outside this tree can't
    // reach cmdk's selection state at all, even sitting visually inside the popover.
    <CommandPrimitive shouldFilter={false} className="w-full max-w-md">
      <Popover open={open && results.length > 0}>
        <PopoverAnchor asChild>
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <CommandPrimitive.Input
              value={query}
              onValueChange={(value) => {
                setQuery(value);
                setOpen(true);
              }}
              onFocus={() => query && setOpen(true)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  setOpen(false);
                }
              }}
              placeholder="Search menu..."
              className="h-9 w-full rounded-full border border-input bg-background py-2 pr-3 pl-9 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>
        </PopoverAnchor>
        <PopoverContent
          align="start"
          sideOffset={6}
          onOpenAutoFocus={(event) => event.preventDefault()}
          className="w-(--radix-popover-trigger-width) p-0"
        >
          <CommandList>
            <CommandEmpty>No matching menu found.</CommandEmpty>
            <CommandGroup>
              {results.map((item) => (
                <CommandItem
                  key={item.url}
                  value={item.url}
                  onSelect={() => goTo(item.url)}
                  className="cursor-pointer gap-2"
                >
                  <item.icon className="size-4" />
                  <span>{item.title}</span>
                  {item.group && <span className="ml-auto text-xs text-muted-foreground">{item.group}</span>}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </PopoverContent>
      </Popover>
    </CommandPrimitive>
  );
}

```

### `src/components/layout/user-menu.jsx`
Account dropdown in the top bar.

```jsx
"use client";

import Link from "next/link";
import {Bell, KeyRound, LayoutGrid, MonitorSmartphone, Settings} from "lucide-react";
import {LogoutMenuItem} from "@/features/auth/components/logout-menu-item";
import {DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger} from "@/components/ui/dropdown-menu";
import {AccountAvatar} from "@/components/layout/account-avatar";

// Avatar dropdown shared by the module picker topbar and the module shell topbar. `canOpenSettings`
// only hides the link — the Settings module's layout still enforces SETTINGS.ACCESS.
export function UserMenu({user, canOpenSettings = true, showModulesLink = true}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className="cursor-pointer rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <AccountAvatar user={user} className="size-8" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={10} className="w-60 rounded-xl p-0">
        <div className="flex items-center gap-3 px-4 py-3">
          <AccountAvatar user={user} className="size-10 shrink-0" />
          <div className="flex min-w-0 flex-col">
            <span className="truncate text-sm font-semibold text-foreground">{user.displayName}</span>
            {user.email && <span className="truncate text-xs text-muted-foreground">{user.email}</span>}
          </div>
        </div>
        <DropdownMenuSeparator className="mx-0 my-0" />
        <div className="p-1.5">
          {showModulesLink && (
            <DropdownMenuItem asChild className="gap-3 rounded-lg px-3 py-2">
              <Link href="/modules" className="flex w-full items-center gap-3 text-sm">
                <LayoutGrid className="size-4 text-chart-1" />
                All modules
              </Link>
            </DropdownMenuItem>
          )}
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
          <DropdownMenuItem asChild className="gap-3 rounded-lg px-3 py-2">
            <Link href="/account/sessions" className="flex w-full items-center gap-3 text-sm">
              <MonitorSmartphone className="size-4 text-chart-4" />
              Active sessions
            </Link>
          </DropdownMenuItem>
          <LogoutMenuItem />
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

```

### `src/components/layout/account-avatar.jsx`
Avatar with male/female fallback icon.

```jsx
import {Avatar, AvatarFallback, AvatarImage} from "@/components/ui/avatar";
import {MaleUserIcon} from "@/components/icons/male-user-icon";
import {FemaleUserIcon} from "@/components/icons/female-user-icon";
import {initials} from "@/lib/utils";

// The signed-in user's small avatar: their picture, else a male / female portrait when an administrator
// recorded a gender, else their initials.
export function AccountAvatar({user, className}) {
  const Portrait = user.gender === "MALE" ? MaleUserIcon : user.gender === "FEMALE" ? FemaleUserIcon : null;
  return (
    <Avatar className={className}>
      {user.photoUrl && <AvatarImage src={user.photoUrl} alt="" />}
      <AvatarFallback className="rounded-full bg-primary/15 text-xs font-semibold text-primary">
        {Portrait ? <Portrait className="size-[75%]" /> : initials(user.displayName)}
      </AvatarFallback>
    </Avatar>
  );
}

```

### `src/components/common/back-button.jsx`
Back button used at the top of pages.

```jsx
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";

// Generic "go up one level" affordance — a master's view page uses this to point at that
// master's own list route; BackToSettingsButton is a fixed-destination wrapper around the same
// control for list pages pointing at /settings. Colored with --primary (the app's one navigation
// accent, used everywhere else a link signals "you can go here") rather than the categorical
// chart palette, since this is a single repeated control, not a list of distinct items.
export function BackButton({ href, label }) {
  return (
    <Button asChild variant="ghost" size="icon" className="size-7 shrink-0" aria-label={label}>
      <Link href={href}>
        <ArrowLeft className="text-primary/70 group-hover/button:text-primary" />
      </Link>
    </Button>
  );
}

```

### `src/components/theme/theme-toggle.jsx`
Light/dark toggle.

```jsx
"use client";

import {useEffect, useState} from "react";
import {useTheme} from "next-themes";
import {Moon, Sun} from "lucide-react";
import {Button} from "@/components/ui/button";

export function ThemeToggle() {
  const {resolvedTheme, setTheme} = useTheme();
  // Avoid a hydration mismatch: the server has no theme cookie/localStorage to read, so render
  // nothing meaningful until mounted on the client (next-themes' own recommended pattern).
  const [mounted, setMounted] = useState(false);

  // Documented next-themes pattern to avoid a hydration mismatch (theme is unknown on the
  // server) — not the "derive state instead" case this rule usually catches.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => setMounted(true), []);

  if (!mounted) {
    return <Button variant="ghost" size="icon" aria-hidden className="rounded-full opacity-0" />;
  }

  const isDark = resolvedTheme === "dark";

  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={isDark ? "Switch to light theme" : "Switch to dark theme"}
      onClick={() => setTheme(isDark ? "light" : "dark")}
      className="relative cursor-pointer overflow-hidden rounded-full hover:bg-brand/10 hover:text-brand"
    >
      <Sun className="size-4 text-chart-3 rotate-0 scale-100 transition-all duration-500 ease-out dark:-rotate-90 dark:scale-0" />
      <Moon className="absolute size-4 text-chart-3 rotate-90 scale-0 transition-all duration-500 ease-out dark:rotate-0 dark:scale-100" />
    </Button>
  );
}

```

### `src/components/theme/color-theme-switcher.jsx`
Colour scheme switcher.

```jsx
"use client";

import {Palette} from "lucide-react";
import {Button} from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {COLOR_THEMES} from "@/constants/color-themes";
import {useColorTheme} from "@/components/theme/color-theme-provider";

export function ColorThemeSwitcher() {
  const {colorTheme, setColorTheme} = useColorTheme();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Choose colour scheme" className="cursor-pointer rounded-full">
          <Palette className="size-4 text-chart-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={10} className="w-52">
        <DropdownMenuLabel>Colour scheme</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuRadioGroup value={colorTheme} onValueChange={setColorTheme}>
          {COLOR_THEMES.map((theme) => (
            <DropdownMenuRadioItem key={theme.id} value={theme.id} className="cursor-pointer">
              <span className="flex items-center gap-2">
                <span className="flex overflow-hidden rounded-full ring-1 ring-border">
                  <span className="size-4" style={{background: theme.swatch[0]}} />
                  <span className="size-4" style={{background: theme.swatch[1]}} />
                </span>
                {theme.label}
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

```

### `src/app/(portal)/(hr)/hr/employees/[id]/profile/loading.js`
Route loading UI for the profile page.

```jsx
import { ProfileSkeleton } from "@/features/profile/components/profile-skeleton";

export default function Loading() {
  return <ProfileSkeleton />;
}

```

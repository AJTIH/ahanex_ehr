"use client";

import Link from "next/link";
import {usePathname} from "next/navigation";
import {LayoutGrid} from "lucide-react";
import {approvalsPathFor, moduleForPath} from "@/constants/nav";
import {SidebarTrigger} from "@/components/ui/sidebar";
import {Button} from "@/components/ui/button";
import {AppVersion} from "@/components/common/app-version";
import {ThemeToggle} from "@/components/theme/theme-toggle";
import {ColorThemeSwitcher} from "@/components/theme/color-theme-switcher";
import {TopbarSearch} from "@/components/layout/topbar-search";
import {UserMenu} from "@/components/layout/user-menu";
import {NotificationBell} from "@/features/notification/components/notification-bell";
import {ApprovalInboxLink} from "@/features/approval/components/approval-inbox-link";

// Presentational only — `user`, `campus` and `modules` are plain props so the shell can be wired
// to a real session and campus switcher later (Phase 1 security work) without touching the markup.
// `modules` is the list the user may open; the menu search and Settings link are limited to it.
// `notifications` = notificationService.getSummary() (the user's own; AW4): the bell.
export function DashboardTopbar({user, campus, modules, menuUrls = [], notifications = {notifications: [], unreadCount: 0}, approvalCount = 0}) {
  const moduleKeys = modules.map((m) => m.key);
  const pathname = usePathname();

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

      <ApprovalInboxLink count={approvalCount} href={approvalsPathFor(moduleForPath(pathname))} />
      <NotificationBell summary={notifications} />

      <ColorThemeSwitcher />
      <ThemeToggle />

      <UserMenu user={user} canOpenSettings={moduleKeys.includes("settings")} />
    </header>
  );
}

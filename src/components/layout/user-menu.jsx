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

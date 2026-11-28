import Link from "next/link";
import { ThemeToggle } from "@/components/theme/theme-toggle";
import { ColorThemeSwitcher } from "@/components/theme/color-theme-switcher";
import { BrandLogo } from "@/components/common/brand-logo";
import { AppVersion } from "@/components/common/app-version";
import { UserMenu } from "@/components/layout/user-menu";
import { requireUser, listAccessibleModules } from "@/lib/auth";
import { NotificationBell } from "@/features/notification/components/notification-bell";
import { notificationService } from "@/features/notification/services/notificationService";
import { approvalService } from "@/features/approval/services/approvalService";
import { ApprovalInboxLink } from "@/features/approval/components/approval-inbox-link";
import { profilePhotoService } from "@/features/user/services/profilePhotoService";

// Module picker shell: no sidebar — just a slim topbar. Requires a valid DB-backed session.
export default async function HubLayout({ children }) {
  const current = await requireUser();
  const [photoFileName, gender, notifications, approvalCount] = await Promise.all([
    profilePhotoService.getFileName(current),
    profilePhotoService.getGender(current),
    notificationService.getSummary(current),
    approvalService.inboxCount(current),
  ]);
  const user = {
    displayName: current.displayName,
    email: current.email,
    gender,
    photoUrl: photoFileName ? `/api/users/${current.id}/photo?v=${photoFileName}` : null,
  };
  const canOpenSettings = listAccessibleModules(current).some((m) => m.key === "settings");

  return (
    <div className="flex min-h-svh flex-col bg-background">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border bg-background px-3 pt-[env(safe-area-inset-top)] box-content sm:px-6">
        <Link href="/modules" className="flex items-center gap-3">
          <BrandLogo adaptive className="h-7" />
          <span className="flex flex-col leading-tight md:border-l md:border-border md:pl-3">
            <span className="hidden text-base font-bold tracking-tight md:block">Ahanex</span>
            <span className="flex items-baseline gap-2">
              <span className="hidden text-xs font-medium text-muted-foreground md:inline">Unified Healthcare &amp; Campus Platform</span>
              <AppVersion />
            </span>
          </span>
        </Link>
        <div className="flex-1" />
        {current.activeCampusName && (
          <span className="hidden items-center gap-1.5 text-xs font-medium text-muted-foreground sm:flex">
            {current.activeCampusName}
          </span>
        )}
        <ColorThemeSwitcher />
        <ThemeToggle />
        <ApprovalInboxLink count={approvalCount} />
        <NotificationBell summary={notifications} />
        <UserMenu user={user} canOpenSettings={canOpenSettings} showModulesLink={false} />
      </header>
      <main className="flex flex-1 flex-col px-4 py-8 pb-[max(2rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-12">{children}</main>
    </div>
  );
}

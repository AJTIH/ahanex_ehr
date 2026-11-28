"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, CheckCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Badge } from "@/components/ui/badge";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { NotificationList } from "@/features/notification/components/notification-list";
import { markAllNotificationsReadAction, markNotificationReadAction } from "@/features/notification/actions/notification-actions";

// "99+" above 99: the badge never grows wider than the icon.
export const badgeText = (count) => (count > 99 ? "99+" : String(count));

// Topbar bell: unread badge on the icon; clicking slides a panel in from the right with the newest 20 (notificationService.getSummary()
// - the user's own only). Following a notification marks it read; "Mark as read" / "Mark all read" without leaving the page.
export function NotificationBell({ summary, className }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const count = summary.unreadCount;
  const label = count > 0 ? `Notifications, ${count} unread` : "Notifications";

  function run(action, failureTitle) {
    startTransition(async () => {
      try {
        await unwrapAction(action());
        router.refresh();
      } catch (failure) {
        notifyError(failureTitle, failure?.message);
      }
    });
  }

  const markRead = (item) => run(() => markNotificationReadAction(item.id), "Couldn't mark the notification as read");
  const markAll = () => run(() => markAllNotificationsReadAction(), "Couldn't mark the notifications as read");
  // Following a link: close the panel and mark it read in the background (the page it opens does not wait for it).
  const opened = (item) => {
    setOpen(false);
    if (!item.read) void markNotificationReadAction(item.id).then(() => router.refresh(), () => undefined);
  };

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={label} title="Notifications" className={`relative ${className ?? ""}`}>
          <Bell className="text-chart-5" />
          {count > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold leading-none text-white" aria-hidden="true">
              {badgeText(count)}
            </span>
          )}
        </Button>
      </SheetTrigger>
      <SheetContent side="right" className="gap-0 data-[side=right]:sm:max-w-md">
        <SheetHeader className="border-b border-border">
          <SheetTitle className="flex items-center gap-2">
            Notifications
            {count > 0 && <Badge>{badgeText(count)} new</Badge>}
          </SheetTitle>
          <SheetDescription>Updates addressed to you.</SheetDescription>
          {count > 0 && (
            <Button type="button" variant="outline" size="sm" className="w-fit" onClick={markAll} disabled={pending}>
              <CheckCheck />
              Mark all read
            </Button>
          )}
        </SheetHeader>
        <div className="flex-1 overflow-y-auto p-2">
          <NotificationList items={summary.notifications} onOpen={opened} onMarkRead={markRead} busy={pending} />
        </div>
        <div className="border-t border-border p-3">
          <Button asChild variant="ghost" size="sm" className="w-full">
            <Link href="/notifications" onClick={() => setOpen(false)}>
              See all notifications
            </Link>
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}

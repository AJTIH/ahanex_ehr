"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { NotificationList } from "@/features/notification/components/notification-list";
import { markAllNotificationsReadAction, markNotificationReadAction } from "@/features/notification/actions/notification-actions";

// The list on /notifications: the same rows as the bell, with "Mark as read" and "Mark all read".
export function NotificationPageList({ items, unreadCount, empty }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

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

  return (
    <div className="flex flex-col gap-2">
      {unreadCount > 0 && (
        <Button type="button" variant="outline" size="sm" className="w-fit" disabled={pending} onClick={() => run(() => markAllNotificationsReadAction(), "Couldn't mark the notifications as read")}>
          <CheckCheck />
          Mark all read
        </Button>
      )}
      <NotificationList
        items={items}
        empty={empty}
        busy={pending}
        onOpen={(item) => {
          if (!item.read) void markNotificationReadAction(item.id).catch(() => undefined);
        }}
        onMarkRead={(item) => run(() => markNotificationReadAction(item.id), "Couldn't mark the notification as read")}
      />
    </div>
  );
}

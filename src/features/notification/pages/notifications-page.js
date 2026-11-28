import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Pager } from "@/components/common/pager";
import { requireUser } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { notificationService } from "@/features/notification/services/notificationService";
import { NotificationPageList } from "@/features/notification/components/notification-page-list";

export const metadata = { title: "Notifications — Ahanex" };

const FILTERS = [
  { key: "all", label: "All", href: "/notifications" },
  { key: "unread", label: "Unread", href: "/notifications?unread=1" },
];

// Every notification of the signed-in user at the active campus, newest first, 50 a page (the bell shows the newest 20).
// The page needs no right: the service reads only the user's own rows.
export default async function NotificationsPage({ searchParams }) {
  const actor = await requireUser();
  const params = (await searchParams) ?? {};
  const result = await notificationService.list(actor, params);
  const current = result.filters.unread ? "unread" : "all";

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <Card>
        <CardHeader className="gap-3">
          <CardTitle>
            <h1 className="font-heading text-2xl font-bold tracking-tight">Notifications</h1>
          </CardTitle>
          <CardDescription>Updates addressed to you.</CardDescription>
          <nav aria-label="Notification lists" className="inline-flex w-fit gap-1 rounded-lg border bg-card p-1">
            {FILTERS.map((f) => (
              <Link
                key={f.key}
                href={f.href}
                aria-current={current === f.key ? "page" : undefined}
                className={cn("flex min-h-9 items-center rounded-md px-3 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring", current === f.key ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground")}
              >
                {f.label}
                {f.key === "unread" && result.unreadCount > 0 ? ` (${result.unreadCount})` : ""}
              </Link>
            ))}
          </nav>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <NotificationPageList items={result.items} unreadCount={result.unreadCount} empty={current === "unread" ? "Nothing unread." : "You're all caught up. No notifications."} />
          <Pager basePath="/notifications" params={{ unread: result.filters.unread ? "1" : undefined }} page={result.page} pageSize={result.pageSize} total={result.total} noun="notifications" />
        </CardContent>
      </Card>
    </div>
  );
}

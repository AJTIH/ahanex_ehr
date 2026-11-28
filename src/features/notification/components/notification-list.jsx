"use client";

import Link from "next/link";
import { BellOff, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { isInternalHref } from "@/features/notification/validations/notification-validation";

const TIME_ZONE = "Asia/Kolkata";
const dateTime = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: TIME_ZONE });

function Empty({ children }) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-10 text-center text-muted-foreground">
      <BellOff className="size-8 opacity-50" strokeWidth={1.5} aria-hidden="true" />
      <p className="text-sm">{children}</p>
    </div>
  );
}

function Row({ item, onOpen, onMarkRead, busy }) {
  const unread = !item.read;
  // Only an internal relative link is ever followed (the server checks it when the row is written; this is a second check).
  const href = item.href && isInternalHref(item.href) ? item.href : null;
  const content = (
    <>
      <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        <span className="text-xs font-semibold" aria-hidden="true">
          {item.title.slice(0, 1).toUpperCase()}
        </span>
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className={cn("text-sm leading-tight break-words", unread ? "font-semibold" : "font-medium")}>{item.title}</span>
        {item.body && <span className="line-clamp-2 text-xs text-muted-foreground">{item.body}</span>}
        <span className="text-xs text-muted-foreground">{item.createdAt ? dateTime.format(new Date(item.createdAt)) : ""}</span>
      </span>
      {unread && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-primary" aria-label="Unread" />}
    </>
  );
  const className = "flex min-w-0 flex-1 items-start gap-3 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
  return (
    <li className="flex items-start gap-1">
      {href ? (
        <Link href={href} className={className} onClick={() => onOpen?.(item)}>
          {content}
        </Link>
      ) : (
        <div className={className}>{content}</div>
      )}
      {unread && onMarkRead && (
        <Button type="button" variant="ghost" size="icon" className="mt-1.5 size-8 shrink-0" aria-label={`Mark "${item.title}" as read`} title="Mark as read" disabled={busy} onClick={() => onMarkRead(item)}>
          <Check />
        </Button>
      )}
    </li>
  );
}

// Menu-like list of notifications; unread rows are bold with a dot. `onOpen(item)` runs when a row's link is followed (the bell
// marks it read), `onMarkRead(item)` adds a "Mark as read" button to unread rows. Both optional.
export function NotificationList({ items, onOpen, onMarkRead, busy = false, empty = "You're all caught up. No notifications." }) {
  if (items.length === 0) return <Empty>{empty}</Empty>;
  return (
    <ul className="flex flex-col gap-0.5 p-1">
      {items.map((n) => (
        <Row key={n.id} item={n} onOpen={onOpen} onMarkRead={onMarkRead} busy={busy} />
      ))}
    </ul>
  );
}

"use client";

import * as React from "react";
import { Bell } from "lucide-react";
import { Carousel, CarouselContent, CarouselItem } from "@/components/ui/carousel";
import { formatDateTime } from "@/lib/format-date-time";

const ROTATE_MS = 5000;

// Small carousel of notification labels for the right-hand side of the module picker, under the account card: one label at a time, rotating
// by itself (paused on hover/focus and for reduced-motion users), swipeable, with dots to jump to one.
export function NotificationCarousel({ items }) {
  const [api, setApi] = React.useState();
  const [selected, setSelected] = React.useState(0);
  const paused = React.useRef(false);

  React.useEffect(() => {
    if (!api) return;
    const onSelect = () => setSelected(api.selectedScrollSnap());
    onSelect();
    api.on("select", onSelect);
    return () => api.off("select", onSelect);
  }, [api]);

  React.useEffect(() => {
    if (!api || items.length < 2) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = setInterval(() => {
      if (!paused.current) api.scrollNext();
    }, ROTATE_MS);
    return () => clearInterval(timer);
  }, [api, items.length]);

  if (items.length === 0) return null;

  return (
    <section
      aria-label="Latest notifications"
      className="flex w-full max-w-2xl flex-col items-start gap-2"
      onMouseEnter={() => (paused.current = true)}
      onMouseLeave={() => (paused.current = false)}
      onFocus={() => (paused.current = true)}
      onBlur={() => (paused.current = false)}
    >
      <Carousel setApi={setApi} opts={{ loop: items.length > 1 }} className="w-full">
        <CarouselContent>
          {items.map((n) => (
            <CarouselItem key={n.id}>
              <div className="flex items-center gap-3 rounded-lg border border-border bg-card px-3 py-2 shadow-sm">
                <span className="relative flex size-7 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
                  <Bell className="size-3.5" aria-hidden="true" />
                  {!n.read && <span className="absolute -right-0.5 -top-0.5 size-2 rounded-full bg-primary" aria-label="Unread" />}
                </span>
                <span className="flex min-w-0 flex-1 flex-col leading-tight">
                  <span className={`truncate text-sm ${n.read ? "font-medium" : "font-semibold"}`}>{n.title}</span>
                  <span className="truncate text-xs text-muted-foreground">{formatDateTime(n.createdAt)}</span>
                </span>
              </div>
            </CarouselItem>
          ))}
        </CarouselContent>
      </Carousel>

      {items.length > 1 && (
        <div className="flex items-center gap-1.5" role="tablist" aria-label="Choose notification">
          {items.map((n, i) => (
            <button
              key={n.id}
              type="button"
              role="tab"
              aria-selected={i === selected}
              aria-label={`Notification ${i + 1} of ${items.length}`}
              onClick={() => api?.scrollTo(i)}
              className={`h-1.5 rounded-full transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${i === selected ? "w-5 bg-primary" : "w-1.5 bg-muted-foreground/30 hover:bg-muted-foreground/60"}`}
            />
          ))}
        </div>
      )}
    </section>
  );
}

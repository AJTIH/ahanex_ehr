"use client";

import { useEffect, useState } from "react";
import { cn } from "cn";
import { CONSULTATION_TABS } from "./consultation-tabs";
import { useConsultationLive } from "./consultation-live";

// The section that is on screen now, so the menu can mark it. Watches every `<section id="sec-...">` of the page.
function useActiveSection() {
  const [active, setActive] = useState(null);
  useEffect(() => {
    const sections = [...document.querySelectorAll("section[id^='sec-']")];
    if (sections.length === 0) return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (visible) setActive(visible.target.id.replace("sec-", ""));
      },
      { rootMargin: "-15% 0px -70% 0px" },
    );
    sections.forEach((s) => observer.observe(s));
    return () => observer.disconnect();
  }, []);
  return active;
}

// The section menu: one link per section; the page is one long scroll and the link jumps to its section. `vertical` is the rail beside the form on a
// wide screen; otherwise a strip under the patient header. Each link shows what the section holds so far and marks the one on screen.
//   rights: the page-wise rights (a section the user may not view is left out)
export function ConsultationSectionNav({ rights, vertical = false }) {
  const live = useConsultationLive();
  const active = useActiveSection();
  const tabs = CONSULTATION_TABS.filter((t) => !t.right || rights[t.right]?.view);

  return (
    <nav
      aria-label="Consultation sections"
      className={cn(vertical ? "flex flex-col gap-0.5 rounded-lg border bg-card p-1.5" : "no-scrollbar flex gap-0.5 overflow-x-auto rounded-lg border bg-muted p-1")}
    >
      {tabs.map(({ value, label, icon: Icon, ready, count }) => {
        const n = count ? count(live) : null;
        const on = active === value;
        return (
          <a
            key={value}
            href={`#sec-${value}`}
            aria-current={on ? "true" : undefined}
            className={cn(
              "inline-flex items-center gap-2 rounded-md px-2.5 text-sm font-medium whitespace-nowrap hover:bg-background hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none [&_svg]:size-4 [&_svg]:shrink-0",
              vertical ? "h-8 w-full" : "h-8 flex-none px-3",
              on ? "bg-background text-foreground shadow-xs" : "text-foreground/70",
            )}
          >
            <Icon aria-hidden="true" />
            <span className={cn(vertical && "truncate")}>{label}</span>
            {n && <span className="ml-auto rounded-full bg-primary/10 px-1.5 text-xs font-semibold text-primary tabular-nums">{n}</span>}
            {ready === false && <span className="ml-auto text-[10px] font-normal text-muted-foreground">Soon</span>}
          </a>
        );
      })}
    </nav>
  );
}

"use client";

import { useEffect, useState } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "cn";

// Later plans add their sections here (or pass their own list): { id, label }, where id is the anchor of the section card.
export const PROFILE_SECTIONS_NAV = [
  { id: "personal", label: "Personal" },
  { id: "contact", label: "Contact" },
  { id: "languages", label: "Languages" },
  { id: "verification", label: "Verification" },
  { id: "statutory", label: "Statutory" },
  { id: "bank", label: "Bank" },
  { id: "relatives", label: "Relatives" },
  { id: "qualifications", label: "Qualifications" },
  { id: "registrations", label: "Registrations" },
  { id: "experience", label: "Experience" },
  { id: "documents", label: "Documents" },
];

// The same list with the Leave anchor, for a viewer the Leave section is rendered for. ProfileNav picks one of the two constants from its
// `withLeave` prop, so the list keeps a stable identity (see ProfileNav). A server page passes the boolean, never these arrays.
export const PROFILE_SECTIONS_NAV_WITH_LEAVE = [...PROFILE_SECTIONS_NAV, { id: "leave", label: "Leave" }];

// The height of the pinned profile header (published by ProfileStickyHeader); 80px before it has measured itself or when there is none.
function headerHeight() {
  const root = typeof document === "undefined" ? null : document.querySelector("[data-profile-root]");
  const value = root ? Number.parseInt(root.style.getPropertyValue("--profile-header-h"), 10) : Number.NaN;
  return Number.isFinite(value) ? value : 80;
}

// Anchor list on a wide screen (sticky, follows the scroll), a drop-down on a small one.
// `sections` must be a module-level constant (like PROFILE_SECTIONS_NAV): it is an effect dependency, so an array written inline in a
// component's render is a new value every render and would re-create the IntersectionObserver each time.
// withLeave: the Leave section is rendered on the page, so its anchor is listed too. An explicit `sections` list wins over it.
// badges: { sectionId: "2" | "Add" } small hints shown at the end of a link (decoration only).
export function ProfileNav({ sections: given, withLeave = false, badges = {} }) {
  const sections = given ?? (withLeave ? PROFILE_SECTIONS_NAV_WITH_LEAVE : PROFILE_SECTIONS_NAV);
  const [active, setActive] = useState(sections[0]?.id ?? "");

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return undefined;
    const seen = new Set();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) seen.add(entry.target.id);
          else seen.delete(entry.target.id);
        }
        // The first section (in page order) that is on screen is the current one.
        const current = sections.find((section) => seen.has(section.id));
        if (current) setActive(current.id);
      },
      { rootMargin: `-${headerHeight() + 16}px 0px -55% 0px` },
    );
    for (const section of sections) {
      const element = document.getElementById(section.id);
      if (element) observer.observe(element);
    }
    return () => observer.disconnect();
  }, [sections]);

  function jump(id) {
    setActive(id);
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  return (
    <>
      <nav aria-label="Profile sections" className="sticky top-[calc(var(--profile-header-h,5rem)-1.5rem)] hidden max-h-[calc(100dvh-var(--profile-header-h,5rem)-4.5rem)] self-start overflow-y-auto rounded-2xl bg-card p-3 shadow-sm ring-1 ring-foreground/10 lg:block">
        <p className="px-3 pt-0.5 pb-1.5 font-heading text-sm font-semibold">Quick links</p>
        <ul className="flex flex-col gap-px">
          {sections.map((section) => (
            <li key={section.id}>
              <a
                href={`#${section.id}`}
                aria-current={active === section.id ? "true" : undefined}
                className={cn(
                  "flex items-center justify-between gap-2 rounded-full px-3 py-1.5 text-[13px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
                  active === section.id && "bg-primary/10 font-medium text-primary hover:bg-primary/10 hover:text-primary",
                )}
              >
                {section.label}
                {badges[section.id] && (
                  <span aria-hidden="true" className={cn("text-xs font-medium", badges[section.id] === "Add" ? "text-primary" : "rounded-full bg-muted px-1.5 text-muted-foreground")}>
                    {badges[section.id]}
                  </span>
                )}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <div className="sticky top-14 z-10 -mx-1 bg-background/95 px-1 py-2 backdrop-blur lg:hidden">
        {/* With six or more sections the shared Select becomes a searchable box that drops the trigger's aria-label, so the name comes from a label. */}
        <label htmlFor="profile-jump" className="sr-only">Jump to section</label>
        <Select value={active} onValueChange={jump}>
          <SelectTrigger id="profile-jump" className="w-full" aria-label="Jump to section">
            <SelectValue placeholder="Jump to section" />
          </SelectTrigger>
          <SelectContent>
            {sections.map((section) => (
              <SelectItem key={section.id} value={section.id}>{section.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </>
  );
}

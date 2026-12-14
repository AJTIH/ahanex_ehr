"use client";

import { useEffect, useState } from "react";
import { Baby, Check, HeartPulse, History, MessageSquareText, NotebookPen, PersonStanding, ShieldAlert, Stethoscope, Zap } from "lucide-react";
import { SECTIONS } from "../constants/assessment-constants";
import { useAssessmentLive } from "./assessment-live";

// The menu of the assessment sections. The section nearest the top of the window is highlighted as the page scrolls, and a click
// jumps to a section (the anchor ids are on the cards of the form).
const ICONS = {
  "assess-complaints": MessageSquareText,
  "assess-vitals": HeartPulse,
  "assess-history": History,
  "assess-allergy": ShieldAlert,
  "assess-general": Stethoscope,
  "assess-pregnancy": Baby,
  "assess-pain": Zap,
  "assess-fall": PersonStanding,
  "assess-notes": NotebookPen,
};

// `vertical`: the rail beside the form on a wide screen; otherwise a strip under the header. A tick marks a section that has something in it.
export function AssessmentSectionNav({ showPregnancy = false, vertical = false }) {
  const live = useAssessmentLive();
  const sections = SECTIONS.filter(([, , kind]) => kind !== "conditional" || showPregnancy);
  const [active, setActive] = useState(SECTIONS[0][0]);

  useEffect(() => {
    const visible = new Set();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) (e.isIntersecting ? visible.add(e.target.id) : visible.delete(e.target.id));
        const first = sections.find(([id]) => visible.has(id)); // the topmost section that is in the reading band
        if (first) setActive(first[0]);
      },
      { rootMargin: "-10% 0px -70% 0px" }, // a band near the top of the window
    );
    for (const [id] of sections) {
      const el = document.getElementById(id);
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, [showPregnancy]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <nav aria-label="Assessment sections" className={vertical ? "rounded-lg border bg-card p-1.5" : "no-scrollbar overflow-x-auto rounded-lg border bg-muted p-1"}>
      <ul className={vertical ? "flex flex-col gap-0.5" : "flex gap-0.5"}>
        {sections.map(([id, label]) => {
          const current = active === id;
          const Icon = ICONS[id];
          const done = live.done[id];
          return (
            <li key={id} className={vertical ? undefined : "flex-none"}>
              <a
                href={`#${id}`}
                aria-current={current ? "location" : undefined}
                onClick={() => setActive(id)}
                className={`flex items-center gap-2 rounded-md px-2 py-1.5 text-sm whitespace-nowrap transition-colors hover:bg-background hover:text-foreground ${current ? "bg-background font-medium text-foreground shadow-xs" : "text-foreground/70"}`}
              >
                <Icon className={`size-4 shrink-0 transition-colors ${current ? "text-primary" : "text-muted-foreground"}`} aria-hidden="true" />
                <span className={vertical ? "truncate" : undefined}>{label}</span>
                {done && <Check className="ml-auto size-3.5 shrink-0 text-chart-2" aria-label="Filled" />}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

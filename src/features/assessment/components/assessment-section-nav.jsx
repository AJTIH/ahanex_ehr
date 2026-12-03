"use client";

import { useEffect, useState } from "react";
import { Baby, HeartPulse, History, MessageSquareText, NotebookPen, PersonStanding, ShieldAlert, Stethoscope, Zap } from "lucide-react";
import { SECTIONS } from "../constants/assessment-constants";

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

export function AssessmentSectionNav({ showPregnancy = false }) {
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
    <nav aria-label="Assessment sections">
      <ul className="flex flex-col gap-0.5">
        {sections.map(([id, label]) => {
          const current = active === id;
          const Icon = ICONS[id];
          return (
            <li key={id}>
              <a
                href={`#${id}`}
                aria-current={current ? "location" : undefined}
                onClick={() => setActive(id)}
                className={`flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm transition-colors hover:bg-accent hover:text-accent-foreground ${current ? "bg-accent font-medium text-accent-foreground" : ""}`}
              >
                <Icon className={`size-4 shrink-0 transition-colors ${current ? "text-primary" : "text-muted-foreground"}`} aria-hidden="true" />
                {label}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

import { Activity, BedDouble, CalendarClock, ClipboardCheck, FlaskConical, Forward, History, LayoutDashboard, Pill, Scissors, Stethoscope } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";

// The ten tabs of the consultation screen, in order. `ready: false` = the module behind the tab is not built yet.
export const CONSULTATION_TABS = [
  { value: "overview", label: "Overview", icon: LayoutDashboard },
  { value: "history", label: "History", icon: History },
  { value: "assessment", label: "Assessment", icon: ClipboardCheck },
  { value: "notes", label: "Clinical Notes", icon: Stethoscope },
  { value: "diagnosis", label: "Diagnosis", icon: Activity },
  { value: "prescription", label: "Prescription", icon: Pill },
  { value: "investigations", label: "Investigations", icon: FlaskConical },
  { value: "procedures", label: "Procedures", icon: Scissors },
  { value: "referral", label: "Referral", icon: Forward, ready: false },
  { value: "admission", label: "Admission", icon: BedDouble },
  { value: "followup", label: "Follow-up", icon: CalendarClock },
];

// The menu: one link per section; the page is one long scroll and the link jumps to its section (the sections are `<section id="sec-...">`).
export function ConsultationSectionNav() {
  return (
    <nav aria-label="Consultation sections" className="no-scrollbar flex gap-0.5 overflow-x-auto rounded-lg border bg-muted p-1">
      {CONSULTATION_TABS.map(({ value, label, icon: Icon }) => (
        <a
          key={value}
          href={`#sec-${value}`}
          className="inline-flex h-8 flex-none items-center gap-1.5 rounded-md px-3 text-sm font-medium whitespace-nowrap text-foreground/70 hover:bg-background hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none [&_svg]:size-4 [&_svg]:shrink-0"
        >
          <Icon aria-hidden="true" />
          {label}
        </a>
      ))}
    </nav>
  );
}

// A tab whose module is not built yet: said plainly, so an empty tab is never read as "nothing ordered".
export function NotAvailableTab({ title, children }) {
  return (
    <Card size="sm">
      <CardContent className="flex flex-col items-center gap-1 py-10 text-center">
        <p className="font-medium">{title}</p>
        <p className="max-w-md text-sm text-muted-foreground">{children}</p>
        <Badge variant="outline" className="mt-2">Not available yet</Badge>
      </CardContent>
    </Card>
  );
}

export const NOT_AVAILABLE_TEXT = {
  referral: ["Referral", "Referrals have not been built yet, so nothing can be recorded or shown here."],
};

import { Activity, BedDouble, CalendarClock, ClipboardCheck, FlaskConical, Forward, History, Pill, Stethoscope } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";

// The sections of the consultation screen, in order. `ready: false` = the module behind the section is not built yet. `right`: the section is left out
// without that view right. `count`: the number of the live summary shown beside it in the menu.
export const CONSULTATION_TABS = [
  { value: "history", label: "History", icon: History },
  { value: "assessment", label: "Assessment", icon: ClipboardCheck },
  { value: "notes", label: "Clinical Notes", icon: Stethoscope, count: (l) => l.vitalsCount || null },
  { value: "diagnosis", label: "Diagnosis", icon: Activity, count: (l) => l.diagnoses.length || null },
  { value: "prescription", label: "Prescription", icon: Pill, right: "prescription", count: (l) => l.rxCount || null },
  { value: "investigations", label: "Investigation & Diagnosis", icon: FlaskConical, right: "investigation", count: (l) => l.requestCount || null },
  { value: "referral", label: "Referral", icon: Forward, ready: false },
  { value: "admission", label: "Admission", icon: BedDouble, right: "admission", count: (l) => (l.hasAdmission ? "1" : null) },
  { value: "followup", label: "Follow-up", icon: CalendarClock, count: (l) => (l.followUpDate ? "1" : null) },
];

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

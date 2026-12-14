import { BedDouble, Building2, CalendarDays, MapPin, Phone, Stethoscope, UserRound } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { ageSexText } from "@/features/patient/rules/patient-normalize";

const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

// The day of the stay by the clinic's calendar: the day of admission is day 1.
const clinicDay = (date) => Date.parse(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(date));
const stayDay = (iso) => Math.max(1, Math.round((clinicDay(new Date()) - clinicDay(new Date(iso))) / 86_400_000) + 1);

const initials = (name) => String(name ?? "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");

// One fact with its icon; the label is read out, and shown above the value where the icon alone would not say what it is.
function Fact({ icon: Icon, label, value, showLabel = false }) {
  return (
    <div className="flex min-w-0 items-start gap-2">
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div className="flex min-w-0 flex-col">
        <dt className={showLabel ? "text-xs text-muted-foreground" : "sr-only"}>{label}</dt>
        <dd className="break-words">{value || "—"}</dd>
      </div>
    </div>
  );
}

// Who the entry is for, beside the lines.   card: ipServiceRepository.getAdmissionCard()
export function PatientCard({ card }) {
  return (
    <Card size="sm">
      <CardHeader className="flex items-center gap-3 border-b">
        <Avatar className="size-11">
          <AvatarFallback className="bg-primary/10 font-semibold text-primary">{initials(card.patientName)}</AvatarFallback>
        </Avatar>
        <div className="flex min-w-0 flex-col">
          <CardTitle className="break-words">{card.patientName}</CardTitle>
          <span className="text-xs text-muted-foreground">{ageSexText(card, new Date(), { unit: "years" })}</span>
        </div>
      </CardHeader>
      <CardContent className="grid gap-3 text-sm sm:grid-cols-2 xl:grid-cols-1">
        <div className="flex flex-col gap-3">
          <dl className="grid grid-cols-2 gap-2">
            {[["IP no", card.ipNo], ["UHID", card.uhid]].map(([label, value]) => (
              <div key={label} className="flex min-w-0 flex-col rounded-md bg-muted px-2 py-1.5">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="font-mono font-medium break-all">{value || "—"}</dd>
              </div>
            ))}
          </dl>
          <div className="flex items-start gap-2 rounded-md border border-primary/30 bg-primary/5 px-2.5 py-2">
            <BedDouble aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
            <div className="flex min-w-0 flex-col">
              <span className="text-xs text-muted-foreground">Ward / bed</span>
              <span className="font-medium break-words">{card.ward || "—"}</span>
            </div>
          </div>
          <dl className="flex flex-col gap-2">
            <Fact icon={Phone} label="Mobile" value={card.mobileNo} />
            <Fact icon={MapPin} label="Address" value={card.address} />
          </dl>
        </div>

        <div className="flex flex-col gap-3">
          <Separator className="sm:hidden xl:block" />
          <dl className="flex flex-col gap-2">
            <Fact icon={Stethoscope} label="Consultant" value={card.consultantName} showLabel />
            <Fact icon={UserRound} label="Admitting doctor" value={card.admittingName} showLabel />
            <Fact icon={Building2} label="Department" value={card.departmentName} showLabel />
          </dl>
          <Separator />
          <div className="flex items-start justify-between gap-2">
            <dl>
              <Fact icon={CalendarDays} label="Admitted on" value={when(card.admittedAt)} showLabel />
            </dl>
            <Badge variant="secondary">Day {stayDay(card.admittedAt)}</Badge>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

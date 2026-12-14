import { BedDouble, Phone, Stethoscope } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Card, CardContent } from "@/components/ui/card";
import { ageSexText } from "@/features/patient/rules/patient-normalize";

const initials = (name) => String(name ?? "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");

function Chip({ icon: Icon, label, children }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <div className="flex min-w-0 flex-col leading-tight">
        <span className="sr-only">{label}</span>
        <span className="truncate text-sm font-medium">{children || "—"}</span>
      </div>
    </div>
  );
}

// Who the screen is for: the patient on one band, the admission facts beside the name. `children` sit at the end (a date, an action).   patient: ipAdvanceService.byNumber().patient
export function PatientBand({ patient, children = null }) {
  return (
    <Card size="sm">
      <CardContent className="flex flex-col gap-3 lg:flex-row lg:items-center lg:gap-6">
        <div className="flex items-center gap-3">
          <Avatar className="size-12">
            <AvatarFallback className="bg-primary/10 text-base font-semibold text-primary">{initials(patient.patientName)}</AvatarFallback>
          </Avatar>
          <div className="flex min-w-0 flex-col">
            <span className="font-heading text-xl font-bold break-words">{patient.patientName}</span>
            <span className="text-xs text-muted-foreground">{ageSexText(patient)}</span>
          </div>
        </div>
        <dl className="flex flex-wrap gap-x-5 gap-y-1.5 lg:ml-auto">
          {[["IP no.", patient.ipNo], ["UHID", patient.uhid]].map(([label, value]) => (
            <div key={label} className="flex flex-col rounded-md bg-muted px-2.5 py-1">
              <dt className="text-[11px] text-muted-foreground">{label}</dt>
              <dd className="font-mono text-sm font-semibold">{value || "—"}</dd>
            </div>
          ))}
        </dl>
        <div className="flex flex-wrap gap-x-5 gap-y-1.5">
          <Chip icon={BedDouble} label="Bed">{patient.bedLabel}</Chip>
          <Chip icon={Stethoscope} label="Consultant">{patient.consultantName}</Chip>
          <Chip icon={Phone} label="Mobile">{patient.mobileNo}</Chip>
        </div>
        {children}
      </CardContent>
    </Card>
  );
}

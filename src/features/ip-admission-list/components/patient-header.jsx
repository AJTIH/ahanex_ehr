import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ageSexText } from "@/features/patient/rules/patient-normalize";
import { paths } from "../constants/admission-list-constants";

const admittedOn = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
const initials = (name) => String(name ?? "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");

// Who the page is for, across the full width: the patient, then the stay.   card: ipServiceRepository.getAdmissionCard()
export function PatientHeader({ patient }) {
  const card = patient.card;
  const facts = [
    ["IP number", patient.ipNo],
    ["UHID", card?.uhid],
    ["Ward / bed", card?.ward],
    ["Consulting doctor", patient.consultantName],
    ["Admission date", admittedOn(patient.admittedAt)],
    ["Mobile", card?.mobileNo],
  ];
  return (
    <Card size="sm">
      <CardContent className="flex flex-col gap-3 lg:flex-row lg:items-center lg:gap-6">
        <div className="flex items-center gap-3">
          <Button asChild variant="ghost" size="icon" aria-label="Back to the admission list">
            <Link href={paths.list}>
              <ArrowLeft />
            </Link>
          </Button>
          {card && (
            <>
              <Avatar className="size-11">
                <AvatarFallback className="bg-primary/10 font-semibold text-primary">{initials(card.patientName)}</AvatarFallback>
              </Avatar>
              <div className="flex min-w-0 flex-col">
                <span className="font-heading text-lg font-bold break-words">{card.patientName}</span>
                <span className="text-xs text-muted-foreground">{ageSexText(card, new Date(), { unit: "years" })}</span>
              </div>
            </>
          )}
        </div>
        <dl className="flex flex-1 flex-wrap justify-between gap-x-8 gap-y-2 text-sm">
          {facts.map(([label, value]) => (
            <div key={label} className="flex min-w-0 flex-col">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="font-semibold break-words">{value || "—"}</dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}

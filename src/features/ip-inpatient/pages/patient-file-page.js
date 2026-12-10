import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { forbidden } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ageSexText } from "@/features/patient/rules/patient-normalize";
import { ipInpatientService } from "@/features/ip-inpatient/services/ipInpatientService";
import { FILE_LINKS, paths } from "../constants/ip-inpatient-constants";

export const metadata = { title: "Patient file — Ahanex" };

const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

// One admitted patient: who, where and under which doctor, and a link to every page of the admission the user may open. Opening it is audited.
export default async function PatientFilePage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.INPATIENT.ACCESS"); // this page
  if (!holdsAnywhere(actor, "IP.INPATIENT.VIEW")) forbidden();
  let file;
  try {
    file = await ipInpatientService.file(actor, id);
  } catch (error) {
    if (error?.status === 404) notFound();
    throw error;
  }
  const { patient: p, rights } = file;
  const links = FILE_LINKS.filter((l) => rights[l.key]);
  return (
    <div className="flex flex-col gap-3">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to the inpatient list">
          <Link href={paths.list}>
            <ArrowLeft className="text-primary/70" />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">{p.patientName}</h1>
          <p className="text-sm text-muted-foreground">
            {p.uhid} · {ageSexText(p)} · {p.ipNo}
          </p>
        </div>
      </header>
      <Card size="sm">
        <CardContent className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
          <div><span className="text-muted-foreground">Bed </span>{p.bedNo ? `${p.roomName} / bed ${p.bedNo}` : "No bed"}</div>
          <div><span className="text-muted-foreground">Nursing station </span>{p.stationName ?? <Badge variant="outline">No station</Badge>}</div>
          <div><span className="text-muted-foreground">Admitted </span>{when(p.admittedAt)}</div>
          <div><span className="text-muted-foreground">Consultant </span>{p.consultantDoctorName}</div>
          <div><span className="text-muted-foreground">Admitting doctor </span>{p.admittingDoctorName}</div>
          <div><span className="text-muted-foreground">Payer </span>{p.insuranceType ?? "—"}</div>
        </CardContent>
      </Card>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {links.map((l) => (
          <Link key={l.key} href={l.href(p.admissionId)} className="rounded-lg border bg-card p-3 transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <div className="flex items-center gap-2 font-medium">
              <l.icon className="size-4 text-primary/70" />
              {l.label}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">{l.help}</p>
          </Link>
        ))}
        {links.length === 0 && <p className="text-sm text-muted-foreground">You do not hold the right to open any page of this admission.</p>}
      </div>
    </div>
  );
}

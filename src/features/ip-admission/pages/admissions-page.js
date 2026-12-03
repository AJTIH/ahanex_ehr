import Link from "next/link";
import { forbidden } from "next/navigation";
import { Plus } from "lucide-react";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ipAdmissionService } from "@/features/ip-admission/services/ipAdmissionService";
import { AdmissionsTable } from "../components/admissions-table";
import { paths } from "../constants/ip-admission-constants";

export const metadata = { title: "Admissions — Ahanex" };

const TABS = [
  { value: "", label: "All" },
  { value: "ADMITTED", label: "Admitted" },
  { value: "DISCHARGED", label: "Discharged" },
  { value: "CANCELLED", label: "Cancelled" },
];

// The admissions of the campus (newest first), with a status filter; "New admission" for a patient who comes without a doctor's request.
export default async function AdmissionsPage({ searchParams }) {
  const { status } = await searchParams;
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.ADMISSION.ACCESS"); // this page
  if (!holdsAnywhere(actor, "IP.ADMISSION.VIEW")) forbidden();
  const current = ["ADMITTED", "CANCELLED", "DISCHARGED"].includes(status) ? status : "";
  const admissions = await ipAdmissionService.list(actor, { status: current || null });

  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-wrap items-start gap-2">
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Admissions</h1>
          <p className="text-sm text-muted-foreground">Every admission has its own IP number. A patient can be admitted many times, but only one admission stands at a time.</p>
        </div>
        {holdsAnywhere(actor, "IP.ADMISSION.ADD") && (
          <Button asChild className="ml-auto">
            <Link href={paths.newAdmission()}>
              <Plus /> New admission
            </Link>
          </Button>
        )}
      </header>
      <div className="flex gap-1.5">
        {TABS.map((t) => (
          <Link key={t.label} href={t.value ? `${paths.admissions}?status=${t.value}` : paths.admissions} className={`rounded-md border px-2.5 py-1 text-sm ${current === t.value ? "bg-muted font-medium" : "text-muted-foreground hover:bg-muted"}`}>
            {t.label}
          </Link>
        ))}
      </div>
      <Card size="sm">
        <CardContent>
          <AdmissionsTable admissions={admissions} />
        </CardContent>
      </Card>
    </div>
  );
}

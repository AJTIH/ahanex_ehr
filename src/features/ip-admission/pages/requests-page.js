import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ipAdmissionService } from "@/features/ip-admission/services/ipAdmissionService";
import { RequestsTable } from "../components/requests-table";

export const metadata = { title: "Admission requests — Ahanex" };

// The admission requests the doctors raised in the consultation, waiting for the desk (urgent first).
export default async function AdmissionRequestsPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.REQUEST.ACCESS"); // this page
  if (!holdsAnywhere(actor, "IP.REQUEST.VIEW")) forbidden();
  const requests = await ipAdmissionService.requests(actor);

  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">Admission requests</h1>
        <p className="text-sm text-muted-foreground">Admissions the doctors advised in a completed consultation. Admit the patient, or decline the request with a reason.</p>
      </header>
      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Waiting ({requests.length})</CardTitle>
        </CardHeader>
        <CardContent>
          <RequestsTable requests={requests} rights={{ canAdmit: holdsAnywhere(actor, "IP.ADMISSION.ADD"), canDecline: holdsAnywhere(actor, "IP.REQUEST.EDIT") }} />
        </CardContent>
      </Card>
    </div>
  );
}

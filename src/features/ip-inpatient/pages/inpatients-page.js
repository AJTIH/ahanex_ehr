import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { Card, CardContent } from "@/components/ui/card";
import { Pager } from "@/components/common/pager";
import { ipInpatientService } from "@/features/ip-inpatient/services/ipInpatientService";
import { InpatientFilters } from "../components/inpatient-filters";
import { InpatientTable } from "../components/inpatient-table";
import { paths } from "../constants/ip-inpatient-constants";

export const metadata = { title: "Inpatient list — Ahanex" };

const first = (v) => (Array.isArray(v) ? v[0] : v);

// The patients now admitted, newest first, narrowed by nursing station and doctor. The name opens the patient file.
export default async function InpatientsPage({ searchParams }) {
  const raw = await searchParams;
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.INPATIENT.ACCESS"); // this page
  if (!holdsAnywhere(actor, "IP.INPATIENT.VIEW")) forbidden();
  const result = await ipInpatientService.list(actor, { stationId: first(raw.station), doctorId: first(raw.doctor), q: first(raw.q), page: first(raw.page) });
  const { filters } = result;
  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">Inpatient list</h1>
        <p className="text-sm text-muted-foreground">The patients now in the clinic. A patient&apos;s nursing station is that of the room the bed is in.</p>
      </header>
      <InpatientFilters stations={result.stations} doctors={result.doctors} current={{ stationId: filters.stationId, doctorId: filters.doctorId, q: filters.q }} />
      <Card size="sm">
        <CardContent className="flex flex-col gap-3">
          <InpatientTable rows={result.rows} />
          <Pager basePath={paths.list} params={{ station: filters.stationId, doctor: filters.doctorId, q: filters.q }} page={result.page} pageSize={result.pageSize} total={result.total} noun="patients" />
        </CardContent>
      </Card>
    </div>
  );
}

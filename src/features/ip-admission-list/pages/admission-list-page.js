import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Pager } from "@/components/common/pager";
import { InpatientFilters } from "@/features/ip-inpatient/components/inpatient-filters";
import { ipAdmissionListService } from "@/features/ip-admission-list/services/ipAdmissionListService";
import { AdmissionTable } from "../components/admission-table";
import { paths } from "../constants/admission-list-constants";

export const metadata = { title: "Admission list — Ahanex" };

const first = (v) => (Array.isArray(v) ? v[0] : v);

export default async function AdmissionListPage({ searchParams }) {
  const raw = await searchParams;
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.SERVICE.ACCESS"); // this page
  if (!holdsAnywhere(actor, "IP.SERVICE.VIEW")) forbidden();
  const result = await ipAdmissionListService.list(actor, { roomId: first(raw.ward), doctorId: first(raw.doctor), q: first(raw.q), page: first(raw.page) });
  const { filters } = result;
  return (
    <div className="flex flex-col gap-3">
      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Admitted patients</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <InpatientFilters searchFirst wardLabel="ward" wardParam="ward" allowNoWard={false} searchPlaceholder="Name, IP no or UHID / OP no" stations={result.wards} doctors={result.doctors} current={{ stationId: filters.roomId, doctorId: filters.doctorId, q: filters.q }} />
          <AdmissionTable rows={result.rows} />
          <Pager basePath={paths.list} params={{ ward: filters.roomId, doctor: filters.doctorId, q: filters.q }} page={result.page} pageSize={result.pageSize} total={result.total} noun="patients" />
        </CardContent>
      </Card>
    </div>
  );
}

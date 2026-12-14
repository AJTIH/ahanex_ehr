import { forbidden } from "next/navigation";
import { Lock } from "lucide-react";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Pager } from "@/components/common/pager";
import { AdmissionTable } from "@/features/ip-admission-list/components/admission-table";
import { InpatientFilters } from "@/features/ip-inpatient/components/inpatient-filters";
import { PatientBand } from "@/features/ip-service/components/patient-band";
import { ServiceLookup } from "@/features/ip-service/components/service-lookup";
import { ipPartBillService } from "@/features/ip-part-bill/services/ipPartBillService";
import { paths } from "../constants/part-bill-constants";
import { PartBillView } from "../components/part-bill-view";
import { UpToDate } from "../components/up-to-date";

export const metadata = { title: "Part bill — Ahanex" };

const first = (v) => (Array.isArray(v) ? v[0] : v);
const dmy = (iso) => iso.split("-").reverse().join("/");

// The part bill desk. Type the patient number (IP no or UHID) and pick the date: the charges of the stay up to that day, by category, with the advance paid and
// what is still payable. It is worked out on the spot and has no bill number; the advance is taken at the IP advance desk.
export default async function PartBillPage({ searchParams }) {
  const raw = await searchParams;
  const number = String(first(raw.patient) ?? "").trim();
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.PARTBILL.ACCESS"); // this page
  if (!holdsAnywhere(actor, "IP.PARTBILL.VIEW")) forbidden();
  const data = number ? await ipPartBillService.forPatient(actor, number, raw.upTo) : null;
  // With no patient chosen, every admitted patient is listed: a click opens that patient's part bill.
  const list = number ? null : await ipPartBillService.admitted(actor, { roomId: first(raw.ward), doctorId: first(raw.doctor), q: first(raw.q), page: first(raw.page) });
  return (
    <div className="flex flex-col gap-3">
      {!data?.found && (
        <header className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Part bill</h1>
        </header>
      )}
      <ServiceLookup key={number} initial={number} />
      {list && (
        <Card size="sm">
          <CardHeader className="border-b">
            <CardTitle>Admitted patients</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <InpatientFilters searchFirst wardLabel="ward" wardParam="ward" allowNoWard={false} searchPlaceholder="Name, IP no or UHID / OP no" stations={list.wards} doctors={list.doctors} current={{ stationId: list.filters.roomId, doctorId: list.filters.doctorId, q: list.filters.q }} />
            <AdmissionTable rows={list.rows.map((r) => ({ ...r, href: paths.patient(r.ipNo) }))} />
            <Pager basePath={paths.home} params={{ ward: list.filters.roomId, doctor: list.filters.doctorId, q: list.filters.q }} page={list.page} pageSize={list.pageSize} total={list.total} noun="patients" />
          </CardContent>
        </Card>
      )}
      {number && data && !data.found && (
        <Card size="sm">
          <CardContent className="py-6 text-center text-sm text-muted-foreground">No admitted patient has the number <span className="font-mono">{number}</span>. Check the IP number or UHID.</CardContent>
        </Card>
      )}
      {data?.found && (
        <>
          <PatientBand patient={data.patient}>
            <div className="flex flex-wrap items-end gap-4 lg:border-l lg:pl-6">
              <div className="flex flex-col leading-tight">
                <span className="text-[11px] text-muted-foreground">Admitted on</span>
                <span className="text-sm font-semibold tabular-nums">{dmy(data.admittedOn)}</span>
              </div>
              {!data.blockedBy && <UpToDate key={data.upTo} patientNumber={data.patient.ipNo} value={data.upTo} min={data.admittedOn} max={data.today} />}
            </div>
          </PatientBand>
          {data.blockedBy ? (
            <Card size="sm">
              <CardContent className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
                <Lock aria-hidden="true" className="size-4 shrink-0" /> {data.blockedBy}
              </CardContent>
            </Card>
          ) : (
            <PartBillView data={data} />
          )}
        </>
      )}
    </div>
  );
}

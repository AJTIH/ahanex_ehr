import Link from "next/link";
import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Pager } from "@/components/common/pager";
import { InpatientFilters } from "@/features/ip-inpatient/components/inpatient-filters";
import { ipDischargeEntryService } from "@/features/ip-discharge-entry/services/ipDischargeEntryService";
import { DischargeEntryList } from "../components/discharge-entry-list";
import { PendingEntries } from "../components/pending-entries";
import { paths } from "../constants/discharge-entry-constants";

export const metadata = { title: "Discharge entry — Ahanex" };

const first = (v) => (Array.isArray(v) ? v[0] : v);

// The discharge entry desk. By default the discharged patients (with the state of each step); "Admitted patients" lists who can be discharged, with a
// Discharge button; "Pending steps" only the discharged patients whose summary, billing or receipt is still open.
export default async function DischargesPage({ searchParams }) {
  const raw = await searchParams;
  const view = ["admitted", "pending"].includes(first(raw.view)) ? first(raw.view) : "discharged"; // the discharged patients show first
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.DISCHARGE.ACCESS"); // this page
  if (!holdsAnywhere(actor, "IP.DISCHARGE.VIEW")) forbidden();
  const admitted = view === "admitted" ? await ipDischargeEntryService.admitted(actor, { roomId: first(raw.ward), doctorId: first(raw.doctor), q: first(raw.q), page: first(raw.page) }) : null;
  const entries = view !== "admitted" ? await ipDischargeEntryService.entries(actor, { step: view === "pending" ? "open" : "all", page: first(raw.page) }) : null;
  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <h1 className="font-heading text-2xl font-bold tracking-tight">Discharge entry</h1>
        <div className="flex gap-1" role="tablist" aria-label="View">
          <Button asChild size="sm" variant={view === "discharged" ? "default" : "outline"}><Link href={paths.home}>Discharged</Link></Button>
          <Button asChild size="sm" variant={view === "pending" ? "default" : "outline"}><Link href={`${paths.home}?view=pending`}>Pending steps</Link></Button>
          <Button asChild size="sm" variant={view === "admitted" ? "default" : "outline"}><Link href={`${paths.home}?view=admitted`}>Admitted patients</Link></Button>
        </div>
      </header>
      {admitted && (
        <Card size="sm">
          <CardHeader className="border-b">
            <CardTitle>Admitted patients ({admitted.total})</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <InpatientFilters keep={{ view: "admitted" }} searchFirst wardLabel="ward" wardParam="ward" allowNoWard={false} searchPlaceholder="Name, IP no or UHID" stations={admitted.wards} doctors={admitted.doctors} current={{ stationId: admitted.filters.roomId, doctorId: admitted.filters.doctorId, q: admitted.filters.q }} />
            <DischargeEntryList rows={admitted.rows} canEnter={admitted.canEnter} />
            <Pager basePath={paths.home} params={{ view: "admitted", ward: admitted.filters.roomId, doctor: admitted.filters.doctorId, q: admitted.filters.q }} page={admitted.page} pageSize={admitted.pageSize} total={admitted.total} noun="patients" />
          </CardContent>
        </Card>
      )}
      {entries && (
        <Card size="sm">
          <CardHeader className="border-b">
            <CardTitle>{view === "pending" ? "Discharged, with steps still open" : "Discharged patients"} ({entries.total})</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <PendingEntries rows={entries.rows} canReverse={entries.canReverse} />
            <Pager basePath={paths.home} params={{ view: view === "pending" ? "pending" : undefined }} page={entries.page} pageSize={entries.pageSize} total={entries.total} noun="patients" />
          </CardContent>
        </Card>
      )}
    </div>
  );
}

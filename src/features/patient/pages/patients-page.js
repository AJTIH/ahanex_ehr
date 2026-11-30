import Link from "next/link";
import { forbidden } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BackButton } from "@/components/common/back-button";
import { Pager } from "@/components/common/pager";
import { SearchFilter } from "@/components/common/search-filter";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { patientService } from "@/features/patient/services/patientService";
import { PatientsTable } from "../components/patients-table";
import { PatientStatusTabs } from "../components/patient-status-tabs";

export const metadata = { title: "Patients — Ahanex" };

const STATUSES = ["active", "inactive", "all"];
const first = (value) => (Array.isArray(value) ? value[0] : value);

// The Patients list: one search box (UHID, mobile or name), an Active / Inactive / All choice and one bounded page of results.
// Everything is a server query driven by the URL; with no search text it shows the newest registrations.
export default async function PatientsPage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "PATIENT.ACCESS"); // the menu itself
  const params = (await searchParams) ?? {};
  const q = String(first(params.q) ?? "").trim().slice(0, 60);
  const status = STATUSES.includes(first(params.status)) ? first(params.status) : "active";
  const page = first(params.page);

  let result = { items: [], total: 0, page: 1, pageSize: 25 };
  let searchProblem = null;
  try {
    // View right and campus are checked in the service. A search that is too short comes back as a message, not a crash.
    result = await patientService.search(actor, { q, status, page });
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    if (error?.code === "VALIDATION_ERROR") searchProblem = error.message;
    else throw error;
  }
  const canAdd = holdsAnywhere(actor, "PATIENT.ADD") && holdsAnywhere(actor, "PATIENT.REGISTER.ACCESS"); // the button leads to a page of its own
  const canOpen = holdsAnywhere(actor, "PATIENT.RECORD.ACCESS");
  const keep = { q, status: status === "active" ? "" : status };
  const searching = q !== "" || status !== "active";

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <BackButton href="/clinic" label="Back to Clinic" />
          <div className="flex flex-col gap-0.5">
            <h1 className="font-heading text-2xl font-bold tracking-tight">Patients</h1>
            <p className="text-sm text-muted-foreground">Search by UHID, mobile number or name. Without a search the newest registrations are shown.</p>
          </div>
        </div>
        {canAdd && (
          <Button asChild>
            <Link href="/clinic/registration">
              <Plus />
              <span className="max-sm:sr-only">Register patient</span>
            </Link>
          </Button>
        )}
      </header>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <SearchFilter initial={q} placeholder="UHID, mobile or name" label="Search patients" keep={{ status: keep.status }} />
        <PatientStatusTabs basePath="/clinic/patients" status={status} q={q} />
      </div>

      {searchProblem && (
        <p role="alert" className="text-sm text-destructive">
          {searchProblem}
        </p>
      )}

      <PatientsTable canOpen={canOpen} items={result.items} emptyMessage={searching ? "No patients match this search." : "No patients registered yet."} />

      <Pager basePath="/clinic/patients" params={keep} page={result.page} pageSize={result.pageSize} total={result.total} noun="patients" />
    </div>
  );
}

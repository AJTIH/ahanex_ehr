import { forbidden } from "next/navigation";
import { Lock } from "lucide-react";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { Card, CardContent } from "@/components/ui/card";
import { PatientBand } from "@/features/ip-service/components/patient-band";
import { ServiceLookup } from "@/features/ip-service/components/service-lookup";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { ipAdvanceService } from "@/features/ip-advance/services/ipAdvanceService";
import { AdvanceForm } from "../components/advance-form";
import { AdvanceList } from "../components/advance-list";

export const metadata = { title: "IP advance — Ahanex" };

const first = (v) => (Array.isArray(v) ? v[0] : v);

// One figure of the account, the colour saying what it means (green = in hand, amber = still owed).
function Tile({ label, value, hint, tone = "text-foreground" }) {
  return (
    <Card size="sm">
      <CardContent className="flex flex-col gap-0.5">
        <span className="text-xs text-muted-foreground">{label}</span>
        <span className={`font-heading text-2xl font-bold tabular-nums ${tone}`}>{formatRupees(value)}</span>
        <span className="text-xs text-muted-foreground">{hint}</span>
      </CardContent>
    </Card>
  );
}

// The IP advance desk. Type the patient number (IP no or UHID): the patient, the account, the advance form and the advances taken open on this screen.
export default async function AdvancesPage({ searchParams }) {
  const raw = await searchParams;
  const number = String(first(raw.patient) ?? "").trim();
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.ADVANCE.ACCESS"); // this page
  if (!holdsAnywhere(actor, "IP.ADVANCE.VIEW")) forbidden();
  const data = number ? await ipAdvanceService.byNumber(actor, number) : null;
  const balance = data?.found ? Number(data.account.balance) : 0;
  return (
    <div className="flex flex-col gap-3">
      {!data?.found && (
        <header className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">IP advance</h1>
          <p className="text-sm text-muted-foreground">Take the advance for an admitted patient on one receipt. Enter the patient number (IP no or UHID).</p>
        </header>
      )}
      <ServiceLookup key={number} initial={number} />
      {number && data && !data.found && (
        <Card size="sm">
          <CardContent className="py-6 text-center text-sm text-muted-foreground">No admitted patient has the number <span className="font-mono">{number}</span>. Check the IP number or UHID; a discharged patient cannot take an advance.</CardContent>
        </Card>
      )}
      {data?.found && (
        <>
          <PatientBand patient={data.patient} />
          <div className="grid gap-3 sm:grid-cols-3">
            <Tile label="Advances collected" value={data.account.advance} hint="Counted against the bill" tone="text-chart-2" />
            <Tile label="Bill so far" value={data.account.netPayable} hint="Charges less discount" />
            <Tile
              label={balance < 0 ? "Credit with the patient" : "Still to pay"}
              value={Math.abs(balance).toFixed(2)}
              hint={balance < 0 ? "More has been received than billed" : "Bill less everything received"}
              tone={balance < 0 ? "text-chart-2" : balance > 0 ? "text-chart-3" : "text-foreground"}
            />
          </div>
          {data.canTake ? (
            <AdvanceForm key={data.patient.admissionId} admissionId={data.patient.admissionId} />
          ) : (
            <Card size="sm">
              <CardContent className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
                <Lock aria-hidden="true" className="size-4 shrink-0" /> {data.blockedBy ?? "You can view the advances of this admission but not take one."}
              </CardContent>
            </Card>
          )}
          <AdvanceList advances={data.advances} rights={data.rights} />
        </>
      )}
    </div>
  );
}

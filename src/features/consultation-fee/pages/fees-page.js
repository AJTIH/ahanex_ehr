import Link from "next/link";
import { forbidden } from "next/navigation";
import { Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { BackButton } from "@/components/common/back-button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { feeService } from "@/features/consultation-fee/services/feeService";
import { FEE_TYPES, feesPath } from "../constants/fee-constants";
import { formatRupees } from "../rules/format-rupees";
import { FeeTypeTabs } from "../components/fee-type-tabs";

export const metadata = { title: "Consultation fees — Ahanex" };

const STATE = {
  CURRENT: <Badge variant="outline" className="border-transparent bg-chart-2/15 text-chart-2">In force</Badge>,
  SCHEDULED: <Badge variant="outline" className="border-transparent bg-chart-3/15 text-chart-3">Starts later</Badge>,
  SUPERSEDED: <Badge variant="outline" className="border-transparent bg-muted text-muted-foreground">Replaced</Badge>,
};
const dmy = (iso) => iso.split("-").reverse().join("/");

// The fee master: every fee row with its state as of today. Rows are never edited; a change is a new row from a date.
export default async function FeesPage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "CLINIC.FEE.ACCESS"); // the menu itself
  const params = (await searchParams) ?? {};
  const type = Array.isArray(params.type) ? params.type[0] : params.type;

  let result;
  try {
    result = await feeService.list(actor, { feeType: type }); // View right and campus checked in the service; an unknown type shows all
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canAdd = holdsAnywhere(actor, "CLINIC.FEE.ADD");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <BackButton href="/clinic" label="Back to Clinic" />
          <div className="flex flex-col gap-0.5">
            <h1 className="font-heading text-2xl font-bold tracking-tight">Consultation fees</h1>
            <p className="text-sm text-muted-foreground">The registration and consultation fees. A fee is never edited: set a new one from a date and the old one stays as history.</p>
          </div>
        </div>
        {canAdd && (
          <Button asChild>
            <Link href={`${feesPath}/new${result.feeType ? `?type=${result.feeType}` : ""}`}>
              <Plus />
              <span className="max-sm:sr-only">Set fee</span>
            </Link>
          </Button>
        )}
      </header>

      <FeeTypeTabs feeType={result.feeType} />

      <div className="rounded-lg border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Fee</TableHead>
              <TableHead>Doctor</TableHead>
              <TableHead className="max-sm:hidden">Patient category</TableHead>
              <TableHead className="text-right">Amount</TableHead>
              <TableHead>Starts on</TableHead>
              <TableHead>State</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.items.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="h-24 text-center text-muted-foreground">
                  No fees set yet. Registration and visits cannot be booked until a fee is set.
                </TableCell>
              </TableRow>
            ) : (
              result.items.map((f) => (
                <TableRow key={f.id} className={f.state === "SUPERSEDED" ? "text-muted-foreground" : undefined}>
                  <TableCell className="font-medium">{FEE_TYPES[f.feeType].short}</TableCell>
                  <TableCell>{f.feeType === "REGISTRATION" ? "—" : (f.doctorName ?? "All doctors")}</TableCell>
                  <TableCell className="max-sm:hidden">{f.categoryName ?? "All categories"}</TableCell>
                  <TableCell className="text-right font-mono">{formatRupees(f.amount)}</TableCell>
                  <TableCell>{dmy(f.effectiveFrom)}</TableCell>
                  <TableCell>{STATE[f.state]}</TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

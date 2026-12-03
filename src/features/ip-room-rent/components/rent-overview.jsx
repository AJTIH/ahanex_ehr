"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Calculator } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError, notifySaved, notifyWarning } from "@/lib/notify";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";
import { generateAllRentAction } from "../actions/room-rent-actions";
import { LABELS } from "../constants/room-rent-constants";

const dmy = (iso) => (iso ? iso.split("-").reverse().join("/") : null);
const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

// The admissions that stand with the room rent charged so far; "Work out room rent" does it for all of them (nothing is charged twice).
export function RentOverview({ admissions, canRun }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState(null);

  function run() {
    setMessage(null);
    startTransition(async () => {
      try {
        const r = await unwrapAction(generateAllRentAction());
        notifySaved({ entity: "room rent", name: `${r.added} line${r.added === 1 ? "" : "s"} added for ${r.admissions} admission${r.admissions === 1 ? "" : "s"}`, isEdit: false });
        if (r.problems.length) {
          const text = r.problems.map((p) => `${p.ipNo}: ${p.error ?? `${p.missing} period${p.missing === 1 ? "" : "s"} without a rate`}`).join("; ");
          setMessage(text);
          notifyWarning("Some admissions need attention", text);
        }
        router.refresh();
      } catch (error) {
        notifyError("Couldn't work out the room rent", error?.message);
      }
    });
  }

  return (
    <div className="flex flex-col gap-3">
      {canRun && (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" onClick={run} disabled={pending}>
            <Calculator /> {pending ? "Working out..." : "Work out room rent now"}
          </Button>
          <span className="text-xs text-muted-foreground">Adds the days not charged yet for every admission that stands. A day already charged is never charged again.</span>
        </div>
      )}
      {message && (
        <p role="status" className="rounded-md border border-chart-3/50 bg-chart-3/10 px-3 py-2 text-sm text-chart-3">
          {message}. Set the missing rates under Room tariff, then work it out again.
        </p>
      )}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>IP no</TableHead>
            <TableHead>Patient</TableHead>
            <TableHead className="max-md:hidden">Admitted</TableHead>
            <TableHead className="max-lg:hidden">Payment</TableHead>
            <TableHead className="text-right">Charged</TableHead>
            <TableHead className="max-md:hidden">Charged up to</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {admissions.length === 0 && (
            <TableRow>
              <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">
                No admission stands.
              </TableCell>
            </TableRow>
          )}
          {admissions.map((a) => (
            <TableRow key={a.id}>
              <TableCell>
                <Link href={`/ip/admissions/${a.id}/rent`} className="font-mono font-medium underline-offset-2 hover:underline">
                  {a.ipNo}
                </Link>
              </TableCell>
              <TableCell>
                {a.patientName}
                <span className="block font-mono text-xs text-muted-foreground">{a.uhid}</span>
              </TableCell>
              <TableCell className="text-xs max-md:hidden">{when(a.admittedAt)}</TableCell>
              <TableCell className="max-lg:hidden">{LABELS.payer[a.insuranceType] ?? a.insuranceType}</TableCell>
              <TableCell className="text-right tabular-nums">{formatRupees(a.charged)}</TableCell>
              <TableCell className="max-md:hidden">{dmy(a.lastDate) ?? <span className="text-muted-foreground">Nothing yet</span>}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

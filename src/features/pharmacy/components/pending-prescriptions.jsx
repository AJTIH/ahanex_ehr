"use client";

import Link from "next/link";
import { PackageOpen, Pill, Printer } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

const dmy = (iso) => iso.split("-").reverse().join("/");

// The medicines the doctors prescribed in the consultation that are not fully dispensed yet, one block per patient. "Open" loads the patient on the
// counter below, where the prescription lists each medicine to dispense (batches earliest expiry first).
//   pending: pharmacyService.formOptions().pending    onOpen(group)
export function PendingPrescriptions({ pending, onOpen, canPrint = false }) {
  return (
    <Card size="sm">
      <CardHeader className="border-b">
        <CardTitle className="flex items-center gap-2">
          <Pill className="size-4" aria-hidden="true" /> Pending medicine requests
          {pending.length > 0 && <Badge variant="secondary">{pending.length}</Badge>}
        </CardTitle>
        <CardDescription>Prescribed by the doctors in the consultation and not fully dispensed yet (last 30 days).</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col divide-y">
        {pending.length === 0 && <p className="text-sm text-muted-foreground">No pending medicine requests.</p>}
        {pending.map((g) => (
          <div key={g.patientId} className="flex flex-col gap-1.5 py-2 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:gap-3">
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <p className="text-sm">
                <span className="font-mono">{g.uhid}</span> <span className="font-medium">{g.patientName}</span>
                <span className="text-muted-foreground"> · {dmy(g.visitDate)} · {g.doctorName}</span>
              </p>
              <ul className="flex flex-wrap gap-x-4 gap-y-0.5 text-sm">
                {g.lines.map((l) => (
                  <li key={l.prescriptionId}>
                    {l.medicineName}
                    <span className="text-muted-foreground"> {l.remaining != null ? `× ${l.remaining}` : ""}</span>
                    {!l.itemId && <Badge variant="outline" className="ml-1">Not in stock list</Badge>}
                  </li>
                ))}
              </ul>
            </div>
            <div className="flex flex-wrap gap-1.5 sm:flex-col sm:items-stretch">
              <Button type="button" size="sm" variant="outline" onClick={() => onOpen(g)}>
                <PackageOpen /> Open
              </Button>
              {canPrint && (
                <Button asChild size="sm" variant="ghost">
                  <Link href={`/clinic/prescriptions/${g.visitId}?from=pharmacy`} target="_blank" rel="noopener">
                    <Printer /> Prescription
                  </Link>
                </Button>
              )}
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

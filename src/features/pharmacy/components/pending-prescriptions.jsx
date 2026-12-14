"use client";

import { useState } from "react";
import Link from "next/link";
import { PackageOpen, Pill, Printer } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const dmy = (iso) => iso.split("-").reverse().join("/");

// The medicines the doctors prescribed in a consultation that are not fully dispensed yet, one table row per consultation. "Open" puts the patient on
// the counter and loads every prescribed medicine onto the sale (batches earliest expiry first).
//   pending: pharmacyService.formOptions().pending    onOpen(group)
export function PendingPrescriptions({ pending, onOpen, canPrint = false }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="outline" size="sm" className="h-7 gap-1 px-2 text-xs" onClick={() => setOpen(true)}>
        <Pill /> Pending requests
        <Badge variant={pending.length > 0 ? "default" : "secondary"}>{pending.length}</Badge>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-5xl">
          <DialogHeader>
            <DialogTitle>Pending medicine requests</DialogTitle>
          </DialogHeader>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-8">#</TableHead>
                <TableHead className="w-28">UHID</TableHead>
                <TableHead className="w-40">Patient</TableHead>
                <TableHead className="w-24">Visit date</TableHead>
                <TableHead className="w-36">Doctor</TableHead>
                <TableHead>Medicines</TableHead>
                <TableHead className="w-36" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {pending.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">
                    No pending medicine requests.
                  </TableCell>
                </TableRow>
              )}
              {pending.map((g, index) => (
                <TableRow key={g.consultationId}>
                  <TableCell className="tabular-nums text-muted-foreground">{index + 1}</TableCell>
                  <TableCell className="font-mono text-xs">{g.uhid}</TableCell>
                  <TableCell className="font-medium">{g.patientName}</TableCell>
                  <TableCell className="tabular-nums">{dmy(g.visitDate)}</TableCell>
                  <TableCell>{g.doctorName}</TableCell>
                  <TableCell className="whitespace-normal">
                    <ul className="flex flex-col gap-0.5">
                      {g.lines.map((l) => (
                        <li key={l.prescriptionId}>
                          {l.medicineName}
                          <span className="text-muted-foreground"> {l.remaining != null ? `× ${l.remaining}` : ""}</span>
                          {!l.itemId && <Badge variant="outline" className="ml-1">Not in stock list</Badge>}
                        </li>
                      ))}
                    </ul>
                  </TableCell>
                  <TableCell>
                    <div className="flex justify-end gap-1">
                      <Button type="button" size="sm" variant="outline" onClick={() => { onOpen(g); setOpen(false); }}>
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
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </DialogContent>
      </Dialog>
    </>
  );
}

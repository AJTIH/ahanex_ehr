"use client";

import { useEffect, useState, useTransition } from "react";
import { Plus } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { prescriptionsForPatientAction } from "../actions/pharmacy-actions";

const dmy = (iso) => iso.split("-").reverse().join("/");
const dash = <span className="text-muted-foreground">—</span>;

// The prescriptions of the patient that can still be dispensed (consultations completed in the last 30 days), medicine by medicine.
//   patientId       the patient found on the sale
//   dispensing      { [prescriptionId]: true } for the lines already added to the sale (so they are not added twice)
//   stockOf(itemId) how many units can be sold now (0 = none), from the sale screen's stock
//   onDispense(consultationId, line)   adds the line to the sale
export function PrescriptionPanel({ patientId, dispensing, stockOf, onDispense }) {
  const [groups, setGroups] = useState(null);
  const [error, setError] = useState(null);
  const [, startTransition] = useTransition();

  useEffect(() => {
    let live = true;
    startTransition(async () => {
      try {
        const result = await unwrapAction(prescriptionsForPatientAction(patientId));
        if (live) {
          setGroups(result);
          setError(null);
        }
      } catch (e) {
        if (live) setError(e?.message ?? "The prescriptions could not be loaded.");
      }
    });
    return () => {
      live = false;
    };
  }, [patientId]);

  return (
    <Card size="sm">
      <CardHeader className="border-b">
        <CardTitle>Prescriptions</CardTitle>
        <CardDescription>Medicines prescribed in the last 30 days. Add a line to dispense it; the batches are chosen earliest expiry first.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {!groups && !error && <p className="text-sm text-muted-foreground">Loading the prescriptions...</p>}
        {groups?.length === 0 && <p className="text-sm text-muted-foreground">No prescription in the last 30 days. Use a counter sale for anything else.</p>}
        {groups?.map((g) => (
          <div key={g.consultationId} className="flex flex-col gap-1">
            <p className="text-sm font-medium">
              {dmy(g.visitDate)} <span className="font-normal text-muted-foreground">· {g.doctorName} · {g.visitNo}</span>
            </p>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Medicine</TableHead>
                  <TableHead className="max-md:hidden">Dose / frequency / duration</TableHead>
                  <TableHead className="text-right">Prescribed</TableHead>
                  <TableHead className="text-right">Left</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {g.lines.map((l) => {
                  const inStock = l.itemId ? stockOf(l.itemId) : 0;
                  const done = l.remaining === 0;
                  const added = Boolean(dispensing[l.prescriptionId]);
                  const why = !l.itemId ? "Not in the stock list" : done ? "Fully dispensed" : added ? "Added" : inStock === 0 ? "Out of stock" : null;
                  return (
                    <TableRow key={l.prescriptionId}>
                      <TableCell className="font-medium">{l.medicineName}</TableCell>
                      <TableCell className="max-md:hidden">{[l.dose, l.frequency, l.duration].filter(Boolean).join(" · ") || dash}</TableCell>
                      <TableCell className="text-right tabular-nums">{l.quantity ?? dash}</TableCell>
                      <TableCell className="text-right tabular-nums">{l.remaining ?? dash}</TableCell>
                      <TableCell>
                        <div className="flex justify-end">
                          {why ? (
                            <Badge variant="outline">{why}</Badge>
                          ) : (
                            <Button type="button" size="sm" variant="outline" onClick={() => onDispense(g.consultationId, l)}>
                              <Plus /> Dispense
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

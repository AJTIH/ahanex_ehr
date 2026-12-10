"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LABELS } from "../constants/medicine-constants";
import { AdministerDialog } from "./medicine-dialogs";

const DOSE_TONE = { PENDING: "bg-chart-3/20 text-chart-3", GIVEN: "bg-chart-2/15 text-chart-2", NOT_GIVEN: "bg-destructive/15 text-destructive dark:text-stone-100", HELD: "bg-chart-4/15 text-chart-4", REFUSED: "bg-destructive/15 text-destructive dark:text-stone-100", CANCELLED: "bg-muted text-muted-foreground" };
const clinicDay = (iso) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
const clock = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso));

// The day a dose belongs to: when it was due; an as-needed dose, when it was given.
const doseDay = (d) => clinicDay(d.asNeeded ? (d.actualAt ?? d.scheduledAt) : d.scheduledAt);

// The medication chart of one admission for one day: a row per medicine, the doses of that day across it, each with its status. A due dose can be recorded
// by a user who holds the right. `data`: ipMedicineService.forAdmission(); `date`: "YYYY-MM-DD".
export function MedicationChart({ data, date }) {
  const { admission, doses, rights, today } = data;
  const [recording, setRecording] = useState(null);
  const ofDay = doses.filter((d) => doseDay(d) === date);
  const overdue = doses.filter((d) => d.status === "PENDING" && !d.asNeeded && doseDay(d) < today).length;

  const rows = new Map();
  for (const d of [...ofDay].sort((a, b) => String(a.scheduledAt).localeCompare(String(b.scheduledAt)))) {
    const row = rows.get(d.orderId) ?? { orderId: d.orderId, itemName: d.itemName, dose: d.dose, route: d.route, doses: [] };
    row.doses.push(d);
    rows.set(d.orderId, row);
  }

  return (
    <Card size="sm">
      <CardHeader className="border-b">
        <CardTitle>Doses of the day</CardTitle>
        {overdue > 0 && <Badge variant="outline" className="border-transparent bg-destructive/15 text-destructive dark:text-stone-100">{overdue} overdue before today</Badge>}
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Medicine</TableHead>
              <TableHead>Doses</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.size === 0 && (
              <TableRow>
                <TableCell colSpan={2} className="py-6 text-center text-muted-foreground">
                  No dose on this day.
                </TableCell>
              </TableRow>
            )}
            {[...rows.values()].map((row) => (
              <TableRow key={row.orderId}>
                <TableCell className="align-top font-medium">
                  {row.itemName}
                  <span className="block text-xs font-normal text-muted-foreground">
                    {row.dose} · {LABELS.route[row.route] ?? row.route}
                  </span>
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1.5">
                    {row.doses.map((d) => {
                      const text = `${d.asNeeded ? "As needed" : clock(d.scheduledAt)} · ${LABELS.dose[d.status]}`;
                      const tone = `inline-flex items-center rounded-md px-2 py-1 text-xs ${DOSE_TONE[d.status]}`;
                      return d.status === "PENDING" && rights.give ? (
                        <button key={d.id} type="button" className={`${tone} cursor-pointer ring-1 ring-current hover:opacity-80`} title="Record this dose" onClick={() => setRecording(d)}>
                          {text}
                        </button>
                      ) : (
                        <span key={d.id} className={tone} title={d.remarks ?? undefined}>
                          {text}
                          {d.administeredByName ? ` · ${d.administeredByName}` : ""}
                        </span>
                      );
                    })}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
      {recording && <AdministerDialog admission={admission} dose={recording} today={today} onClose={() => setRecording(null)} />}
    </Card>
  );
}

"use client";

import { useMemo } from "react";
import Link from "next/link";
import { ClipboardList, Plus, Printer } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { REQUEST_SCHEDULE_LABELS } from "@/features/consultation/constants/consultation-constants";

const dmy = (iso) => iso.split("-").reverse().join("/");

// The procedures the doctors requested in the consultation that are not billed yet, one block per patient. "Add to bill" puts the patient and the
// procedures on the bill below (nothing is saved until "Save bill"); billing them marks the requests billed, and cancelling that bill puts them back.
//   pending: billService.formOptions().pending    usedIds: request ids already on the bill being made    onUse(group)
export function PendingRequests({ pending, usedIds, onUse, canPrint = false }) {
  const groups = useMemo(() => {
    const byPatient = new Map();
    for (const r of pending) {
      if (!byPatient.has(r.patientId)) byPatient.set(r.patientId, { patientId: r.patientId, uhid: r.uhid, patientName: r.patientName, requests: [] });
      byPatient.get(r.patientId).requests.push(r);
    }
    return [...byPatient.values()];
  }, [pending]);

  return (
    <Card size="sm">
      <CardHeader className="border-b">
        <CardTitle className="flex items-center gap-2">
          <ClipboardList className="size-4" aria-hidden="true" /> Pending procedure and investigation requests
          {pending.length > 0 && <Badge variant="secondary">{pending.length}</Badge>}
        </CardTitle>
        <CardDescription>Procedures and investigations requested by the doctors in the consultation and not billed yet (last 30 days).</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col divide-y">
        {groups.length === 0 && <p className="text-sm text-muted-foreground">No pending requests.</p>}
        {groups.map((g) => {
          const open = g.requests.filter((r) => !usedIds.has(r.id));
          return (
            <div key={g.patientId} className="flex flex-col gap-1.5 py-2 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:gap-3">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <p className="text-sm">
                  <span className="font-mono">{g.uhid}</span> <span className="font-medium">{g.patientName}</span>
                </p>
                <ul className="flex flex-col gap-0.5 text-sm">
                  {g.requests.map((r) => (
                    <li key={r.id} className={usedIds.has(r.id) ? "text-muted-foreground line-through" : undefined}>
                      <span className="font-medium">{r.procedureName}</span>{r.kind === "INVESTIGATION" && <Badge variant="outline" className="ml-1">Investigation</Badge>}
                      <span className="text-muted-foreground">
                        {" "}· {REQUEST_SCHEDULE_LABELS[r.schedule] ?? r.schedule}
                        {r.sessions ? ` · ${r.sessions} ${r.sessions === 1 ? "day/session" : "days/sessions"}` : ""}
                        {r.instructions ? ` · ${r.instructions}` : ""} · {dmy(r.visitDate)} · {r.doctorName}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="flex flex-wrap gap-1.5 sm:flex-col sm:items-stretch">
                <Button type="button" size="sm" variant="outline" disabled={open.length === 0} onClick={() => onUse({ ...g, requests: open })}>
                  <Plus /> Add to bill
                </Button>
                {canPrint && [...new Map(g.requests.map((r) => [r.visitId, r.visitDate])).entries()].map(([visitId, visitDate]) => (
                  <Button key={visitId} asChild size="sm" variant="ghost">
                    <Link href={`/clinic/prescriptions/${visitId}?from=billing`} target="_blank" rel="noopener">
                      <Printer /> Prescription {dmy(visitDate)}
                    </Link>
                  </Button>
                ))}
              </div>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}

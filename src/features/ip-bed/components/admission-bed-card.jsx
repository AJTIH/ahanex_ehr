"use client";

import { useState } from "react";
import { ArrowRightLeft, BedDouble } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { BED_LABELS, RELEASE_REASONS } from "../constants/ip-bed-constants";
import { AllocateDialog, TransferDialog } from "./bed-dialogs";

const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
const place = (s) => `${s.buildingName} / ${s.floorName} / ${s.roomName} · bed ${s.bedNo}`;

// The bed of an admission: where the patient lies now (Allocate when none, Transfer to move) and where the patient lay before.
//   admission: { id, ipNo, patientName, standing }    bed: ipBedService.forAdmission()    canAllocate: the user holds IP.BEDALLOC.ADD
export function AdmissionBedCard({ admission, bed, canAllocate }) {
  const [dialog, setDialog] = useState(null);
  return (
    <Card size="sm">
      <CardHeader className="border-b">
        <CardTitle className="flex items-center gap-2">
          <BedDouble className="size-4" aria-hidden="true" /> Bed
        </CardTitle>
        {admission.standing && canAllocate && (
          <div className="ml-auto">
            {bed.current ? (
              <Button type="button" variant="outline" size="sm" onClick={() => setDialog("transfer")}>
                <ArrowRightLeft /> Transfer
              </Button>
            ) : (
              <Button type="button" size="sm" onClick={() => setDialog("allocate")}>
                Allocate a bed
              </Button>
            )}
          </div>
        )}
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        {bed.current ? (
          <p>
            <span className="font-medium">{place(bed.current)}</span> · {BED_LABELS.category[bed.current.category] ?? bed.current.category}
            <span className="block text-xs text-muted-foreground">Since {when(bed.current.allocatedAt)}</span>
          </p>
        ) : (
          <p className="text-muted-foreground">{admission.standing ? "No bed allocated yet." : "No bed."}</p>
        )}
        {bed.stays.filter((s) => s.releasedAt).length > 0 && (
          <div className="flex flex-col gap-1">
            <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Earlier beds</p>
            <ul className="flex flex-col divide-y">
              {bed.stays
                .filter((s) => s.releasedAt)
                .map((s) => (
                  <li key={s.id} className="py-1.5 first:pt-0 last:pb-0">
                    {place(s)} · {BED_LABELS.category[s.category] ?? s.category}
                    <span className="block text-xs text-muted-foreground">
                      {when(s.allocatedAt)} to {when(s.releasedAt)} · {RELEASE_REASONS[s.releaseReason] ?? s.releaseReason}
                      {s.note ? ` · ${s.note}` : ""}
                    </span>
                  </li>
                ))}
            </ul>
          </div>
        )}
      </CardContent>
      {dialog === "allocate" && <AllocateDialog fixedAdmission={admission} onClose={() => setDialog(null)} />}
      {dialog === "transfer" && <TransferDialog admission={admission} onClose={() => setDialog(null)} />}
    </Card>
  );
}

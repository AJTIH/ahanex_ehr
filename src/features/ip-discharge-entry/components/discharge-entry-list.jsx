"use client";

import { useState } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ageSexText } from "@/features/patient/rules/patient-normalize";
import { DischargeModal } from "./discharge-modal";

const admittedOn = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium" }).format(new Date(iso));
const initials = (name) => String(name ?? "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");

// Every admitted patient; the last column's Discharge button opens the discharge entry.   rows: ipDischargeEntryService.admitted().rows
export function DischargeEntryList({ rows, canEnter }) {
  const [open, setOpen] = useState(null);
  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead>IP no</TableHead>
            <TableHead>UHID</TableHead>
            <TableHead>Ward / bed</TableHead>
            <TableHead>Doctor</TableHead>
            <TableHead>Admitted</TableHead>
            <TableHead className="w-32 text-right">Discharge</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 && (
            <TableRow>
              <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">No admitted patient matches.</TableCell>
            </TableRow>
          )}
          {rows.map((r) => (
            <TableRow key={r.admissionId}>
              <TableCell>
                <div className="flex items-center gap-2">
                  <Avatar className="size-9">
                    {r.photoFileName && <AvatarImage src={`/api/patients/${r.patientId}/photo?v=${encodeURIComponent(r.photoFileName)}`} alt="" />}
                    <AvatarFallback className="bg-primary/10 text-xs font-semibold text-primary">{initials(r.patientName)}</AvatarFallback>
                  </Avatar>
                  <div className="min-w-0">
                    <div className="font-medium">{r.patientName}</div>
                    <div className="text-xs text-muted-foreground">{ageSexText(r)}</div>
                  </div>
                </div>
              </TableCell>
              <TableCell className="font-mono">{r.ipNo}</TableCell>
              <TableCell className="font-mono">{r.uhid}</TableCell>
              <TableCell>
                {r.roomName ?? <Badge variant="outline">No bed</Badge>}
                {r.bedNo && <div className="text-xs text-muted-foreground">Bed {r.bedNo}</div>}
              </TableCell>
              <TableCell>{r.consultantDoctorName}</TableCell>
              <TableCell>{admittedOn(r.admittedAt)}</TableCell>
              <TableCell className="text-right">
                <Button type="button" size="sm" onClick={() => setOpen(r)}>Discharge</Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {open && <DischargeModal row={open} canEnter={canEnter} onClose={() => setOpen(null)} />}
    </>
  );
}

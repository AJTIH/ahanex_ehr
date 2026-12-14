"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ageSexText } from "@/features/patient/rules/patient-normalize";
import { paths } from "../constants/admission-list-constants";

const admittedOn = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium" }).format(new Date(iso));

const initials = (name) => String(name ?? "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");

// The admitted patients; a click anywhere on a row opens the patient. The name is a link, for the keyboard. A row may carry its own `href`
// (another screen that works patient by patient); without one it opens the Admission list patient page.
export function AdmissionTable({ rows }) {
  const router = useRouter();
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Name</TableHead>
          <TableHead>IP no</TableHead>
          <TableHead>UHID</TableHead>
          <TableHead>Ward / bed</TableHead>
          <TableHead>Doctor</TableHead>
          <TableHead>Admitted</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.length === 0 && (
          <TableRow>
            <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">No admitted patient matches.</TableCell>
          </TableRow>
        )}
        {rows.map((r) => (
          <TableRow key={r.admissionId} className="cursor-pointer" onClick={() => router.push(r.href ?? paths.patient(r.admissionId))}>
            <TableCell>
              <div className="flex items-center gap-2">
                <Avatar className="size-9">
                  {r.photoFileName && <AvatarImage src={`/api/patients/${r.patientId}/photo?v=${encodeURIComponent(r.photoFileName)}`} alt="" />}
                  <AvatarFallback className="bg-primary/10 text-xs font-semibold text-primary">{initials(r.patientName)}</AvatarFallback>
                </Avatar>
                <div className="min-w-0">
                  <Link href={r.href ?? paths.patient(r.admissionId)} className="font-medium hover:text-primary hover:underline" onClick={(e) => e.stopPropagation()}>
                    {r.patientName}
                  </Link>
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
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

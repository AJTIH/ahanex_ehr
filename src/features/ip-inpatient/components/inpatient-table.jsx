import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ageSexText } from "@/features/patient/rules/patient-normalize";
import { paths } from "../constants/ip-inpatient-constants";

const admittedOn = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium" }).format(new Date(iso));

// The admitted patients, one row each; the patient's name opens the patient file.
export function InpatientTable({ rows }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Patient</TableHead>
          <TableHead>IP no</TableHead>
          <TableHead>Bed</TableHead>
          <TableHead>Nursing station</TableHead>
          <TableHead>Doctor</TableHead>
          <TableHead>Admitted</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.length === 0 && (
          <TableRow>
            <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">
              No admitted patient matches.
            </TableCell>
          </TableRow>
        )}
        {rows.map((r) => (
          <TableRow key={r.admissionId}>
            <TableCell>
              <Link href={paths.file(r.admissionId)} className="font-medium hover:text-primary hover:underline">
                {r.patientName}
              </Link>
              <div className="text-xs text-muted-foreground">
                {r.uhid} · {ageSexText(r)}
              </div>
            </TableCell>
            <TableCell className="font-mono">{r.ipNo}</TableCell>
            <TableCell>{r.bedNo ? `${r.roomName} / bed ${r.bedNo}` : <span className="text-muted-foreground">No bed</span>}</TableCell>
            <TableCell>{r.stationName ?? <Badge variant="outline">No station</Badge>}</TableCell>
            <TableCell>{r.consultantDoctorName}</TableCell>
            <TableCell>
              {admittedOn(r.admittedAt)}
              <div className="text-xs text-muted-foreground">Day {r.dayNo}</div>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

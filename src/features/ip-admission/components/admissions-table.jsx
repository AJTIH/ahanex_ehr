"use client";

import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { DataTable } from "@/components/common/data-table";
import { LABELS, STATUS_LABELS, paths } from "../constants/ip-admission-constants";

const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

const columns = [
  {
    accessorKey: "ipNo",
    header: "IP no",
    cell: ({ row }) => (
      <Link href={paths.admission(row.original.id)} className="font-mono text-sm font-medium underline-offset-2 hover:underline">
        {row.original.ipNo}
      </Link>
    ),
  },
  {
    id: "patient",
    header: "Patient",
    accessorFn: (r) => `${r.patient.fullName} ${r.patient.uhid}`,
    cell: ({ row }) => (
      <div className="flex flex-col">
        <span className="font-medium">{row.original.patient.fullName}</span>
        <span className="font-mono text-xs text-muted-foreground">{row.original.patient.uhid}</span>
      </div>
    ),
  },
  { accessorKey: "admittedAt", header: "Admitted", cell: ({ getValue }) => when(getValue()) },
  { accessorKey: "departmentName", header: "Department", meta: { hideBelow: "md" } },
  { accessorKey: "consultantDoctorName", header: "Consultant", meta: { hideBelow: "lg" } },
  { accessorKey: "admissionType", header: "Type", meta: { hideBelow: "lg" }, cell: ({ getValue }) => LABELS.type[getValue()] ?? getValue() },
  {
    accessorKey: "status",
    header: "Status",
    cell: ({ getValue }) =>
      getValue() === "ADMITTED" ? (
        <Badge variant="outline" className="border-transparent bg-chart-2/15 text-chart-2">{STATUS_LABELS.ADMITTED}</Badge>
      ) : (
        <Badge variant="outline" className="border-transparent bg-muted text-muted-foreground">{STATUS_LABELS[getValue()] ?? getValue()}</Badge>
      ),
  },
];

// The admissions of the campus (newest first); the box searches the IP number, the patient's name and the UHID.
export function AdmissionsTable({ admissions }) {
  return <DataTable columns={columns} data={admissions} searchPlaceholder="Search IP number, patient or UHID" pageSize={15} emptyMessage="No admissions yet." rowHref={(a) => paths.admission(a.id)} />;
}

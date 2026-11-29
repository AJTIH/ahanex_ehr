import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ageInYears } from "@/features/patient/rules/patient-normalize";

const GENDER_LABEL = { MALE: "Male", FEMALE: "Female", OTHER: "Other" };
const HIDE_BELOW = { sm: "max-sm:hidden", md: "max-md:hidden", lg: "max-lg:hidden" };

// "34 y" for a known birth date, "~34 y" when the date was estimated from an age.
function ageLabel(patient, today) {
  const age = ageInYears(patient.dateOfBirth, today);
  return `${patient.dobIsEstimated ? "~" : ""}${age} y`;
}

const registered = (value) => new Date(value).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

// One page of patients, as the server found it. Plain markup: nothing is filtered or sorted in the browser (the list can be
// tens of thousands of patients; the search is a bounded server query).
// canOpen: the user may open the patient record page; without it the UHID and name are plain text.
export function PatientsTable({ items, today = new Date(), emptyMessage, canOpen = true }) {
  return (
    <div className="rounded-lg border bg-card">
      <Table id="patient-table">
        <TableHeader>
          <TableRow>
            <TableHead>UHID</TableHead>
            <TableHead>Name</TableHead>
            <TableHead>Age / gender</TableHead>
            <TableHead className={HIDE_BELOW.sm}>Mobile</TableHead>
            <TableHead className={HIDE_BELOW.md}>Category</TableHead>
            <TableHead className={HIDE_BELOW.lg}>Registered</TableHead>
            <TableHead>Status</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.length === 0 ? (
            <TableRow>
              <TableCell colSpan={7} className="h-24 text-center text-muted-foreground">
                {emptyMessage}
              </TableCell>
            </TableRow>
          ) : (
            items.map((p) => (
              <TableRow key={p.id}>
                <TableCell className="font-mono text-xs">
                  {canOpen ? <Link href={`/clinic/patients/${p.id}`} className="underline-offset-2 hover:underline">{p.uhid}</Link> : p.uhid}
                </TableCell>
                <TableCell className="font-medium">
                  {canOpen ? <Link href={`/clinic/patients/${p.id}`} className="hover:underline">{p.fullName}</Link> : p.fullName}
                </TableCell>
                <TableCell>
                  {ageLabel(p, today)} · {GENDER_LABEL[p.gender] ?? p.gender}
                </TableCell>
                <TableCell className={`font-mono text-xs ${HIDE_BELOW.sm}`}>{p.mobileNo}</TableCell>
                <TableCell className={HIDE_BELOW.md}>{p.categoryName}</TableCell>
                <TableCell className={`text-muted-foreground ${HIDE_BELOW.lg}`}>{registered(p.registeredAt)}</TableCell>
                <TableCell>
                  {p.isActive ? (
                    <Badge variant="outline" className="border-transparent bg-chart-2/15 text-chart-2">
                      <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
                      Active
                    </Badge>
                  ) : (
                    <Badge variant="outline" className="border-transparent bg-muted text-muted-foreground">
                      <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
                      Inactive
                    </Badge>
                  )}
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </div>
  );
}

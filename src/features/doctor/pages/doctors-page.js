import Link from "next/link";
import { forbidden } from "next/navigation";
import { Pencil, Plus } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { BackButton } from "@/components/common/back-button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { doctorService } from "@/features/doctor/services/doctorService";
import { doctorsPath } from "../constants/doctor-constants";

export const metadata = { title: "Doctors — Ahanex" };

const initials = (name) =>
  name
    .replace(/^dr\.?\s+/i, "")
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");

// The doctors of the clinic. A doctor is deactivated, never deleted. The list is bounded by the repository.
export default async function DoctorsPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "CLINIC.DOCTOR.ACCESS"); // the menu itself
  let items;
  try {
    items = await doctorService.list(actor); // View right and campus checked in the service
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canAdd = holdsAnywhere(actor, "CLINIC.DOCTOR.ADD");
  const canEdit = holdsAnywhere(actor, "CLINIC.DOCTOR.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <BackButton href="/clinic" label="Back to Clinic" />
          <div className="flex flex-col gap-0.5">
            <h1 className="font-heading text-2xl font-bold tracking-tight">Doctors</h1>
            <p className="text-sm text-muted-foreground">
              {items.length} {items.length === 1 ? "doctor" : "doctors"} · the doctors who see patients; registration picks from this list.
            </p>
          </div>
        </div>
        {canAdd && (
          <Button asChild>
            <Link href={`${doctorsPath}/new`}>
              <Plus />
              <span className="max-sm:sr-only">Add doctor</span>
            </Link>
          </Button>
        )}
      </header>

      <div className="rounded-lg border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Doctor</TableHead>
              <TableHead className="max-md:hidden">Speciality · Specialization</TableHead>
              <TableHead className="max-lg:hidden">Registration no.</TableHead>
              <TableHead className="max-lg:hidden">Login</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="w-12" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="h-24 text-center text-muted-foreground">
                  No doctors yet — add one to get started.
                </TableCell>
              </TableRow>
            ) : (
              items.map((d) => (
                <TableRow key={d.id}>
                  <TableCell>
                    <div className="flex items-center gap-3">
                      <Avatar className="size-9">
                        {d.photoFileName && <AvatarImage src={`/api/doctors/${d.id}/photo?v=${d.photoFileName}`} alt="" />}
                        <AvatarFallback className="bg-primary/10 text-xs text-primary">{initials(d.fullName)}</AvatarFallback>
                      </Avatar>
                      <div className="flex flex-col">
                        <span className="font-medium">{d.fullName}</span>
                        {d.qualification && <span className="text-xs text-muted-foreground">{d.qualification}</span>}
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="max-md:hidden">{d.speciality ?? "—"}{d.specializationName ? ` · ${d.specializationName}` : ""}</TableCell>
                  <TableCell className="font-mono text-xs max-lg:hidden">{d.registrationNo ?? "—"}</TableCell>
                  <TableCell className="text-xs max-lg:hidden">{d.userUsername ?? "—"}</TableCell>
                  <TableCell>
                    {d.isActive ? (
                      <Badge variant="outline" className="border-transparent bg-chart-2/15 text-chart-2">Active</Badge>
                    ) : (
                      <Badge variant="outline" className="border-transparent bg-muted text-muted-foreground">Inactive</Badge>
                    )}
                  </TableCell>
                  <TableCell>
                    <Button asChild variant="ghost" size="icon-sm" aria-label={`${canEdit ? "Edit" : "View"} ${d.fullName}`}>
                      <Link href={`${doctorsPath}/${d.id}/edit`}>
                        <Pencil />
                      </Link>
                    </Button>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

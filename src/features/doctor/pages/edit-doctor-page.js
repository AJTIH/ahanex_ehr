import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { doctorService } from "@/features/doctor/services/doctorService";
import { DoctorForm } from "../components/doctor-form";
import { doctorsPath } from "../constants/doctor-constants";

export const metadata = { title: "Edit doctor — Ahanex" };

export default async function EditDoctorPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "CLINIC.DOCTOR.ACCESS"); // the menu itself
  const canEdit = holdsAnywhere(actor, "CLINIC.DOCTOR.EDIT");

  let doctor;
  let users = [];
  let options = { specialities: [], specializations: [] };
  try {
    doctor = await doctorService.get(actor, id); // View right and campus checked in the service
    if (canEdit) [users, options] = await Promise.all([doctorService.linkableUsers(actor, doctor.id), doctorService.formOptions(actor)]);
  } catch (error) {
    if (error?.code === "DOCTOR_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  // A read-only viewer still sees which login is linked.
  if (!canEdit && doctor.userId) users = [{ id: doctor.userId, username: doctor.userUsername, displayName: doctor.userDisplayName ?? doctor.userUsername }];

  // A read-only viewer sees the doctor's own choices without being able to list the masters.
  if (!canEdit) {
    options = {
      specialities: doctor.specialityId ? [{ id: doctor.specialityId, name: doctor.speciality, isActive: true }] : [],
      specializations: doctor.specializationId ? [{ id: doctor.specializationId, name: doctor.specializationName, isActive: true }] : [],
    };
  }

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to doctors">
          <Link href={doctorsPath}>
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">{canEdit ? "Edit" : "View"} doctor</h1>
          <p className="text-sm text-muted-foreground">{doctor.fullName}</p>
        </div>
      </header>

      <DoctorForm doctor={doctor} users={users} options={options} readOnly={!canEdit} canEditPhoto={canEdit} />
    </div>
  );
}

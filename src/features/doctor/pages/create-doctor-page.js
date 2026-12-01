import Link from "next/link";
import { forbidden } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { doctorService } from "@/features/doctor/services/doctorService";
import { DoctorForm } from "../components/doctor-form";
import { doctorsPath } from "../constants/doctor-constants";

export const metadata = { title: "Add doctor — Ahanex" };

export default async function CreateDoctorPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "CLINIC.DOCTOR.ACCESS"); // the menu itself
  if (!holdsAnywhere(actor, "CLINIC.DOCTOR.ADD")) forbidden();
  const [users, options] = await Promise.all([doctorService.linkableUsers(actor), doctorService.formOptions(actor)]); // the service checks the right again

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to doctors">
          <Link href={doctorsPath}>
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Add doctor</h1>
          <p className="text-sm text-muted-foreground">Name, qualification and registration number. The photo is added after saving.</p>
        </div>
      </header>

      <DoctorForm users={users} options={options} />
    </div>
  );
}

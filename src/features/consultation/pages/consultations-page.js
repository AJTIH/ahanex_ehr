import { forbidden } from "next/navigation";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { consultationService } from "@/features/consultation/services/consultationService";
import { ConsultationQueue } from "../components/consultation-queue";

export const metadata = { title: "Consultations — Ahanex" };

const dmy = (iso) => iso.split("-").reverse().join("/");

// The doctor's queue of the day. A doctor sees own patients; someone who may only read sees every doctor's.
export default async function ConsultationsPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "OPD.QUEUE.ACCESS"); // this page
  let queue;
  try {
    queue = await consultationService.queue(actor); // View right checked in the service
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }

  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">Consultations</h1>
        <p className="text-sm text-muted-foreground">
          {dmy(queue.date)} · {queue.ownDoctorId ? "Your patients, in the order of the day." : "Every doctor's patients (read only: this login is not linked to a doctor)."}
        </p>
      </header>
      <ConsultationQueue queue={queue} />
    </div>
  );
}

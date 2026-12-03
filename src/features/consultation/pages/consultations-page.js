import { forbidden } from "next/navigation";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { consultationService } from "@/features/consultation/services/consultationService";
import { ConsultationQueue } from "../components/consultation-queue";
import { DayNav } from "@/components/common/day-nav";

export const metadata = { title: "Consultations — Ahanex" };


// The doctor's queue of the day. A doctor sees own patients; someone who may only read sees every doctor's.
export default async function ConsultationsPage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "OPD.QUEUE.ACCESS"); // this page
  const params = (await searchParams) ?? {};
  const first = (v) => (Array.isArray(v) ? v[0] : v);
  let queue;
  try {
    queue = await consultationService.queue(actor, { page: first(params.page), size: first(params.size), date: first(params.date) }); // View right checked in the service
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }

  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-col gap-0.5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Consultations</h1>
          <DayNav basePath="/clinic/consultations" date={queue.date} today={queue.today} size={queue.sized ? queue.pageSize : ""} />
        </div>
        <p className="text-sm text-muted-foreground">
          {queue.ownDoctorId ? "Your patients of the day. You can start a waiting visit today." : "This login is not linked to a doctor, so there are no patients to list."}
        </p>
      </header>
      <ConsultationQueue queue={queue} />
    </div>
  );
}

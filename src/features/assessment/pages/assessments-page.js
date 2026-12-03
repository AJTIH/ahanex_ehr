import { forbidden } from "next/navigation";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { assessmentService } from "@/features/assessment/services/assessmentService";
import { AssessmentQueue } from "../components/assessment-queue";
import { DayNav } from "@/components/common/day-nav";

export const metadata = { title: "Initial assessment — Ahanex" };

// Today's OP visits with the state of each initial assessment.
export default async function AssessmentsPage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "OPD.ASSESS.ACCESS"); // this page
  const params = (await searchParams) ?? {};
  const first = (v) => (Array.isArray(v) ? v[0] : v);
  let queue;
  try {
    queue = await assessmentService.queue(actor, { page: first(params.page), size: first(params.size), date: first(params.date) }); // View right checked in the service
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }

  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="font-heading text-2xl font-bold tracking-tight">Initial assessment</h1>
        <DayNav basePath="/clinic/assessments" date={queue.date} today={queue.today} size={queue.sized ? queue.pageSize : ""} />
      </header>
      <AssessmentQueue queue={queue} />
    </div>
  );
}

import { holdsAnywhere, requireUser } from "@/lib/auth";
import { ModuleLanding } from "@/features/modules/components/module-landing";
import ReportDashboardPage from "@/features/report/pages/report-dashboard-page";

export const metadata = { title: "Clinic — Ahanex" };

// The Clinic home is the dashboard (today at a glance, the week's collection, the reports) for anyone who may see reports;
// everyone else keeps the plain module landing. The dashboard page checks the report right again on the server.
export default async function ClinicPage() {
  const actor = await requireUser();
  if (holdsAnywhere(actor, "RPT.ACCESS")) return <ReportDashboardPage />;
  return <ModuleLanding moduleKey="clinic" phase="Use the menu on the left to open your screens." />;
}

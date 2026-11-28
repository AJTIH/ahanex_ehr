import { PORTFOLIOS } from "../data/sample-task-data";
import { PortfoliosTable } from "../components/portfolios-table";
import { TaskPageHeader } from "../components/task-page-header";

export const metadata = { title: "Portfolios — CHAMS" };

export default function PortfoliosPage() {
  return (
    <div className="flex flex-col gap-5">
      <TaskPageHeader title="Portfolios" description="Groups of projects for management: status, progress and owner at a glance." />
      <PortfoliosTable portfolios={PORTFOLIOS} />
    </div>
  );
}

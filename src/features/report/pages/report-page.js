import { forbidden, notFound } from "next/navigation";
import { Hash, IndianRupee, Clock } from "lucide-react";
import { BackButton } from "@/components/common/back-button";
import { SummaryTiles } from "@/components/common/summary-tiles";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { getReport, reportsPath } from "@/features/report/constants/report-constants";
import { reportService } from "@/features/report/services/reportService";
import { ReportFilters } from "../components/report-filters";
import { formatDate, formatValue } from "../components/report-format";
import { ReportTable } from "../components/report-table";

export async function generateMetadata({ params }) {
  const { report } = await params;
  return { title: `${getReport(report)?.title ?? "Report"} — Ahanex` };
}

const TILE_STYLE = {
  money: { icon: IndianRupee, tone: "text-chart-2 bg-chart-2/10" },
  int: { icon: Hash, tone: "text-chart-1 bg-chart-1/10" },
  text: { icon: Clock, tone: "text-chart-3 bg-chart-3/10" },
};

// One report, for a date range in the query string (or as of now). A range that cannot be used is explained, not guessed.
export default async function ReportPage({ params, searchParams }) {
  const { report: key } = await params;
  if (!getReport(key)) notFound();
  const query = (await searchParams) ?? {};
  const actor = await requireUser();
  await requirePagePermission(actor, "RPT.ACCESS"); // this page

  let result = null;
  let problem = null;
  try {
    result = await reportService.run(actor, key, { from: query.from, to: query.to }); // View right checked in the service
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    if (error?.code === "VALIDATION_ERROR") problem = error.message;
    else throw error;
  }
  const report = getReport(key);
  const canExport = holdsAnywhere(actor, "RPT.EXPORT");

  return (
    <div className="flex flex-col gap-3">
      <header className="flex items-start gap-2">
        <BackButton href={reportsPath} label="Back to the dashboard" />
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">{report.title}</h1>
          <p className="text-sm text-muted-foreground">
            {report.description}
            {result?.from ? ` ${formatDate(result.from)} to ${formatDate(result.to)}.` : ""}
          </p>
        </div>
      </header>

      {report.range && <ReportFilters reportKey={key} from={result?.from ?? query.from ?? ""} to={result?.to ?? query.to ?? ""} canExport={canExport && !problem} />}
      {!report.range && canExport && <ReportFilters reportKey={key} from="" to="" canExport />}

      {problem && (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      )}

      {result && (
        <>
          <SummaryTiles tiles={result.tiles.map((t) => ({ label: t.label, value: formatValue(t.type === "text" ? "text" : t.type, t.value), ...TILE_STYLE[t.type] }))} />
          {result.note && <p className="text-xs text-muted-foreground">{result.note}</p>}
          {result.truncated && <p className="text-sm text-chart-3">Only the first 2000 rows are shown. Narrow the dates to see the rest.</p>}
          {result.totals && result.rows.length > 0 && (
            <p className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
              <span className="font-medium">Total</span>
              {result.columns
                .filter((c) => result.totals[c.key] !== undefined)
                .map((c) => (
                  <span key={c.key}>
                    <span className="text-muted-foreground">{c.label}</span> <span className="font-medium tabular-nums">{formatValue(c.type, result.totals[c.key])}</span>
                  </span>
                ))}
            </p>
          )}
          <ReportTable columns={result.columns} rows={result.rows} />
        </>
      )}
    </div>
  );
}

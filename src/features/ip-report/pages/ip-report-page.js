import { forbidden, notFound } from "next/navigation";
import { Clock, Hash, IndianRupee } from "lucide-react";
import { BackButton } from "@/components/common/back-button";
import { SummaryTiles } from "@/components/common/summary-tiles";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { getIpReport, ipReportsPath } from "@/features/ip-report/constants/ip-report-constants";
import { ipReportService } from "@/features/ip-report/services/ipReportService";
import { ReportFilters } from "@/features/report/components/report-filters";
import { formatDate, formatValue } from "@/features/report/components/report-format";
import { ReportTable } from "@/features/report/components/report-table";

export async function generateMetadata({ params }) {
  const { report } = await params;
  return { title: `${getIpReport(report)?.title ?? "Report"} — Ahanex` };
}

const TILE_STYLE = {
  money: { icon: IndianRupee, tone: "text-chart-2 bg-chart-2/10" },
  int: { icon: Hash, tone: "text-chart-1 bg-chart-1/10" },
  text: { icon: Clock, tone: "text-chart-3 bg-chart-3/10" },
};

// One IP report, for a date range in the query string (or as of now). A range that cannot be used is explained, not guessed.
export default async function IpReportPage({ params, searchParams }) {
  const { report: key } = await params;
  const report = getIpReport(key);
  if (!report) notFound();
  const query = (await searchParams) ?? {};
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.REPORT.ACCESS"); // this page

  let result = null;
  let problem = null;
  try {
    result = await ipReportService.run(actor, key, { from: query.from, to: query.to }); // View right checked in the service
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    if (error?.code === "VALIDATION_ERROR") problem = error.message;
    else throw error;
  }
  const canExport = holdsAnywhere(actor, "IP.REPORT.EXPORT");

  return (
    <div className="flex flex-col gap-3">
      <header className="flex items-start gap-2">
        <BackButton href={ipReportsPath} label="Back to the IP reports" />
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">{report.title}</h1>
          <p className="text-sm text-muted-foreground">
            {report.description}
            {result?.from ? ` ${formatDate(result.from)} to ${formatDate(result.to)}.` : ""}
          </p>
        </div>
      </header>

      {report.range ? (
        <ReportFilters reportKey={key} from={result?.from ?? query.from ?? ""} to={result?.to ?? query.to ?? ""} canExport={canExport && !problem} basePath={ipReportsPath} exportBase="/api/ip-reports" />
      ) : (
        canExport && <ReportFilters reportKey={key} from="" to="" canExport basePath={ipReportsPath} exportBase="/api/ip-reports" />
      )}

      {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}

      {result && (
        <>
          <SummaryTiles tiles={result.tiles.map((t) => ({ label: t.label, value: formatValue(t.type, t.value), note: t.note, ...TILE_STYLE[t.type] }))} />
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

import Link from "next/link";
import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Pager } from "@/components/common/pager";
import { ipDischargeSummaryService } from "@/features/ip-discharge-summary/services/ipDischargeSummaryService";

export const metadata = { title: "Discharge summary — Ahanex" };

const first = (v) => (Array.isArray(v) ? v[0] : v);
const when = (iso) => (iso ? new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso)) : "—");
const SUMMARY = { NONE: ["Not started", "bg-muted text-muted-foreground"], DRAFT: ["Pending approval", "bg-chart-3/20 text-chart-3"], APPROVED: ["Approved", "bg-chart-2/15 text-chart-2"] };
const TABS = [
  { key: "all", label: "All" },
  { key: "notstarted", label: "Not started" },
  { key: "draft", label: "Pending approval" },
  { key: "approved", label: "Approved" },
];

// The discharge summaries: admitted patients (write ahead of the discharge) and discharged ones (approve after the entry).
export default async function DischargeSummariesPage({ searchParams }) {
  const raw = await searchParams;
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.DISCHARGESUM.ACCESS"); // this page
  if (!holdsAnywhere(actor, "IP.DISCHARGESUM.VIEW")) forbidden();
  const data = await ipDischargeSummaryService.list(actor, { q: first(raw.q), tab: first(raw.tab), page: first(raw.page) });
  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <h1 className="font-heading text-2xl font-bold tracking-tight">Discharge summary</h1>
        <nav className="flex flex-wrap gap-1" aria-label="Summary status">
          {TABS.map((t) => (
            <Button key={t.key} asChild size="sm" variant={data.tab === t.key ? "default" : "outline"}>
              <Link href={t.key === "all" ? "/ip/discharge-summary" : `/ip/discharge-summary?tab=${t.key}`}>{t.label} ({data.counts[t.key]})</Link>
            </Button>
          ))}
        </nav>
      </header>
      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>{TABS.find((t) => t.key === data.tab).label} ({data.total})</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <form role="search" className="flex max-w-sm items-center gap-2">
            {data.tab !== "all" && <input type="hidden" name="tab" value={data.tab} />}
            <Input name="q" defaultValue={data.q ?? ""} placeholder="Name, IP no or UHID" aria-label="Search" />
            <Button type="submit" variant="outline">Search</Button>
          </form>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Patient</TableHead>
                <TableHead>IP no</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Discharged</TableHead>
                <TableHead>Summary</TableHead>
                <TableHead className="w-28" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">No patient matches.</TableCell>
                </TableRow>
              )}
              {data.rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="font-medium">{r.patientName}<span className="block font-mono text-xs font-normal text-muted-foreground">{r.uhid}</span></TableCell>
                  <TableCell className="font-mono">{r.ipNo}</TableCell>
                  <TableCell>{r.admissionStatus === "ADMITTED" ? <Badge variant="outline">Admitted</Badge> : <Badge variant="outline" className="border-transparent bg-muted text-muted-foreground">Discharged</Badge>}</TableCell>
                  <TableCell>{when(r.dischargedAt)}</TableCell>
                  <TableCell><Badge variant="outline" className={`border-transparent ${SUMMARY[r.summaryStatus][1]}`}>{SUMMARY[r.summaryStatus][0]}</Badge></TableCell>
                  <TableCell className="text-right"><Button asChild size="sm" variant="outline"><Link href={`/ip/admissions/${r.id}/discharge`}>Open</Link></Button></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Pager basePath="/ip/discharge-summary" params={{ q: data.q, tab: data.tab === "all" ? undefined : data.tab }} page={data.page} pageSize={data.pageSize} total={data.total} noun="patients" />
        </CardContent>
      </Card>
    </div>
  );
}

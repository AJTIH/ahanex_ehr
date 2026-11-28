import Link from "next/link";
import { forbidden } from "next/navigation";
import { BackToSettingsButton } from "@/components/common/back-to-settings-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { dashboardService } from "@/features/approval/services/dashboardService";

export const metadata = { title: "Approval dashboard — Ahanex" };

const STATUS_LABEL = { PENDING: "Still open", APPROVED: "Approved", REJECTED: "Rejected", RETURNED: "Returned", CANCELLED: "Withdrawn" };

function Stat({ label, value, href, tone }) {
  const body = (
    <Card className="h-full">
      <CardHeader className="pb-2">
        <CardDescription>{label}</CardDescription>
        <CardTitle className={`font-heading text-3xl tabular-nums ${tone ?? ""}`}>{value}</CardTitle>
      </CardHeader>
    </Card>
  );
  return href ? <Link href={href} className="block rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring">{body}</Link> : body;
}

// What waits, what is held or overdue, and how long approvals take. A date range (at most 366 days, default the last 30) bounds the history parts.
export default async function DashboardPage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "APPROVAL_DASHBOARD.ACCESS");
  const params = (await searchParams) ?? {};
  let data;
  let rangeError = null;
  try {
    data = await dashboardService.summary(actor, { from: typeof params.from === "string" ? params.from : undefined, to: typeof params.to === "string" ? params.to : undefined });
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    if (error?.code !== "VALIDATION_ERROR") throw error;
    rangeError = error.message;
    data = await dashboardService.summary(actor, {});
  }
  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <BackToSettingsButton />
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Approval dashboard</h1>
          <p className="text-sm text-muted-foreground">What waits, what is overdue, and how long approvals take.</p>
        </div>
      </header>

      <section aria-label="Open now" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Waiting for approval" value={data.open.waiting} />
        <Stat label="Overdue" value={data.open.overdue} tone={data.open.overdue > 0 ? "text-destructive" : ""} />
        <Stat label="Needing an approver" value={data.open.held} href="/approval-reassignments" tone={data.open.held > 0 ? "text-destructive" : ""} />
        <Stat label="Failed actions" value={data.open.failedActions} href="/approval-executions" tone={data.open.failedActions > 0 ? "text-destructive" : ""} />
      </section>

      <form action="/approval-dashboard" className="flex flex-wrap items-end gap-2" role="search" aria-label="Date range">
        <label className="flex flex-col gap-1 text-xs font-medium">
          From
          <Input type="date" name="from" defaultValue={data.from} className="w-40" />
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium">
          To
          <Input type="date" name="to" defaultValue={data.to} className="w-40" />
        </label>
        <Button type="submit" variant="outline">Show</Button>
        {rangeError && <p role="alert" className="text-sm text-destructive">{rangeError}</p>}
      </form>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Requests sent, {data.from} to {data.to}</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col gap-2">
              {Object.entries(data.byStatus).map(([status, n]) => (
                <li key={status} className="flex items-center justify-between text-sm">
                  <span>{STATUS_LABEL[status]}</span>
                  <Badge variant="outline" className="tabular-nums">{n}</Badge>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Time to approve</CardTitle>
            <CardDescription>Average hours from sending to the last approval, for requests approved in the range.</CardDescription>
          </CardHeader>
          <CardContent>
            {data.averages.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nothing was approved in this range.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Workflow</TableHead>
                    <TableHead className="text-right">Approved</TableHead>
                    <TableHead className="text-right">Avg hours</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.averages.map((a) => (
                    <TableRow key={`${a.kindLabel}-${a.name}`}>
                      <TableCell>
                        <span className="font-medium">{a.name}</span>
                        <span className="block text-xs text-muted-foreground">{a.kindLabel}</span>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{a.approved}</TableCell>
                      <TableCell className="text-right tabular-nums">{a.hours}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

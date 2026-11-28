import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";

const profileHref = (row) => `/hr/employees/${row.employeeId}/profile`;

// summary: completionService.summary(); list: completionService.listIncomplete(). Server component: no state, paging is by link (?cpage=N).
export function CompletionOverview({ summary, list = null }) {
  const pages = list ? Math.max(Math.ceil(list.total / list.pageSize), 1) : 1;
  return (
    <section aria-label="Profile completion" className="flex flex-col gap-3">
      <Card>
        <CardHeader>
          <CardTitle>Profile completion</CardTitle>
          <CardDescription>
            Average completion across {summary.total} active employees; {summary.complete} are at 100%, {summary.balance} still need details.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between">
            <span className="text-3xl font-semibold tabular-nums">{summary.averagePercent}%</span>
            <span className="text-sm text-muted-foreground">{100 - summary.averagePercent}% balance</span>
          </div>
          <Progress value={summary.averagePercent} aria-label="Average profile completion" />
          <dl className="mt-2 grid grid-cols-2 gap-3 border-t pt-3">
            <div className="flex flex-col">
              <dt className="text-xs text-muted-foreground">Profiles completed</dt>
              <dd className="text-2xl font-semibold tabular-nums">{summary.complete}</dd>
            </div>
            <div className="flex flex-col">
              <dt className="text-xs text-muted-foreground">Profiles not completed</dt>
              <dd className="text-2xl font-semibold tabular-nums text-destructive">{summary.balance}</dd>
            </div>
          </dl>
        </CardContent>
      </Card>

      {list && <Card>
        <CardHeader>
          <CardTitle>Profiles to complete</CardTitle>
          <CardDescription>Lowest completion first, with who entered the employee.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {list.rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">Every profile is complete.</p>
          ) : (
            <ul className="flex flex-col divide-y">
              {list.rows.map((row) => (
                <li key={row.employeeId} className="flex flex-col gap-1 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <Link href={profileHref(row)} className="min-w-0 truncate text-sm font-medium hover:underline">{row.name}</Link>
                    <span className="text-sm tabular-nums text-muted-foreground">{row.percent}%</span>
                  </div>
                  <Progress value={row.percent} aria-label={`${row.name} profile completion`} className="h-1.5" />
                  <span className="text-xs text-muted-foreground">Emp No {row.employeeNo} · entered by {row.enteredBy}</span>
                </li>
              ))}
            </ul>
          )}
          {pages > 1 && (
            <nav aria-label="Profiles to complete pages" className="flex items-center justify-between text-sm">
              <Button asChild variant="outline" size="sm" disabled={list.page <= 1}>
                <Link href={`?cpage=${Math.max(list.page - 1, 1)}`} aria-disabled={list.page <= 1}>Previous</Link>
              </Button>
              <span className="text-muted-foreground">Page {list.page} of {pages}</span>
              <Button asChild variant="outline" size="sm" disabled={list.page >= pages}>
                <Link href={`?cpage=${Math.min(list.page + 1, pages)}`} aria-disabled={list.page >= pages}>Next</Link>
              </Button>
            </nav>
          )}
        </CardContent>
      </Card>}
    </section>
  );
}

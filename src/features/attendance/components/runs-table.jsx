import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Pager } from "@/components/common/pager";
import { RUN_STATUS_LABEL, RUN_TRIGGER_LABEL, istText } from "@/features/attendance/constants/attendance-text";

const STATUS_VARIANT = { OK: "default", FAILED: "destructive", RUNNING: "secondary" };

// The latest polls, newest first: when, how it started, the result and the counts. A failed run shows its short generic message (never a host,
// user or password). Paged by the server through ?page=.
export function RunsTable({ items, page, pageSize, total, basePath = "/settings/hrm/punch-sync" }) {
  return (
    <div className="flex flex-col gap-2">
      <h2 className="font-heading text-lg font-semibold">Recent polls</h2>
      <div id="punch-runs-table" className="rounded-lg border">
        <Table className="min-w-[44rem]">
          <TableHeader>
            <TableRow>
              <TableHead>Started</TableHead>
              <TableHead>How</TableHead>
              <TableHead>Result</TableHead>
              <TableHead className="text-right">Read</TableHead>
              <TableHead className="text-right">New</TableHead>
              <TableHead className="text-right">Matched</TableHead>
              <TableHead className="text-right">Unmatched</TableHead>
              <TableHead className="text-right">Bad clock</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.length === 0 ? (
              <TableRow>
                <TableCell colSpan={8} className="h-20 text-center text-sm text-muted-foreground">
                  No poll has run yet.
                </TableCell>
              </TableRow>
            ) : (
              items.map((run) => (
                <TableRow key={run.id}>
                  <TableCell>{istText(run.startedAt)}</TableCell>
                  <TableCell>{RUN_TRIGGER_LABEL[run.trigger] ?? run.trigger}</TableCell>
                  <TableCell>
                    <div className="flex flex-col gap-0.5">
                      <Badge variant={STATUS_VARIANT[run.status] ?? "secondary"} className="w-fit">
                        {RUN_STATUS_LABEL[run.status] ?? run.status}
                      </Badge>
                      {run.errorMessage && <span className="text-xs text-muted-foreground">{run.errorMessage}</span>}
                    </div>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{run.rowsRead}</TableCell>
                  <TableCell className="text-right tabular-nums">{run.rowsInserted}</TableCell>
                  <TableCell className="text-right tabular-nums">{run.rowsMatched}</TableCell>
                  <TableCell className="text-right tabular-nums">{run.rowsUnmatched}</TableCell>
                  <TableCell className="text-right tabular-nums">{run.rowsBadTime}</TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
      <Pager basePath={basePath} params={{}} page={page} pageSize={pageSize} total={total} noun="polls" />
    </div>
  );
}

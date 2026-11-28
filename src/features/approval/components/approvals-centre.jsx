import Link from "next/link";
import { ArrowRightLeft, CheckCircle2, Clock, Hourglass, Inbox, RotateCcw } from "lucide-react";
import { Pager } from "@/components/common/pager";
import { SummaryTiles } from "@/components/common/summary-tiles";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { STAGE_TYPES } from "@/features/approval/constants/stage-types";

// The tabs of the approvals centre, in order. `key` is the ?tab= value and the key of the figures from approvalService.centre().
export const CENTRE_TABS = [
  { key: "waiting", label: "Waiting for me", empty: ["Nothing is waiting for you", "New documents appear here when they reach your level."] },
  { key: "overdue", label: "Overdue", empty: ["Nothing is overdue", "Steps past their due date show here."] },
  { key: "returned", label: "Returned to me", empty: ["Nothing was returned to you", "Requests you sent that an approver sent back for correction show here."] },
  { key: "others", label: "Waiting for others", empty: ["Nothing is waiting for others", "Requests you sent that are still with an approver show here."] },
  { key: "decided", label: "Decided by me", empty: ["You have not decided anything yet", "Requests you approved, reviewed, returned or rejected show here."] },
];

const STATUS = {
  PENDING: { label: "Waiting for approval", className: "border-transparent bg-primary/15 text-primary" },
  APPROVED: { label: "Approved", className: "border-transparent bg-chart-2/15 text-chart-2" },
  REJECTED: { label: "Rejected", className: "border-transparent bg-destructive/15 text-destructive" },
  RETURNED: { label: "Returned for correction", className: "border-transparent bg-chart-4/15 text-chart-4" },
  CANCELLED: { label: "Withdrawn", className: "border-transparent bg-muted text-muted-foreground" },
};

const when = (value) => (value ? new Date(value).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium" }) : "—");

// The links between the approval screens of one module. `basePath` is where the centre lives in that module (/hr/approvals, /doc/approvals ... or /approvals).
export function ApprovalsNav({ basePath, current }) {
  const links = [
    [basePath, "Inbox", Inbox],
    [`${basePath}/my-requests`, "My requests", Clock],
    ["/approval-delegations", "Hand over my approvals", ArrowRightLeft],
  ];
  return (
    <nav aria-label="Approvals" className="flex flex-wrap gap-1">
      {links.map(([href, label, Icon]) => (
        <Button key={href} asChild size="sm" variant={current === href ? "default" : "outline"}>
          <Link href={href} aria-current={current === href ? "page" : undefined}>
            <Icon />
            {label}
          </Link>
        </Button>
      ))}
    </nav>
  );
}

// A table of requests. `showStep` / `showDecided` pick the columns that suit the tab.
export function RequestsList({ items, basePath, tab, empty }) {
  if (items.length === 0) {
    return (
      <div className="flex flex-col gap-1 py-6 text-center">
        <p className="text-sm font-medium">{empty[0]}</p>
        <p className="text-sm text-muted-foreground">{empty[1]}</p>
      </div>
    );
  }
  const sent = tab === "returned" || tab === "others" || tab === "mine";
  const decided = tab === "decided";
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Request</TableHead>
          <TableHead>For</TableHead>
          <TableHead className="max-sm:hidden">{sent || tab === "mine" ? "Status" : "Step"}</TableHead>
          <TableHead className="max-md:hidden">{decided ? "Decided" : "Sent"}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.map((item) => {
          const overdue = item.dueAt && item.status === "PENDING" && new Date(item.dueAt) < new Date();
          return (
            <TableRow key={`${item.requestId}-${item.assignmentId ?? 0}`}>
              <TableCell>
                <Link href={`${basePath}/${item.requestId}`} className="font-medium underline-offset-4 hover:underline">
                  {item.kindLabel} · {item.requestNo}
                </Link>
                {item.requestedByName && <span className="block text-xs text-muted-foreground">from {item.requestedByName}</span>}
              </TableCell>
              <TableCell className="text-sm">{item.subjectSummary}</TableCell>
              <TableCell className="max-sm:hidden">
                {sent || tab === "mine" ? (
                  <>
                    <Badge variant="outline" className={STATUS[item.status].className}>{STATUS[item.status].label}</Badge>
                    {item.status === "PENDING" && item.stageName && <span className="ml-1 text-xs text-muted-foreground">at {item.stageName}</span>}
                  </>
                ) : (
                  <>
                    <span className="text-sm">{item.stageName}</span> {item.stageType && <Badge variant="outline">{STAGE_TYPES[item.stageType].label}</Badge>}
                  </>
                )}
                {overdue && <Badge variant="outline" className="ml-1 border-transparent bg-destructive/15 text-destructive">Overdue</Badge>}
              </TableCell>
              <TableCell className="text-sm max-md:hidden">{when(decided ? item.decidedAt : item.requestedAt)}</TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

// The inbox screen: four tiles, the tab chips with their counts, and the list of the chosen tab. `centre` is approvalService.centre().
export function ApprovalsCentre({ basePath, centre }) {
  const { figures, tab } = centre;
  const active = CENTRE_TABS.find((t) => t.key === tab);
  const tile = (value, tone) => (value ? tone : "text-muted-foreground bg-muted");
  return (
    <div className="flex flex-col gap-3">
      <SummaryTiles
        tiles={[
          { label: "Waiting for me", value: figures.waiting, icon: Inbox, tone: tile(figures.waiting, "text-chart-1 bg-chart-1/10") },
          { label: "Returned to me", value: figures.returned, icon: RotateCcw, tone: tile(figures.returned, "text-chart-4 bg-chart-4/10") },
          { label: "Waiting for others", value: figures.others, icon: Hourglass, tone: tile(figures.others, "text-chart-3 bg-chart-3/10") },
          { label: "Decided by me", value: figures.decided, icon: CheckCircle2, tone: tile(figures.decided, "text-chart-2 bg-chart-2/10") },
        ]}
      />
      <nav aria-label="Approval lists" className="flex flex-wrap gap-1">
        {CENTRE_TABS.map((t) => (
          <Button key={t.key} asChild size="sm" variant={t.key === tab ? "default" : "outline"}>
            <Link href={t.key === "waiting" ? basePath : `${basePath}?tab=${t.key}`} aria-current={t.key === tab ? "page" : undefined}>
              {t.label}
              <span className="tabular-nums opacity-70">{figures[t.key]}</span>
            </Link>
          </Button>
        ))}
      </nav>
      <Card>
        <CardContent className="flex flex-col gap-3">
          <RequestsList items={centre.items} basePath={basePath} tab={tab} empty={active.empty} />
          <Pager basePath={basePath} params={{ tab: tab === "waiting" ? "" : tab }} page={centre.page} pageSize={centre.pageSize} total={centre.total} noun="requests" />
        </CardContent>
      </Card>
    </div>
  );
}

import Link from "next/link";
import { Activity, Eye } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FitPageSize } from "@/components/common/fit-page-size";
import { Pager } from "@/components/common/pager";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateTime } from "@/lib/format-date-time";
import { ageSexText } from "@/features/patient/rules/patient-normalize";
import { FALL_RISK_LABELS, STATUS_LABELS, paths } from "../constants/assessment-constants";

const initials = (name) => String(name ?? "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

const BADGE = {
  NOT_STARTED: "border-transparent bg-chart-3/15 text-chart-3",
  IN_PROGRESS: "border-transparent bg-chart-4/15 text-chart-4",
  COMPLETED: "border-transparent bg-chart-2/15 text-chart-2",
};

// Today's OP visits and where each initial assessment stands. A nurse (ADD right) fills a visit; a reader opens it read only.
//   queue: assessmentService.queue(): { date, canWork, visits }
export function AssessmentQueue({ queue }) {
  const { counts } = queue;

  return (
    <Card size="sm">
      <CardHeader className="border-b">
        <CardTitle>{queue.date === queue.today ? "Today's OP visits" : "OP visits"}</CardTitle>
        <div className="ml-auto flex flex-wrap gap-2 text-xs">
          {Object.entries(STATUS_LABELS).map(([key, label]) => (
            <Badge key={key} variant="outline" className={BADGE[key]}>
              {label} {counts[key]}
            </Badge>
          ))}
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <FitPageSize tableId="assessments-table" current={queue.pageSize} />
        <div id="assessments-table">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="max-lg:hidden">Visit date</TableHead>
              <TableHead>Token / time</TableHead>
              <TableHead>Patient</TableHead>
              <TableHead className="max-md:hidden">Age / sex</TableHead>
              <TableHead className="max-md:hidden">Visit</TableHead>
              <TableHead className="max-lg:hidden">Doctor</TableHead>
              <TableHead className="max-lg:hidden">Fall risk</TableHead>
              <TableHead>Assessment</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {queue.visits.length === 0 && (
              <TableRow>
                <TableCell colSpan={9} className="py-8 text-center text-muted-foreground">
                  {queue.date === queue.today ? "No OP visits for today." : "No OP visits on this date."}
                </TableCell>
              </TableRow>
            )}
            {queue.visits.map((v) => {
              const fill = queue.canWork && v.visitStatus === "BOOKED";
              return (
                <TableRow key={v.visitId}>
                  <TableCell className="whitespace-nowrap max-lg:hidden">{formatDateTime(v.visitAt)}</TableCell>
                  <TableCell className="whitespace-nowrap tabular-nums">
                    <span className="font-medium">{v.tokenNo ? `Token ${v.tokenNo}` : v.slotStart}</span>
                    <div className="text-xs text-muted-foreground">{v.sessionName}</div>
                  </TableCell>
                  <TableCell>
                    <div className="flex min-w-0 items-center gap-2.5">
                      <Avatar className="size-9">
                        {v.photoFileName && <AvatarImage src={`/api/patients/${v.patientId}/photo?v=${encodeURIComponent(v.photoFileName)}`} alt="" />}
                        <AvatarFallback className="bg-primary/10 text-xs text-primary">{initials(v.patientName)}</AvatarFallback>
                      </Avatar>
                      <div className="flex min-w-0 flex-col">
                        <span className="truncate font-medium">{v.patientName}</span>
                        <span className="truncate font-mono text-xs text-muted-foreground">{v.uhid}</span>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="whitespace-nowrap max-md:hidden">{ageSexText(v)}</TableCell>
                  <TableCell className="max-md:hidden">
                    <span className="font-mono text-xs">{v.visitNo}</span>
                    <div className="text-xs text-muted-foreground">{v.visitType === "NEW" ? "New patient" : "Revisit"}</div>
                  </TableCell>
                  <TableCell className="max-lg:hidden">{v.doctorName}</TableCell>
                  <TableCell className="max-lg:hidden">
                    {v.fallRisk ? (
                      <Badge variant="outline" className={v.fallRisk === "HIGH" ? "border-transparent bg-destructive/15 text-destructive dark:text-stone-100" : "border-transparent bg-muted text-muted-foreground"}>
                        {FALL_RISK_LABELS[v.fallRisk]}
                      </Badge>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant="outline" className={BADGE[v.status]}>
                        {STATUS_LABELS[v.status]}
                      </Badge>
                      {v.needsAttention && <Badge variant="outline" className="border-transparent bg-destructive/15 text-destructive dark:text-stone-100">Attention</Badge>}
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex justify-end">
                      <Button asChild size="sm" variant={fill && v.status !== "COMPLETED" ? "default" : "ghost"}>
                        <Link href={paths.record(v.visitId)}>
                          {fill ? <Activity /> : <Eye />}
                          {!fill ? "Open" : v.status === "NOT_STARTED" ? "Start" : v.status === "IN_PROGRESS" ? "Continue" : "Open"}
                        </Link>
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        </div>
        <Pager basePath={paths.queue} params={{ size: queue.sized ? queue.pageSize : "", date: queue.date === queue.today ? "" : queue.date }} page={queue.page} pageSize={queue.pageSize} total={queue.total} noun="visits" />
      </CardContent>
    </Card>
  );
}

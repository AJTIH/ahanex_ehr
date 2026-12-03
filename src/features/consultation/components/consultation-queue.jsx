"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Eye, Play, Stethoscope } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FitPageSize } from "@/components/common/fit-page-size";
import { Pager } from "@/components/common/pager";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateTime } from "@/lib/format-date-time";
import { ageSexText } from "@/features/patient/rules/patient-normalize";
import { startConsultationAction } from "../actions/consultation-actions";
import { STATUS_LABELS, paths } from "../constants/consultation-constants";

const initials = (name) => String(name ?? "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

const BADGE = {
  WAITING: "border-transparent bg-chart-3/15 text-chart-3",
  IN_PROGRESS: "border-transparent bg-chart-4/15 text-chart-4",
  COMPLETED: "border-transparent bg-chart-2/15 text-chart-2",
};

// Today's visits for the doctor. A doctor starts a waiting visit of their own; everything else opens read only.
//   queue: consultationService.queue(): { date, ownDoctorId, canWork, visits, counts, total, page, pageSize, sized } (one page of the day)
export function ConsultationQueue({ queue }) {
  const router = useRouter();
  const [pendingVisit, setPendingVisit] = useState(null);
  const [, startTransition] = useTransition();
  const { counts } = queue;

  function start(visitId) {
    setPendingVisit(visitId);
    startTransition(async () => {
      try {
        await unwrapAction(startConsultationAction(visitId));
        router.push(paths.record(visitId));
      } catch (error) {
        setPendingVisit(null);
        notifyError("Couldn't start the consultation", error?.message);
      }
    });
  }

  return (
    <Card size="sm">
      <CardHeader className="border-b">
        <CardTitle>{queue.date === queue.today ? "Today's patients" : "Patients"}</CardTitle>
        <div className="ml-auto flex flex-wrap gap-2 text-xs">
          {Object.entries(STATUS_LABELS).map(([key, label]) => (
            <Badge key={key} variant="outline" className={BADGE[key]}>
              {label} {counts[key]}
            </Badge>
          ))}
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <FitPageSize tableId="consultations-table" current={queue.pageSize} />
        <div id="consultations-table">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="max-lg:hidden">Visit date</TableHead>
              <TableHead>Token / time</TableHead>
              <TableHead>Patient</TableHead>
              <TableHead className="max-md:hidden">Age / sex</TableHead>
              <TableHead className="max-md:hidden">Visit</TableHead>
              <TableHead className="max-lg:hidden">Doctor</TableHead>
              <TableHead className="max-md:hidden">Initial assessment</TableHead>
              <TableHead>Consultation</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {queue.visits.length === 0 && (
              <TableRow>
                <TableCell colSpan={9} className="py-8 text-center text-muted-foreground">
                  {queue.date === queue.today ? "No patients booked for today." : "No patients on this date."}
                </TableCell>
              </TableRow>
            )}
            {queue.visits.map((v) => {
              const own = queue.ownDoctorId === v.doctorId;
              const canStart = queue.canWork && own && v.status === "WAITING" && queue.date === queue.today; // only a visit of today can be started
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
                  <TableCell className="max-lg:hidden">{v.doctorName}{own && <span className="ml-1.5 text-xs text-primary">(you)</span>}</TableCell>
                  <TableCell className="max-md:hidden">
                    {v.assessmentCompleted ? (
                      <Badge variant="outline" className="border-transparent bg-chart-2/15 text-chart-2">Completed</Badge>
                    ) : (
                      <Badge variant="outline" className="border-transparent bg-destructive/15 text-destructive">Not completed</Badge>
                    )}
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline" className={BADGE[v.status]}>
                      {STATUS_LABELS[v.status]}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <div className="flex justify-end">
                      {canStart ? (
                        <Button type="button" size="sm" disabled={pendingVisit === v.visitId} onClick={() => start(v.visitId)}>
                          <Play /> {pendingVisit === v.visitId ? "Opening..." : "Start"}
                        </Button>
                      ) : (
                        <Button asChild size="sm" variant="ghost">
                          <Link href={paths.record(v.visitId)}>
                            {v.status === "IN_PROGRESS" && own ? <Stethoscope /> : <Eye />}
                            {v.status === "IN_PROGRESS" && own ? "Continue" : "Open"}
                          </Link>
                        </Button>
                      )}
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

"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Eye, Play, Stethoscope } from "lucide-react";
import { unwrapAction } from "@/lib/action-result";
import { notifyError } from "@/lib/notify";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ageInYears } from "@/features/patient/rules/patient-normalize";
import { startConsultationAction } from "../actions/consultation-actions";
import { STATUS_LABELS, paths } from "../constants/consultation-constants";

const BADGE = {
  WAITING: "border-transparent bg-chart-3/15 text-chart-3",
  IN_PROGRESS: "border-transparent bg-chart-4/15 text-chart-4",
  COMPLETED: "border-transparent bg-chart-2/15 text-chart-2",
};

// Today's visits for the doctor. A doctor starts a waiting visit of their own; everything else opens read only.
//   queue: consultationService.queue(): { date, ownDoctorId, canWork, visits }
export function ConsultationQueue({ queue }) {
  const router = useRouter();
  const [pendingVisit, setPendingVisit] = useState(null);
  const [, startTransition] = useTransition();
  const counts = { WAITING: 0, IN_PROGRESS: 0, COMPLETED: 0 };
  for (const v of queue.visits) counts[v.status] += 1;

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
        <CardTitle>Today&apos;s patients</CardTitle>
        <div className="ml-auto flex flex-wrap gap-2 text-xs">
          {Object.entries(STATUS_LABELS).map(([key, label]) => (
            <Badge key={key} variant="outline" className={BADGE[key]}>
              {label} {counts[key]}
            </Badge>
          ))}
        </div>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Token / time</TableHead>
              <TableHead>Patient</TableHead>
              <TableHead className="max-md:hidden">Visit</TableHead>
              {!queue.ownDoctorId && <TableHead className="max-lg:hidden">Doctor</TableHead>}
              <TableHead>Status</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {queue.visits.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">
                  No patients booked for today.
                </TableCell>
              </TableRow>
            )}
            {queue.visits.map((v) => {
              const own = queue.ownDoctorId === v.doctorId;
              const canStart = queue.canWork && own && v.status === "WAITING";
              const age = v.dateOfBirth ? ageInYears(v.dateOfBirth) : null;
              return (
                <TableRow key={v.visitId}>
                  <TableCell className="whitespace-nowrap tabular-nums">
                    <span className="font-medium">{v.tokenNo ? `Token ${v.tokenNo}` : v.slotStart}</span>
                    <div className="text-xs text-muted-foreground">{v.sessionName}</div>
                  </TableCell>
                  <TableCell>
                    <div className="flex min-w-0 flex-col">
                      <span className="truncate font-medium">{v.patientName}</span>
                      <span className="truncate text-xs text-muted-foreground">
                        <span className="font-mono">{v.uhid}</span>
                        {age != null ? ` · ${age} y` : ""}
                        {v.gender ? ` · ${v.gender}` : ""}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell className="max-md:hidden">
                    <span className="font-mono text-xs">{v.visitNo}</span>
                    <div className="text-xs text-muted-foreground">{v.visitType === "NEW" ? "New patient" : "Revisit"}</div>
                  </TableCell>
                  {!queue.ownDoctorId && <TableCell className="max-lg:hidden">{v.doctorName}</TableCell>}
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
      </CardContent>
    </Card>
  );
}

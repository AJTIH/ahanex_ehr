"use client";

import { useState } from "react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LABELS, paths } from "../constants/discharge-constants";
import { StartDialog } from "./discharge-dialogs";

const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
const dmy = (iso) => (iso ? iso.split("-").reverse().join("/") : "—");
const TONE = { INITIATED: "bg-chart-3/20 text-chart-3", APPROVED: "bg-chart-2/15 text-chart-2" };

// The discharge desk: the admitted patients with where each discharge stands, and the patients discharged lately.   data: ipDischargeService.overview()
export function DischargeOverview({ standing, recent, canStart }) {
  const [start, setStart] = useState(null);
  return (
    <div className="flex flex-col gap-3">
      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Admitted patients</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>IP no. · patient</TableHead>
                <TableHead className="max-md:hidden">Expected</TableHead>
                <TableHead>Discharge</TableHead>
                <TableHead className="w-40" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {standing.length === 0 && (
                <TableRow>
                  <TableCell colSpan={4} className="py-6 text-center text-muted-foreground">No patient is admitted.</TableCell>
                </TableRow>
              )}
              {standing.map((a) => (
                <TableRow key={a.id}>
                  <TableCell className="font-medium"><span className="font-mono">{a.ipNo}</span> {a.patientName}<span className="block text-xs font-normal text-muted-foreground">{a.uhid}</span></TableCell>
                  <TableCell className="text-xs max-md:hidden">{dmy(a.expectedDischargeDate)}</TableCell>
                  <TableCell>
                    {a.status ? (
                      <>
                        <Badge variant="outline" className={`border-transparent ${TONE[a.status]}`}>{LABELS.status[a.status]}</Badge>
                        <span className="block text-xs text-muted-foreground">{LABELS.type[a.type]} · {a.cleared} clearance{a.cleared === 1 ? "" : "s"} given</span>
                      </>
                    ) : (
                      <span className="text-muted-foreground">Not started</span>
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    {a.status ? (
                      <Button asChild size="sm" variant="outline"><Link href={paths.admission(a.id)}>Open</Link></Button>
                    ) : (
                      canStart && <Button type="button" size="sm" onClick={() => setStart(a)}>Start discharge</Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Discharged lately</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>IP no. · patient</TableHead>
                <TableHead>Discharged</TableHead>
                <TableHead>Type</TableHead>
                <TableHead className="w-24" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {recent.length === 0 && (
                <TableRow>
                  <TableCell colSpan={4} className="py-6 text-center text-muted-foreground">Nobody has been discharged yet.</TableCell>
                </TableRow>
              )}
              {recent.map((a) => (
                <TableRow key={a.id}>
                  <TableCell className="font-medium"><span className="font-mono">{a.ipNo}</span> {a.patientName}<span className="block text-xs font-normal text-muted-foreground">{a.uhid}</span></TableCell>
                  <TableCell className="text-xs">{when(a.dischargedAt)}</TableCell>
                  <TableCell className="text-xs">{LABELS.type[a.type] ?? a.type}</TableCell>
                  <TableCell><Button asChild size="sm" variant="ghost"><Link href={paths.admission(a.id)}>Open</Link></Button></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      {start && <StartDialog admission={{ id: start.id, ipNo: start.ipNo, patientName: start.patientName }} onClose={() => setStart(null)} />}
    </div>
  );
}

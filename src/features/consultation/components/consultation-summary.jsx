"use client";

import { CalendarClock, Pill, ShieldAlert, Stethoscope, FlaskConical, BedDouble } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useConsultationLive } from "./consultation-live";

const dmy = (iso) => iso.split("-").reverse().join("/");

function Row({ icon: Icon, label, children }) {
  return (
    <div className="flex items-start gap-2 text-sm">
      <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-xs text-muted-foreground">{label}</p>
        <div className="font-medium break-words">{children}</div>
      </div>
    </div>
  );
}

const none = <span className="font-normal text-muted-foreground">None yet</span>;

// The live summary beside the form: the alerts, today's vitals, the diagnoses and what is prescribed or requested so far. It follows the form as the
// doctor types (and shows the saved values in the read-only view).   alerts: [text]
export function ConsultationSummary({ alerts = [] }) {
  const live = useConsultationLive();
  const vitals = live.vitals.filter(([, v]) => v);
  return (
    <Card size="sm">
      <CardHeader className="border-b">
        <CardTitle>This consultation</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {alerts.length > 0 && (
          <ul className="flex flex-col gap-1 rounded-md border border-destructive/40 bg-destructive/10 px-2.5 py-2 text-xs font-medium text-destructive dark:text-stone-100">
            {alerts.map((a) => (
              <li key={a} className="flex items-start gap-1.5">
                <ShieldAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" /> {a}
              </li>
            ))}
          </ul>
        )}
        <Row icon={Stethoscope} label="Vitals">
          {vitals.length === 0 ? none : (
            <span className="flex flex-wrap gap-x-3 gap-y-0.5">
              {vitals.map(([k, v]) => (
                <span key={k} className="tabular-nums"><span className="font-normal text-muted-foreground">{k} </span>{v}</span>
              ))}
            </span>
          )}
        </Row>
        <Row icon={Stethoscope} label="Diagnosis">
          {live.diagnoses.length === 0 ? none : live.diagnoses.join("; ")}
        </Row>
        <Row icon={Pill} label="Prescription">
          {live.rxCount === 0 ? none : <>{live.rxCount} {live.rxCount === 1 ? "medicine" : "medicines"}</>}
        </Row>
        <Row icon={FlaskConical} label="Investigations / procedures">
          {live.requestCount === 0 ? none : <>{live.requestCount} requested</>}
        </Row>
        {live.hasAdmission && (
          <Row icon={BedDouble} label="Admission">
            <Badge variant="outline" className="border-transparent bg-chart-4/15 text-chart-4">Advised</Badge>
          </Row>
        )}
        <Row icon={CalendarClock} label="Follow-up">
          {live.followUpDate ? dmy(live.followUpDate) : none}
        </Row>
      </CardContent>
    </Card>
  );
}

import Link from "next/link";
import { ClipboardCheck, History, Printer } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { NOT_AVAILABLE_TEXT, NotAvailableTab } from "./consultation-tabs";
import { ADMISSION_LABELS, REQUEST_SCHEDULE_LABELS } from "../constants/consultation-constants";
import { CollapsibleSection } from "./collapsible-section";
import { ConsultationHistoryList } from "./consultation-history-list";

const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
const dmy = (iso) => iso.split("-").reverse().join("/");

function Block({ title, children }) {
  return (
    <div className="flex flex-col gap-1">
      <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{title}</p>
      <div className="text-sm whitespace-pre-wrap">{children}</div>
    </div>
  );
}

const dash = <span className="text-muted-foreground">—</span>;

// The procedure or investigation requests of a consultation, read only.
function RequestsSection({ id, title, noun, rows }) {
  return (
    <section id={`sec-${id}`} className="scroll-mt-44">
      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>{title}</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="capitalize">{noun}</TableHead>
                <TableHead>When</TableHead>
                <TableHead className="text-right">Days / sessions</TableHead>
                <TableHead className="max-md:hidden">Instructions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={4} className="py-6 text-center text-muted-foreground">
                    Nothing requested.
                  </TableCell>
                </TableRow>
              )}
              {rows.map((p, i) => (
                <TableRow key={i}>
                  <TableCell className="font-medium">{p.name} <span className="font-mono text-xs text-muted-foreground">{p.code}</span></TableCell>
                  <TableCell>{REQUEST_SCHEDULE_LABELS[p.schedule] ?? p.schedule}</TableCell>
                  <TableCell className="text-right tabular-nums">{p.sessions ?? dash}</TableCell>
                  <TableCell className="max-md:hidden">{p.instructions ?? dash}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </section>
  );
}

// The consultation read only, as the same tabs the doctor works in: shown while it is read by someone who cannot edit it, and after it is
// completed (locked). `consultation` is consultationService.get().consultation (with its diagnoses, prescriptions and addenda).
//   history / assessment: the read-only tabs built by the page    addenda: the addenda list and (if allowed) the addendum form
export function ConsultationReadTabs({ consultation: c, history, assessment, addenda, printHref = null, rights }) {
  const vitals = [
    ["BP", c.bpSystolic != null && c.bpDiastolic != null ? `${c.bpSystolic}/${c.bpDiastolic} mmHg` : null],
    ["Pulse", c.pulse != null ? `${c.pulse} /min` : null],
    ["Temp", c.temperatureC != null ? `${c.temperatureC} °C` : null],
    ["SpO₂", c.spo2 != null ? `${c.spo2} %` : null],
    ["Weight", c.weightKg != null ? `${c.weightKg} kg` : null],
    ["Height", c.heightCm != null ? `${c.heightCm} cm` : null],
  ].filter(([, v]) => v !== null);
  const statusCard = (
    <div className="flex items-center gap-2 text-xs text-muted-foreground">
      {c.status === "COMPLETED" ? (
        <>
          <Badge variant="outline" className="border-transparent bg-chart-2/15 text-chart-2">Completed and locked</Badge>
          {c.completedAt && <span>{when(c.completedAt)}</span>}
        </>
      ) : (
        <Badge variant="outline" className="border-transparent bg-chart-4/15 text-chart-4">In progress</Badge>
      )}
    </div>
  );

  return (
    <div className="flex flex-col gap-3">
      <section id="sec-history" className="scroll-mt-44"><CollapsibleSection icon={History} title="Assessment history" hint="Earlier readings of this patient">{history}</CollapsibleSection></section>
      <section id="sec-assessment" className="scroll-mt-44"><CollapsibleSection icon={ClipboardCheck} title="Initial assessment" hint="By the nurse, for this visit">{assessment}</CollapsibleSection></section>

      <section id="sec-notes" className="scroll-mt-44">
        <Card size="sm">
          <CardHeader className="border-b">
            <CardTitle>Clinical notes</CardTitle>
            <div className="ml-auto">{statusCard}</div>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <Block title="Vitals">
              {vitals.length === 0 ? dash : (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                  {vitals.map(([k, v]) => (
                    <div key={k} className="flex flex-col rounded-md border bg-muted/30 px-3 py-2">
                      <span className="text-xs text-muted-foreground">{k}</span>
                      <span className="font-medium tabular-nums">{v}</span>
                    </div>
                  ))}
                </div>
              )}
            </Block>
            <Block title="Chief complaint">{c.chiefComplaint ?? dash}</Block>
            <Block title="Clinical notes">{c.clinicalNotes ?? dash}</Block>
          </CardContent>
        </Card>
      </section>

      <section id="sec-diagnosis" className="scroll-mt-44">
        <Card size="sm">
          <CardHeader className="border-b">
            <CardTitle>Diagnosis</CardTitle>
          </CardHeader>
          <CardContent>
            {c.diagnoses.length === 0 ? dash : (
              <ol className="list-decimal pl-5 text-sm">
                {c.diagnoses.map((d, i) => (
                  <li key={i}>{d}</li>
                ))}
              </ol>
            )}
          </CardContent>
        </Card>
      </section>

      {rights.prescription.view && (
      <section id="sec-prescription" className="scroll-mt-44">
        <Card size="sm">
          <CardHeader className="border-b">
            <CardTitle>Prescription</CardTitle>
            {printHref && c.status === "COMPLETED" && (
              <Button asChild variant="outline" size="sm" className="ml-auto">
                <Link href={printHref}>
                  <Printer /> Print prescription
                </Link>
              </Button>
            )}
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Medicine</TableHead>
                  <TableHead>Dose</TableHead>
                  <TableHead>Frequency</TableHead>
                  <TableHead>Duration</TableHead>
                  <TableHead className="text-right">Qty</TableHead>
                  <TableHead className="max-md:hidden">Instructions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {c.prescriptions.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={6} className="py-6 text-center text-muted-foreground">
                      No medicines prescribed.
                    </TableCell>
                  </TableRow>
                )}
                {c.prescriptions.map((p, i) => (
                  <TableRow key={i}>
                    <TableCell className="font-medium">
                      {p.medicineName} {!p.itemId && <Badge variant="outline" className="ml-1">Typed</Badge>}
                    </TableCell>
                    <TableCell>{p.dose ?? dash}</TableCell>
                    <TableCell>{p.frequency ?? dash}</TableCell>
                    <TableCell>{p.duration ?? dash}</TableCell>
                    <TableCell className="text-right tabular-nums">{p.quantity ?? dash}</TableCell>
                    <TableCell className="max-md:hidden">{p.instructions ?? dash}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </section>
      )}

      {rights.investigation.view && <RequestsSection id="investigations" title="Investigation and Diagnosis" noun="request" rows={[...(c.investigations ?? []), ...(c.procedures ?? [])]} />}
      {rights.admission.view && (
        <section id="sec-admission" className="scroll-mt-44">
          <Card size="sm">
            <CardHeader className="border-b">
              <CardTitle>IP admission request</CardTitle>
            </CardHeader>
            <CardContent>
              {!c.admission ? (
                <p className="text-sm text-muted-foreground">No admission advised.</p>
              ) : (
                <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                  {[
                    ["Status", c.admission.status === "REQUESTED" ? "Requested (waiting for the IP admission desk)" : c.admission.status],
                    ["Type", ADMISSION_LABELS.type[c.admission.admissionType] ?? c.admission.admissionType],
                    ["Priority", ADMISSION_LABELS.priority[c.admission.priority] ?? c.admission.priority],
                    ["Admitting department", c.admission.departmentName],
                    ["Room type", c.admission.bedCategoryName],
                    ["Payment", ADMISSION_LABELS.insurance[c.admission.insuranceType] ?? c.admission.insuranceType],
                    ["Expected stay", c.admission.expectedStayDays ? `${c.admission.expectedStayDays} days` : null],
                    ["Provisional diagnosis", c.admission.provisionalDiagnosis],
                    ["Reason", c.admission.reason],
                    ["Remarks", c.admission.remarks],
                  ].map(([k, v]) => (
                    <div key={k} className="flex gap-2">
                      <dt className="w-40 shrink-0 text-muted-foreground">{k}</dt>
                      <dd className="min-w-0 font-medium whitespace-pre-wrap break-words">{v || dash}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </CardContent>
          </Card>
        </section>
      )}

      <section id="sec-referral" className="scroll-mt-44">
        <NotAvailableTab title={NOT_AVAILABLE_TEXT.referral[0]}>{NOT_AVAILABLE_TEXT.referral[1]}</NotAvailableTab>
      </section>

      <section id="sec-followup" className="scroll-mt-44">
        <div className="flex flex-col gap-3">
          <Card size="sm">
            <CardHeader className="border-b">
              <CardTitle>Advice and follow-up</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_12rem]">
              <Block title="Advice">{c.advice ?? dash}</Block>
              <Block title="Follow-up date">{c.followUpDate ? dmy(c.followUpDate) : dash}</Block>
            </CardContent>
          </Card>
          {addenda}
        </div>
      </section>
    </div>
  );
}

// The dated addenda of a completed consultation, oldest first.
export function AddendaList({ addenda }) {
  if (addenda.length === 0) return null;
  return (
    <Card size="sm">
      <CardHeader className="border-b">
        <CardTitle>Addenda</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col divide-y">
        {addenda.map((a) => (
          <div key={a.id} className="flex flex-col gap-1 py-2 first:pt-0 last:pb-0">
            <p className="text-xs text-muted-foreground">
              {when(a.createdAt)}
              {a.createdByName ? ` · ${a.createdByName}` : ""}
            </p>
            <p className="text-sm whitespace-pre-wrap">{a.note}</p>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

// The patient's earlier completed consultations, newest first. Each opens its summary in a modal.
export function ConsultationHistory({ history, bare = false }) {
  const list = <ConsultationHistoryList history={history} />;
  // `bare`: no card of its own (it sits inside another card).
  if (bare) {
    return (
      <div className="flex flex-col gap-2">
        <h2 className="text-sm font-medium">Earlier consultations</h2>
        {list}
      </div>
    );
  }
  return (
    <Card size="sm">
      <CardHeader className="border-b">
        <CardTitle>Earlier consultations</CardTitle>
      </CardHeader>
      <CardContent>{list}</CardContent>
    </Card>
  );
}

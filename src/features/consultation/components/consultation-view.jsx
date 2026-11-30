import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { paths } from "../constants/consultation-constants";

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

// A consultation, read only: shown while it is read by someone who cannot edit it, and after it is completed (locked).
// `consultation` is consultationService.get().consultation (with its diagnoses, prescriptions and addenda).
export function ConsultationView({ consultation }) {
  const c = consultation;
  const vitals = [
    ["BP", c.bpSystolic != null && c.bpDiastolic != null ? `${c.bpSystolic}/${c.bpDiastolic} mmHg` : null],
    ["Pulse", c.pulse != null ? `${c.pulse} /min` : null],
    ["Temp", c.temperatureC != null ? `${c.temperatureC} °C` : null],
    ["SpO₂", c.spo2 != null ? `${c.spo2} %` : null],
    ["Weight", c.weightKg != null ? `${c.weightKg} kg` : null],
    ["Height", c.heightCm != null ? `${c.heightCm} cm` : null],
  ].filter(([, v]) => v !== null);

  return (
    <div className="flex flex-col gap-3">
      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Consultation</CardTitle>
          <div className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
            {c.status === "COMPLETED" ? (
              <>
                <Badge variant="outline" className="border-transparent bg-chart-2/15 text-chart-2">Completed and locked</Badge>
                {c.completedAt && <span>{when(c.completedAt)}</span>}
              </>
            ) : (
              <Badge variant="outline" className="border-transparent bg-chart-4/15 text-chart-4">In progress</Badge>
            )}
          </div>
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
          <Block title="Diagnosis">
            {c.diagnoses.length === 0 ? dash : (
              <ul className="list-disc pl-5">
                {c.diagnoses.map((d, i) => (
                  <li key={i}>{d}</li>
                ))}
              </ul>
            )}
          </Block>
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Prescription</CardTitle>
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

      <Card size="sm">
        <CardHeader className="border-b">
          <CardTitle>Advice and follow-up</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_12rem]">
          <Block title="Advice">{c.advice ?? dash}</Block>
          <Block title="Follow-up date">{c.followUpDate ? dmy(c.followUpDate) : dash}</Block>
        </CardContent>
      </Card>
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

// The patient's earlier completed consultations, newest first. Each links to its own record.
export function ConsultationHistory({ history }) {
  return (
    <Card size="sm">
      <CardHeader className="border-b">
        <CardTitle>Earlier consultations</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col divide-y">
        {history.length === 0 && <p className="text-sm text-muted-foreground">No earlier consultations.</p>}
        {history.map((h) => (
          <Link key={h.consultationId} href={paths.record(h.visitId)} className="flex flex-col gap-0.5 py-2 text-sm first:pt-0 last:pb-0 hover:bg-muted/50">
            <span className="flex items-center justify-between gap-2">
              <span className="font-medium">{dmy(h.visitDate)}</span>
              <span className="truncate text-xs text-muted-foreground">{h.doctorName}</span>
            </span>
            <span className="truncate">{h.diagnoses ?? h.chiefComplaint ?? "—"}</span>
            <span className="text-xs text-muted-foreground">
              {h.prescriptionCount} {h.prescriptionCount === 1 ? "medicine" : "medicines"}
              {h.followUpDate ? ` · follow-up ${dmy(h.followUpDate)}` : ""}
            </span>
          </Link>
        ))}
      </CardContent>
    </Card>
  );
}

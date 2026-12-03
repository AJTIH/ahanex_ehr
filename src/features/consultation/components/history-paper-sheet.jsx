import { ADMISSION_LABELS, REQUEST_SCHEDULE_LABELS } from "../constants/consultation-constants";
import { AssessmentSummary } from "@/features/assessment/components/assessment-summary";
import { ageInYears, ageSexText } from "@/features/patient/rules/patient-normalize";

const dmy = (iso) => iso.split("-").reverse().join("/");
const when = (iso) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
const dash = <span className="text-muted-foreground">—</span>;

function vitalsOf(c) {
  return [
    ["BP", c.bpSystolic != null && c.bpDiastolic != null ? `${c.bpSystolic}/${c.bpDiastolic} mmHg` : null],
    ["Pulse", c.pulse != null ? `${c.pulse} /min` : null],
    ["Temp", c.temperatureC != null ? `${c.temperatureC} °C` : null],
    ["SpO₂", c.spo2 != null ? `${c.spo2} %` : null],
    ["Weight", c.weightKg != null ? `${c.weightKg} kg` : null],
    ["Height", c.heightCm != null ? `${c.heightCm} cm` : null],
  ].filter(([, v]) => v !== null);
}

function Section({ title, children }) {
  return (
    <section className="flex flex-col gap-1.5 break-inside-avoid">
      <h3 className="border-b border-border pb-0.5 text-[0.7rem] font-bold tracking-widest text-muted-foreground uppercase">{title}</h3>
      {children}
    </section>
  );
}

// One earlier visit as one A4 sheet (210 x 297 mm): letterhead, patient, then the initial assessment, vitals, complaint, diagnosis, Rx, advice,
// follow-up and addenda. Always white paper with dark ink (`paper-sheet`), whatever the app theme is.
export function PaperSheet({ entry, patient, campusName }) {
  const c = entry.consultation;
  const vitals = vitalsOf(c);
  return (
    <article className="paper-sheet mx-auto flex min-h-[297mm] w-full flex-col gap-4 bg-white p-[14mm] text-[0.8125rem] text-neutral-900">
      <header className="flex items-start justify-between gap-3 border-b-2 border-neutral-900 pb-3">
        <div>
          <p className="font-heading text-xl font-bold tracking-tight">{campusName}</p>
          <p className="text-xs tracking-widest text-neutral-600 uppercase">Consultation record</p>
        </div>
        <div className="text-right">
          <p className="font-mono text-base font-semibold">{entry.visitNo}</p>
          <p className="text-neutral-600">{dmy(entry.visitDate)}</p>
        </div>
      </header>

      <dl className="grid grid-cols-2 gap-x-6 gap-y-1 rounded border border-neutral-300 px-3 py-2">
        {[
          ["Patient", patient?.fullName],
          ["UHID", patient?.uhid],
          ["Age / sex", patient ? ageSexText(patient, new Date(), { unit: "years" }) : null],
          ["Doctor", entry.doctorName],
        ].map(([k, v]) => (
          <div key={k} className="flex gap-2">
            <dt className="w-20 shrink-0 text-neutral-600">{k}</dt>
            <dd className="min-w-0 font-medium break-words">{v ?? "—"}</dd>
          </div>
        ))}
      </dl>

      {entry.assessment && (
        <Section title="Initial assessment">
          <AssessmentSummary
            bare
            assessment={entry.assessment}
            patient={patient}
            visit={{ id: entry.visitId, visitDate: entry.visitDate }}
            ageYears={patient?.dateOfBirth ? ageInYears(patient.dateOfBirth) : null}
          />
        </Section>
      )}

      <Section title="Vitals (doctor)">
        {vitals.length === 0 ? dash : (
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
            {vitals.map(([k, v]) => (
              <div key={k} className="flex flex-col rounded border border-neutral-300 px-2 py-1">
                <span className="text-[0.65rem] text-neutral-600 uppercase">{k}</span>
                <span className="font-semibold tabular-nums">{v}</span>
              </div>
            ))}
          </div>
        )}
      </Section>

      <div className="grid grid-cols-2 gap-4">
        <Section title="Chief complaint"><p className="whitespace-pre-wrap">{c.chiefComplaint ?? dash}</p></Section>
        <Section title="Clinical notes"><p className="whitespace-pre-wrap">{c.clinicalNotes ?? dash}</p></Section>
      </div>

      <Section title="Diagnosis">
        {c.diagnoses.length === 0 ? dash : (
          <ol className="list-decimal pl-5">
            {c.diagnoses.map((d, i) => (
              <li key={i}>{d}</li>
            ))}
          </ol>
        )}
      </Section>

      <Section title="Rx — Prescription">
        {entry.hidden?.prescription ? (
          <p className="text-neutral-600">Not shown: you do not have the right to view the prescription.</p>
        ) : c.prescriptions.length === 0 ? (
          <p className="text-neutral-600">No medicines prescribed.</p>
        ) : (
          <table className="w-full border-collapse">
            <thead>
              <tr className="border-b border-neutral-400 text-left text-[0.65rem] text-neutral-600 uppercase">
                <th className="w-6 py-1 pr-2 font-medium">#</th>
                <th className="py-1 pr-2 font-medium">Medicine</th>
                <th className="py-1 pr-2 font-medium">Dose</th>
                <th className="py-1 pr-2 font-medium">Frequency</th>
                <th className="py-1 pr-2 font-medium">Duration</th>
                <th className="py-1 pr-2 text-right font-medium">Qty</th>
                <th className="py-1 font-medium">Instructions</th>
              </tr>
            </thead>
            <tbody>
              {c.prescriptions.map((p, i) => (
                <tr key={i} className="border-b border-neutral-200 align-top">
                  <td className="py-1 pr-2 tabular-nums text-neutral-600">{i + 1}</td>
                  <td className="py-1 pr-2 font-semibold">{p.medicineName}</td>
                  <td className="py-1 pr-2">{p.dose ?? dash}</td>
                  <td className="py-1 pr-2">{p.frequency ?? dash}</td>
                  <td className="py-1 pr-2">{p.duration ?? dash}</td>
                  <td className="py-1 pr-2 text-right tabular-nums">{p.quantity ?? dash}</td>
                  <td className="py-1">{p.instructions ?? dash}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      {[["Procedure requests", "Procedure", "procedure", c.procedures ?? []], ["Investigation requests", "Investigation", "investigation", c.investigations ?? []]].map(([title, noun, key, list]) => !entry.hidden?.[key] && list.length > 0 && (
        <Section key={key} title={title}>
          <table className="w-full border-collapse">
            <thead>
              <tr className="border-b border-neutral-400 text-left text-[0.65rem] text-neutral-600 uppercase">
                <th className="w-6 py-1 pr-2 font-medium">#</th>
                <th className="py-1 pr-2 font-medium">{noun}</th>
                <th className="py-1 pr-2 font-medium">When</th>
                <th className="py-1 pr-2 text-right font-medium">Days / sessions</th>
                <th className="py-1 font-medium">Instructions</th>
              </tr>
            </thead>
            <tbody>
              {list.map((p, i) => (
                <tr key={i} className="border-b border-neutral-200 align-top">
                  <td className="py-1 pr-2 tabular-nums text-neutral-600">{i + 1}</td>
                  <td className="py-1 pr-2 font-semibold">{p.name}</td>
                  <td className="py-1 pr-2">{REQUEST_SCHEDULE_LABELS[p.schedule] ?? p.schedule}</td>
                  <td className="py-1 pr-2 text-right tabular-nums">{p.sessions ?? dash}</td>
                  <td className="py-1">{p.instructions ?? dash}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      ))}

      {!entry.hidden?.admission && c.admission && (
        <Section title="IP admission advised">
          <p>
            <span className="font-semibold">{ADMISSION_LABELS.type[c.admission.admissionType]}</span> · {ADMISSION_LABELS.priority[c.admission.priority]} · {ADMISSION_LABELS.bed[c.admission.bedCategory]}
            {c.admission.departmentName ? ` · ${c.admission.departmentName}` : ""}
            {c.admission.expectedStayDays ? ` · about ${c.admission.expectedStayDays} days` : ""}
          </p>
          {c.admission.provisionalDiagnosis && <p>Diagnosis: {c.admission.provisionalDiagnosis}</p>}
          {c.admission.reason && <p className="whitespace-pre-wrap">Reason: {c.admission.reason}</p>}
        </Section>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)_10rem] gap-4">
        <Section title="Advice"><p className="whitespace-pre-wrap">{c.advice ?? dash}</p></Section>
        <Section title="Follow-up">{c.followUpDate ? <p className="font-semibold">{dmy(c.followUpDate)}</p> : dash}</Section>
      </div>

      {c.addenda.length > 0 && (
        <Section title="Addenda">
          <div className="flex flex-col divide-y divide-neutral-200">
            {c.addenda.map((a) => (
              <div key={a.id} className="flex flex-col gap-0.5 py-1 first:pt-0 last:pb-0">
                <span className="text-[0.7rem] text-neutral-600">
                  {when(a.createdAt)}
                  {a.createdByName ? ` · ${a.createdByName}` : ""}
                </span>
                <span>{a.note}</span>
              </div>
            ))}
          </div>
        </Section>
      )}

      <footer className="mt-auto flex items-end justify-between border-t border-neutral-300 pt-3 text-[0.7rem] text-neutral-600">
        <span>
          {c.completedAt ? `Completed ${when(c.completedAt)} · ` : ""}Computer-generated record
        </span>
        <span className="flex flex-col items-center gap-0.5 text-center">
          <span className="w-44 border-t border-neutral-500 pt-1 text-xs font-medium text-neutral-900">{entry.doctorName}</span>
        </span>
      </footer>
    </article>
  );
}


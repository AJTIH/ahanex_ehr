import { Stethoscope } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatRupees } from "@/features/consultation-fee/rules/format-rupees";

const initials = (name) =>
  String(name ?? "")
    .replace(/^dr\.?\s+/i, "")
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");

function SessionLine({ session }) {
  const detail = session.closed
    ? "Ended for today"
    : session.mode === "TOKEN"
      ? session.full
        ? `Token · full (${session.maxTokens})`
        : `Token · ${session.tokensLeft} of ${session.maxTokens} left`
      : `Time slot · ${session.slotsLeft} free (${session.slotMinutes} min)`;
  return (
    <li className="flex items-baseline justify-between gap-2 text-sm">
      <span>
        {session.name} <span className="text-xs text-muted-foreground">{session.startTime}–{session.endTime}</span>
      </span>
      <span className={`text-xs ${session.closed || session.full ? "text-chart-5" : "text-muted-foreground"}`}>{detail}</span>
    </li>
  );
}

// The doctor's card beside the registration / new visit form: who the doctor is, what they offer on the chosen day and what the visit costs.
//   doctors: the choices ([{ id, name, speciality }])    doctorId: the chosen doctor    data: what useConsultationData returned
export function DoctorInfoCard({ doctors, doctorId, data }) {
  const chosen = doctors.find((d) => String(d.id) === String(doctorId));
  const doctor = data.availability?.doctor ?? null;
  const quote = data.quote;

  return (
    <Card aria-label="Doctor information">
      <CardHeader className="border-b">
        <CardTitle>Doctor</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {!chosen ? (
          <p className="text-sm text-muted-foreground">Choose a doctor to see the details, the sessions of the day and the fees.</p>
        ) : (
          <>
            <div className="flex items-center gap-3">
              <Avatar className="size-14">
                {doctor?.photoVersion && <AvatarImage src={`/api/doctors/${doctor.id}/photo?v=${doctor.photoVersion}`} alt="" />}
                <AvatarFallback className="bg-primary/10 text-primary">{initials(chosen.name) || <Stethoscope className="size-5" />}</AvatarFallback>
              </Avatar>
              <div className="flex min-w-0 flex-col">
                <span className="font-medium">{doctor?.fullName ?? chosen.name}</span>
                {doctor?.qualification && <span className="text-xs text-muted-foreground">{doctor.qualification}</span>}
                {(doctor?.speciality ?? chosen.speciality) && <span className="text-xs text-muted-foreground">{doctor?.speciality ?? chosen.speciality}</span>}
                {doctor?.registrationNo && <span className="font-mono text-[11px] text-muted-foreground">Reg. {doctor.registrationNo}</span>}
              </div>
            </div>

            <section aria-label="Sessions" className="flex flex-col gap-1.5 border-t pt-3">
              <h3 className="text-xs font-medium text-muted-foreground">On the chosen day</h3>
              {data.loadingAvailability && <p className="text-sm text-muted-foreground">Loading…</p>}
              {data.availabilityError && <p role="alert" className="text-sm text-destructive">{data.availabilityError}</p>}
              {data.availability && data.availability.sessions.length === 0 && <p className="text-sm text-muted-foreground">The doctor does not sit on this day.</p>}
              {data.availability && data.availability.sessions.length > 0 && (
                <ul className="flex flex-col gap-1">
                  {data.availability.sessions.map((s) => (
                    <SessionLine key={s.sessionId} session={s} />
                  ))}
                </ul>
              )}
            </section>

            <section aria-label="Fees" className="flex flex-col gap-1.5 border-t pt-3">
              <h3 className="text-xs font-medium text-muted-foreground">Fees</h3>
              {data.loadingQuote && <p className="text-sm text-muted-foreground">Working out the fees…</p>}
              {data.quoteError && <p role="alert" className="text-sm text-destructive">{data.quoteError}</p>}
              {quote && (
                <dl className="flex flex-col gap-1 text-sm">
                  {quote.registrationFee !== "0.00" && (
                    <div className="flex justify-between">
                      <dt>Registration fee</dt>
                      <dd className="font-mono">{formatRupees(quote.registrationFee)}</dd>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <dt>
                      Consultation fee{" "}
                      <span className="text-xs text-muted-foreground">{quote.freeRevisit ? "(free revisit)" : quote.visitType === "NEW" ? "(first visit)" : "(revisit)"}</span>
                    </dt>
                    <dd className="font-mono">{formatRupees(quote.consultationFee)}</dd>
                  </div>
                  <div className="flex justify-between border-t pt-1.5 font-medium">
                    <dt>Total</dt>
                    <dd className="font-mono">{formatRupees(quote.totalAmount)}</dd>
                  </div>
                </dl>
              )}
            </section>
          </>
        )}
      </CardContent>
    </Card>
  );
}

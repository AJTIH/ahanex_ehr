import { Clock, ClipboardCheck } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

const Fact = ({ label, children }) => (
  <div className="flex flex-col gap-0.5">
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className="text-sm font-medium">{children}</dd>
  </div>
);
const dmy = (iso) => (iso ? `${iso.slice(8)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}` : "—");

// What the sender asks for in a missed-punch or one-hour request, for the approver's screen (requestFactsService.forApprover). The time given by the employee is what the
// approver judges: an approved missed punch counts as a full present day.
export function AttendanceRequestFacts({ facts }) {
  if (!facts) return null;
  const regularization = facts.type === "regularization";
  const Icon = regularization ? ClipboardCheck : Clock;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          <Icon aria-hidden="true" className="size-4 text-primary" />
          {regularization ? "Missed-punch request" : "One-hour request"}
        </CardTitle>
        <CardDescription>
          {regularization
            ? "If approved, the day counts as a full present day (MPP) with no late or early deduction. Check the time the employee gives."
            : "If approved, the employee may leave in the permitted hour on this day. It takes effect only if they punched in that day."}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Fact label={regularization ? "Day of the missed punch" : "Working day"}>{dmy(facts.date)}</Fact>
          {regularization ? (
            <>
              <Fact label="Punch missed">{facts.missingLabel}</Fact>
              {facts.claimedIn && <Fact label="Time came">{facts.claimedIn}</Fact>}
              {facts.claimedOut && <Fact label="Time left">{facts.claimedOut}</Fact>}
            </>
          ) : (
            <Fact label="Permitted hour">{facts.permittedFrom} to {facts.permittedTo} (shift ends {facts.shiftEnd})</Fact>
          )}
          <Fact label="Request of the employee year">{facts.nthInYear}</Fact>
          <Fact label="In this calendar month">{facts.nthInMonth}</Fact>
        </dl>
        <div className="flex flex-col gap-0.5">
          <p className="text-xs text-muted-foreground">Reason</p>
          <p className="whitespace-pre-wrap text-sm">{facts.reason}</p>
        </div>
      </CardContent>
    </Card>
  );
}

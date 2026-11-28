import { CalendarClock, FileSignature, UserRoundMinus } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { campusToday, termCountdown } from "@/features/employee/rules/termRules";
import { toneOf } from "./status-tone";

const PROPOSAL = {
  RENEW: { label: "Renew for another term", icon: FileSignature, tone: "success", note: "The current term closes and a new term (a new Emp No) starts on the date below." },
  CONVERT: { label: "Convert to permanent", icon: CalendarClock, tone: "success", note: "The current term closes and a permanent term (a new Emp No) starts on the date below." },
  CLOSE: { label: "Close the contract", icon: UserRoundMinus, tone: "danger", note: "The contract ends on its end date and the employee is marked as having left (contract completed). There is no next term." },
};

const Fact = ({ label, children }) => (
  <div className="flex flex-col gap-0.5">
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className="text-sm font-medium">{children}</dd>
  </div>
);

// What the sender proposes in a CONTRACT_RENEWAL request, for the approver: renew, convert or close, with the category and start of the next term and
// when the current term ends (colored by how close it is). `payload` is what the request carries (employeeService.renewalRequestPayload).
export function ContractRenewalFacts({ payload, today = campusToday() }) {
  const proposal = PROPOSAL[payload?.action];
  if (!proposal) return null;
  const Icon = proposal.icon;
  const count = termCountdown(payload.termEnd, today);
  const tone = toneOf(proposal.tone);
  return (
    <Card className={`border border-l-4 ${tone.box} ${tone.accent}`}>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          <Icon aria-hidden="true" className={`size-4 ${tone.text}`} />
          Proposed: {proposal.label}
        </CardTitle>
        <CardDescription>{proposal.note}</CardDescription>
      </CardHeader>
      <CardContent>
        <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Fact label="Current term ends on">{payload.termEnd ?? "—"}</Fact>
          <Fact label="Days left">{count ? <span className={toneOf(count.tone).text}>{count.text}</span> : "—"}</Fact>
          {payload.action !== "CLOSE" && <Fact label="Next term category">{payload.categoryName ?? "—"}</Fact>}
          {payload.action !== "CLOSE" && <Fact label="Next term starts on">{payload.termStart ?? "—"}</Fact>}
          {payload.action === "CLOSE" && <Fact label="Employment ends on">{payload.leftOn ?? payload.termEnd ?? "—"}</Fact>}
        </dl>
      </CardContent>
    </Card>
  );
}

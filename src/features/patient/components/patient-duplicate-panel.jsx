import { TriangleAlert } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";

const REASON_LABEL = {
  SAME_MOBILE: "same mobile number",
  SAME_NAME: "same name",
  SIMILAR_NAME: "similar name",
  SAME_DOB: "same date of birth",
  SHARED_MOBILE: "same mobile number (a family may share a phone)",
};

const dobLabel = (d) => (d.dateOfBirth ? `${d.dobIsEstimated ? "~" : ""}${d.dateOfBirth.split("-").reverse().join("/")}` : "birth date not recorded");

// Shown on the register form once the name, mobile number and birth date or age are filled in. A STRONG match (same mobile and
// the same or a similar name) must be confirmed before saving; a POSSIBLE one only warns. Nothing is merged here.
// warnOnly (the edit form): the patient already exists, so this only warns and never asks for a confirmation.
export function PatientDuplicatePanel({ duplicates, confirmed, onConfirmedChange, warnOnly = false }) {
  if (!duplicates || duplicates.length === 0) return null;
  const strong = duplicates.some((d) => d.level === "STRONG");
  const needsConfirmation = strong && !warnOnly;

  return (
    <section
      aria-label="Possible duplicate patients"
      className={`flex flex-col gap-3 rounded-lg border p-3 text-sm ${strong ? "border-destructive/50 bg-destructive/5" : "border-warning/50 bg-warning/5"}`}
    >
      <div className="flex items-start gap-2">
        <TriangleAlert className={`mt-0.5 size-4 shrink-0 ${strong ? "text-destructive" : "text-warning"}`} />
        <div className="flex flex-col gap-0.5">
          <p className="font-medium">{warnOnly ? "Another patient has the same details." : strong ? "This patient may already be registered." : "These patients look similar."}</p>
          <p className="text-xs text-muted-foreground">
            {warnOnly ? "Check that this is not a duplicate record. You can still save." : strong ? "Open the existing record instead of registering again, unless this really is a different person." : "Check that this is not the same person before registering."}
          </p>
        </div>
      </div>

      <ul className="flex flex-col gap-1.5">
        {duplicates.map((d) => (
          <li key={d.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 rounded-md border bg-card px-2.5 py-1.5">
            <span className="font-mono text-xs">{d.uhid}</span>
            <span className="font-medium">{d.fullName}</span>
            <span className="text-xs text-muted-foreground">
              {dobLabel(d)} · {d.mobileNo}
              {d.isActive ? "" : " · inactive"}
            </span>
            <span className="text-xs text-muted-foreground">({d.reasons.map((r) => REASON_LABEL[r] ?? r).join(", ")})</span>
          </li>
        ))}
      </ul>

      {needsConfirmation && (
        <Field orientation="horizontal">
          <Checkbox id="confirmDuplicate" checked={confirmed} onCheckedChange={(checked) => onConfirmedChange(checked === true)} />
          <FieldLabel htmlFor="confirmDuplicate" className="text-xs font-normal">
            This is a different person. Register anyway.
          </FieldLabel>
        </Field>
      )}
    </section>
  );
}

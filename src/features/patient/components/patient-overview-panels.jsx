import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ageInYears } from "../rules/patient-normalize";

const GENDER_LABEL = { MALE: "Male", FEMALE: "Female", OTHER: "Other" };
const dmy = (iso) => iso.split("-").reverse().join("/");
const stamp = (value) => new Date(value).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });

function Row({ label, children }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm">{children || "—"}</dd>
    </div>
  );
}

export function PatientOverviewPanel({ patient, today = new Date() }) {
  return (
    <Card>
      <CardHeader className="border-b">
        <CardTitle>Personal details</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
          <Row label="Full name">{patient.fullName}</Row>
          <Row label="UHID"><span className="font-mono">{patient.uhid}</span></Row>
          <Row label="Category">{patient.categoryName}</Row>
          <Row label="Date of birth">
            {patient.dateOfBirth && dmy(patient.dateOfBirth)}
            {patient.dateOfBirth && patient.dobIsEstimated ? " (estimated from the age)" : ""}
          </Row>
          <Row label="Age">{patient.dateOfBirth && `${ageInYears(patient.dateOfBirth, today)} years`}</Row>
          <Row label="Gender">{patient.gender && (GENDER_LABEL[patient.gender] ?? patient.gender)}</Row>
          <Row label="Mobile number"><span className="font-mono">{patient.mobileNo}</span></Row>
          <Row label="Alternate mobile">{patient.altMobileNo && <span className="font-mono">{patient.altMobileNo}</span>}</Row>
          <Row label="Email">{patient.email}</Row>
          <Row label="Registered">{stamp(patient.registeredAt)}</Row>
        </dl>
      </CardContent>
    </Card>
  );
}

export function PatientContactsPanel({ address, contacts }) {
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <Card>
        <CardHeader className="border-b">
          <CardTitle>Address</CardTitle>
        </CardHeader>
        <CardContent>
          {address ? (
            <address className="text-sm not-italic">
              {[address.line1, address.line2, address.city, address.district, address.state].filter(Boolean).join(", ")}
              {address.pincode ? ` – ${address.pincode}` : ""}
            </address>
          ) : (
            <p className="text-sm text-muted-foreground">No address recorded.</p>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="border-b">
          <CardTitle>Emergency contact</CardTitle>
        </CardHeader>
        <CardContent>
          {contacts.length === 0 ? (
            <p className="text-sm text-muted-foreground">No emergency contact recorded.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {contacts.map((c) => (
                <li key={c.id} className="flex flex-col gap-0.5 rounded-md border px-3 py-2">
                  <span className="font-medium">
                    {c.contactName} <span className="text-xs font-normal text-muted-foreground">({c.relationshipName})</span>
                  </span>
                  <span className="font-mono text-xs text-muted-foreground">{c.mobileNo}</span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

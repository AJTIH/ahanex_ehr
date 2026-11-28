import Link from "next/link";
import { LockKeyhole } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

// The statutory registrations (PF, ESI, NPS, LWF) of the employee next to the pay lines. Status and the last four characters only: the whole number stays in the
// employee's profile (Statutory section, behind Reveal). `statutory` is { restricted: true } or { restricted: false, schemes: [{ key, label, registered, hasNumber, last4 }] }.
// The monthly amounts of these schemes are ordinary pay lines in the Deductions table.
export function StatutoryRegistrations({ statutory, employeeId, canOpenProfile = false }) {
  if (statutory.restricted) {
    return (
      <Card size="sm">
        <CardHeader>
          <div className="flex items-center gap-2">
            <LockKeyhole className="size-4 text-muted-foreground" aria-hidden="true" />
            <div className="flex flex-col gap-0.5">
              <CardTitle>Statutory registrations</CardTitle>
              <CardDescription>The PF, ESI, NPS and LWF numbers need the HR sensitive-data right (HR.SENSITIVE.VIEW) and access to the employee profile.</CardDescription>
            </div>
          </div>
        </CardHeader>
      </Card>
    );
  }

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>Statutory registrations</CardTitle>
        <CardDescription>
          The last four characters only. The monthly amounts are in Deductions below.
          {canOpenProfile && (
            <>
              {" "}
              <Link href={`/hr/employees/${employeeId}/profile`} className="underline underline-offset-2">Open the profile</Link> for the full numbers.
            </>
          )}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-2 lg:grid-cols-4">
          {statutory.schemes.map((scheme) => (
            <div key={scheme.key} className="flex flex-col gap-1">
              <dt className="text-xs text-muted-foreground">{scheme.label}</dt>
              <dd className="flex flex-wrap items-center gap-2 text-sm">
                {scheme.registered ? (
                  <Badge variant="outline" className="border-transparent bg-chart-2/15 text-chart-2">Registered</Badge>
                ) : (
                  <Badge variant="outline" className="border-transparent bg-muted text-muted-foreground">Not registered</Badge>
                )}
                <span className="font-mono text-xs">{scheme.last4 ? `•••• ${scheme.last4}` : scheme.hasNumber ? "Number on file" : "No number"}</span>
              </dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}

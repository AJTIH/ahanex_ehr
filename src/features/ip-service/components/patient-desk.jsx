import { Card, CardContent } from "@/components/ui/card";
import { PatientCard } from "./patient-card";
import { ServiceLookup } from "./service-lookup";

// A screen worked patient by patient: the patient number on top, then the patient card beside the screen itself.
//   result: { found, card } of the chosen number, null before one is entered. children: the screen, drawn when the patient was found.
export function PatientDesk({ title, description, number, result, children }) {
  return (
    <div className="flex flex-col gap-3">
      {!result?.found && (
        <header className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">{title}</h1>
          <p className="text-sm text-muted-foreground">{description}</p>
        </header>
      )}
      <ServiceLookup key={number} initial={number} />
      {number && !result?.found && (
        <Card size="sm">
          <CardContent className="py-6 text-center text-sm text-muted-foreground">No admitted patient has the number <span className="font-mono">{number}</span>. Check the IP number or UHID.</CardContent>
        </Card>
      )}
      {result?.found && (
        <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,1fr)_18rem]">
          {result.card && (
            <aside className="xl:order-last">
              <PatientCard card={result.card} />
            </aside>
          )}
          <div className="min-w-0">{children}</div>
        </div>
      )}
    </div>
  );
}

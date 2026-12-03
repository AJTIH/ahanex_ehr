import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PrintButton } from "@/components/common/print-button";

// The frame of a printed document (a bill, a receipt, a prescription, a slip). On the screen it is a page-width card with a toolbar (Back and
// Print); on paper only the sheet prints: the app shell is left out by the print styles, and the toolbar is `print:hidden`.
//   campusName   the letterhead (the campus the document was issued at)
//   title        what the document is ("Bill", "Prescription", ...)      number / dateText   shown top right
//   backHref     where Back goes     status       an optional stamp ("Cancelled")
//   canPrint     false hides the Print button (the user lacks the Print right)
export function PrintSheet({ campusName, title, number, dateText, backHref, backLabel = "Back", status = null, canPrint = true, children }) {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-3">
      <div className="flex items-center justify-between gap-2 print:hidden">
        <Button asChild variant="ghost" size="sm">
          <Link href={backHref}>
            <ArrowLeft /> {backLabel}
          </Link>
        </Button>
        {canPrint && <PrintButton label="Print" />}
      </div>

      <article className="flex flex-col gap-5 rounded-lg border bg-card p-6 text-card-foreground print:rounded-none print:border-0 print:p-0 print:text-black">
        <header className="flex flex-wrap items-start justify-between gap-3 border-b pb-4">
          <div className="flex flex-col gap-0.5">
            <p className="font-heading text-xl font-bold tracking-tight">{campusName}</p>
            <p className="text-sm text-muted-foreground">{title}</p>
          </div>
          <div className="flex flex-col items-end gap-0.5 text-right text-sm">
            {number && <p className="font-mono text-base font-semibold">{number}</p>}
            {dateText && <p className="text-muted-foreground">{dateText}</p>}
            {status && <p className="mt-1 rounded border border-destructive px-2 py-0.5 text-xs font-bold tracking-widest text-destructive uppercase">{status}</p>}
          </div>
        </header>
        {children}
        <footer className="border-t pt-3 text-center text-xs text-muted-foreground">This is a computer-generated document.</footer>
      </article>
    </div>
  );
}

// A small "label: value" block, for the patient and the document details.
export function PrintFacts({ facts }) {
  return (
    <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
      {facts
        .filter(([, value]) => value !== null && value !== undefined && value !== "")
        .map(([label, value]) => (
          <div key={label} className="flex gap-2">
            <dt className="w-28 shrink-0 text-muted-foreground">{label}</dt>
            <dd className="min-w-0 break-words font-medium">{value}</dd>
          </div>
        ))}
    </dl>
  );
}

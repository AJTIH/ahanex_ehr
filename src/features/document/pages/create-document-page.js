import Link from "next/link";
import { forbidden } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { documentService } from "@/features/document/services/documentService";
import { DocumentForm } from "../components/document-form";

export const metadata = { title: "Upload Document — Ahanex" };

// The date and time now at the campus, to pre-fill the document date and time.
function campusNow() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
  const get = (type) => parts.find((p) => p.type === type).value;
  return { date: `${get("year")}-${get("month")}-${get("day")}`, time: `${get("hour")}:${get("minute")}` };
}

export default async function CreateDocumentPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "DOC.DOCUMENT.ACCESS"); // the menu itself
  if (!holdsAnywhere(actor, "DOC.DOCUMENT.ADD")) forbidden();
  let options;
  try {
    options = await documentService.formOptions(actor);
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to documents">
          <Link href="/doc/documents">
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Upload a document</h1>
          <p className="text-sm text-muted-foreground">Four parts, top to bottom. The number is issued when you save, and the document is saved as a draft.</p>
        </div>
      </header>

      <DocumentForm options={options} now={campusNow()} />
    </div>
  );
}

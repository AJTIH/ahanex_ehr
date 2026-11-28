import Link from "next/link";
import { forbidden, notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { documentService } from "@/features/document/services/documentService";
import { DocumentForm } from "../components/document-form";

export const metadata = { title: "Edit Document — Ahanex" };

export default async function EditDocumentPage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "DOC.DOCUMENT.ACCESS"); // the menu itself
  if (!holdsAnywhere(actor, "DOC.DOCUMENT.EDIT")) forbidden();

  let document;
  let options;
  try {
    document = await documentService.get(actor, id); // View right; a secure document also needs the secure right
    options = await documentService.formOptions(actor);
  } catch (error) {
    if (error?.code === "DOCUMENT_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  // Only a draft that is not archived can be changed; anything else goes back to its page.
  if (Number(document.is_archived) || document.status !== "DRAFT") redirect(`/doc/documents/${document.id}`);

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to the document">
          <Link href={`/doc/documents/${document.id}`}>
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Edit document details</h1>
          <p className="text-sm text-muted-foreground">
            <span className="font-mono">{document.document_no}</span> · {document.title}. To change the files, add a new version from the document&apos;s page.
          </p>
        </div>
      </header>

      <DocumentForm document={document} options={options} now={{ date: document.document_date, time: document.document_time }} />
    </div>
  );
}

import { forbidden } from "next/navigation";
import { BackToSettingsButton } from "@/components/common/back-to-settings-button";
import { Pager } from "@/components/common/pager";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { parsePage } from "@/lib/pagination";
import { signatureService } from "@/features/approval/services/signatureService";
import { SignaturesBoard } from "../components/signatures-board";

export const metadata = { title: "Approval signatures — Ahanex" };

export default async function SignaturesPage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "APPROVAL_SIGNATURE.ACCESS");
  const params = (await searchParams) ?? {};
  const search = typeof params.q === "string" ? params.q : "";
  let result;
  try {
    result = await signatureService.list(actor, { page: parsePage(params.page), pageSize: 25, search });
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <BackToSettingsButton />
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Approval signatures</h1>
          <p className="text-sm text-muted-foreground">The scanned signature of each person who approves. Add or replace one here; every view is recorded.</p>
        </div>
      </header>
      <form action="/approval-signatures" className="flex max-w-sm gap-2" role="search">
        <input name="q" defaultValue={search} placeholder="Search people..." aria-label="Search people" className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm" />
      </form>
      <SignaturesBoard items={result.items} canEdit={holdsAnywhere(actor, "APPROVAL_SIGNATURE.EDIT")} />
      <Pager basePath="/approval-signatures" params={{ q: search || undefined }} page={result.page} pageSize={result.pageSize} total={result.total} noun="people" />
    </div>
  );
}

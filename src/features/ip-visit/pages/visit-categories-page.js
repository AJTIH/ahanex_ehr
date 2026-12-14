import { BackToSettingsButton } from "@/components/common/back-to-settings-button";
import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { ipVisitService } from "@/features/ip-visit/services/ipVisitService";
import { VisitCategories } from "../components/visit-categories";

export const metadata = { title: "Visit categories — Ahanex" };

export default async function VisitCategoriesPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.VISITCAT.ACCESS"); // this page
  if (!holdsAnywhere(actor, "IP.VISITCAT.MANAGE")) forbidden();
  const categories = await ipVisitService.categories(actor);
  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <BackToSettingsButton />
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Visit categories</h1>
          <p className="text-sm text-muted-foreground">The procedures of a switched-on category are the visit types on Visit entry. The two consultation fees are always offered.</p>
        </div>
      </header>
      <VisitCategories categories={categories} />
    </div>
  );
}

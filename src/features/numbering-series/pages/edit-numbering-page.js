import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { getSeries, numberingPath } from "@/features/numbering-series/constants/numbering-series";
import { numberingService } from "@/features/numbering-series/services/numberingService";
import { NumberingForm } from "../components/numbering-form";

export const metadata = { title: "Change prefix — Ahanex" };

export default async function EditNumberingPage({ params }) {
  const { type } = await params;
  const definition = getSeries(type);
  if (!definition) notFound();

  const actor = await requireUser();
  await requirePagePermission(actor, "CLINIC.NUMBERING.ACCESS"); // the menu itself
  if (!holdsAnywhere(actor, "CLINIC.NUMBERING.EDIT")) forbidden();

  let series;
  try {
    series = await numberingService.get(actor, type);
  } catch (error) {
    if (error?.code === "NUMBERING_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to numbering">
          <Link href={numberingPath}>
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Change prefix</h1>
          <p className="text-sm text-muted-foreground">{series.title}</p>
        </div>
      </header>

      <NumberingForm series={series} width={definition.width} />
    </div>
  );
}

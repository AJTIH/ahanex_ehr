import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { gstRateService } from "@/features/gst-rate/services/gstRateService";
import { GST_RATES_PATH } from "../constants/gst-rate-constants";
import { gstRateLabel } from "../rules/gst-rate-rules";
import { GstRateForm } from "../components/gst-rate-form";

export const metadata = { title: "Edit GST rate — Ahanex" };

export default async function EditGstRatePage({ params }) {
  const { id } = await params;
  const actor = await requireUser();
  await requirePagePermission(actor, "INV.GSTRATE.ACCESS"); // the menu itself
  const canEdit = holdsAnywhere(actor, "INV.GSTRATE.EDIT");
  let gstRate;
  try {
    gstRate = await gstRateService.get(actor, id); // View right and campus checked in the service
  } catch (error) {
    if (error?.code === "GST_RATE_NOT_FOUND") notFound();
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to GST rates">
          <Link href={GST_RATES_PATH}>
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">{canEdit ? "Edit" : "View"} GST rate</h1>
          <p className="text-sm text-muted-foreground">GST {gstRateLabel(gstRate.rate)}</p>
        </div>
      </header>

      <GstRateForm gstRate={gstRate} readOnly={!canEdit} />
    </div>
  );
}

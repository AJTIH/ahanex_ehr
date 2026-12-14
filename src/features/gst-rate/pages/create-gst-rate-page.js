import Link from "next/link";
import { forbidden } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import { GST_RATES_PATH } from "../constants/gst-rate-constants";
import { GstRateForm } from "../components/gst-rate-form";

export const metadata = { title: "Add GST rate — Ahanex" };

export default async function CreateGstRatePage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "INV.GSTRATE.ACCESS"); // the menu itself
  if (!holdsAnywhere(actor, "INV.GSTRATE.ADD")) forbidden();

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to GST rates">
          <Link href={GST_RATES_PATH}>
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Add GST rate</h1>
          <p className="text-sm text-muted-foreground">A GST % that purchase receipts may use, from the date it applies.</p>
        </div>
      </header>

      <GstRateForm today={todayInClinic()} />
    </div>
  );
}

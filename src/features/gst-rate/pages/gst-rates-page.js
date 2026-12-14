import Link from "next/link";
import { forbidden } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BackToSettingsButton } from "@/components/common/back-to-settings-button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { todayInClinic } from "@/features/consultation-fee/rules/fee-rules";
import { gstRateService } from "@/features/gst-rate/services/gstRateService";
import { GST_RATES_PATH } from "../constants/gst-rate-constants";
import { GstRatesTable } from "../components/gst-rates-table";

export const metadata = { title: "GST rates — Ahanex" };

export default async function GstRatesPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "INV.GSTRATE.ACCESS"); // the menu itself
  let items;
  try {
    items = await gstRateService.list(actor); // View right checked in the service
  } catch (error) {
    if (error?.code === "FORBIDDEN") forbidden();
    throw error;
  }
  const canAdd = holdsAnywhere(actor, "INV.GSTRATE.ADD");
  const canEdit = holdsAnywhere(actor, "INV.GSTRATE.EDIT");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <BackToSettingsButton />
          <div className="flex flex-col gap-0.5">
            <h1 className="font-heading text-2xl font-bold tracking-tight">GST rates</h1>
            <p className="text-sm text-muted-foreground">
              {items.length} {items.length === 1 ? "rate" : "rates"} · the GST % a purchase receipt may use.
            </p>
          </div>
        </div>
        {canAdd && (
          <Button asChild>
            <Link href={`${GST_RATES_PATH}/new`}>
              <Plus />
              <span className="max-sm:sr-only">Add GST rate</span>
            </Link>
          </Button>
        )}
      </header>

      <GstRatesTable items={items} canEdit={canEdit} today={todayInClinic()} />
    </div>
  );
}

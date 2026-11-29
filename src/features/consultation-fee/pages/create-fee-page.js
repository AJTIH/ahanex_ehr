import Link from "next/link";
import { forbidden } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { feeService } from "@/features/consultation-fee/services/feeService";
import { FEE_TYPES, feesPath } from "../constants/fee-constants";
import { todayInClinic } from "../rules/fee-rules";
import { FeeForm } from "../components/fee-form";

export const metadata = { title: "Set fee — Ahanex" };

export default async function CreateFeePage({ searchParams }) {
  const actor = await requireUser();
  await requirePagePermission(actor, "CLINIC.FEE.ACCESS"); // the menu itself
  if (!holdsAnywhere(actor, "CLINIC.FEE.ADD")) forbidden();
  const params = (await searchParams) ?? {};
  const type = Array.isArray(params.type) ? params.type[0] : params.type;
  const options = await feeService.formOptions(actor); // the service checks the right again

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Back to the fees">
          <Link href={feesPath}>
            <ArrowLeft />
          </Link>
        </Button>
        <div className="flex flex-col gap-0.5">
          <h1 className="font-heading text-2xl font-bold tracking-tight">Set fee</h1>
          <p className="text-sm text-muted-foreground">The new amount starts on the date you choose; the earlier one stays as history.</p>
        </div>
      </header>

      <FeeForm options={options} today={todayInClinic()} feeType={FEE_TYPES[type] ? type : "CONSULTATION_NEW"} />
    </div>
  );
}

import Link from "next/link";
import { forbidden } from "next/navigation";
import { Plus } from "lucide-react";
import { BackToSettingsButton } from "@/components/common/back-to-settings-button";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { surgeryService } from "@/features/ip-surgery/services/surgeryService";
import { SurgeriesTable } from "../components/surgeries-table";
import { SurgeryInfoDialog } from "../components/surgery-info-dialog";

export const metadata = { title: "Surgery master — Ahanex" };

export default async function SurgeriesPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.SURGERY.ACCESS"); // this page
  if (!holdsAnywhere(actor, "IP.SURGERY.VIEW")) forbidden();
  const { surgeries, canAdd, canEdit } = await surgeryService.list(actor);
  return (
    <Card size="sm">
      <CardHeader>
        <div className="flex items-center gap-2">
          <BackToSettingsButton />
          <CardTitle>Surgery master ({surgeries.length})</CardTitle>
        </div>
        <CardAction className="flex items-center gap-1">
          <SurgeryInfoDialog />
          {canAdd && (
            <Button asChild>
              <Link href="/settings/ip/surgeries/new">
                <Plus />
                <span className="max-sm:sr-only">Add surgery</span>
              </Link>
            </Button>
          )}
        </CardAction>
      </CardHeader>
      <CardContent>
        <SurgeriesTable items={surgeries} canEdit={canEdit} />
      </CardContent>
    </Card>
  );
}

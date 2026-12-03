import { forbidden } from "next/navigation";
import { holdsAnywhere, requirePagePermission, requireUser } from "@/lib/auth";
import { Card, CardContent } from "@/components/ui/card";
import { roomRentService } from "@/features/ip-room-rent/services/roomRentService";
import { PolicyForm } from "../components/policy-form";

export const metadata = { title: "Room rent billing policy — Ahanex" };

// How a patient's day is counted for room rent. A stay that is already charging keeps the policy it started under.
export default async function RoomRentPolicyPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "IP.RENTTARIFF.ACCESS"); // this page
  if (!holdsAnywhere(actor, "IP.RENTTARIFF.VIEW")) forbidden();
  const policy = await roomRentService.policy(actor);
  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading text-2xl font-bold tracking-tight">Room rent billing policy</h1>
        <p className="text-sm text-muted-foreground">Calendar day, 24-hour, fixed cut-off time or partial day. A change applies to admissions that start being charged afterwards.</p>
      </header>
      <Card size="sm">
        <CardContent>
          <PolicyForm initial={{ policy: policy.policy, cutoffTime: policy.cutoffTime }} canEdit={policy.canEdit} />
          {policy.isDefault && <p className="mt-3 text-xs text-muted-foreground">No policy has been saved yet: calendar day is used.</p>}
        </CardContent>
      </Card>
    </div>
  );
}

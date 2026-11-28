import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { BackToSettingsButton } from "@/components/common/back-to-settings-button";
import { requirePagePermission, requireUser } from "@/lib/auth";
import { hasPermission } from "@/lib/auth/authorization";
import { appSettingsService } from "@/features/auth/services/appSettingsService";
import { SecuritySettingsForm } from "../components/security-settings-form";

export const metadata = { title: "Security — Ahanex" };

export default async function SecuritySettingsPage() {
  const actor = await requireUser();
  await requirePagePermission(actor, "SECURITY.ACCESS");
  const settings = await appSettingsService.get(actor);

  return (
    <div className="flex flex-col gap-3">
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <BackToSettingsButton />
            <CardTitle>Security</CardTitle>
          </div>
          <CardDescription>How long one code keeps the Document module open. Two-factor sign-in is switched on or off per user on the Add user and Edit user forms.</CardDescription>
        </CardHeader>
        <CardContent>
          <SecuritySettingsForm docUnlockMinutes={settings.docUnlockMinutes} canManage={hasPermission(actor, "SECURITY.MANAGE")} />
        </CardContent>
      </Card>
    </div>
  );
}

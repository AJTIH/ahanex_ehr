import { requireUser, requireModuleAccess } from "@/lib/auth";
import { appSettingsService } from "@/features/auth/services/appSettingsService";
import { DocLockBar } from "@/features/document/components/doc-lock-bar";
import { DocUnlockGate } from "@/features/document/components/doc-unlock-gate";
import { docStepUpService } from "@/features/document/services/docStepUpService";

// Module gate: the shell (sidebar/topbar) lives in the parent (portal) layout; this only refuses
// users whose role does not include the module's access permission. Pages still check their own.
// Second gate: until the user enters a one-time code the module shows only the unlock screen. Every Document service
// and the file engine ALSO refuse a locked session (requireDocUnlocked), so skipping this screen gains nothing.
export default async function DocModuleLayout({ children }) {
  const actor = await requireUser();
  await requireModuleAccess(actor, "doc");
  if (!actor.docUnlocked) {
    const [info, minutes] = await Promise.all([docStepUpService.describe(actor), appSettingsService.getDocUnlockMinutes()]);
    return <DocUnlockGate info={info} minutes={minutes} />;
  }
  return (
    <>
      <DocLockBar unlockedUntil={actor.docUnlockedUntil ? new Date(actor.docUnlockedUntil).toISOString() : null} />
      {children}
    </>
  );
}

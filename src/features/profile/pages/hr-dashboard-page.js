import { CircleAlert } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { hasPermission, holdsAnywhere, requireUser } from "@/lib/auth";
import { canGrantSensitive } from "@/lib/auth/sensitive";
import { profilePhotoService } from "@/features/user/services/profilePhotoService";
import { myProfileService } from "@/features/profile/services/myProfileService";
import { MyProfileCard } from "../components/my-profile-card";
import { RoleDashboard } from "@/features/dashboard/components/role-dashboard";
import { completionService } from "@/features/profile/completion/services/completionService";
import { CompletionOverview } from "@/features/profile/completion/components/completion-overview";

export const metadata = { title: "HRM — Ahanex" };

// The HRM landing: "my profile card" for the signed-in user. A login with no employee linked gets a warning and no dashboard
// (an administrator links it on Edit user -> Linked employee). The sidebar pages of the module stay reachable.
export default async function HrDashboardPage() {
  const actor = await requireUser();
  // The profile-completion figures are for people who may view profiles (inside their own data scope).
  const completion = holdsAnywhere(actor, "HR.PROFILE.VIEW") ? <CompletionOverview summary={await completionService.summary(actor)} /> : null;
  const card = await myProfileService.getCard(actor);

  // An administrator (Super Administrator / Administrator for the whole campus) always opens the dashboard, linked or not.
  const isAdmin = canGrantSensitive(actor);

  if (!card.linked && isAdmin) {
    return (
      <div className="flex flex-col gap-4">
        <Alert role="status">
          <CircleAlert />
          <AlertTitle>Your account is not linked to an employee</AlertTitle>
          <AlertDescription>No profile card is shown. Link your login to your employee record under Users → Edit user → Linked employee.</AlertDescription>
        </Alert>
        <div className="flex flex-col gap-4">
          {completion}
          <DashboardPreview />
        </div>
      </div>
    );
  }

  if (!card.linked) {
    return (
      <div className="flex flex-col gap-4">
        <Alert variant="destructive" role="alert">
          <CircleAlert />
          <AlertTitle>Your account is not linked to an employee</AlertTitle>
          <AlertDescription>
            The HRM dashboard shows your own employee profile, and no employee record is linked to your login yet. Ask an administrator to link
            your account to your employee record (Users → Edit user → Linked employee).
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  const photoFileName = await profilePhotoService.getFileName(actor);
  const photoUrl = photoFileName ? `/api/users/${actor.id}/photo?v=${photoFileName}` : null;
  // The full profile page needs its own right; the card itself needs none (it is the viewer's own basic data).
  const profileHref = card.term && hasPermission(actor, "HR.PROFILE.ACCESS") && hasPermission(actor, "HR.PROFILE.VIEW") ? `/hr/employees/${card.term.employeeId}/profile` : null;
  return (
    <div className="grid gap-4 lg:h-[calc(100svh-6.5rem-1px-env(safe-area-inset-top))] lg:grid-rows-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="order-2 min-h-0 min-w-0 lg:order-1 lg:overflow-y-auto [scrollbar-width:none]! [&::-webkit-scrollbar]:hidden!">
        <div className="flex flex-col gap-4">
          {completion}
          <DashboardPreview />
        </div>
      </div>
      <aside aria-label="My profile" className="order-1 flex flex-col gap-3 lg:order-2 lg:min-h-0 lg:overflow-y-auto [scrollbar-width:none]! [&::-webkit-scrollbar]:hidden!">
        <MyProfileCard card={card} photoUrl={photoUrl} profileHref={profileHref} stacked />
      </aside>
    </div>
  );
}

// Design preview: role dashboards with static dummy data and a role switcher.
function DashboardPreview() {
  return (
    <section aria-label="Dashboards" className="flex flex-col gap-3">
      <RoleDashboard />
    </section>
  );
}
